/**
 * Výdaje akce a jejich rozúčtování (jako Settle Up): účastník zaplatí výdaj za všechny nebo za vybrané účastníky
 * (zadá ho v Portálu se skenem, nebo ho zapíše pořadatel), Rozúčtovat spočte každému, kolik zaplatil, jaký je jeho
 * podíl a rozdíl. Dělení výdaje podle parametru akce: rovným dílem, nebo podle dnů účasti (příjezd–odjezd).
 * Pohledávky = vydaná faktura každému účastníkovi na jeho podíl (s dimenzemi akce); co sám zaplatil, je jeho doklad
 * k proplacení (přijatá faktura na jeho dodavatele) — obojí se pak vyrovná.
 */
import { Edts, defineEnum, refEdt } from "@/core/edt";
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type RecordData } from "@/core/module";
import { defineObject } from "@/core/object";

export const EventSplit = defineEnum({
  id: "GabEventSplit",
  label: "@GAB:EventSplit",
  values: [
    { value: "equal", label: "@GAB:SplitEqual" },
    { value: "days", label: "@GAB:SplitDays" },
  ],
});

export const EventPortal = defineEnum({
  id: "GabEventPortal",
  label: "@GAB:EventPortal",
  values: [
    { value: "none", label: "@GAB:EventPortalNone" },
    { value: "company", label: "@GAB:EventPortalCompany" },
    { value: "event", label: "@GAB:EventPortalEvent" },
  ],
});

export const eventExpense = defineObject({
  id: "gab.eventExpense",
  table: "gab_event_expense",
  label: "@GAB:Expense",
  labelPlural: "@GAB:Expenses",
  scope: "company",
  dataKind: "trans",
  fields: {
    eventId: { edt: refEdt("gab.event", "@GAB:Event"), mandatory: true },
    /** kdo platil (účastník akce); prázdné = platila organizace (do podílů se počítá, nikomu se nevrací) */
    payerId: { edt: refEdt("gab.eventAttendee", "@GAB:ExpensePayer"), help: "@GAB:ExpensePayerHelp" },
    date: { edt: Edts.TransDate, mandatory: true },
    description: { edt: Edts.Description, mandatory: true },
    amount: { edt: Edts.Amount, mandatory: true },
    /** za všechny účastníky (výchozí), jinak jen za vybrané (řádky Za koho) */
    forAll: { edt: Edts.NoYes, label: "@GAB:ExpenseForAll", default: true, help: "@GAB:ExpenseForAllHelp" },
    /** sken z Portálu → doklad ke zpracování (přijatá faktura účastníka) */
    documentId: { edt: refEdt("int.document", "@GAB:ExpenseDocument"), readOnly: true, optionalRef: true, module: "int" },
  },
  titleField: "description",
  list: ["date", "description", "payerId", "amount", "forAll", "documentId"],
  form: [{ label: "@GAB:Expense", fields: ["eventId", "date", "description", "amount", "payerId", "forAll", "documentId"] }],
  lines: [{ object: "gab.eventExpenseShare", field: "expenseId", label: "@GAB:ExpenseFor", inline: true, columns: ["attendeeId"] }],
  defaultSort: { field: "date", dir: "desc" },
});

export const eventExpenseShare = defineObject({
  id: "gab.eventExpenseShare",
  table: "gab_event_expense_share",
  label: "@GAB:ExpenseFor",
  labelPlural: "@GAB:ExpenseFor",
  scope: "company",
  fields: {
    expenseId: { edt: refEdt("gab.eventExpense", "@GAB:Expense"), mandatory: true },
    attendeeId: { edt: refEdt("gab.eventAttendee", "@GAB:Attendee"), mandatory: true },
  },
  titleField: "attendeeId",
  list: ["expenseId", "attendeeId"],
  form: [{ label: "@GAB:ExpenseFor", fields: ["expenseId", "attendeeId"] }],
  unique: [["expenseId", "attendeeId"]],
});

const day = (v: unknown) => String(v ?? "").slice(0, 10);
const daysBetween = (a: string, b: string) => Math.max(1, Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000) + 1);

/**
 * Kdo se akce účastní (podíly „za všechny“): skutečná účast Byl / Byl částečně; dokud ji nikdo nezadal,
 * odpověď Účast / Částečná účast; bez odpovědí všichni pozvaní.
 */
export function participants(att: RecordData[]): RecordData[] {
  const by = (f: string) => att.filter((a) => a[f] === "yes" || a[f] === "partial");
  if (att.some((a) => a.attended && a.attended !== "unknown")) return by("attended");
  const answered = by("response");
  return answered.length ? answered : att;
}

/** Dny účasti: příjezd–odjezd (chybějící = začátek / konec akce). */
export function attendeeDays(a: RecordData, ev: RecordData): number {
  const from = day(a.arriveDate) || day(ev.start);
  const to = day(a.leaveDate) || day(ev.end) || day(ev.start);
  return to < from ? 1 : daysBetween(from, to);
}

export interface SettleRow {
  attendeeId: string;
  paid: string;
  share: string;
  balance: string;
}

/**
 * Rozúčtování: podíl každého výdaje mezi účastníky výdaje (za všechny = účastníci akce), rovným dílem nebo podle
 * dnů; zaokrouhlení na haléře, zbytek dostane první (součet podílů = výdaj). Zapíše na účastníky Zaplatil / Podíl /
 * Rozdíl a vrátí řádky.
 */
export async function settleEvent(data: DataApi, eventId: string): Promise<{ rows: SettleRow[]; total: string; unassigned: string[] }> {
  const ev = await data.get("gab.event", eventId);
  if (!ev) throw new UserError("@SYS:NotFound");
  const att = await data.find("gab.eventAttendee", { eventId }, { take: 5000 });
  const all = participants(att);
  const expenses = await data.find("gab.eventExpense", { eventId }, { take: 5000 });
  const shares = expenses.length ? await data.find("gab.eventExpenseShare", { expenseId: { in: expenses.map((e) => String(e.id)) } }, { take: 50_000 }) : [];
  const forOf = new Map<string, string[]>();
  for (const s of shares) forOf.set(String(s.expenseId), [...(forOf.get(String(s.expenseId)) ?? []), String(s.attendeeId)]);
  const byId = new Map(att.map((a) => [String(a.id), a]));
  const paid = new Map<string, bigint>();
  const share = new Map<string, bigint>();
  const add = (m: Map<string, bigint>, k: string, v: bigint) => m.set(k, (m.get(k) ?? BigInt(0)) + v);
  const unassigned: string[] = [];
  let total = BigInt(0);
  for (const e of expenses) {
    const cents = toCents(e.amount ?? 0);
    total += cents;
    if (e.payerId) add(paid, String(e.payerId), cents);
    const who = (e.forAll ? all.map((a) => String(a.id)) : (forOf.get(String(e.id)) ?? [])).filter((id) => byId.has(id));
    if (!who.length) {
      unassigned.push(String(e.description ?? e.id));
      continue;
    }
    const w = who.map((id) => (ev.splitMode === "days" ? attendeeDays(byId.get(id)!, ev) : 1));
    const sum = w.reduce((a, b) => a + b, 0);
    let rest = cents;
    const parts = who.map((id, i) => {
      const p = (cents * BigInt(w[i])) / BigInt(sum);
      rest -= p;
      return p;
    });
    parts[0] += rest;
    who.forEach((id, i) => add(share, id, parts[i]));
  }
  const rows: SettleRow[] = [];
  for (const a of att) {
    const id = String(a.id);
    const p = paid.get(id) ?? BigInt(0);
    const s = share.get(id) ?? BigInt(0);
    const row = { attendeeId: id, paid: fromCents(p), share: fromCents(s), balance: fromCents(p - s) };
    rows.push(row);
    const same = (v: unknown, c: bigint) => v !== null && v !== undefined && toCents(v) === c;
    if (!same(a.expPaid, p) || !same(a.expShare, s) || !same(a.expBalance, p - s))
      await data.update("gab.eventAttendee", id, { expPaid: row.paid, expShare: row.share, expBalance: row.balance });
  }
  return { rows, total: fromCents(total), unassigned };
}

/**
 * Pohledávky: každému účastníkovi s podílem vydaná faktura (koncept) na jeho odběratele — jeden řádek „podíl na
 * výdajích akce“ s dimenzemi akce. Už vystavená (odkaz na účastníkovi) se nezakládá znovu. Bez odběratele = přeskočen.
 */
export async function eventClaims(data: DataApi, eventId: string, t: (r: string, p?: Record<string, string>) => string): Promise<{ created: number; skipped: string[] }> {
  const ev = await data.get("gab.event", eventId);
  if (!ev) throw new UserError("@SYS:NotFound");
  await settleEvent(data, eventId);
  const dims = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`dim${n}`, ev[`dim${n}`] ?? null]).filter(([, v]) => v));
  const out = { created: 0, skipped: [] as string[] };
  const todo = (await data.find("gab.eventAttendee", { eventId }, { take: 5000 })).filter((a) => !a.claimInvoiceId && toCents(a.expShare ?? 0) > BigInt(0));
  const subj = [...new Set(todo.map((a) => String(a.subjectId ?? "")).filter(Boolean))];
  const custOf = new Map((subj.length ? await data.find("ar.customer", { subjectId: { in: subj } }, { take: subj.length }) : []).map((c) => [String(c.subjectId), c]));
  for (const a of todo) {
    const cust = custOf.get(String(a.subjectId ?? ""));
    if (!cust) {
      out.skipped.push(String(a.name ?? a.email ?? a.id));
      continue;
    }
    const inv = await data.create("ar.invoice", { customerId: cust.id, description: String(ev.title).slice(0, 255) });
    await data.create("ar.invoiceLine", { invoiceId: inv.id, description: t("@GAB:ClaimLine", { title: String(ev.title) }).slice(0, 255), qty: 1, unitPrice: a.expShare, ...dims });
    await data.update("gab.eventAttendee", String(a.id), { claimInvoiceId: inv.id });
    out.created++;
  }
  return out;
}
