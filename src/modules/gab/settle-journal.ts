/**
 * Vyúčtování akce deníkem (typ vyúčtování Deník — soukromé osoby, bez faktur): po rozúčtování má každý účastník
 * čistý rozdíl (zaplatil − podíl, jako Settle Up). Deník akce dá každému jedinou položku salda proti vnitřnímu
 * zúčtování (Parametry adresáře, 395): kdo doplácí = pohledávka (odběratel), komu se vrací = závazek (dodavatel).
 * Saldo účastníků na jiných pohledávkách / závazcích (378 / 379 z Parametrů adresáře), ne na obchodních 311 / 321.
 * Platby přes organizaci: řádek nese variabilní symbol účastníka, výpis ho spáruje sám. Vzájemně: převody mezi
 * účastníky (`settle-transfers.ts`), potvrzené se zapíšou zápočtem.
 * Nezaúčtovaný deník se při dalším Vyúčtovat sestaví znovu; zaúčtovaný už ne.
 */
import { czIban, spayd } from "@/core/print";
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type RecordData } from "@/core/module";
import { attendeePartners } from "./attendees";
import { expenseSplits, settleEvent } from "./expenses";
import { gabParams, settleAccounts } from "./parameters";
import { planTransfers, subjectAccounts } from "./settle-transfers";

type T = (r: string, p?: Record<string, string>) => string;
const zero = BigInt(0);

/** Variabilní symboly účastníkům bez něj: 10 číslic, jedinečné v organizaci (jeden dotaz na kontrolu). */
async function assignVs(data: DataApi, att: RecordData[]): Promise<void> {
  const need = att.filter((a) => !a.settleVs);
  if (!need.length) return;
  for (let round = 0; round < 5; round++) {
    const want = need.filter((a) => !a.settleVs).map(() => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`);
    if (!want.length) return;
    const taken = new Set((await data.find("gab.eventAttendee", { settleVs: { in: want } }, { take: want.length })).map((a) => String(a.settleVs)));
    let i = 0;
    for (const a of need.filter((x) => !x.settleVs)) {
      const vs = want[i++];
      if (taken.has(vs)) continue;
      a.settleVs = vs;
      await data.update("gab.eventAttendee", String(a.id), { settleVs: vs });
    }
  }
}

export async function eventSettleJournal(data: DataApi, eventId: string, t: T, modules?: ReadonlySet<string>): Promise<{ journalId: string | null; lines: number; skipped: string[] }> {
  const ev = await data.get("gab.event", eventId);
  if (!ev) throw new UserError("@SYS:NotFound");
  let journal = ev.settleJournalId ? await data.get("gl.journal", String(ev.settleJournalId)) : null;
  if (journal && journal.status === "posted") throw new UserError("@GAB:SettleJournalPosted", { journal: String(journal.journalNum ?? "") });
  await settleEvent(data, eventId);
  await attendeePartners(data, eventId, modules);
  const att = (await data.find("gab.eventAttendee", { eventId }, { take: 5000 })).filter((a) => toCents(a.expBalance ?? 0) !== zero);
  const accs = await settleAccounts(data);
  const clearing = accs.clearing;
  if (!clearing) throw new UserError("@GAB:ClearingAccountMissing");
  await assignVs(data, att);
  const subj = [...new Set(att.map((a) => String(a.subjectId ?? "")).filter(Boolean))];
  const [custs, vends] = subj.length
    ? await Promise.all([data.find("ar.customer", { subjectId: { in: subj } }, { take: subj.length }), data.find("ap.vendor", { subjectId: { in: subj } }, { take: subj.length })])
    : [[], []];
  const today = new Date().toISOString().slice(0, 10);
  // dimenze akce (např. Akce = PABA) na hlavičku deníku i řádky; partnerské dimenze doplní řádek z odběratele / dodavatele
  const evDims = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`dim${n}`, ev[`dim${n}`] ?? null]).filter(([, v]) => v));
  if (journal && Object.entries(evDims).some(([k, v]) => journal![k] !== v)) journal = await data.update("gl.journal", String(journal.id), evDims);
  if (journal) for (const l of await data.find("gl.journalLine", { journalId: journal.id }, { take: 5000 })) await data.remove("gl.journalLine", String(l.id));
  else if (att.length) {
    const [jn] = await data.find("gl.journalName", { journalType: "daily" }, { take: 1 });
    journal = await data.create("gl.journal", { journalNameId: jn?.id ?? null, date: today, description: t("@GAB:SettleJournalText", { title: String(ev.title) }).slice(0, 255), ...evDims });
  }
  const skipped: string[] = [];
  let lines = 0;
  for (const a of att) {
    const name = String(a.name || a.email || a.id);
    const bal = toCents(a.expBalance ?? 0);
    const text = t("@GAB:SettleJournalLine", { title: String(ev.title), name }).slice(0, 255);
    const base = { journalId: journal!.id, date: today, text, vs: a.settleVs, offsetType: "ledger", offsetAccountId: clearing, ...evDims };
    // účet salda účastníka: jiné pohledávky / závazky (Parametry adresáře), prázdné = účet skupiny partnera
    if (bal < zero) {
      const cust = custs.find((c) => String(c.subjectId) === String(a.subjectId ?? ""));
      if (!cust) {
        skipped.push(name);
        continue;
      }
      await data.create("gl.journalLine", { ...base, accountType: "customer", customerId: cust.id, partnerAccountId: accs.receivable, debit: fromCents(-bal), credit: null });
    } else {
      const vend = vends.find((v) => String(v.subjectId) === String(a.subjectId ?? ""));
      if (!vend) {
        skipped.push(name);
        continue;
      }
      await data.create("gl.journalLine", { ...base, accountType: "vendor", vendorId: vend.id, partnerAccountId: accs.payable, credit: fromCents(bal), debit: null });
    }
    lines++;
  }
  // vzájemné platby: kdo komu kolik (potvrzené převody zůstanou)
  if (ev.settlePayment === "mutual") await planTransfers(data, eventId, att);
  await data.update("gab.event", eventId, { settledAt: new Date().toISOString(), ...(journal ? { settleJournalId: journal.id } : {}) });
  return { journalId: journal ? String(journal.id) : null, lines, skipped };
}

/**
 * Zrušit vyúčtování deníkem: akce je zase otevřená (výdaje na stránce pozvánky, nákupní seznam), nezaúčtovaný deník
 * vyúčtování se smaže, nepotvrzené převody taky; potvrzené převody a jejich zápočet zůstanou. Zaúčtovaný deník zruší
 * jen odúčtování. `withJournal = false` = deník se právě maže (obsluha smazání deníku).
 */
export async function reopenSettlement(data: DataApi, eventId: string, withJournal = true): Promise<void> {
  const ev = await data.get("gab.event", eventId);
  if (!ev) throw new UserError("@SYS:NotFound");
  if (!ev.settledAt && !ev.settleJournalId) throw new UserError("@GAB:ReopenNotSettled");
  const journal = withJournal && ev.settleJournalId ? await data.get("gl.journal", String(ev.settleJournalId)) : null;
  if (journal?.status === "posted") throw new UserError("@GAB:ReopenPosted", { journal: String(journal.journalNum ?? "") });
  await data.update("gab.event", eventId, { settledAt: null, settleJournalId: null, settlementSentAt: null });
  for (const x of await data.find("gab.eventTransfer", { eventId }, { take: 5000 })) if (!x.paidAt) await data.remove("gab.eventTransfer", String(x.id));
  if (journal) await data.remove("gl.journal", String(journal.id));
}

export interface SettlementReport {
  title: string;
  currency: string;
  /** jen výdaje, které se účastníka týkají: má na nich podíl, nebo je sám zaplatil (`mine` = jeho podíl) */
  expenses: { date: string; description: string; payer: string; amount: string; mine: string | null; paidByMe: boolean }[];
  total: string;
  paid: string;
  share: string;
  balance: string;
  vs: string | null;
  /** doplatek: QR platba (SPAYD) na účet organizace, jinak null */
  qr: string | null;
  account: string | null;
  /** vzájemné platby: převody účastníka (komu platí / kdo mu pošle), QR na účet příjemce */
  mutual: boolean;
  transfers: { id: string; pay: boolean; name: string; amount: string; account: string | null; qr: string | null; paidAt: string | null }[];
  /** účet účastníka pro vrácení (zadaný na stránce pozvánky) */
  myAccount: string | null;
}

/** Bankovní účet pro doplatky: z Parametrů adresáře, jinak výchozí účet firmy, jinak první. */
async function settleAccount(data: DataApi): Promise<{ iban: string; label: string } | null> {
  try {
    const p = await gabParams(data);
    const list = p?.bankAccountId ? [await data.get("bank.account", String(p.bankAccountId))].filter(Boolean) : await data.find("bank.account", { blocked: false }, { take: 50 });
    const a = (list as RecordData[]).find((x) => x.isDefault) ?? (list as RecordData[])[0];
    if (!a) return null;
    const iban = String(a.iban || czIban(String(a.accountNum ?? "")) || "").replace(/\s/g, "");
    return iban ? { iban, label: String(a.accountNum || iban) } : null;
  } catch {
    return null;
  }
}

/** Vyúčtování jednoho účastníka: výdaje akce, jeho podíl, zaplaceno, rozdíl a QR na doplatek. */
export async function settlementReport(data: DataApi, ev: RecordData, a: RecordData, currency: string): Promise<SettlementReport> {
  const att = await data.find("gab.eventAttendee", { eventId: ev.id }, { take: 5000 });
  const names = new Map(att.map((x) => [String(x.id), String(x.name || x.email || "")]));
  const allExps = (await data.find("gab.eventExpense", { eventId: ev.id }, { take: 5000 })).sort((x, y) => String(x.date).localeCompare(String(y.date)));
  const total = allExps.reduce((s, x) => s + toCents(x.amount ?? 0), zero);
  // v přehledu jen to, co se účastníka týká: jeho podíl na výdaji, nebo výdaj, který sám zaplatil
  const split = await expenseSplits(data, ev, att, allExps);
  const mineOf = (x: RecordData) => split.parts.get(String(x.id))?.get(String(a.id)) ?? null;
  const exps = allExps.filter((x) => mineOf(x) !== null || String(x.payerId ?? "") === String(a.id));
  const bal = toCents(a.expBalance ?? 0);
  const mutual = ev.settlePayment === "mutual" && ev.settleType === "journal";
  const acc = bal < zero && !mutual ? await settleAccount(data) : null;
  const tr = mutual ? (await data.find("gab.eventTransfer", { eventId: ev.id }, { take: 5000 })).filter((x) => x.fromId === a.id || x.toId === a.id) : [];
  const byId = new Map(att.map((x) => [String(x.id), x]));
  const subj = [a, ...tr.map((x) => byId.get(String(x.fromId === a.id ? x.toId : x.fromId)))].map((x) => String(x?.subjectId ?? "")).filter(Boolean);
  const accs = await subjectAccounts(data, [...new Set(subj)]);
  const accOf = (x: RecordData | undefined) => (x?.subjectId ? (accs.get(String(x.subjectId)) ?? null) : null);
  return {
    title: String(ev.title ?? ""),
    currency,
    expenses: exps.map((x) => ({
      date: String(x.date ?? "").slice(0, 10),
      description: String(x.description ?? ""),
      payer: x.payerId ? (names.get(String(x.payerId)) ?? "") : "",
      amount: fromCents(toCents(x.amount ?? 0)),
      mine: mineOf(x) === null ? null : fromCents(mineOf(x)!),
      paidByMe: String(x.payerId ?? "") === String(a.id),
    })),
    total: fromCents(total),
    paid: fromCents(toCents(a.expPaid ?? 0)),
    share: fromCents(toCents(a.expShare ?? 0)),
    balance: fromCents(bal),
    vs: (a.settleVs as string) || null,
    qr: acc ? spayd({ iban: acc.iban, amount: fromCents(-bal), currency, vs: (a.settleVs as string) || null, message: String(ev.title ?? "").slice(0, 60) }) : null,
    account: acc?.label ?? null,
    mutual,
    transfers: tr.map((x) => {
      const pay = x.fromId === a.id;
      const other = byId.get(String(pay ? x.toId : x.fromId));
      const oacc = pay ? accOf(other) : null;
      const amount = fromCents(toCents(x.amount ?? 0));
      return {
        id: String(x.id),
        pay,
        name: String(other?.name || other?.email || ""),
        amount,
        account: oacc?.label ?? null,
        qr: oacc && !x.paidAt ? spayd({ iban: oacc.iban, amount, currency, message: `${String(ev.title ?? "")} – ${String(a.name || "")}`.slice(0, 60) }) : null,
        paidAt: x.paidAt ? String(x.paidAt) : null,
      };
    }),
    myAccount: accOf(a)?.label ?? null,
  };
}
