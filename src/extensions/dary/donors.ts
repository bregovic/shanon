/**
 * Dárci: karta v adresáři (subjekt + odběratel) je jediný zdroj údajů pro potvrzení o daru.
 *
 * Dárce se pozná podle bankovního účtu (účty subjektů v adresáři), variabilního symbolu (klíče dárců
 * `xdar.donorKey`, jinak dřívější platby s tím VS), IČO nebo e-mailu — v tomto pořadí. Import žádostí kartu
 * přepíše nejnovějšími vyplněnými údaji (jméno, adresa, IČO, e-mail, datum narození, souhlasy se zveřejněním),
 * zpracování plateb podle VS najde dárce i z neznámého účtu a účet si zapamatuje.
 */
import { Edts, defineEdt, refEdt } from "@/core/edt";
import type { DataApi, RecordData } from "@/core/module";
import { defineObject } from "@/core/object";
import { accountIdentity } from "./model";

export const donorKey = defineObject({
  id: "xdar.donorKey",
  table: "xdar_donor_key",
  label: "@XDAR:DonorKey",
  labelPlural: "@XDAR:DonorKeys",
  scope: "company",
  dataKind: "master",
  fields: {
    /** celý variabilní symbol dárce (text, vč. vodicích nul) */
    vs: { edt: defineEdt({ id: "XDarKeyVs", kind: "string", label: "@XDAR:Vs", maxLength: 10 }), mandatory: true },
    customerId: { edt: refEdt("ar.customer", "@XDAR:Donor"), mandatory: true },
  },
  titleField: "vs",
  list: ["vs", "customerId"],
  form: [{ label: "@SYS:General", fields: ["vs", "customerId"] }],
  unique: [["vs"]],
  defaultSort: { field: "vs", dir: "asc" },
});

/** Pole navíc na kartě subjektu (ukládají se do `ext`): údaje dárce pro potvrzení a souhlasy se zveřejněním. */
export const SUBJECT_FIELDS = {
  xdarBirthDate: { edt: Edts.TransDate, label: "@XDAR:BirthDate" },
  xdarShowOnWeb: { edt: Edts.NoYes, label: "@XDAR:ShowOnWeb" },
  xdarShowInReport: { edt: Edts.NoYes, label: "@XDAR:ShowInReport" },
  xdarShowAmount: { edt: Edts.NoYes, label: "@XDAR:ShowAmount" },
};

const empty = (v: unknown) => v === null || v === undefined || v === "";
const fold = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

/** Bankovní účty adresáře: číslo účtu → subjekty (bez blokovaných). */
export async function accountIndex(data: DataApi) {
  const by = new Map<string, Set<string>>();
  const add = (v: unknown, subjectId: string) => {
    const id = accountIdentity(v);
    if (!id) return;
    for (const key of [id.digits, `${id.digits}/${id.bank}`]) by.set(key, new Set([...(by.get(key) ?? []), subjectId]));
  };
  for (const a of await data.find("gab.bankAccount", {}, { take: 100000 })) {
    if (a.blocked) continue;
    add(a.accountNum, String(a.subjectId));
    add(a.iban, String(a.subjectId));
  }
  /** subjekty s účtem; null = účet nejde přečíst. S kódem banky přesně, bez kódu (starší výpis) jen podle čísla. */
  const subjectsOf = (v: unknown): string[] | null => {
    const id = accountIdentity(v);
    if (!id) return null;
    return [...(id.bank ? (by.get(`${id.digits}/${id.bank}`) ?? new Set<string>()) : (by.get(id.digits) ?? new Set<string>()))];
  };
  return { add, subjectsOf };
}
export type AccountIndex = Awaited<ReturnType<typeof accountIndex>>;

/** Údaje dárce z žádosti (řádek importu). */
export type DonorData = RecordData;

export interface FoundDonor {
  subjectId: string | null;
  customerId: string | null;
  /** podle čeho se dárce našel */
  by: "account" | "vs" | "regNo" | "email" | null;
  /** rozpory k ohlášení (účet a VS ukazují na různé dárce…) */
  issues: { label: string; params?: Record<string, string> }[];
}

/**
 * Hledání dárců pro dávku žádostí: číselníky jednou (účty, klíče VS, platby s VS, subjekty podle IČO a e-mailu),
 * párování v paměti. Nově založené karty se přidají (`remember`), takže další žádost téhož dárce v dávce ho najde.
 */
export class DonorFinder {
  private constructor(
    private readonly data: DataApi,
    readonly accounts: AccountIndex,
    private readonly keyByVs: Map<string, string>,
    private readonly paidByVs: Map<string, Set<string>>,
    private readonly subjectsByRegNo: Map<string, Set<string>>,
    private readonly subjectsByEmail: Map<string, Set<string>>,
    private readonly customersOf: Map<string, string[]>,
    private readonly subjectOfCustomer: Map<string, string>,
    readonly subjects: Map<string, RecordData>,
    readonly addresses: Map<string, RecordData>,
  ) {}

  static async load(data: DataApi, rows: DonorData[]): Promise<DonorFinder> {
    const uniq = (f: string, map: (v: unknown) => string = (v) => String(v)) => [...new Set(rows.map((r) => r[f]).filter((v) => !empty(v)).map(map))];
    const vss = uniq("vs");
    const regNos = uniq("regNo");
    const emails = uniq("email", (v) => String(v).trim());
    const accounts = await accountIndex(data);
    const keys = vss.length ? await data.find("xdar.donorKey", { vs: { in: vss } }, { take: 100000 }) : [];
    const pays = vss.length ? await data.find("xdar.payment", { vs: { in: vss }, direction: "in" }, { take: 100000 }) : [];
    const byReg = regNos.length ? await data.find("gab.subject", { regNo: { in: regNos } }, { take: 100000 }) : [];
    const byMail = emails.length ? await data.find("gab.subject", { email: { in: emails } }, { take: 100000 }) : [];
    const group = (list: RecordData[], key: (r: RecordData) => string, val: (r: RecordData) => string) => {
      const m = new Map<string, Set<string>>();
      for (const r of list) if (key(r)) m.set(key(r), new Set([...(m.get(key(r)) ?? []), val(r)]));
      return m;
    };
    const keyByVs = new Map(keys.map((k) => [String(k.vs), String(k.customerId)]));
    const paidByVs = group(
      pays.filter((p) => p.customerId),
      (p) => String(p.vs),
      (p) => String(p.customerId),
    );
    const subjectsByRegNo = group(byReg, (s) => String(s.regNo ?? ""), (s) => String(s.id));
    const subjectsByEmail = group(byMail, (s) => fold(s.email), (s) => String(s.id));
    // odběratelé a subjekty všech kandidátů najednou
    const customerIds = new Set([...keyByVs.values(), ...[...paidByVs.values()].flatMap((s) => [...s])]);
    const subjectIds = new Set([...byReg, ...byMail].map((s) => String(s.id)));
    for (const r of rows) for (const s of accounts.subjectsOf(r.bankAccount) ?? []) subjectIds.add(s);
    const custByIds = customerIds.size ? await data.find("ar.customer", { id: { in: [...customerIds] } }, { take: 100000 }) : [];
    for (const c of custByIds) subjectIds.add(String(c.subjectId));
    const custBySubj = subjectIds.size ? await data.find("ar.customer", { subjectId: { in: [...subjectIds] } }, { take: 100000 }) : [];
    const customersOf = new Map<string, string[]>();
    const subjectOfCustomer = new Map<string, string>();
    for (const c of [...custByIds, ...custBySubj]) {
      const s = String(c.subjectId);
      subjectOfCustomer.set(String(c.id), s);
      if (!(customersOf.get(s) ?? []).includes(String(c.id))) customersOf.set(s, [...(customersOf.get(s) ?? []), String(c.id)]);
    }
    const subjects = new Map<string, RecordData>();
    const addresses = new Map<string, RecordData>();
    if (subjectIds.size) {
      for (const s of await data.find("gab.subject", { id: { in: [...subjectIds] } }, { take: 100000 })) subjects.set(String(s.id), s);
      const addr = await data.find("gab.address", { subjectId: { in: [...subjectIds] } }, { take: 100000 });
      // sídlo / trvalá adresa má přednost
      for (const a of addr.sort((x, y) => Number(y.kind === "registered") - Number(x.kind === "registered"))) if (!addresses.has(String(a.subjectId))) addresses.set(String(a.subjectId), a);
    }
    return new DonorFinder(data, accounts, keyByVs, paidByVs, subjectsByRegNo, subjectsByEmail, customersOf, subjectOfCustomer, subjects, addresses);
  }

  /** Dárce žádosti: účet → VS → IČO → e-mail. */
  find(row: DonorData): FoundDonor {
    const issues: FoundDonor["issues"] = [];
    const single = (set: Iterable<string> | undefined | null) => {
      const a = [...(set ?? [])];
      return a.length === 1 ? a[0] : null;
    };
    const bySubject = (subjectId: string, by: FoundDonor["by"]): FoundDonor => ({ subjectId, customerId: this.customersOf.get(subjectId)?.[0] ?? null, by, issues });
    const byCustomer = (customerId: string, by: FoundDonor["by"]): FoundDonor => ({ subjectId: this.subjectOfCustomer.get(customerId) ?? null, customerId, by, issues });

    const accSubjects = row.bankAccount ? this.accounts.subjectsOf(row.bankAccount) : null;
    const vs = empty(row.vs) ? "" : String(row.vs);
    const vsCustomer = vs ? (this.keyByVs.get(vs) ?? single(this.paidByVs.get(vs))) : null;
    if (vs && !this.keyByVs.has(vs) && (this.paidByVs.get(vs)?.size ?? 0) > 1) issues.push({ label: "@XDAR:DnVsMany", params: { vs } });
    if (accSubjects && accSubjects.length > 1) issues.push({ label: "@XDAR:MsgSharedAccount", params: { account: String(row.bankAccount) } });
    if (accSubjects?.length === 1) {
      const found = bySubject(accSubjects[0], "account");
      if (vsCustomer && this.subjectOfCustomer.get(vsCustomer) !== accSubjects[0]) issues.push({ label: "@XDAR:DnConflict", params: { vs } });
      return found;
    }
    if (vsCustomer) return byCustomer(vsCustomer, "vs");
    const reg = empty(row.regNo) ? null : single(this.subjectsByRegNo.get(String(row.regNo)));
    if (reg) return bySubject(reg, "regNo");
    const mail = empty(row.email) ? null : single(this.subjectsByEmail.get(fold(row.email)));
    if (mail) return bySubject(mail, "email");
    return { subjectId: null, customerId: null, by: null, issues };
  }

  /** Nová / doplněná karta v dávce: další žádosti téhož dárce ji najdou (VS a účet zapisuje `registerKeys`). */
  remember(row: DonorData, subjectId: string, customerId: string, subject: RecordData, address: RecordData | null) {
    if (!empty(row.regNo)) this.subjectsByRegNo.set(String(row.regNo), new Set([subjectId]));
    if (!empty(row.email)) this.subjectsByEmail.set(fold(row.email), new Set([subjectId]));
    if (!(this.customersOf.get(subjectId) ?? []).includes(customerId)) this.customersOf.set(subjectId, [customerId, ...(this.customersOf.get(subjectId) ?? [])]);
    this.subjectOfCustomer.set(customerId, subjectId);
    this.subjects.set(subjectId, subject);
    if (address) this.addresses.set(subjectId, address);
  }

  vsOwner(vs: string) {
    return this.keyByVs.get(vs) ?? null;
  }

  setVs(vs: string, customerId: string) {
    this.keyByVs.set(vs, customerId);
  }
}

/** Hodnoty karty z žádosti: subjekt (vč. ext), adresa. Jen vyplněné údaje — prázdné kartu nemaže. */
function cardValues(row: DonorData) {
  const subject: RecordData = {};
  if (!empty(row.donorName)) subject.name = String(row.donorName).slice(0, 120);
  if (!empty(row.personType)) subject.type = row.personType === "organization" ? "organization" : "person";
  for (const f of ["regNo", "email", "country"]) if (!empty(row[f])) subject[f] = row[f];
  const ext: RecordData = {};
  if (!empty(row.birthDate)) ext.xdarBirthDate = row.birthDate;
  for (const [f, x] of [["showOnWeb", "xdarShowOnWeb"], ["showInReport", "xdarShowInReport"], ["showAmount", "xdarShowAmount"]] as const) if (row[f] === true || row[f] === false) ext[x] = row[f];
  const address: RecordData = {};
  if (!empty(row.city)) {
    address.city = row.city;
    address.street = row.street ?? null;
    address.zipCode = row.zip ?? null;
    address.country = row.country ?? "CZ";
  }
  return { subject, ext, address };
}

const LABEL: Record<string, string> = {
  name: "@XDAR:DonorName",
  type: "@XDAR:PartnerType",
  regNo: "@XDAR:RegNo",
  email: "@XDAR:Email",
  country: "@XDAR:Country",
  xdarBirthDate: "@XDAR:BirthDate",
  xdarShowOnWeb: "@XDAR:ShowOnWeb",
  xdarShowInReport: "@XDAR:ShowInReport",
  xdarShowAmount: "@XDAR:ShowAmount",
  street: "@XDAR:Street",
  city: "@XDAR:City",
  zipCode: "@XDAR:Zip",
};

const differs = (a: unknown, b: unknown) => {
  const x = empty(a) ? "" : String(a);
  const y = empty(b) ? "" : String(b);
  return x !== y && !(x === "false" && y === "") && !(x === "" && y === "false");
};

/** Změny karty, které žádost přinese („Ulice: Polní 2 → Polní 22“). */
export function cardChanges(t: (label: string, params?: Record<string, string>) => string, subject: RecordData, address: RecordData | null, row: DonorData): string[] {
  const v = cardValues(row);
  const show = (f: string, x: unknown) => (x === true ? t("@XDAR:Yes") : x === false ? t("@XDAR:No") : f === "type" ? t(x === "organization" ? "@XDAR:Organization" : "@XDAR:Person") : String(x ?? "–") || "–");
  const out: string[] = [];
  const ext = (subject.ext ?? {}) as RecordData;
  for (const [f, x] of Object.entries(v.subject)) if (differs(subject[f], x)) out.push(`${t(LABEL[f])}: ${show(f, subject[f])} → ${show(f, x)}`);
  for (const [f, x] of Object.entries(v.ext)) if (differs(ext[f], x)) out.push(`${t(LABEL[f])}: ${show(f, ext[f])} → ${show(f, x)}`);
  for (const f of ["street", "city", "zipCode"]) if (v.address.city && differs(address?.[f], v.address[f])) out.push(`${t(LABEL[f])}: ${show(f, address?.[f])} → ${show(f, v.address[f])}`);
  return out;
}

/** Zapíše na kartu nejnovější údaje žádosti; vrátí aktuální subjekt a adresu. */
export async function writeCard(data: DataApi, subjectId: string, address: RecordData | null, row: DonorData): Promise<{ subject: RecordData; address: RecordData | null }> {
  const v = cardValues(row);
  const subject = await data.update("gab.subject", subjectId, { ...v.subject, ...v.ext });
  let addr = address;
  if (v.address.city) {
    if (addr) {
      if (["street", "city", "zipCode", "country"].some((f) => differs(addr![f], v.address[f]))) addr = await data.update("gab.address", String(addr.id), v.address);
    } else addr = await data.create("gab.address", { subjectId, kind: "registered", ...v.address });
  }
  return { subject, address: addr };
}

/** Nová karta dárce: subjekt, adresa, odběratel (účet a VS zapíše `registerKeys`). */
export async function createDonor(data: DataApi, params: RecordData, row: DonorData) {
  const v = cardValues(row);
  const subject = await data.create("gab.subject", { type: "person", ...v.subject, ...v.ext });
  const address = v.address.city ? await data.create("gab.address", { subjectId: subject.id, kind: "registered", ...v.address }) : null;
  const customer = await newCustomer(data, params, String(subject.id));
  return { subject, address, customer };
}

export async function newCustomer(data: DataApi, params: RecordData, subjectId: string): Promise<RecordData> {
  return data.create("ar.customer", { subjectId, ...(params.customerGroupId ? { groupId: params.customerGroupId } : {}) });
}

/**
 * Klíče dárce z žádosti: VS do klíčů dárců, účet do adresáře. Patří-li jinému dárci, nic se nemění a vrátí se rozpor.
 */
export async function registerKeys(data: DataApi, finder: DonorFinder, customerId: string, subjectId: string, row: DonorData): Promise<FoundDonor["issues"]> {
  const issues: FoundDonor["issues"] = [];
  if (!empty(row.vs)) {
    const vs = String(row.vs);
    const owner = finder.vsOwner(vs);
    if (!owner) {
      const [have] = await data.find("xdar.donorKey", { vs }, { take: 1 });
      if (!have) {
        await data.create("xdar.donorKey", { vs, customerId });
        finder.setVs(vs, customerId);
      } else if (String(have.customerId) !== customerId) issues.push({ label: "@XDAR:DnVsOther", params: { vs } });
    } else if (owner !== customerId) issues.push({ label: "@XDAR:DnVsOther", params: { vs } });
  }
  if (row.bankAccount) {
    const subs = finder.accounts.subjectsOf(row.bankAccount);
    if (subs && !subs.length) {
      await data.create("gab.bankAccount", { subjectId, accountNum: String(row.bankAccount) });
      finder.accounts.add(row.bankAccount, subjectId);
    } else if (subs && !subs.includes(subjectId)) issues.push({ label: "@XDAR:DnAccountOther", params: { account: String(row.bankAccount) } });
  }
  return issues;
}

/** Údaje dárce na potvrzení: jméno, adresa, identifikace (datum narození / IČO). */
export async function donorSnapshot(data: DataApi, customerId: string) {
  const c = await data.get("ar.customer", customerId);
  const s = c?.subjectId ? await data.get("gab.subject", String(c.subjectId)) : null;
  const addrs = s ? await data.find("gab.address", { subjectId: s.id }, { take: 10 }) : [];
  const a = addrs.find((x) => x.kind === "registered") ?? addrs[0] ?? null;
  const num = a ? [a.houseNo, a.orientNo].filter(Boolean).join("/") : "";
  // PSČ jednotně „160 00“ (CZ/SK pětimístné bez mezery z webu)
  const zip = String(a?.zipCode ?? "").trim().replace(/^(\d{3})\s?(\d{2})$/, "$1 $2");
  const address = a ? [`${String(a.street ?? "")} ${num}`.trim(), `${zip} ${String(a.city ?? "")}`.trim()].filter(Boolean).join(", ") : "";
  const ext = (s?.ext ?? {}) as RecordData;
  return {
    name: String(s?.name ?? ""),
    address,
    regNo: String(s?.regNo ?? ""),
    birthDate: empty(ext.xdarBirthDate) ? "" : String(ext.xdarBirthDate).slice(0, 10),
    email: String(s?.email ?? ""),
  };
}

// ---------------------------------------------------------------------------
// Kontrola, že žádost a karta dárce patří k sobě
// ---------------------------------------------------------------------------

/** Porovnávací tvar textu: bez diakritiky, malá písmena, jedna mezera, bez interpunkce. */
const norm = (v: unknown) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[.,;/\\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Akademické tituly a hodnosti — v porovnání jména se k nim nepřihlíží (na výpisu je titul, na kartě ne). */
const TITLES = new Set(["ing", "bc", "bca", "mgr", "mga", "mudr", "mddr", "mvdr", "judr", "rndr", "phdr", "paeddr", "pharmdr", "thdr", "thlic", "licth", "prof", "doc", "dr", "csc", "drsc", "phd", "ph", "dis", "mba", "lldr", "llm", "arch"]);

/** Slova jména k porovnání: bez titulů a bez iniciál, setříděná — „Jan Novák“ a „Novák Jan“ je stejný člověk. */
const nameWords = (v: unknown) => norm(v).split(" ").filter((w) => w.length > 1 && !TITLES.has(w)).sort();

/** Jméno jako setříděná slova — „Jan Novák“ a „Novák Jan“ je stejný člověk, titul ani čárka nevadí. */
export const nameKey = (v: unknown) => nameWords(v).join(" ");

/** Adresa jako setříděná slova (ulice i číslo popisné dohromady), PSČ jen číslice. */
// pozor: na rozdíl od jména se u adresy krátká slova zahodit nesmějí — „Polní 5“ a „Polní 9“ není totéž
const addressKey = (street: unknown, city: unknown, zip: unknown) =>
  [norm(`${String(street ?? "")} ${String(city ?? "")}`).split(" ").filter(Boolean).sort().join(" "), String(zip ?? "").replace(/\D/g, "")].join("|");

/** Jméno a adresa karty dárce po částech (pro porovnání se žádostí). */
export async function cardFacts(data: DataApi, customerId: string): Promise<{ name: string; street: string; city: string; zip: string } | null> {
  const c = await data.get("ar.customer", customerId);
  const s = c?.subjectId ? await data.get("gab.subject", String(c.subjectId)) : null;
  if (!s) return null;
  const addrs = await data.find("gab.address", { subjectId: s.id }, { take: 10 });
  const a = addrs.find((x) => x.kind === "registered") ?? addrs[0] ?? null;
  const num = a ? [a.houseNo, a.orientNo].filter(Boolean).join("/") : "";
  return {
    name: String(s.name ?? ""),
    street: `${String(a?.street ?? "")} ${num}`.trim(),
    city: String(a?.city ?? ""),
    zip: String(a?.zipCode ?? ""),
  };
}

/**
 * Jméno plátce z výpisu sedí na kartu? Banka ho ořezává na 20 znaků a píše ho v libovolném pořadí,
 * takže stačí, když se každé slovo plátce potká se slovem karty (jedno je začátkem druhého).
 */
export function payerFits(payer: string, cardName: string): boolean {
  const a = nameWords(payer);
  const b = nameWords(cardName);
  if (!a.length || !b.length) return true;
  return a.every((w) => b.some((x) => x.startsWith(w) || w.startsWith(x)));
}

export interface MatchCheck {
  state: "unknown" | "ok" | "name" | "address";
  note: string;
}

/**
 * Sedí žádost na kartu dárce? Porovnává jméno a adresu ze žádosti a jména plátců připojených plateb
 * s kartou. Chybějící údaj se nepovažuje za rozpor — porovnává se jen to, co obě strany mají.
 */
export function matchCheck(t: (label: string, params?: Record<string, string>) => string, card: { name: string; street: string; city: string; zip: string } | null, request: RecordData | null, payerNames: string[]): MatchCheck {
  if (!card) return { state: "unknown", note: t("@XDAR:MtNoCard") };
  const notes: string[] = [];
  let name = false;
  let address = false;
  const diff = (label: string, a: string, b: string) => notes.push(`${t(label)}: ${a} → ${b}`);

  if (request && String(request.donorName ?? "").trim() && nameKey(request.donorName) !== nameKey(card.name)) {
    name = true;
    diff("@XDAR:DonorName", String(request.donorName), card.name);
  }
  if (request && String(request.city ?? "").trim()) {
    const want = addressKey(request.street, request.city, request.zip);
    if (want !== addressKey(card.street, card.city, card.zip)) {
      address = true;
      diff("@XDAR:Address", [request.street, request.zip, request.city].filter(Boolean).join(" "), [card.street, card.zip, card.city].filter(Boolean).join(" "));
    }
  }
  for (const p of payerNames) {
    if (!p.trim() || payerFits(p, card.name)) continue;
    name = true;
    diff("@XDAR:CounterName", p, card.name);
  }
  if (!request && !payerNames.length) return { state: "unknown", note: t("@XDAR:MtNothingToCheck") };
  return { state: name ? "name" : address ? "address" : "ok", note: notes.join("; ").slice(0, 500) };
}
