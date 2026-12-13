/**
 * Vzájemné platby vyúčtování akce (Deník, placení Vzájemně): místo plateb přes účet organizace pošle každý, kdo
 * doplácí, peníze přímo tomu, komu se vrací. Převody (`gab.eventTransfer`) navrhne Vyúčtovat deníkem — nejmenší počet
 * převodů z rozdílů účastníků; potvrzené zůstanou, zbytek se rozpočítá znovu. Potvrzení (stránka pozvánky, organizátor)
 * zapíše do deníku plateb akce zápočet: závazek příjemce (379) proti pohledávce plátce (378) přes vnitřní zúčtování (395).
 */
import { czIban } from "@/core/print";
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";
import { settleAccounts } from "./parameters";

type T = (r: string, p?: Record<string, string>) => string;
const zero = BigInt(0);

/** Převody z rozdílů (+ dostane, − doplácí): největší dlužník platí největšímu věřiteli, dokud se nevyrovnají. */
export function minTransfers(bal: { id: string; cents: bigint }[]): { from: string; to: string; cents: bigint }[] {
  const debt = bal.filter((b) => b.cents < zero).map((b) => ({ id: b.id, left: -b.cents }));
  const cred = bal.filter((b) => b.cents > zero).map((b) => ({ id: b.id, left: b.cents }));
  const byLeft = (a: { left: bigint }, b: { left: bigint }) => (b.left > a.left ? 1 : b.left < a.left ? -1 : 0);
  const out: { from: string; to: string; cents: bigint }[] = [];
  for (;;) {
    debt.sort(byLeft);
    cred.sort(byLeft);
    const d = debt.find((x) => x.left > zero);
    const c = cred.find((x) => x.left > zero);
    if (!d || !c) return out;
    const x = d.left < c.left ? d.left : c.left;
    out.push({ from: d.id, to: c.id, cents: x });
    d.left -= x;
    c.left -= x;
  }
}

/** Navrhnout převody akce: nepotvrzené se smažou, potvrzené se odečtou od rozdílů a zbytek se rozdělí znovu. */
export async function planTransfers(data: DataApi, eventId: string, att: RecordData[]): Promise<number> {
  const all = await data.find("gab.eventTransfer", { eventId }, { take: 5000 });
  const bal = new Map(att.map((a) => [String(a.id), toCents(a.expBalance ?? 0)]));
  for (const x of all) {
    if (!x.paidAt) {
      await data.remove("gab.eventTransfer", String(x.id));
      continue;
    }
    const c = toCents(x.amount ?? 0);
    bal.set(String(x.fromId), (bal.get(String(x.fromId)) ?? zero) + c);
    bal.set(String(x.toId), (bal.get(String(x.toId)) ?? zero) - c);
  }
  const plan = minTransfers([...bal].map(([id, cents]) => ({ id, cents })));
  for (const p of plan) await data.create("gab.eventTransfer", { eventId, fromId: p.from, toId: p.to, amount: fromCents(p.cents) });
  return plan.length;
}

/** Účet účastníka pro vrácení (QR plátce): výchozí, jinak naposledy zadaný nezablokovaný účet jeho subjektu. */
export async function subjectAccounts(data: DataApi, subjectIds: string[]): Promise<Map<string, { iban: string; label: string }>> {
  const out = new Map<string, { iban: string; label: string }>();
  if (!subjectIds.length) return out;
  const rows = (await data.find("gab.bankAccount", { subjectId: { in: subjectIds }, blocked: false }, { take: 1000 })).sort(
    (a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")),
  );
  for (const r of rows) {
    const sid = String(r.subjectId);
    if (out.has(sid)) continue;
    const iban = String(r.iban || czIban(String(r.accountNum ?? "")) || "").replace(/\s/g, "");
    if (iban) out.set(sid, { iban, label: String(r.accountNum || iban) });
  }
  return out;
}

/** Číslo účtu zadané účastníkem (stránka pozvánky) → výchozí účet jeho subjektu (subjekt se případně založí). */
export async function saveAttendeeAccount(data: DataApi, a: RecordData, input: string): Promise<string | null> {
  const v = input.replace(/\s/g, "").toUpperCase();
  const iban = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v) ? v : null;
  const num = !iban && /^(\d{1,6}-)?\d{2,10}\/\d{4}$/.test(v) ? v : null;
  if (!iban && !num) return "Zadejte číslo účtu ve tvaru 123456789/0100 nebo IBAN.";
  let subjectId = a.subjectId ? String(a.subjectId) : null;
  if (!subjectId) {
    const email = String(a.email ?? "").trim().toLowerCase();
    const hits = email ? await data.find("gab.subject", { email }, { take: 2 }) : [];
    subjectId = hits.length === 1 ? String(hits[0].id) : String((await data.create("gab.subject", { name: String(a.name || email || "?").slice(0, 120), type: "person", ...(email ? { email } : {}) })).id);
    await data.update("gab.eventAttendee", String(a.id), { subjectId });
  }
  const mine = await data.find("gab.bankAccount", { subjectId }, { take: 100 });
  const same = mine.find((x) => (iban ? String(x.iban ?? "") === iban : String(x.accountNum ?? "") === num));
  for (const x of mine) if (x.isDefault && x.id !== same?.id) await data.update("gab.bankAccount", String(x.id), { isDefault: false });
  if (same) await data.update("gab.bankAccount", String(same.id), { isDefault: true, blocked: false });
  else await data.create("gab.bankAccount", { subjectId, ...(iban ? { iban } : { accountNum: num }), isDefault: true });
  return null;
}

/**
 * Potvrdit převod (zaplaceno): čas a kdo potvrdil; s účetnictvím zápočet do rozpracovaného deníku plateb akce —
 * příjemce (dodavatel, 379) MD, plátce (odběratel, 378) D, oba proti vnitřnímu zúčtování, VS účastníků.
 */
export async function confirmTransfer(data: DataApi, id: string, by: string, t: T, modules?: ReadonlySet<string>): Promise<RecordData> {
  const x = await data.get("gab.eventTransfer", id);
  if (!x) throw new UserError("@SYS:NotFound");
  if (x.paidAt) return x;
  const done = await data.update("gab.eventTransfer", id, { paidAt: new Date().toISOString(), confirmedBy: by.slice(0, 255) });
  if (modules && !["gl", "ar", "ap"].every((m) => modules.has(m))) return done;
  const ev = await data.get("gab.event", String(x.eventId));
  const [from, to] = await Promise.all([data.get("gab.eventAttendee", String(x.fromId)), data.get("gab.eventAttendee", String(x.toId))]);
  if (!ev || !from?.subjectId || !to?.subjectId) return done;
  const [cust] = await data.find("ar.customer", { subjectId: from.subjectId }, { take: 1 });
  const [vend] = await data.find("ap.vendor", { subjectId: to.subjectId }, { take: 1 });
  if (!cust || !vend) return done;
  const accs = await settleAccounts(data);
  const clearing = accs.clearing;
  if (!clearing) return done;
  const evDims = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`dim${n}`, ev[`dim${n}`] ?? null]).filter(([, v]) => v));
  let journal = ev.mutualJournalId ? await data.get("gl.journal", String(ev.mutualJournalId)) : null;
  if (!journal || journal.status === "posted") {
    const [jn] = await data.find("gl.journalName", { journalType: "daily" }, { take: 1 });
    journal = await data.create("gl.journal", { journalNameId: jn?.id ?? null, date: new Date().toISOString().slice(0, 10), description: t("@GAB:TransferJournalText", { title: String(ev.title ?? "") }).slice(0, 255), ...evDims });
    await data.update("gab.event", String(ev.id), { mutualJournalId: journal.id });
  }
  const text = t("@GAB:TransferLine", { from: String(from.name || from.email || ""), to: String(to.name || to.email || ""), title: String(ev.title ?? "") }).slice(0, 255);
  const base = { journalId: journal.id, date: new Date().toISOString().slice(0, 10), text, offsetType: "ledger", offsetAccountId: clearing, ...evDims };
  await data.create("gl.journalLine", { ...base, accountType: "vendor", vendorId: vend.id, partnerAccountId: accs.payable, vs: to.settleVs ?? null, debit: x.amount, credit: null });
  await data.create("gl.journalLine", { ...base, accountType: "customer", customerId: cust.id, partnerAccountId: accs.receivable, vs: from.settleVs ?? null, credit: x.amount, debit: null });
  return data.update("gab.eventTransfer", id, { journalId: journal.id });
}

export const transferHandlers: Record<string, ObjectHandlers> = {
  "gab.eventTransfer": {
    actions: {
      /** organizátor potvrdí převod, o kterém ví (účastník to na stránce neudělal) */
      async confirmPaid(ctx, x) {
        await confirmTransfer(ctx.data, String(x.id), ctx.userName || ctx.t("@GAB:TransferByOrganizer"), ctx.t, ctx.modules);
      },
    },
  },
};
