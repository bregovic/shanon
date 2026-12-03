/**
 * Zpracování plateb darů v bankovním deníku (rozšíření Dary). Pro každý řádek s platbou:
 *  1. pravidla podle VS → typ dárce, protiúčet, hodnoty dimenzí; ověření směru; rozpory = ke kontrole,
 *  2. dárce podle účtu protistrany (adresář: číslo s předčíslím a kódem banky nebo IBAN), jinak nová karta,
 *  3. doplnění řádku deníku (ručně zadané hodnoty se nepřepisují, jen se ohlásí),
 *  4. výsledek do Plateb darů (jedna platba = jeden řádek deníku, opakovaný běh ji aktualizuje).
 * Běží v transakci akce; souběžný druhý běh nad stejným deníkem narazí na jedinečnost platby a celý se vrátí.
 */
import { UserError, type ActionOutcome, type DataApi, type EventContext, type RecordData } from "@/core/module";
import { toCents } from "@/core/money";
import { dimField } from "@/modules/gl/dimensions";

type T = EventContext["t"];

/** Účet pro porovnání: 16 číslic (předčíslí + číslo) a kód banky, pokud je známý. Z IBAN CZ i z „pp-nnn/bbbb“. */
export function accountIdentity(v: unknown): { digits: string; bank: string } | null {
  const raw = String(v ?? "").replace(/\s/g, "").toUpperCase();
  if (!raw) return null;
  if (/^CZ\d{22}$/.test(raw)) return { digits: raw.slice(8).replace(/^0+/, ""), bank: raw.slice(4, 8) };
  const [left, bank = ""] = raw.split("/");
  const [prefix, num] = left.includes("-") ? left.split("-") : ["", left];
  if (!/^\d*$/.test(prefix) || !/^\d+$/.test(num ?? "")) return null;
  const digits = (prefix.padStart(6, "0") + num.padStart(10, "0")).replace(/^0+/, "");
  return digits ? { digits, bank: /^\d{4}$/.test(bank) ? bank : "" } : null;
}

const LEGAL = /\b(s\.\s?r\.\s?o\.?|spol\.|a\.\s?s\.?|z\.\s?s\.?|z\.\s?ú\.?|o\.\s?p\.\s?s\.?|v\.\s?o\.\s?s\.?|k\.\s?s\.?|s\.\s?p\.?|o\.\s?s\.?)(?=\s|,|$)/giu;

/**
 * Jméno dárce z výpisu: bez krajních a zdvojených mezer; celé velkými písmeny → první písmena slov velká
 * (zkratky právních forem malými). Smíšená velikost zůstává, diakritika vždy.
 */
export function donorName(v: unknown, capsToTitle = true): string {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  const letters = s.replace(/[^\p{L}]/gu, "");
  if (!capsToTitle || letters.length < 2 || letters !== letters.toUpperCase()) return s;
  return s
    .toLocaleLowerCase("cs")
    .replace(/(^|[\s\-.,(/])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toLocaleUpperCase("cs"))
    .replace(LEGAL, (m) => m.toLocaleLowerCase("cs"));
}

/** Právnická osoba podle názvu (právní forma, „nadace“, „fond“…), když typ neurčí pravidlo. */
const looksLikeOrganization = (name: string) => new RegExp(LEGAL.source, "iu").test(name) || /\b(nadace|nadační|fond|spolek|společnost|obec|město|škola|ústav|banka|spořitelna)\b/iu.test(name);

interface Outcome {
  partnerType?: string;
  accountId?: string;
  dims: Record<string, { code: string; rule: string }>;
  by: Record<string, string>;
  issues: string[];
}

/** Vyhodnotí pravidla nad zdroji platby. */
export function evaluateRules(rules: RecordData[], src: Record<string, string>, dir: "in" | "out", t: T, dimName: (id: string) => string, dimPos: (id: string) => number): Outcome {
  const out: Outcome = { dims: {}, by: {}, issues: [] };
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
      out.issues.push(t("@XDAR:MsgDirection", { code: value || part, dir: t(r.direction === "in" ? "@XDAR:DirIn" : "@XDAR:DirOut").toLowerCase() }));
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
  for (const p of await data.find("xdar.payment", { journalId: journal.id }, { take: 10000 })) if (!ids.has(String(p.journalLineId))) await data.remove("xdar.payment", String(p.id));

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
  const byAccount = new Map<string, Set<string>>();
  const addAccount = (v: unknown, subjectId: string) => {
    const id = accountIdentity(v);
    if (!id) return;
    for (const key of [id.digits, `${id.digits}/${id.bank}`]) byAccount.set(key, new Set([...(byAccount.get(key) ?? []), subjectId]));
  };
  for (const a of await data.find("gab.bankAccount", {}, { take: 100000 })) {
    if (a.blocked) continue;
    addAccount(a.accountNum, String(a.subjectId));
    addAccount(a.iban, String(a.subjectId));
  }
  const subjectsOf = (v: unknown) => {
    const id = accountIdentity(v);
    if (!id) return null;
    // s kódem banky přesně; účet bez kódu banky (starší výpis) jen podle čísla
    return [...(id.bank ? (byAccount.get(`${id.digits}/${id.bank}`) ?? new Set<string>()) : (byAccount.get(id.digits) ?? new Set<string>()))];
  };

  const stats = { n: 0, ok: 0, check: 0, created: 0 };
  for (const line of lines) {
    stats.n++;
    const dir: "in" | "out" = toCents(line.credit) > BigInt(0) ? "in" : "out";
    const amount = dir === "in" ? toCents(line.credit) : -toCents(line.debit);
    const stl = line.statementLineId ? await data.get("bank.statementLine", String(line.statementLineId)) : null;
    const vs = String(line.vs ?? stl?.vs ?? "");
    const counterAccount = String(line.counterAccount ?? stl?.counterAccount ?? "");
    const counterName = String(line.counterName ?? stl?.counterName ?? stl?.message ?? "");

    // platba nejdřív (jedinečná podle řádku deníku): souběžný běh tu počká a pak skončí chybou
    const [prev] = await data.find("xdar.payment", { journalLineId: line.id }, { take: 1 });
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
    const unknown = new Set<string>();
    for (const [f, v] of Object.entries(res.dims)) {
      const dimId = dims.find((d) => dimField(Number(d.position)) === f)?.id;
      if (dimId && !(await known(String(dimId), v.code))) {
        issues.push(t("@XDAR:MsgUnknownValue", { code: v.code, dim: dimName(String(dimId)) }));
        unknown.add(f);
        delete res.dims[f];
      }
    }
    const purposeField = purposeDim ? dimField(Number(purposeDim.position)) : null;
    if (dir === "in" && purposeField && !res.dims[purposeField] && !unknown.has(purposeField)) issues.push(t("@XDAR:MsgNoPurpose", { dim: String(purposeDim!.code) }));
    const accountId = res.accountId ?? (dir === "in" ? (params.incomingAccountId as string | null) : null);
    if (!accountId) issues.push(t("@XDAR:MsgNoAccount"));

    // dárce
    let customer: RecordData | null = null;
    let isNew = false;
    const subjects = counterAccount ? subjectsOf(counterAccount) : null;
    if (!counterAccount || !subjects) issues.push(t("@XDAR:MsgNoCounter"));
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
      if (!/\p{L}{2}/u.test(name)) issues.push(t("@XDAR:MsgNoName"));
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
    await data.update("xdar.payment", String(pay.id), {
      customerId: customer?.id ?? null,
      newCustomer: isNew || (!!prev?.newCustomer && prev.customerId === customer?.id),
      partnerType: res.partnerType ?? null,
      accountId: accountId ?? null,
      purpose,
      status: issues.length ? "check" : "ok",
      message: issues.join("; ").slice(0, 500) || null,
      applied: JSON.stringify(nowApplied).slice(0, 500),
    });
    if (issues.length) stats.check++;
    else stats.ok++;
  }
  return {
    message: t("@XDAR:Done", { n: String(stats.n), ok: String(stats.ok), check: String(stats.check), created: String(stats.created) }),
    warn: stats.check > 0,
    href: `/xdar/payment?filter.journalId=${String(journal.id)}`,
  };
}

async function newCustomer(data: DataApi, params: RecordData, subjectId: string): Promise<RecordData> {
  return data.create("ar.customer", { subjectId, ...(params.customerGroupId ? { groupId: params.customerGroupId } : {}) });
}
