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

type Transfer = { from: string; to: string; cents: bigint };
type Side = { id: string; left: bigint };

/** Převody „řetězem“: dlužníci v pořadí platí věřitelům v pořadí, dokud se nevyrovnají. */
function chain(debt: Side[], cred: Side[]): Transfer[] {
  const d = debt.map((x) => ({ ...x }));
  const c = cred.map((x) => ({ ...x }));
  const out: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < d.length && j < c.length) {
    const x = d[i].left < c[j].left ? d[i].left : c[j].left;
    if (x > zero) out.push({ from: d[i].id, to: c[j].id, cents: x });
    d[i].left -= x;
    c[j].left -= x;
    if (d[i].left === zero) i++;
    if (c[j].left === zero) j++;
  }
  return out;
}

/** Hodnocení návrhu: méně převodů, nikdo neplatí víckrát, žádné drobné platby (menší = lepší). */
function score(p: Transfer[]): number[] {
  const n = new Map<string, number>();
  for (const x of p) n.set(x.from, (n.get(x.from) ?? 0) + 1);
  const most = Math.max(0, ...n.values());
  const multi = [...n.values()].filter((v) => v > 1).length;
  const smallest = p.length ? Number(p.reduce((m, x) => (x.cents < m ? x.cents : m), p[0].cents)) : 0;
  return [p.length, most, multi, -smallest];
}
const better = (a: number[], b: number[]) => {
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] < b[k];
  return false;
};

/**
 * Převody z rozdílů (+ dostane, − doplácí) tak, aby každý platil pokud možno jen jednou: nejdřív dvojice se stejnou
 * částkou, zbytek „řetězem“ (každý dlužník platí věřitelům v pořadí) — zkusí se různá pořadí a vybere se návrh s nejmenším
 * počtem převodů, pak s nejméně platbami na člověka a bez drobných částek. Pořadí se losuje pevně (stejný vstup = stejný návrh).
 */
export function minTransfers(bal: { id: string; cents: bigint }[]): Transfer[] {
  const desc = (a: Side, b: Side) => (b.left > a.left ? 1 : b.left < a.left ? -1 : a.id.localeCompare(b.id));
  let debt: Side[] = bal.filter((b) => b.cents < zero).map((b) => ({ id: b.id, left: -b.cents })).sort(desc);
  let cred: Side[] = bal.filter((b) => b.cents > zero).map((b) => ({ id: b.id, left: b.cents })).sort(desc);
  // stejná částka: jedna platba, oba vyrovnaní
  const out: Transfer[] = [];
  for (const d of debt) {
    const c = cred.find((x) => x.left === d.left && x.left > zero);
    if (!c) continue;
    out.push({ from: d.id, to: c.id, cents: d.left });
    d.left = zero;
    c.left = zero;
  }
  debt = debt.filter((x) => x.left > zero);
  cred = cred.filter((x) => x.left > zero);
  if (!debt.length || !cred.length) return out;
  // pevně „náhodná“ pořadí (LCG), první pokus = od největších
  let seed = 12345;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const shuffle = <X>(a: X[]) => {
    const r = [...a];
    for (let k = r.length - 1; k > 0; k--) {
      const m = rnd(k + 1);
      [r[k], r[m]] = [r[m], r[k]];
    }
    return r;
  };
  let best = chain(debt, cred);
  let bestScore = score(best);
  const tries = debt.length + cred.length > 3 ? 3000 : 0;
  for (let k = 0; k < tries; k++) {
    const p = chain(shuffle(debt), shuffle(cred));
    const s = score(p);
    if (better(s, bestScore)) {
      best = p;
      bestScore = s;
    }
  }
  return [...out, ...best];
}

/** Kdo za účastníka platí (z `representativesOf`) — bez importu modulu účastníků (kruh). */
export type Payer = { subjectId: string | null; byContact: boolean; name: string };

/**
 * Skupiny plátců: účastníci se stejnou kontaktní osobou platí jednou částkou, tak jako je vyrovnává deník.
 * Převod ale patří účastníkovi, ne subjektu — za skupinu ho nese plátce sám (`byContact` = false), a není-li
 * mezi účastníky (rodič na akci nejel), první zastoupený; jménem a účtem pak stejně vystupuje plátce.
 */
export function payerGroups(att: RecordData[], rep: ReadonlyMap<string, Payer>): { holderOf: Map<string, string>; groups: Map<string, RecordData[]> } {
  const by = new Map<string, RecordData[]>();
  for (const a of att) {
    const key = rep.get(String(a.id))?.subjectId ?? `a:${a.id}`;
    by.set(key, [...(by.get(key) ?? []), a]);
  }
  const holderOf = new Map<string, string>();
  const groups = new Map<string, RecordData[]>();
  for (const g of by.values()) {
    const holder = String((g.find((x) => !rep.get(String(x.id))?.byContact) ?? g[0]).id);
    groups.set(holder, g);
    for (const x of g) holderOf.set(String(x.id), holder);
  }
  return { holderOf, groups };
}

/**
 * Navrhnout převody akce: nepotvrzené se smažou, potvrzené se odečtou od rozdílů a zbytek se rozdělí znovu.
 * Počítá se po plátcích — rodina pošle jednu platbu (rodič neplatí svým dětem) a dostane jednu zpět.
 */
export async function planTransfers(data: DataApi, eventId: string, att: RecordData[], rep: ReadonlyMap<string, Payer>): Promise<number> {
  const all = await data.find("gab.eventTransfer", { eventId }, { take: 5000 });
  const { holderOf } = payerGroups(att, rep);
  const at = (id: unknown) => holderOf.get(String(id)) ?? String(id);
  const bal = new Map<string, bigint>();
  const add = (id: string, c: bigint) => bal.set(id, (bal.get(id) ?? zero) + c);
  for (const a of att) add(at(a.id), toCents(a.expBalance ?? 0));
  for (const x of all) {
    if (!x.paidAt) {
      await data.remove("gab.eventTransfer", String(x.id));
      continue;
    }
    const c = toCents(x.amount ?? 0);
    add(at(x.fromId), c);
    add(at(x.toId), -c);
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
  // saldo nese plátce (kontaktní osoba), stejně jako řádek deníku vyúčtování — zápočet musí jít proti němu
  const payerOf = (a: RecordData) => String(a.contactId ?? a.subjectId ?? "");
  const [fromSub, toSub] = [from ? payerOf(from) : "", to ? payerOf(to) : ""];
  if (!ev || !from || !to || !fromSub || !toSub) return done;
  const [cust] = await data.find("ar.customer", { subjectId: fromSub }, { take: 1 });
  const [vend] = await data.find("ap.vendor", { subjectId: toSub }, { take: 1 });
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
  // v deníku jméno plátce (kdo peníze skutečně posílá), ne zastoupeného účastníka
  const subs = await data.find("gab.subject", { id: { in: [...new Set([fromSub, toSub])] } }, { take: 2 });
  const nameOf = (a: RecordData, sub: string) => String(subs.find((s) => String(s.id) === sub)?.name || a.name || a.email || "");
  const text = t("@GAB:TransferLine", { from: nameOf(from, fromSub), to: nameOf(to, toSub), title: String(ev.title ?? "") }).slice(0, 255);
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
