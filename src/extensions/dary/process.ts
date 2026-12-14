/**
 * Zpracování plateb darů v bankovním deníku (rozšíření Dary). Pro každý řádek s platbou:
 *  1. pravidla podle VS → typ dárce, protiúčet, hodnoty dimenzí; ověření směru; rozpory = ke kontrole,
 *  2. dárce podle účtu protistrany (adresář: číslo s předčíslím a kódem banky nebo IBAN), jinak podle VS dárce
 *     (účet se dárci zapamatuje), jinak nová karta,
 *  3. doplnění řádku deníku (ručně zadané hodnoty se nepřepisují, jen se ohlásí),
 *  4. výsledek do Plateb darů (jedna platba = jeden řádek deníku, opakovaný běh ji aktualizuje),
 *  5. otevřené žádosti o dar dotčených dárců se znovu spárují.
 * Běží v transakci akce; souběžný druhý běh nad stejným deníkem narazí na jedinečnost platby a celý se vrátí.
 */
import { UserError, type ActionOutcome, type EventContext, type RecordData } from "@/core/module";
import { toCents } from "@/core/money";
import { dimField } from "@/modules/gl/dimensions";
import { accountIdentity, donorName, LEGAL } from "./model";
import { accountIndex, newCustomer } from "./donors";
import { matchRequest } from "./requests";

export { accountIdentity, donorName };

type T = EventContext["t"];

/** Právnická osoba podle názvu (právní forma, „nadace“, „fond“…), když typ neurčí pravidlo. */
const looksLikeOrganization = (name: string) => new RegExp(LEGAL.source, "iu").test(name) || /\b(nadace|nadační|fond|spolek|společnost|obec|město|škola|ústav|banka|spořitelna)\b/iu.test(name);

interface Outcome {
  partnerType?: string;
  accountId?: string;
  dims: Record<string, { code: string; rule: string }>;
  by: Record<string, string>;
  issues: string[];
  /** nezařazení (kód mimo schéma, nesouhlasí směr) — s volbou „zaúčtovat nezařazené“ nejde ke kontrole */
  soft: string[];
}

/** Vyhodnotí pravidla nad zdroji platby. */
export function evaluateRules(rules: RecordData[], src: Record<string, string>, dir: "in" | "out", t: T, dimName: (id: string) => string, dimPos: (id: string) => number): Outcome {
  const out: Outcome = { dims: {}, by: {}, issues: [], soft: [] };
  const set = (key: "partnerType" | "accountId", value: unknown, rule: string, label: string) => {
    if (!value) return;
    if (out[key] && out[key] !== value) out.issues.push(t("@XDAR:MsgConflict", { a: out.by[key], b: rule, field: label }));
    else if (!out[key]) {
      out[key] = String(value);
      out.by[key] = rule;
    }
  };
  for (const r of rules) {
    const s = src[String(r.source ?? "vs")] ?? "";
    const start = Math.max(1, Number(r.start ?? 1)) - 1;
    const len = r.length ? Number(r.length) : undefined;
    const part = len ? s.slice(start, start + len) : s.slice(start);
    const value = String(r.value ?? "");
    const hit = value ? part === value : len ? part.length === len : part.length > 0;
    if (!hit) continue;
    const code = String(r.code);
    if (r.direction && r.direction !== "any" && r.direction !== dir) {
      out.soft.push(t("@XDAR:MsgDirection", { code: value || part, dir: t(r.direction === "in" ? "@XDAR:DirIn" : "@XDAR:DirOut").toLowerCase() }));
      continue;
    }
    set("partnerType", r.partnerType, code, t("@XDAR:FieldPartnerType"));
    set("accountId", r.accountId, code, t("@XDAR:FieldAccount"));
    if (r.dimensionId) {
      const f = dimField(dimPos(String(r.dimensionId)));
      const v = String(r.dimValue || part).toUpperCase();
      const prev = out.dims[f];
      if (prev && prev.code !== v) out.issues.push(t("@XDAR:MsgConflict", { a: prev.rule, b: code, field: dimName(String(r.dimensionId)) }));
      else if (!prev) out.dims[f] = { code: v, rule: code };
    }
    if (r.stop) break;
  }
  return out;
}

export async function processJournal(ctx: EventContext, journal: RecordData): Promise<ActionOutcome> {
  const data = ctx.data;
  const t = ctx.t;
  const [params] = await data.find("xdar.parameters", {}, { take: 1 });
  if (!params) throw new UserError("@XDAR:NoParameters");
  const lines = (await data.find("gl.journalLine", { journalId: journal.id }, { take: 5000, orderBy: { lineNum: "asc" } })).filter((l) => toCents(l.credit) > BigInt(0) || toCents(l.debit) > BigInt(0));
  if (!lines.length) throw new UserError("@XDAR:NoLines");

  // platby řádků, které z deníku mezitím zmizely
  const ids = new Set(lines.map((l) => String(l.id)));
  // (platba připojená k žádosti o dar zůstává — její identitou je řádek výpisu)
  for (const p of await data.find("xdar.payment", { journalId: journal.id }, { take: 10000 }))
    if (!ids.has(String(p.journalLineId)) && !(await data.find("xdar.requestPayment", { paymentId: p.id }, { take: 1 })).length) await data.remove("xdar.payment", String(p.id));

  const rules = await data.find("xdar.rule", { active: true }, { take: 500, orderBy: { priority: "asc" } });
  const dims = await data.find("gl.dimension", {}, { take: 6 });
  const dimById = new Map(dims.map((d) => [String(d.id), d]));
  const dimName = (id: string) => String(dimById.get(id)?.code ?? id);
  const dimPos = (id: string) => Number(dimById.get(id)?.position ?? 0);
  const values = new Map<string, Set<string>>();
  const known = async (dimId: string, code: string) => {
    if (!values.has(dimId)) values.set(dimId, new Set((await data.find("gl.dimensionValue", { dimensionId: dimId }, { take: 10000 })).map((v) => String(v.code))));
    return values.get(dimId)!.has(code);
  };
  const subjectDims = dims.filter((d) => d.source === "subject" && d.active !== false);
  const purposeDim = params.purposeDimensionId ? dimById.get(String(params.purposeDimensionId)) : undefined;

  // bankovní účty adresáře: číslo → subjekty
  const accounts = await accountIndex(data);
  const addAccount = accounts.add;
  const subjectsOf = accounts.subjectsOf;
  // řádky výpisu a VS dárců najednou
  const stlIds = lines.map((l) => l.statementLineId).filter(Boolean).map(String);
  const stls = new Map((stlIds.length ? await data.find("bank.statementLine", { id: { in: stlIds } }, { take: 10000 }) : []).map((x) => [String(x.id), x]));
  const vsList = [...new Set(lines.map((l) => String(l.vs ?? stls.get(String(l.statementLineId))?.vs ?? "")).filter(Boolean))];
  const keyByVs = new Map((vsList.length ? await data.find("xdar.donorKey", { vs: { in: vsList } }, { take: 10000 }) : []).map((k) => [String(k.vs), String(k.customerId)]));
  const touched = new Set<string>();
  // už zpracované platby řádků deníku (opakovaný běh) jedním dotazem
  const lineIds = lines.map((l) => String(l.id));
  const prevOf = new Map((lineIds.length ? await data.find("xdar.payment", { journalLineId: { in: lineIds } }, { take: lineIds.length }) : []).map((p) => [String(p.journalLineId), p]));

  const stats = { n: 0, ok: 0, unsorted: 0, check: 0, created: 0 };
  for (const line of lines) {
    stats.n++;
    const dir: "in" | "out" = toCents(line.credit) > BigInt(0) ? "in" : "out";
    const amount = dir === "in" ? toCents(line.credit) : -toCents(line.debit);
    const stl = line.statementLineId ? (stls.get(String(line.statementLineId)) ?? null) : null;
    const vs = String(line.vs ?? stl?.vs ?? "");
    const counterAccount = String(line.counterAccount ?? stl?.counterAccount ?? "");
    const counterName = String(line.counterName ?? stl?.counterName ?? stl?.message ?? "");
    // odchozí platba, kterou předkontovalo pravidlo banky (poplatek) nebo spárovalo s fakturou dodavatele: není dar
    if (dir === "out" && !prevOf.has(String(line.id)) && ((stl?.matchKind === "rule" && line.accountId) || (line.accountType && line.accountType !== "ledger"))) {
      stats.n--;
      continue;
    }

    // platba nejdřív (jedinečná podle řádku deníku): souběžný běh tu počká a pak skončí chybou
    const prev = prevOf.get(String(line.id));
    const base: RecordData = {
      journalLineId: line.id,
      journalId: journal.id,
      journalNum: journal.journalNum ?? null,
      statementLineId: line.statementLineId ?? null,
      date: line.date ?? journal.date,
      amount: (Number(amount) / 100).toFixed(2),
      direction: dir,
      vs: vs || null,
      counterAccount: counterAccount || null,
      counterName: counterName.slice(0, 100) || null,
    };
    const pay = prev ? await data.update("xdar.payment", String(prev.id), base) : await data.create("xdar.payment", { ...base, status: "check" });
    const applied: Record<string, string> = prev?.applied ? JSON.parse(String(prev.applied)) : {};

    const res = evaluateRules(rules, { vs, counterAccount, counterName, text: String(line.text ?? "") }, dir, t, dimName, dimPos);
    const issues = [...res.issues];
    const soft = [...res.soft];
    const unknown = new Set<string>();
    for (const [f, v] of Object.entries(res.dims)) {
      const dimId = dims.find((d) => dimField(Number(d.position)) === f)?.id;
      if (dimId && !(await known(String(dimId), v.code))) {
        soft.push(t("@XDAR:MsgUnknownValue", { code: v.code, dim: dimName(String(dimId)) }));
        unknown.add(f);
        delete res.dims[f];
      }
    }
    const purposeField = purposeDim ? dimField(Number(purposeDim.position)) : null;
    if (dir === "in" && purposeField && !res.dims[purposeField] && !unknown.has(purposeField)) soft.push(t("@XDAR:MsgNoPurpose", { dim: String(purposeDim!.code) }));
    const accountId = res.accountId ?? (dir === "in" ? (params.incomingAccountId as string | null) : null);
    if (!accountId) issues.push(t("@XDAR:MsgNoAccount"));

    // dárce
    let customer: RecordData | null = null;
    let isNew = false;
    const subjects = counterAccount ? subjectsOf(counterAccount) : null;
    // dárce podle VS (žádost o dar), když účet nic nenašel; neznámý účet se mu zapamatuje
    const vsCustomer = dir === "in" && vs && !subjects?.length ? keyByVs.get(vs) : undefined;
    const vsCard = vsCustomer ? await data.get("ar.customer", vsCustomer) : null;
    if (vsCard) {
      customer = vsCard;
      if (counterAccount && subjects && !subjects.length) {
        await data.create("gab.bankAccount", { subjectId: vsCard.subjectId, accountNum: counterAccount });
        addAccount(counterAccount, String(vsCard.subjectId));
      }
    } else if (!counterAccount || !subjects) soft.push(t("@XDAR:MsgNoCounter"));
    else if (subjects.length > 1) issues.push(t("@XDAR:MsgSharedAccount", { account: counterAccount }));
    else if (subjects.length === 1) {
      const cs = await data.find("ar.customer", { subjectId: subjects[0] }, { take: 2 });
      if (cs.length > 1) issues.push(t("@XDAR:MsgManyCustomers"));
      else {
        customer = cs[0] ?? (await newCustomer(data, params, subjects[0]));
        isNew = !cs[0];
      }
    } else {
      const name = donorName(counterName, params.nameCase !== "keep");
      if (!/\p{L}{2}/u.test(name)) soft.push(t("@XDAR:MsgNoName"));
      else {
        const type = res.partnerType ?? (looksLikeOrganization(name) ? "organization" : "person");
        const subject = await data.create("gab.subject", { name: name.slice(0, 120), type });
        await data.create("gab.bankAccount", { subjectId: subject.id, accountNum: counterAccount, isDefault: true });
        addAccount(counterAccount, String(subject.id));
        customer = await newCustomer(data, params, String(subject.id));
        isNew = true;
        stats.created++;
      }
    }

    // řádek deníku: prázdné doplnit, vlastní dřívější hodnotu přepsat, ruční hodnotu nechat a ohlásit
    const want: Record<string, string> = {};
    const patch: RecordData = {};
    // řádek, který párování výpisu přiřadilo odběrateli jen podle účtu (bez faktury, nevyrovnaný): dar jde na účet HK
    const autoCustomer = line.accountType === "customer" && stl?.matchKind === "customerAccount" && (line.settleStatus ?? "none") === "none";
    if (accountId) {
      if (line.accountType === "ledger") want.accountId = accountId;
      else if (autoCustomer) Object.assign(patch, { accountType: "ledger", customerId: null, accountId });
      else issues.push(t("@XDAR:MsgNotLedger"));
    }
    for (const [f, v] of Object.entries(res.dims)) want[f] = v.code;
    if (customer) for (const d of subjectDims) {
      const f = dimField(Number(d.position));
      if (customer[f]) want[f] = String(customer[f]);
    }
    const nowApplied: Record<string, string> = {};
    for (const [f, v] of Object.entries(want)) {
      const cur = line[f] ? String(line[f]) : "";
      if (!cur || cur === v || cur === applied[f]) {
        if (cur !== v) patch[f] = v;
        nowApplied[f] = v;
      } else {
        const label = f === "accountId" ? t("@XDAR:FieldAccount") : (dims.find((d) => dimField(Number(d.position)) === f)?.code as string) ?? f;
        const show = f === "accountId" ? async (id: string) => String((await data.get("gl.account", id))?.accountNum ?? id) : async (x: string) => x;
        issues.push(t("@XDAR:MsgManual", { field: label, value: await show(cur), new: await show(v) }));
      }
    }
    if (Object.keys(patch).length) await data.update("gl.journalLine", String(line.id), patch);

    const purpose = purposeField ? (res.dims[purposeField]?.code ?? null) : null;
    // nezařazený příchozí dar (neznámý dárce, VS mimo schéma): zaúčtovat na neroztříděné, přeúčtuje se po ozvání dárce
    const status = issues.length || (soft.length && (!params.postUnsorted || dir !== "in" || !accountId)) ? "check" : soft.length ? "unsorted" : "ok";
    await data.update("xdar.payment", String(pay.id), {
      customerId: customer?.id ?? null,
      newCustomer: isNew || (!!prev?.newCustomer && prev.customerId === customer?.id),
      partnerType: res.partnerType ?? null,
      accountId: accountId ?? null,
      purpose,
      status,
      message: [...issues, ...soft].join("; ").slice(0, 500) || null,
      applied: JSON.stringify(nowApplied).slice(0, 500),
    });
    if (customer && dir === "in") touched.add(String(customer.id));
    if (status === "check") stats.check++;
    else if (status === "unsorted") stats.unsorted++;
    else stats.ok++;
  }
  // otevřené žádosti o dar dotčených dárců: připojit nové platby
  const reqs = touched.size ? await data.find("xdar.request", { customerId: { in: [...touched] }, status: { in: ["waiting", "review", "matched"] } }, { take: 10000 }) : [];
  for (const r of reqs) await matchRequest(ctx, r);
  return {
    message: t("@XDAR:Done", { n: String(stats.n), ok: String(stats.ok), unsorted: String(stats.unsorted), check: String(stats.check), created: String(stats.created) }),
    warn: stats.check > 0,
    href: `/xdar/payment?filter.journalId=${String(journal.id)}`,
  };
}
