/**
 * Výdaje akce a jejich rozúčtování (jako Settle Up): účastník zaplatí výdaj za všechny nebo za vybrané účastníky
 * (zadá ho v Portálu se skenem, nebo ho zapíše pořadatel), Rozúčtovat spočte každému, kolik zaplatil, jaký je jeho
 * podíl a rozdíl. Dělení výdaje podle parametru akce: rovným dílem, nebo podle dnů účasti (příjezd–odjezd).
 * Pohledávky = vydaná faktura každému účastníkovi na jeho podíl (s dimenzemi akce); co sám zaplatil, je jeho doklad
 * k proplacení (přijatá faktura na jeho dodavatele) — obojí se pak vyrovná.
 */
import { Edts, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type RecordData } from "@/core/module";
import { defineObject } from "@/core/object";
import { saveSettlement } from "@/modules/gl/settlement";
import { accountingCurrencyId, currencyRounding } from "@/modules/gl/posting";
import { ensurePartner, representativesOf } from "./attendees";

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

/** Dělení jednoho výdaje: rovným dílem, podle dnů účasti, jen přítomní v den výdaje; nový výdaj převezme dělení akce. */
export const ExpenseSplit = defineEnum({
  id: "GabExpenseSplit",
  label: "@GAB:ExpenseSplit",
  values: [
    { value: "equal", label: "@GAB:SplitEqual" },
    { value: "days", label: "@GAB:SplitDays" },
    { value: "date", label: "@GAB:ExpSplitDate" },
  ],
});

/**
 * Typ vyúčtování akce: Faktura = pohledávka (vydaná faktura) každému na podíl, výdaje přes přijaté faktury, zápočet;
 * Deník = soukromé osoby bez faktur — jeden deník akce s čistým rozdílem účastníka proti vnitřnímu zúčtování (395).
 */
export const SettleType = defineEnum({
  id: "GabSettleType",
  label: "@GAB:SettleType",
  values: [
    { value: "invoice", label: "@GAB:SettleTypeInvoice" },
    { value: "journal", label: "@GAB:SettleTypeJournal" },
  ],
});

/**
 * Jak se vyúčtování platí (Deník): přes účet organizace (doplatky na její účet, vrácení z něj), nebo vzájemně —
 * kdo doplácí, posílá přímo tomu, komu se vrací (nejmenší počet převodů, QR na jeho účet, potvrzení na stránce pozvánky).
 */
export const SettlePayment = defineEnum({
  id: "GabSettlePayment",
  label: "@GAB:SettlePayment",
  values: [
    { value: "org", label: "@GAB:SettlePaymentOrg" },
    { value: "mutual", label: "@GAB:SettlePaymentMutual" },
  ],
});

/**
 * Výpočet jízdného akce: podle zákona (sazba základní náhrady z vyhlášky + palivo) nebo mezi přáteli (skutečné
 * palivo + malý příspěvek na opotřebení auta za km). Sazby jsou na akci, ne v kódu.
 */
export const TravelMode = defineEnum({
  id: "GabTravelMode",
  label: "@GAB:TravelMode",
  values: [
    { value: "law", label: "@GAB:TravelModeLaw" },
    { value: "friends", label: "@GAB:TravelModeFriends" },
  ],
});

/** Sazba za km podle výpočtu jízdného akce (zákon = základní náhrada, mezi přáteli = opotřebení). */
export const kmRate = (ev: RecordData): number => Number((ev.travelMode === "friends" ? ev.wearRate : ev.carRate) ?? 0) || 0;

/** Druh výdaje akce: výdaj s dokladem, nebo jízda vlastním autem (cestovní náhrada, `travel.ts`). */
export const ExpenseKind = defineEnum({
  id: "GabExpenseKind",
  label: "@GAB:ExpenseKind",
  values: [
    { value: "expense", label: "@GAB:ExpKindExpense" },
    { value: "car", label: "@GAB:ExpKindCar" },
  ],
});

/**
 * Dělení položky účtenky (Rozdělit podle položek): za všechny (zůstane ve výdaji), jen plátce (osobní nákup), vybraní
 * (nový výdaj, Za koho se doplní), záloha na obal (platí a zpět dostane plátce — mezi ostatní se nedělí).
 */
export const ItemSplit = defineEnum({
  id: "GabItemSplit",
  label: "@GAB:ItemSplit",
  values: [
    { value: "all", label: "@GAB:ItemSplitAll" },
    { value: "payer", label: "@GAB:ItemSplitPayer" },
    { value: "selected", label: "@GAB:ItemSplitSelected" },
    { value: "deposit", label: "@GAB:ItemSplitDeposit" },
    /** z nákupního seznamu: osobní žádanka — platí jen ten, kdo ji zadal */
    { value: "requester", label: "@GAB:ItemSplitRequester" },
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
    payerId: { edt: refEdt("gab.eventAttendee", "@GAB:ExpensePayer"), help: "@GAB:ExpensePayerHelp", lookupFilter: { eventId: "eventId" } },
    date: { edt: Edts.TransDate, mandatory: true },
    description: { edt: Edts.Description, mandatory: true },
    kind: { edt: enumEdt(ExpenseKind), mandatory: true, default: "expense" },
    /** jízda autem: ujeté km a spotřeba auta (l/100 km); částku spočte obsluha ze sazeb akce */
    km: { edt: Edts.Qty, label: "@GAB:ExpenseKm", visibleWhen: { field: "kind", in: ["car"] } },
    consumption: { edt: Edts.Qty, label: "@GAB:ExpenseConsumption", help: "@GAB:ExpenseConsumptionHelp", visibleWhen: { field: "kind", in: ["car"] } },
    /** skutečná cena paliva z účtenky (Kč/l); prázdná = cena z akce */
    fuelPrice: { edt: Edts.Price, label: "@GAB:EventFuelPrice", help: "@GAB:ExpenseFuelPriceHelp", visibleWhen: { field: "kind", in: ["car"] } },
    /** povinná u výdaje (kontrola v obsluze), u jízdy ji spočte obsluha */
    amount: { edt: Edts.Amount, help: "@GAB:ExpenseAmountHelp" },
    /** výdaj v cizí měně: částka v měně, `amount` = přepočet kurzem ČNB ke dni výdaje (obsluha) */
    currencyId: { edt: refEdt("sys.currency", "@SYS:Currency"), help: "@GAB:ExpenseCurrencyHelp", visibleWhen: { field: "kind", in: ["expense", "car"] } },
    amountCur: { edt: Edts.AmountCur, visibleWhen: { field: "kind", in: ["expense"] } },
    /** za všechny účastníky (výchozí), jinak jen za vybrané (řádky Za koho) */
    forAll: { edt: Edts.NoYes, label: "@GAB:ExpenseForAll", default: true, help: "@GAB:ExpenseForAllHelp" },
    /** jízdenky, vstupné: dělí se rovným dílem bez koeficientů účastníků (jídlo, pití, palivo podle koeficientů) */
    equalShare: { edt: Edts.NoYes, label: "@GAB:ExpenseEqualShare", help: "@GAB:ExpenseEqualShareHelp" },
    /** jídlo podle dnů nebo dne nákupu, jízdenka rovným dílem */
    splitMode: { edt: enumEdt(ExpenseSplit), help: "@GAB:ExpenseSplitHelp" },
    /** sken z Portálu → doklad ke zpracování (přijatá faktura účastníka) */
    documentId: { edt: refEdt("int.document", "@GAB:ExpenseDocument"), readOnly: true, optionalRef: true, module: "int" },
    /** jízda autem: koncept přijaté faktury řidiči k proplacení */
    apInvoiceId: { edt: refEdt("ap.invoice", "@GAB:ExpenseApInvoice"), readOnly: true, optionalRef: true, module: "ap" },
    /** oddělený výdaj (Rozdělit podle položek): z kterého výdaje vznikl; jeho částka se od původního odečetla */
    parentId: { edt: refEdt("gab.eventExpense", "@GAB:ExpenseParent"), readOnly: true },
  },
  titleField: "description",
  list: ["date", "kind", "description", "payerId", "km", "amount", "forAll", "splitMode", "documentId", "apInvoiceId"],
  form: [{ label: "@GAB:Expense", fields: ["eventId", "kind", "date", "description", "km", "consumption", "fuelPrice", "amountCur", "currencyId", "amount", "payerId", "forAll", "splitMode", "equalShare", "documentId", "apInvoiceId", "parentId"] }],
  lines: [
    { object: "gab.eventExpenseShare", field: "expenseId", label: "@GAB:ExpenseFor", inline: true, columns: ["attendeeId"], pick: { field: "attendeeId", scope: { eventId: "eventId" }, only: (o) => participants(o), visibleWhen: { field: "forAll", in: [false] } } },
    { object: "gab.eventExpenseItem", field: "expenseId", label: "@GAB:ExpenseItems", inline: true, columns: ["description", "amount", "split", "attendeeId"], inherit: { eventId: "eventId" } },
  ],
  actions: [
    { id: "loadItems", label: "@GAB:LoadReceiptItems", icon: "scan", when: { field: "kind", in: ["expense"] } },
    { id: "splitItems", label: "@GAB:SplitByItems", icon: "calc", when: { field: "kind", in: ["expense"] } },
  ],
  defaultSort: { field: "date", dir: "desc" },
});

/** Položka účtenky výdaje (z vytěženého dokladu nebo zapsaná ručně) s dělením mezi účastníky. */
export const eventExpenseItem = defineObject({
  id: "gab.eventExpenseItem",
  table: "gab_event_expense_item",
  label: "@GAB:ExpenseItem",
  labelPlural: "@GAB:ExpenseItems",
  scope: "company",
  fields: {
    expenseId: { edt: refEdt("gab.eventExpense", "@GAB:Expense"), mandatory: true },
    description: { edt: Edts.Description, mandatory: true },
    /** cena s DPH (kolik se za položku zaplatilo) */
    amount: { edt: Edts.Amount, mandatory: true },
    split: { edt: enumEdt(ItemSplit), mandatory: true, default: "all" },
    /**
     * za koho: Jen žadatel (z žádanky nákupního seznamu, jde i ručně); Jen plátce / Záloha na obal: prázdné = plátce
     * účtenky, jinak vybraný účastník (zálohy na pivo jen za toho, kdo ho pil)
     */
    attendeeId: { edt: refEdt("gab.eventAttendee", "@GAB:ItemFor"), help: "@GAB:ItemForHelp", lookupFilter: { eventId: "eventId" }, visibleWhen: { field: "split", in: ["requester", "payer", "deposit"] } },
    requestId: { edt: refEdt("gab.eventRequest", "@GAB:Request"), readOnly: true },
    /** akce výdaje (doplní se z výdaje) — výběr Za koho jen z jejích účastníků */
    eventId: { edt: refEdt("gab.event", "@GAB:Event"), readOnly: true },
  },
  titleField: "description",
  list: ["expenseId", "description", "amount", "split", "attendeeId", "requestId"],
  form: [{ label: "@GAB:ExpenseItem", fields: ["expenseId", "description", "amount", "split", "attendeeId", "requestId"] }],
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

/**
 * Vzájemné platby vyúčtování (akce s placením Vzájemně): kdo komu kolik pošle — nejmenší počet převodů z rozdílů
 * účastníků. Potvrzený převod (stránka pozvánky nebo organizátor) se zapíše do deníku plateb akce jako zápočet
 * pohledávky plátce se závazkem příjemce.
 */
export const eventTransfer = defineObject({
  id: "gab.eventTransfer",
  table: "gab_event_transfer",
  label: "@GAB:Transfer",
  labelPlural: "@GAB:Transfers",
  scope: "company",
  systemOnly: true,
  fields: {
    eventId: { edt: refEdt("gab.event", "@GAB:Event"), mandatory: true },
    fromId: { edt: refEdt("gab.eventAttendee", "@GAB:TransferFrom"), mandatory: true },
    toId: { edt: refEdt("gab.eventAttendee", "@GAB:TransferTo"), mandatory: true },
    amount: { edt: Edts.Amount, mandatory: true },
    paidAt: { edt: Edts.DateTime, label: "@GAB:TransferPaidAt", readOnly: true },
    /** kdo platbu potvrdil: plátce, příjemce, organizátor (jméno uživatele) */
    confirmedBy: { edt: Edts.Description, label: "@GAB:TransferConfirmedBy", readOnly: true },
    journalId: { edt: refEdt("gl.journal", "@GL:Journal"), readOnly: true, optionalRef: true, module: "gl" },
  },
  titleField: "amount",
  list: ["eventId", "fromId", "toId", "amount", "paidAt", "confirmedBy", "journalId"],
  form: [{ label: "@GAB:Transfer", fields: ["eventId", "fromId", "toId", "amount", "paidAt", "confirmedBy", "journalId"] }],
  actions: [{ id: "confirmPaid", label: "@GAB:TransferConfirm", icon: "approve", bulk: true, when: { field: "paidAt", in: [null] } }],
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

/** Byl účastník na akci v daný den (příjezd–odjezd, chybějící = začátek / konec akce)? */
export function presentOn(a: RecordData, ev: RecordData, date: string): boolean {
  const from = day(a.arriveDate) || day(ev.start);
  const to = day(a.leaveDate) || day(ev.end) || day(ev.start);
  return !date || (from <= date && date <= to);
}

export interface SettleRow {
  attendeeId: string;
  paid: string;
  share: string;
  balance: string;
}

/**
 * Účtenka zpracovaná na přijatou fakturu: proplácí se částka faktury, ne ta, kterou účastník napsal ručně (překlep,
 * zaokrouhlení). Rozdělí se tedy částka faktury — výdaj ji převezme (jen faktura v účetní měně; bez modulů nic).
 */
async function syncInvoiceAmounts(data: DataApi, expenses: RecordData[], ev: RecordData): Promise<void> {
  // oddělené části (Rozdělit podle položek) se neslaďují — původní výdaj dostane fakturu bez nich
  const docIds = expenses.filter((e) => e.documentId && !e.parentId && (e.kind ?? "expense") === "expense").map((e) => String(e.documentId));
  const parts = new Map<string, bigint>();
  for (const e of expenses) if (e.parentId) parts.set(String(e.parentId), (parts.get(String(e.parentId)) ?? BigInt(0)) + toCents(e.amount ?? 0));
  if (!docIds.length) return;
  let docs: RecordData[];
  let invs: RecordData[];
  try {
    docs = (await data.find("int.document", { id: { in: docIds } }, { take: docIds.length })).filter((d) => d.resultObject === "ap.invoice" && d.resultId);
    invs = docs.length ? await data.find("ap.invoice", { id: { in: docs.map((d) => String(d.resultId)) } }, { take: docs.length }) : [];
  } catch {
    return; // Integrace / Dodavatelé ve firmě nejsou
  }
  const base = await accountingCurrencyId(data, ev.companyId ? String(ev.companyId) : null);
  for (const e of expenses) {
    if (e.parentId) continue;
    const doc = docs.find((d) => String(d.id) === String(e.documentId));
    const inv = doc ? invs.find((i) => String(i.id) === String(doc.resultId)) : null;
    // výdaj ↔ faktura (z faktury tlačítko Výdaje akce → Za koho)
    if (inv && String(e.apInvoiceId ?? "") !== String(inv.id)) {
      await data.update("gab.eventExpense", String(e.id), { apInvoiceId: inv.id });
      e.apInvoiceId = inv.id;
    }
    if (!inv ||(inv.currencyId && String(inv.currencyId) !== base) || inv.amountGross === null || inv.amountGross === undefined) continue;
    const want = toCents(inv.amountGross) - (parts.get(String(e.id)) ?? BigInt(0));
    if (want === toCents(e.amount ?? 0)) continue;
    await data.update("gab.eventExpense", String(e.id), { amount: fromCents(want), currencyId: null, amountCur: null });
    e.amount = fromCents(want);
  }
}

/**
 * Podíly na jednotlivých výdajích: výdaj → účastník → částka v haléřích. Jeden zdroj pravdy pro Rozúčtovat
 * i pro vyúčtování účastníka (ať v přehledu vidí jen výdaje, které se ho týkají, a svůj podíl na nich).
 * `unassigned` = výdaje, které nemají komu patřit (nikdo z účastníků).
 */
export async function expenseSplits(
  data: DataApi,
  ev: RecordData,
  att: RecordData[],
  expenses: RecordData[],
): Promise<{ parts: Map<string, Map<string, bigint>>; unassigned: string[] }> {
  const all = participants(att);
  const shares = expenses.length ? await data.find("gab.eventExpenseShare", { expenseId: { in: expenses.map((e) => String(e.id)) } }, { take: 50_000 }) : [];
  const forOf = new Map<string, string[]>();
  for (const s of shares) forOf.set(String(s.expenseId), [...(forOf.get(String(s.expenseId)) ?? []), String(s.attendeeId)]);
  const byId = new Map(att.map((a) => [String(a.id), a]));
  const parts = new Map<string, Map<string, bigint>>();
  const unassigned: string[] = [];
  for (const e of expenses) {
    const cents = toCents(e.amount ?? 0);
    const who = (e.forAll ? all.map((a) => String(a.id)) : (forOf.get(String(e.id)) ?? [])).filter((id) => byId.has(id));
    if (!who.length) {
      unassigned.push(String(e.description ?? e.id));
      continue;
    }
    // dělení výdaje: vlastní, jinak podle akce; „v den výdaje“ = jen ti, kdo byli na akci v datum výdaje
    const mode = e.splitMode && e.splitMode !== "event" ? String(e.splitMode) : String(ev.splitMode ?? "equal");
    if (mode === "date") {
      const here = who.filter((id) => presentOn(byId.get(id)!, ev, day(e.date)));
      if (here.length) who.splice(0, who.length, ...here);
    }
    // koeficient nákladů účastníka (setiny; student 0,75 = 75), u „Všichni stejně“ (jízdenky, vstupné) ne
    const k = (id: string) => (e.equalShare ? 100 : Math.max(0, Math.round((Number(byId.get(id)!.costWeight ?? 1) || 0) * 100)));
    let w = who.map((id) => (mode === "days" ? attendeeDays(byId.get(id)!, ev) : 1) * k(id));
    if (!w.some((x) => x > 0)) w = who.map(() => 1);
    const sum = w.reduce((a, b) => a + b, 0);
    let rest = cents;
    const split = who.map((id, i) => {
      const p = (cents * BigInt(w[i])) / BigInt(sum);
      rest -= p;
      return p;
    });
    split[0] += rest;
    parts.set(String(e.id), new Map(who.map((id, i) => [id, split[i]])));
  }
  return { parts, unassigned };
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
  const expenses = await data.find("gab.eventExpense", { eventId }, { take: 5000 });
  await syncInvoiceAmounts(data, expenses, ev);
  const split = await expenseSplits(data, ev, att, expenses);
  const paid = new Map<string, bigint>();
  const share = new Map<string, bigint>();
  const add = (m: Map<string, bigint>, k: string, v: bigint) => m.set(k, (m.get(k) ?? BigInt(0)) + v);
  const unassigned = split.unassigned;
  let total = BigInt(0);
  for (const e of expenses) {
    total += toCents(e.amount ?? 0);
    if (e.payerId) add(paid, String(e.payerId), toCents(e.amount ?? 0));
    for (const [id, part] of split.parts.get(String(e.id)) ?? []) add(share, id, part);
  }
  // podíly na jednotku zaokrouhlení faktur účetní měny (CZK = celé koruny), aby pohledávky přesně pokryly výdaje:
  // každému dolů na jednotku, zbylé jednotky těm s největším odříznutým zbytkem (součet podílů = součet výdajů)
  const unit = (await currencyRounding(data, await accountingCurrencyId(data, ev.companyId ? String(ev.companyId) : null))).invoiceUnit;
  const step = BigInt(Math.round(Number(unit) * 100));
  if (step > BigInt(1)) {
    const raw = [...share.entries()];
    const floor = raw.map(([id, v]) => [id, v - (v % step)] as const);
    let left = raw.reduce((s, [, v]) => s + v, BigInt(0)) - floor.reduce((s, [, v]) => s + v, BigInt(0));
    const order = raw.map(([id, v], i) => ({ id, i, r: v % step })).sort((x, y) => (y.r > x.r ? 1 : y.r < x.r ? -1 : x.i - y.i));
    const out = new Map(floor);
    for (const o of order) {
      if (left <= BigInt(0)) break;
      const add = left >= step ? step : left;
      out.set(o.id, out.get(o.id)! + add);
      left -= add;
    }
    for (const [id, v] of out) share.set(id, v);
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
 * výdajích akce“ s dimenzemi akce. Už vystavená (odkaz na účastníkovi) se nezakládá znovu. Chybějící kartu
 * odběratele (i u zastupující kontaktní osoby) založí; přeskočen zůstane jen účastník bez vazby na adresář.
 */
export async function eventClaims(data: DataApi, eventId: string, t: (r: string, p?: Record<string, string>) => string): Promise<{ created: number; skipped: string[] }> {
  const ev = await data.get("gab.event", eventId);
  if (!ev) throw new UserError("@SYS:NotFound");
  await settleEvent(data, eventId);
  const dims = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`dim${n}`, ev[`dim${n}`] ?? null]).filter(([, v]) => v));
  const out = { created: 0, skipped: [] as string[] };
  const todo = (await data.find("gab.eventAttendee", { eventId }, { take: 5000 })).filter((a) => !a.claimInvoiceId && toCents(a.expShare ?? 0) > BigInt(0));
  // kdo za koho platí: kontaktní osoba (rodič) dostane jednu fakturu za všechny, koho zastupuje
  const rep = await representativesOf(data, todo);
  const byPayer = new Map<string, RecordData[]>();
  for (const a of todo) {
    const payer = rep.get(String(a.id))?.subjectId;
    if (!payer) {
      out.skipped.push(String(a.name ?? a.email ?? a.id));
      continue;
    }
    byPayer.set(payer, [...(byPayer.get(payer) ?? []), a]);
  }
  const subj = [...byPayer.keys()];
  const custOf = new Map((subj.length ? await data.find("ar.customer", { subjectId: { in: subj } }, { take: subj.length }) : []).map((c) => [String(c.subjectId), c]));
  for (const [payer, group] of byPayer) {
    // plátce bez karty odběratele (typicky zastupující rodič) — kartu založíme, fakturovat jinak nejde
    let cust = custOf.get(payer);
    if (!cust) {
      try {
        cust = (await ensurePartner(data, payer, "ar.customer")).partner;
      } catch {
        // např. firma nemá skupinu odběratelů — jméno toho, komu se fakturuje, ať je vidět, koho doplnit
        out.skipped.push(rep.get(String(group[0].id))?.name || String(group[0].name ?? group[0].id));
        continue;
      }
    }
    const inv = await data.create("ar.invoice", { customerId: cust.id, description: String(ev.title).slice(0, 255) });
    for (const a of group) {
      // zastoupený účastník má na faktuře vlastní řádek, ať rodič pozná, za koho platí
      const line = rep.get(String(a.id))?.byContact
        ? t("@GAB:ClaimLineFor", { title: String(ev.title), name: String(a.name ?? a.email ?? "") })
        : t("@GAB:ClaimLine", { title: String(ev.title) });
      await data.create("ar.invoiceLine", { invoiceId: inv.id, description: line.slice(0, 255), qty: 1, unitPrice: a.expShare, ...dims });
      await data.update("gab.eventAttendee", String(a.id), { claimInvoiceId: inv.id });
      out.created++;
    }
  }
  return out;
}

/**
 * Zápočet jako Settle Up: každému účastníkovi deník, který vyrovná jeho pohledávku (podíl) proti jeho výdajům
 * k proplacení (přijaté faktury z dokladů akce), do výše menšího z nich. Řádek odběratele (Dal) s vyrovnáním
 * pohledávky + řádek dodavatele (Má dáti) s vyrovnáním výdajů; po zaúčtování zbyde v saldu jen rozdíl —
 * pohledávka (doplatí) nebo závazek (dostane zpět). Jen zaúčtované doklady (otevřené položky salda).
 * Deník zůstane k ověření a zaúčtování; dokud není zaúčtovaný, nový se nezakládá.
 */
export async function eventOffsetJournal(
  data: DataApi,
  eventId: string,
  t: (r: string, p?: Record<string, string>) => string,
): Promise<{ journalId: string | null; lines: number; missing: string[] }> {
  const ev = await data.get("gab.event", eventId);
  if (!ev) throw new UserError("@SYS:NotFound");
  if (ev.offsetJournalId) {
    const j = await data.get("gl.journal", String(ev.offsetJournalId));
    if (j && j.status !== "posted") throw new UserError("@GAB:OffsetPending", { journal: String(j.journalNum ?? "") });
  }
  await settleEvent(data, eventId);
  const att = await data.find("gab.eventAttendee", { eventId }, { take: 5000 });
  const subj = [...new Set(att.map((a) => String(a.subjectId ?? "")).filter(Boolean))];
  const [custs, vends] = subj.length
    ? await Promise.all([data.find("ar.customer", { subjectId: { in: subj } }, { take: subj.length }), data.find("ap.vendor", { subjectId: { in: subj } }, { take: subj.length })])
    : [[], []];
  // pohledávky (vydané faktury na podíl) a výdaje (přijaté faktury z dokladů akce): otevřené položky salda
  const claimIds = att.map((a) => String(a.claimInvoiceId ?? "")).filter(Boolean);
  const docs = await data.find("int.document", { eventId, resultObject: "ap.invoice" }, { take: 5000 });
  // + faktury řidičům za jízdy autem (cestovní náhrady)
  const rides = await data.find("gab.eventExpense", { eventId, kind: "car" }, { take: 5000 });
  const expIds = [...docs.map((d) => String(d.resultId ?? "")), ...rides.map((r) => String(r.apInvoiceId ?? ""))].filter(Boolean);
  // zbývá uhradit bez znaménka (položka faktury dodavatele může být vedená záporně)
  const rest = (r: RecordData) => {
    const v = toCents(String(r.amountCur ?? r.amount ?? 0)) - toCents(String(r.paidAmount ?? 0));
    return v < BigInt(0) ? -v : v;
  };
  const open = (r: RecordData) => !r.closed && (r.kind ?? "invoice") === "invoice" && rest(r) > BigInt(0);
  const arTrans = (claimIds.length ? await data.find("ar.trans", { invoiceId: { in: claimIds } }, { take: 5000 }) : []).filter(open);
  const apTrans = (expIds.length ? await data.find("ap.trans", { invoiceId: { in: expIds } }, { take: 5000 }) : []).filter(open);
  const missing: string[] = [];
  let journal: RecordData | null = null;
  let lines = 0;
  const today = new Date().toISOString().slice(0, 10);
  for (const a of att) {
    const name = String(a.name || a.email || a.id);
    const cust = custs.find((c) => String(c.subjectId) === String(a.subjectId ?? ""));
    const vend = vends.find((v) => String(v.subjectId) === String(a.subjectId ?? ""));
    const claim = cust ? arTrans.filter((x) => String(x.customerId) === String(cust.id)) : [];
    const exps = vend ? apTrans.filter((x) => String(x.vendorId) === String(vend.id)) : [];
    const c = claim.reduce((s, x) => s + rest(x), BigInt(0));
    const e = exps.reduce((s, x) => s + rest(x), BigInt(0));
    if (toCents(a.expShare ?? 0) > BigInt(0) && toCents(a.expPaid ?? 0) > BigInt(0) && (!c || !e)) missing.push(name);
    const amount = c < e ? c : e;
    if (amount <= BigInt(0) || !cust || !vend) continue;
    if (!journal) {
      const [jn] = await data.find("gl.journalName", { journalType: "daily" }, { take: 1 });
      journal = await data.create("gl.journal", { journalNameId: jn?.id ?? null, date: today, description: t("@GAB:OffsetText", { title: String(ev.title) }).slice(0, 255) });
      await data.update("gab.event", eventId, { offsetJournalId: journal.id });
    }
    const text = t("@GAB:OffsetLine", { title: String(ev.title), name }).slice(0, 255);
    // rozdělení částky na položky (nejstarší první)
    const pick = (list: RecordData[]) => {
      let left = amount;
      const out: { kind: "customer" | "vendor"; transId: string; amount: string }[] = [];
      for (const x of [...list].sort((p, q) => String(p.date).localeCompare(String(q.date)))) {
        if (left <= BigInt(0)) break;
        const take = rest(x) < left ? rest(x) : left;
        out.push({ kind: x.customerId ? "customer" : "vendor", transId: String(x.id), amount: fromCents(take) });
        left -= take;
      }
      return out;
    };
    const lc = await data.create("gl.journalLine", { journalId: journal.id, date: today, accountType: "customer", customerId: cust.id, text, credit: fromCents(amount), debit: null });
    await saveSettlement(data, lc, pick(claim));
    const lv = await data.create("gl.journalLine", { journalId: journal.id, date: today, accountType: "vendor", vendorId: vend.id, text, debit: fromCents(amount), credit: null });
    await saveSettlement(data, lv, pick(exps));
    lines++;
  }
  return { journalId: journal ? String(journal.id) : null, lines, missing };
}
