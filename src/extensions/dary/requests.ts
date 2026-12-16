/**
 * Rozšíření Dary, etapa 2: žádosti o potvrzení daru.
 *
 * - Žádost z webu (`xdar.webRequest`) = řádek exportu webového formuláře. Import ji porovná s dřívějším stavem
 *   (ID žádosti, jinak otisk řádku): nová / beze změny / změněná (přepis jen s potvrzením) / chybná.
 * - Dárce: import najde kartu v adresáři (účet → VS → IČO → e-mail, `donors.ts`), přepíše ji nejnovějšími údaji,
 *   jinak založí subjekt s odběratelem. VS a účet z žádosti si dárce pamatuje (platby podle nich najdou kartu).
 * - Žádost o dar (`xdar.request`) = dárce × kalendářní rok. Připojené platby (`xdar.requestPayment`) = jeho příchozí
 *   dary v období (podle karty a VS dárce); jedna platba patří nejvýš jedné žádosti. Z žádosti se vystaví potvrzení
 *   o daru (tisková sestava, Odeslat e-mailem) — vystavená je zamčená a nese údaje dárce z okamžiku vystavení.
 */
import { createHash } from "node:crypto";
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { UserError, type ActionFile, type ActionOutcome, type DataApi, type EventContext, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { defineObject } from "@/core/object";
import { fromCents, toCents } from "@/core/money";
import { accountIdentity, DarPartnerType, donorName } from "./model";
import { cardChanges, cardFacts, createDonor, DonorFinder, donorSnapshot, matchCheck, newCustomer, registerKeys, writeCard, type FoundDonor, type MatchCheck } from "./donors";

/** porovnání názvů sloupců a textů: bez diakritiky, velikosti a oddělovačů */
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

export const RequestKind = defineEnum({
  id: "XDarRequestKind",
  label: "@XDAR:RequestKind",
  values: [
    { value: "single", label: "@XDAR:KindSingle" },
    { value: "summary", label: "@XDAR:KindSummary" },
  ],
});
export const RequestStatus = defineEnum({
  id: "XDarRequestStatus",
  label: "@XDAR:RequestStatus",
  values: [
    { value: "waiting", label: "@XDAR:RqWaiting" },
    { value: "review", label: "@XDAR:RqReview", color: "warning" },
    { value: "matched", label: "@XDAR:RqMatched", color: "brand" },
    { value: "issued", label: "@XDAR:RqIssued", color: "success" },
    { value: "cancelled", label: "@XDAR:RqCancelled" },
  ],
});
/**
 * Shoda údajů žádosti s kartou dárce — vedle stavu žádosti (ten řídí postup Čeká → Spárováno → Vystaveno).
 * Jen upozorňuje, vystavení potvrzení neblokuje.
 */
export const MatchState = defineEnum({
  id: "XDarMatchState",
  label: "@XDAR:MatchState",
  values: [
    { value: "unknown", label: "@XDAR:MtUnknown" },
    { value: "ok", label: "@XDAR:MtOk", color: "success" },
    { value: "name", label: "@XDAR:MtName", color: "warning" },
    { value: "address", label: "@XDAR:MtAddress", color: "warning" },
  ],
});
export const ImportLineStatus = defineEnum({
  id: "XDarImportStatus",
  label: "@XDAR:ImportStatus",
  values: [
    { value: "new", label: "@XDAR:ImNew" },
    { value: "same", label: "@XDAR:ImSame" },
    { value: "changed", label: "@XDAR:ImChanged" },
    { value: "error", label: "@XDAR:ImError" },
    { value: "done", label: "@XDAR:ImDone" },
  ],
});

const S = (id: string, label: string, maxLength: number) => defineEdt({ id, kind: "string", label, maxLength });
const OPEN = ["waiting", "review", "matched"];

// pole žádosti z webu, která přicházejí ze souboru (pořadí = otisk řádku)
const DATA_FIELDS = ["externalId", "requestedAt", "docType", "kind", "personType", "firstName", "lastName", "donorName", "birthDate", "regNo", "street", "city", "zip", "country", "email", "bankAccount", "vs", "periodFrom", "periodTo", "giftDate", "expectedAmount", "currency", "frequency", "months", "showOnWeb", "showInReport", "showAmount"] as const;

export const webRequest = defineObject({
  // Import = export z webového formuláře přes dávku Import žádostí (náhled, Použít)
  importVia: { object: "xdar.importBatch", action: "load" },
  id: "xdar.webRequest",
  table: "xdar_web_request",
  label: "@XDAR:WebRequest",
  labelPlural: "@XDAR:WebRequests",
  scope: "company",
  fields: {
    /** identifikátor žádosti ve zdroji (formulář na webu); bez něj otisk řádku */
    externalId: { edt: S("XDarExternalId", "@XDAR:ExternalId", 80), readOnly: true },
    source: { edt: S("XDarSourceFile", "@XDAR:SourceFile", 200), readOnly: true },
    requestedAt: { edt: Edts.TransDate, label: "@XDAR:RequestedAt", readOnly: true },
    docType: { edt: S("XDarDocType", "@XDAR:DocType", 80), readOnly: true },
    kind: { edt: enumEdt(RequestKind), readOnly: true },
    personType: { edt: enumEdt(DarPartnerType), readOnly: true },
    firstName: { edt: S("XDarFirstName", "@XDAR:FirstName", 60), readOnly: true },
    lastName: { edt: S("XDarLastName", "@XDAR:LastName", 60), readOnly: true },
    donorName: { edt: S("XDarDonorName", "@XDAR:DonorName", 120), mandatory: true, readOnly: true },
    birthDate: { edt: Edts.TransDate, label: "@XDAR:BirthDate", readOnly: true },
    regNo: { edt: Edts.RegNo, readOnly: true },
    street: { edt: S("XDarStreet", "@XDAR:Street", 120), readOnly: true },
    city: { edt: S("XDarCity", "@XDAR:City", 80), readOnly: true },
    zip: { edt: S("XDarZip", "@XDAR:Zip", 10), readOnly: true },
    country: { edt: Edts.CountryCode, readOnly: true },
    email: { edt: Edts.Email, readOnly: true },
    bankAccount: { edt: S("XDarBankAccount", "@XDAR:BankAccount", 60), readOnly: true },
    /** celý variabilní symbol (text, vč. vodicích nul) */
    vs: { edt: S("XDarRqVs", "@XDAR:Vs", 10), readOnly: true },
    periodFrom: { edt: Edts.TransDate, label: "@XDAR:PeriodFrom", readOnly: true },
    periodTo: { edt: Edts.TransDate, label: "@XDAR:PeriodTo", readOnly: true },
    giftDate: { edt: Edts.TransDate, label: "@XDAR:GiftDate", readOnly: true },
    expectedAmount: { edt: Edts.Amount, label: "@XDAR:ExpectedAmount", readOnly: true },
    currency: { edt: S("XDarCurrency", "@XDAR:Currency", 3), readOnly: true },
    frequency: { edt: S("XDarFrequency", "@XDAR:Frequency", 40), readOnly: true },
    months: { edt: Edts.Int, label: "@XDAR:Months", readOnly: true },
    showOnWeb: { edt: Edts.NoYes, label: "@XDAR:ShowOnWeb", readOnly: true },
    showInReport: { edt: Edts.NoYes, label: "@XDAR:ShowInReport", readOnly: true },
    showAmount: { edt: Edts.NoYes, label: "@XDAR:ShowAmount", readOnly: true },
    customerId: { edt: refEdt("ar.customer", "@XDAR:Donor"), optionalRef: true, readOnly: true },
    requestId: { edt: refEdt("xdar.request", "@XDAR:Request"), readOnly: true },
    message: { edt: S("XDarWrMessage", "@XDAR:Message", 500), readOnly: true },
    rowHash: { edt: S("XDarRowHash", "@XDAR:RowHash", 64), readOnly: true },
  },
  titleField: "donorName",
  list: ["requestedAt", "donorName", "personType", "vs", "bankAccount", "docType", "giftDate", "expectedAmount", "customerId", "requestId", "message"],
  form: [
    { label: "@SYS:General", fields: ["requestedAt", "docType", "kind", "giftDate", "expectedAmount", "currency", "frequency", "months", "periodFrom", "periodTo", "customerId", "requestId", "message"] },
    { label: "@XDAR:DonorTab", fields: ["personType", "donorName", "firstName", "lastName", "birthDate", "regNo", "street", "city", "zip", "country", "email", "bankAccount", "vs"] },
    { label: "@XDAR:Publicity", fields: ["showOnWeb", "showInReport", "showAmount"] },
    { label: "@XDAR:Source", fields: ["externalId", "source"] },
  ],
  unique: [["externalId"]],
  defaultSort: { field: "requestedAt", dir: "desc" },
  systemOnly: true,
});

export const request = defineObject({
  // Import (export žádostí z webového formuláře): dávka Import žádostí s náhledem, pak Použít
  importVia: { object: "xdar.importBatch", action: "load" },
  id: "xdar.request",
  table: "xdar_request",
  label: "@XDAR:Request",
  labelPlural: "@XDAR:Requests",
  scope: "company",
  numberSeq: { field: "requestNum", seq: "XDARREQ" },
  fields: {
    requestNum: { edt: S("XDarRequestNum", "@XDAR:RequestNum", 20), readOnly: true },
    customerId: { edt: refEdt("ar.customer", "@XDAR:Donor"), mandatory: true },
    year: { edt: defineEdt({ id: "XDarYear", kind: "int", label: "@XDAR:Year", align: "right" }), mandatory: true },
    periodFrom: { edt: Edts.TransDate, label: "@XDAR:PeriodFrom", mandatory: true },
    periodTo: { edt: Edts.TransDate, label: "@XDAR:PeriodTo", mandatory: true },
    status: { edt: enumEdt(RequestStatus), mandatory: true, default: "waiting", readOnly: true },
    message: { edt: S("XDarRqMessage", "@XDAR:Message", 500), readOnly: true },
    matchedAmount: { edt: Edts.Amount, label: "@XDAR:MatchedAmount", readOnly: true },
    /** kontrola, že žádost a karta dárce patří k sobě (jméno, adresa) — jen upozornění */
    matchState: { edt: enumEdt(MatchState), label: "@XDAR:MatchState", default: "unknown", readOnly: true },
    matchNote: { edt: S("XDarRqMatchNote", "@XDAR:MatchNote", 500), readOnly: true },
    // potvrzení: datum vystavení a údaje dárce v okamžiku vystavení (opakovaný tisk = stejné potvrzení)
    issueDate: { edt: Edts.TransDate, label: "@XDAR:IssueDate", readOnly: true },
    donorName: { edt: S("XDarRqDonor", "@XDAR:DonorName", 120), readOnly: true },
    donorAddress: { edt: S("XDarRqAddress", "@XDAR:Address", 250), readOnly: true },
    donorRegNo: { edt: Edts.RegNo, readOnly: true },
    donorBirthDate: { edt: Edts.TransDate, label: "@XDAR:BirthDate", readOnly: true },
    emailedAt: { edt: Edts.DateTime, label: "@XDAR:EmailedAt", readOnly: true },
    emailedTo: { edt: S("XDarRqEmailedTo", "@XDAR:EmailedTo", 254), readOnly: true },
    notes: { edt: Edts.Notes },
  },
  titleField: "requestNum",
  list: ["requestNum", "customerId", "year", "periodFrom", "periodTo", "matchedAmount", "status", "matchState", "message", "issueDate", "emailedAt"],
  // hlavička jen to podstatné (bez platby a karty zůstane prázdná), podrobnosti žádosti jsou v řádcích
  form: [
    { label: "@SYS:General", fields: ["requestNum", "customerId", "year", "periodFrom", "periodTo", "matchedAmount", "status"] },
    { label: "@XDAR:MatchState", fields: ["matchState", "matchNote", "message"] },
    { label: "@XDAR:Confirmation", fields: ["issueDate", "donorName", "donorAddress", "donorRegNo", "donorBirthDate", "emailedAt", "emailedTo"] },
    { label: "@SYS:Notes", fields: ["notes"] },
  ],
  lines: [
    { object: "xdar.requestPayment", field: "requestId", label: "@XDAR:LinkedPayments", columns: ["paymentId", "date", "amount", "vs", "counterAccount", "manual", "reason", "linkedBy", "linkedAt"] },
    { object: "xdar.webRequest", field: "requestId", label: "@XDAR:WebRequests", owned: false, columns: ["requestedAt", "docType", "donorName", "vs", "bankAccount", "giftDate", "expectedAmount", "message"] },
  ],
  indexes: [["customerId", "year"]],
  defaultSort: { field: "requestNum", dir: "desc" },
  lockedWhen: { field: "status", equals: "issued" },
  actions: [
    { id: "match", label: "@XDAR:Match", bulk: true, when: { field: "status", in: OPEN } },
    { id: "issue", label: "@XDAR:Issue", bulk: true, when: { field: "status", equals: "matched" } },
    { id: "email", label: "@XDAR:IssueAndSend", outside: true, module: "int", bulk: true, group: "print", when: { field: "status", in: ["matched", "issued"] } },
    { id: "cancel", label: "@XDAR:Cancel", group: "more", when: { field: "status", in: OPEN } },
  ],
  mail: { numField: "requestNum", amountField: "matchedAmount", dateField: "issueDate", subject: "@XDAR:MailSubject", body: "@XDAR:MailBody", prepare: "issue" },
});

export const requestPayment = defineObject({
  id: "xdar.requestPayment",
  table: "xdar_request_payment",
  label: "@XDAR:LinkedPayment",
  labelPlural: "@XDAR:LinkedPayments",
  scope: "company",
  fields: {
    requestId: { edt: refEdt("xdar.request", "@XDAR:Request"), mandatory: true },
    paymentId: { edt: refEdt("xdar.payment", "@XDAR:Payment"), mandatory: true },
    date: { edt: Edts.TransDate, readOnly: true },
    amount: { edt: Edts.Amount, readOnly: true },
    vs: { edt: S("XDarRpVs", "@XDAR:Vs", 10), readOnly: true },
    counterAccount: { edt: S("XDarRpCounter", "@XDAR:CounterAccount", 60), readOnly: true },
    /** připojeno ručně (ne párováním) — kdo, kdy, proč */
    manual: { edt: Edts.NoYes, label: "@XDAR:Manual", readOnly: true },
    reason: { edt: S("XDarRpReason", "@XDAR:Reason", 255) },
    linkedBy: { edt: S("XDarRpBy", "@XDAR:LinkedBy", 120), readOnly: true },
    linkedAt: { edt: Edts.DateTime, label: "@XDAR:LinkedAt", readOnly: true },
  },
  titleField: "date",
  list: ["paymentId", "date", "amount", "vs", "counterAccount", "manual", "reason", "linkedBy", "linkedAt"],
  form: [{ label: "@SYS:General", fields: ["requestId", "paymentId", "date", "amount", "vs", "counterAccount", "manual", "reason", "linkedBy", "linkedAt"] }],
  unique: [["paymentId"]],
});

export const importBatch = defineObject({
  // Import v seznamu dávek = načíst soubor do nové dávky (ne import dávek jako záznamů)
  importVia: { object: "xdar.importBatch", action: "load" },
  id: "xdar.importBatch",
  table: "xdar_import_batch",
  label: "@XDAR:ImportBatch",
  labelPlural: "@XDAR:ImportBatches",
  scope: "company",
  dataKind: "trans",
  fields: {
    fileName: { edt: S("XDarImFile", "@XDAR:SourceFile", 200), readOnly: true },
    loadedAt: { edt: Edts.DateTime, label: "@XDAR:LoadedAt", readOnly: true },
    summary: { edt: S("XDarImSummary", "@XDAR:Summary", 500), readOnly: true },
    applied: { edt: Edts.NoYes, label: "@XDAR:Applied", readOnly: true },
  },
  titleField: "fileName",
  list: ["fileName", "loadedAt", "summary", "applied"],
  form: [{ label: "@SYS:General", fields: ["fileName", "loadedAt", "summary", "applied"] }],
  lines: [{ object: "xdar.importLine", field: "batchId", label: "@XDAR:ImportLines", owned: true, columns: ["rowNum", "status", "apply", "donorName", "vs", "donor", "customerId", "requestId", "message"] }],
  defaultSort: { field: "loadedAt", dir: "desc" },
  actions: [
    { id: "load", label: "@XDAR:Load", upload: ".csv,.xlsx,.xls,.txt" },
    // hromadně ze seznamu dávek: víc souborů naráz (dávky se použijí od nejstarší).
    // Bez omezení na nezapsané dávky: zápis sám pozná, že není co dělat, a u zapsané dávky umí dopočítat
    // žádost o dar, která mezitím zmizela. S omezením šlo jednou zapsanou dávku zopakovat jen smazáním.
    { id: "apply", label: "@XDAR:ApplyImport", bulk: true },
  ],
});

export const importLine = defineObject({
  id: "xdar.importLine",
  table: "xdar_import_line",
  label: "@XDAR:ImportLine",
  labelPlural: "@XDAR:ImportLines",
  scope: "company",
  fields: {
    batchId: { edt: refEdt("xdar.importBatch", "@XDAR:ImportBatch"), mandatory: true, readOnly: true },
    rowNum: { edt: Edts.Int, label: "@XDAR:RowNum", readOnly: true },
    status: { edt: enumEdt(ImportLineStatus), mandatory: true, default: "new", readOnly: true },
    /** změněnou žádost přepsat (uživatel potvrdí po prohlédnutí změn) */
    apply: { edt: Edts.NoYes, label: "@XDAR:Overwrite" },
    externalId: { edt: S("XDarIlExt", "@XDAR:ExternalId", 80), readOnly: true },
    donorName: { edt: S("XDarIlName", "@XDAR:DonorName", 120), readOnly: true },
    vs: { edt: S("XDarIlVs", "@XDAR:Vs", 10), readOnly: true },
    /** dárce v adresáři: nalezený (podle čeho) / nový — krátce do mřížky */
    donor: { edt: S("XDarIlDonor", "@XDAR:DonorCard", 250), readOnly: true },
    /** rozpis změn karty („Ulice: Polní 2 → Polní 22“) — dlouhý text, jen v podrobnostech řádku */
    donorChanges: { edt: S("XDarIlChanges", "@XDAR:CardChanges", 1000), readOnly: true },
    message: { edt: S("XDarIlMsg", "@XDAR:Message", 1000), readOnly: true },
    values: { edt: defineEdt({ id: "XDarIlValues", kind: "text", label: "@XDAR:Values" }), readOnly: true },
    webRequestId: { edt: refEdt("xdar.webRequest", "@XDAR:WebRequest"), optionalRef: true, readOnly: true },
    customerId: { edt: refEdt("ar.customer", "@XDAR:Donor"), optionalRef: true, readOnly: true },
    requestId: { edt: refEdt("xdar.request", "@XDAR:Request"), optionalRef: true, readOnly: true },
  },
  titleField: "rowNum",
  list: ["rowNum", "status", "apply", "donorName", "vs", "donor", "customerId", "requestId", "message"],
  form: [
    { label: "@SYS:General", fields: ["batchId", "rowNum", "status", "apply", "externalId", "donorName", "vs", "webRequestId", "customerId", "requestId"] },
    { label: "@XDAR:DonorCard", fields: ["donor", "donorChanges", "message"] },
  ],
  defaultSort: { field: "rowNum", dir: "asc" },
});

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/** Sloupce souboru → pole žádosti (návrh ze zadání i export webového formuláře). */
const COLUMNS: Record<string, string[]> = {
  externalId: ["zadost_id", "ID žádosti", "id", "external_id"],
  requestedAt: ["Datum a čas žádosti", "datum_zadosti", "Datum žádosti"],
  docType: ["Doklad", "druh_dokladu"],
  kindRaw: ["druh_potvrzeni", "Druh potvrzení"],
  personType: ["typ_osoby", "Typ dárce", "Typ osoby"],
  firstName: ["Jméno", "jmeno"],
  lastName: ["Příjmení", "prijmeni"],
  donorName: ["nazev_darce", "Název dárce", "Název firmy nebo organizace", "nazev"],
  birthDate: ["Datum narození", "datum_narozeni"],
  regNo: ["ico", "IČO", "IČ"],
  street: ["ulice", "Ulice a číslo popisné", "Ulice"],
  city: ["obec", "Obec", "Město"],
  zip: ["psc", "PSČ"],
  country: ["stat", "Stát", "Země"],
  email: ["email", "E-mail"],
  bankAccount: ["bankovni_ucet", "Číslo účtu odesílatele", "Bankovní účet", "Číslo účtu"],
  vs: ["variabilni_symbol", "Variabilní symbol", "VS"],
  periodFrom: ["obdobi_od", "Období od"],
  periodTo: ["obdobi_do", "Období do"],
  giftDate: ["Datum daru", "datum_daru"],
  expectedAmount: ["ocekavana_castka", "Částka", "castka"],
  currency: ["mena", "Měna"],
  frequency: ["Četnost", "cetnost"],
  months: ["Počet měsíců", "pocet_mesicu"],
  showOnWeb: ["Jméno na webu"],
  showInReport: ["Jméno ve výroční zprávě"],
  showAmount: ["Výše daru"],
};

/** ano / ne ze souboru; prázdné = neuvedeno (kartu nemění) */
const yesNo = (v: string) => (!v.trim() ? null : /^(ano|a|yes|y|1|true|x)$/i.test(v.trim()));

/** Datum z textu souboru: RRRR-MM-DD (i s časem), D.M.RRRR (i s časem); jinak null. */
export function parseDay(v: string): string | null {
  const s = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague" }).format(new Date());

/** Řádek souboru → hodnoty žádosti z webu a chyby. */
export function requestFromRow(get: (field: string) => string): { values: RecordData; errors: string[] } {
  const errors: string[] = [];
  const v: RecordData = {};
  const txt = (f: string, max: number) => {
    const x = get(f).replace(/\s+/g, " ").trim();
    v[f] = x ? x.slice(0, max) : null;
  };
  txt("externalId", 80);
  txt("docType", 80);
  txt("firstName", 60);
  txt("lastName", 60);
  txt("street", 120);
  txt("city", 80);
  txt("email", 120);
  txt("frequency", 40);
  const p = norm(get("personType"));
  v.personType = /^(po|pravnick|firma|organizac|company)/.test(p) ? "organization" : "person";
  const org = donorName(get("donorName"));
  const person = [get("firstName"), get("lastName")].map((x) => x.trim()).filter(Boolean).join(" ");
  v.donorName = (v.personType === "organization" ? org || person : person || org) || null;
  if (!v.donorName) errors.push("@XDAR:ErrName");
  const regNo = get("regNo").replace(/\s/g, "");
  v.regNo = regNo ? regNo.padStart(8, "0").slice(-8) : null;
  if (regNo && !/^\d{1,8}$/.test(regNo)) errors.push("@XDAR:ErrRegNo");
  v.zip = get("zip").replace(/\s/g, "").slice(0, 10) || null;
  v.country = (get("country").trim().toUpperCase().slice(0, 2) || "CZ").replace(/^ČE|^CE/, "CZ");
  const vs = get("vs").replace(/\s/g, "");
  v.vs = vs || null;
  if (vs && !/^\d{1,10}$/.test(vs)) errors.push("@XDAR:ErrVs");
  const acc = get("bankAccount").replace(/\s/g, "");
  v.bankAccount = acc || null;
  if (acc && !accountIdentity(acc)) errors.push("@XDAR:ErrAccount");
  if (!vs && !acc) errors.push("@XDAR:ErrNoKey");
  for (const f of ["requestedAt", "birthDate", "periodFrom", "periodTo", "giftDate"]) {
    const raw = get(f);
    v[f] = raw.trim() ? parseDay(raw) : null;
    if (raw.trim() && !v[f]) errors.push("@XDAR:ErrDate");
  }
  const amount = get("expectedAmount").replace(/\s/g, "").replace(",", ".");
  v.expectedAmount = amount && Number.isFinite(Number(amount)) ? Number(amount).toFixed(2) : null;
  v.currency = get("currency").trim().toUpperCase().slice(0, 3) || null;
  const months = parseInt(get("months"), 10);
  v.months = Number.isFinite(months) ? months : null;
  // souhrnné: druh potvrzení, nebo opakovaný dar (četnost jiná než jednorázově)
  const kind = norm(get("kindRaw"));
  const freq = norm(get("frequency"));
  v.kind = /souhrn|summary|rocni/.test(kind) || (!!freq && !/jednoraz|once/.test(freq)) ? "summary" : "single";
  for (const f of ["showOnWeb", "showInReport", "showAmount"]) v[f] = yesNo(get(f));
  if (v.periodFrom && v.periodTo && String(v.periodTo) < String(v.periodFrom)) errors.push("@XDAR:ErrPeriod");
  return { values: v, errors: [...new Set(errors)] };
}

/** Rok žádosti: datum daru, jinak datum žádosti, jinak dnes. */
const yearOf = (v: RecordData) => Number(String(v.giftDate ?? v.requestedAt ?? today()).slice(0, 4));

/** Otisk řádku = přesná shoda obsahu (žádost bez ID ze zdroje). */
export const rowHash = (v: RecordData) => createHash("sha256").update(DATA_FIELDS.filter((f) => f !== "externalId").map((f) => String(v[f] ?? "")).join("\u001f")).digest("hex");

const same = (a: unknown, b: unknown) => {
  // neuvedené ano / ne se uloží jako ne
  const x = a === null || a === undefined || a === "" || a === false ? "" : String(a);
  const y = b === null || b === undefined || b === "" || b === false ? "" : String(b);
  if (x === y) return true;
  const n = Number(x);
  return x !== "" && y !== "" && Number.isFinite(n) && n === Number(y);
};

const LABEL_OF: Record<string, string> = { externalId: "ExternalId", requestedAt: "RequestedAt", docType: "DocType", kind: "RequestKind", personType: "PartnerType", firstName: "FirstName", lastName: "LastName", donorName: "DonorName", birthDate: "BirthDate", regNo: "RegNo", street: "Street", city: "City", zip: "Zip", country: "Country", email: "Email", bankAccount: "BankAccount", vs: "Vs", periodFrom: "PeriodFrom", periodTo: "PeriodTo", giftDate: "GiftDate", expectedAmount: "ExpectedAmount", currency: "Currency", frequency: "Frequency", months: "Months", showOnWeb: "ShowOnWeb", showInReport: "ShowInReport", showAmount: "ShowAmount" };
const fieldLabel = (f: string) => `@XDAR:${LABEL_OF[f] ?? f}`;

const issueText = (t: EventContext["t"], list: FoundDonor["issues"]) => list.map((i) => t(i.label, i.params));

/**
 * Dárce řádku pro náhled: do mřížky krátce (nový / nalezený podle čeho), rozpis změn karty zvlášť —
 * slepený do jednoho sloupce se nedal přečíst.
 */
function donorPreview(t: EventContext["t"], finder: DonorFinder, values: RecordData): { text: string; changes: string; customerId: string | null; issues: string[] } {
  const f = finder.find(values);
  const issues = issueText(t, f.issues);
  if (!f.subjectId) return { text: t("@XDAR:DnNew"), changes: "", customerId: null, issues };
  const subject = finder.subjects.get(f.subjectId) ?? {};
  const changes = cardChanges(t, subject, finder.addresses.get(f.subjectId) ?? null, values);
  const head = t("@XDAR:DnFound", { name: String(subject.name ?? ""), by: t(`@XDAR:DnBy_${f.by}`) });
  return { text: `${head}; ${t(changes.length ? "@XDAR:DnChanges" : "@XDAR:DnNoChange")}`, changes: changes.join("; "), customerId: f.customerId, issues };
}

async function loadBatch(ctx: EventContext, batch: RecordData, file?: ActionFile) {
  if (!file) throw new UserError("@SYS:Required");
  if (batch.applied) throw new UserError("@SYS:Locked");
  const data = ctx.data;
  const t = ctx.t;
  // čtení souborů je serverová knihovna (CSV, Excel) — načte se až při importu, registr ji nepotřebuje
  const { readTable } = await import("@/server/import");
  let table = await readTable(file.name, file.data);
  // chybný export webu: Excel s jedinou buňkou, v ní celé CSV v base64 → přečíst to CSV
  const only = table.headers.length === 1 && !table.rows.length ? table.headers[0].trim() : "";
  if (only.length > 40 && /^[A-Za-z0-9+/=\s]+$/.test(only)) {
    const csv = Buffer.from(only, "base64");
    if (/[;,]/.test(csv.subarray(0, 200).toString("utf8"))) table = await readTable("export.csv", csv);
  }
  const idx = new Map<string, number>();
  table.headers.forEach((h, i) => {
    for (const [f, names] of Object.entries(COLUMNS)) if (!idx.has(f) && names.some((n) => norm(n) === norm(h))) idx.set(f, i);
  });
  const unknown = table.headers.filter((_, i) => ![...idx.values()].includes(i) && table.headers[i].trim());
  if (!idx.has("vs") && !idx.has("bankAccount")) throw new UserError("@XDAR:ErrColumns");
  for (const l of await data.find("xdar.importLine", { batchId: batch.id }, { take: 10000 })) await data.remove("xdar.importLine", String(l.id));

  const rows = table.rows
    .map((row, i) => ({ rowNum: i + 2, row }))
    .filter((r) => r.row.some((c) => c.trim()))
    .map((r) => ({ rowNum: r.rowNum, ...requestFromRow((f) => (idx.has(f) ? (r.row[idx.get(f)!] ?? "") : "")) }));
  // dřívější stav žádostí z webu najednou (ID ze zdroje, jinak otisk)
  const ids = [...new Set(rows.map((r) => r.values.externalId).filter(Boolean).map(String))];
  const hashes = [...new Set(rows.filter((r) => !r.values.externalId).map((r) => rowHash(r.values)))];
  const prior = [...(ids.length ? await data.find("xdar.webRequest", { externalId: { in: ids } }, { take: 100000 }) : []), ...(hashes.length ? await data.find("xdar.webRequest", { rowHash: { in: hashes } }, { take: 100000 }) : [])];
  const byExt = new Map(prior.filter((w) => w.externalId).map((w) => [String(w.externalId), w]));
  const byHash = new Map(prior.map((w) => [String(w.rowHash), w]));
  const finder = await DonorFinder.load(
    data,
    rows.filter((r) => !r.errors.length).map((r) => r.values),
  );

  const counts = { new: 0, same: 0, changed: 0, error: 0 };
  const seen = new Map<string, number>();
  for (const { rowNum, values, errors } of rows) {
    const hash = rowHash(values);
    const key = values.externalId ? `id:${String(values.externalId)}` : `h:${hash}`;
    const msgs = errors.map((e) => t(e));
    if (seen.has(key)) msgs.push(t("@XDAR:ErrDuplicateRow", { row: String(seen.get(key)) }));
    seen.set(key, rowNum);
    let status = msgs.length ? "error" : "new";
    let have: RecordData | undefined;
    if (!msgs.length) {
      have = values.externalId ? byExt.get(String(values.externalId)) : byHash.get(hash);
      if (have) {
        const diff = DATA_FIELDS.filter((f) => !same(have![f], values[f]));
        if (!diff.length) status = "same";
        else {
          status = "changed";
          msgs.push(diff.map((f) => `${t(fieldLabel(f))}: ${String(have![f] ?? "–")} → ${String(values[f] ?? "–")}`).join("; "));
        }
      }
    }
    const donor = status === "error" || status === "same" ? null : donorPreview(t, finder, values);
    // rozpor v tom, kdo je dárce (účet × VS, sdílený účet): kartu nejde určit — řádek opravit ve zdroji nebo v adresáři
    if (donor?.issues.length) status = "error";
    counts[status as keyof typeof counts]++;
    await data.create("xdar.importLine", {
      batchId: batch.id,
      rowNum,
      status,
      apply: false,
      externalId: values.externalId,
      donorName: values.donorName,
      vs: values.vs,
      donor: donor?.text.slice(0, 250) ?? null,
      donorChanges: donor?.changes.slice(0, 1000) || null,
      message: [...msgs, ...(donor?.issues ?? [])].join("; ").slice(0, 1000) || null,
      values: JSON.stringify(values),
      webRequestId: have?.id ?? null,
      customerId: donor?.customerId ?? have?.customerId ?? null,
      requestId: have?.requestId ?? null,
    });
  }
  const summary = t("@XDAR:LoadSummary", { new: String(counts.new), same: String(counts.same), changed: String(counts.changed), error: String(counts.error) }) + (unknown.length ? ` ${t("@XDAR:IgnoredColumns", { cols: unknown.join(", ") })}` : "");
  await data.update("xdar.importBatch", String(batch.id), { fileName: file.name.slice(0, 200), loadedAt: new Date().toISOString(), summary: summary.slice(0, 500) });
  return { message: summary, warn: counts.error + counts.changed > 0 };
}

/**
 * Žádost o dar dárce na rok: otevřená (nevystavená, nestornovaná) žádost roku; po vystavené pokračuje nová
 * od následujícího dne. Celý rok vystavený = vystavená žádost (k žádosti z webu se jen připojí).
 */
async function yearRequest(data: DataApi, customerId: string, year: number, cache: Map<string, RecordData>): Promise<RecordData> {
  const key = `${customerId}:${year}`;
  if (cache.has(key)) return cache.get(key)!;
  const all = (await data.find("xdar.request", { customerId, year }, { take: 100 })).filter((r) => r.status !== "cancelled");
  let req = all.find((r) => OPEN.includes(String(r.status)));
  if (!req) {
    const end = `${year}-12-31`;
    const lastIssued = all.map((r) => String(r.periodTo ?? "").slice(0, 10)).sort().pop();
    const from = lastIssued ? addDays(lastIssued, 1) : `${year}-01-01`;
    req = from <= end ? await data.create("xdar.request", { customerId, year, periodFrom: from, periodTo: end, status: "waiting" }) : all[all.length - 1];
  }
  cache.set(key, req);
  return req;
}

async function applyBatch(ctx: EventContext, batch: RecordData): Promise<ActionOutcome> {
  const data = ctx.data;
  const t = ctx.t;
  const lines = await data.find("xdar.importLine", { batchId: batch.id }, { take: 10000, orderBy: { rowNum: "asc" } });
  if (!lines.length) throw new UserError("@XDAR:NothingLoaded");
  // Řádek beze změny, jehož žádost o dar už neexistuje (smazaná při úklidu), se musí zpracovat taky.
  // Porovnání dávky běží proti žádostem z webu, ne proti žádostem o dar — bez téhle opravy by žádost
  // nikdy nevznikla znovu a v tabulce by zůstaly žádosti z webu, na které se uživatel nemá jak podívat.
  const same = lines.filter((l) => l.status === "same" && l.webRequestId);
  const orphan = new Set<string>();
  if (same.length) {
    const webs = await data.find("xdar.webRequest", { id: { in: [...new Set(same.map((l) => String(l.webRequestId)))] } }, { take: 10000 });
    const byId = new Map(webs.map((w) => [String(w.id), w]));
    const reqIds = [...new Set(webs.map((w) => w.requestId).filter(Boolean).map(String))];
    const live = new Set((reqIds.length ? await data.find("xdar.request", { id: { in: reqIds } }, { take: 10000 }) : []).map((r) => String(r.id)));
    for (const l of same) {
      const w = byId.get(String(l.webRequestId));
      if (w && (!w.requestId || !live.has(String(w.requestId)))) orphan.add(String(l.id));
    }
  }
  const todo = lines.filter((l) => l.status === "new" || (l.status === "changed" && l.apply) || orphan.has(String(l.id)));
  // dávka, ve které není co zapsat, se nesmí označit jako zapsaná — jinak to vypadá, že import proběhl
  if (!todo.length) return { message: t("@XDAR:NothingToApply"), warn: true };
  const [params] = await data.find("xdar.parameters", {}, { take: 1 });
  const finder = await DonorFinder.load(
    data,
    todo.map((l) => JSON.parse(String(l.values)) as RecordData),
  );
  // žádost mohla mezitím vzniknout z jiné dávky (stejná žádost ve dvou souborech): pak ji jen aktualizovat
  const extIds = todo.filter((l) => l.status === "new" && l.externalId).map((l) => String(l.externalId));
  const existing = new Map(
    (extIds.length ? await data.find("xdar.webRequest", { externalId: { in: extIds } }, { take: 10000 }) : []).map((w) => [String(w.externalId), String(w.id)]),
  );
  const cache = new Map<string, RecordData>();
  const touched = new Set<string>();
  const stats = { created: 0, updated: 0, donorsNew: 0, donorsUpdated: 0, skipped: 0 };
  for (const l of todo) {
    const values = JSON.parse(String(l.values)) as RecordData;
    // dárce: nalezená karta se přepíše nejnovějšími údaji, jinak nová
    const f = finder.find(values);
    if (f.issues.length) {
      await data.update("xdar.importLine", String(l.id), { status: "error", message: issueText(t, f.issues).join("; ").slice(0, 1000) });
      stats.skipped++;
      continue;
    }
    let customerId = f.customerId;
    let subjectId = f.subjectId;
    if (!subjectId) {
      const d = await createDonor(data, params ?? {}, values);
      subjectId = String(d.subject.id);
      customerId = String(d.customer.id);
      finder.remember(values, subjectId, customerId, d.subject, d.address);
      stats.donorsNew++;
    } else {
      const w = await writeCard(data, subjectId, finder.addresses.get(subjectId) ?? null, values);
      if (!customerId) customerId = String((await newCustomer(data, params ?? {}, subjectId)).id);
      finder.remember(values, subjectId, customerId, w.subject, w.address);
      stats.donorsUpdated++;
    }
    const issues = issueText(t, await registerKeys(data, finder, customerId, subjectId, values));
    const req = await yearRequest(data, customerId, yearOf(values), cache);
    touched.add(String(req.id));
    const fields = { ...values, rowHash: rowHash(values), source: String(batch.fileName ?? "").slice(0, 200), customerId, requestId: req.id, message: issues.join("; ").slice(0, 500) || null };
    let id: string;
    const already = l.status === "new" && l.externalId ? existing.get(String(l.externalId)) : undefined;
    if (already) {
      id = already;
      await data.update("xdar.webRequest", id, fields);
      stats.updated++;
    } else if (l.status === "new") {
      id = String((await data.create("xdar.webRequest", fields)).id);
      stats.created++;
    } else {
      id = String(l.webRequestId);
      await data.update("xdar.webRequest", id, fields);
      stats.updated++;
    }
    await data.update("xdar.importLine", String(l.id), { status: "done", webRequestId: id, customerId, requestId: req.id });
  }
  await data.update("xdar.importBatch", String(batch.id), { applied: true });
  // párování dotčených žádostí o dar (platby mohly přijít dřív než žádost)
  const reqs = touched.size ? await data.find("xdar.request", { id: { in: [...touched] } }, { take: 10000 }) : [];
  const st = { matched: 0, waiting: 0, review: 0 };
  for (const r of reqs) {
    const s = await matchRequest(ctx, r);
    if (s in st) st[s as keyof typeof st]++;
  }
  return {
    message: t("@XDAR:ApplyDone", { created: String(stats.created), updated: String(stats.updated), donorsNew: String(stats.donorsNew), donorsUpdated: String(stats.donorsUpdated), requests: String(reqs.length), matched: String(st.matched), waiting: String(st.waiting), review: String(st.review) }),
    warn: st.review + stats.skipped > 0,
  };
}

// ---------------------------------------------------------------------------
// Párování
// ---------------------------------------------------------------------------

const money = (p: RecordData) => `${String(p.date).slice(0, 10)} ${String(p.amount)}`;

/**
 * Připojí k žádosti o dar příchozí dary dárce v období: platby s jeho kartou a platby s jeho VS bez karty.
 * Platba s VS dárce na jiné kartě nebo platba jiné žádosti = ke kontrole. Vrací nový stav.
 */
export async function matchRequest(ctx: EventContext, req: RecordData): Promise<string> {
  const data = ctx.data;
  const t = ctx.t;
  if (!OPEN.includes(String(req.status))) return String(req.status);
  const customerId = String(req.customerId);
  const date = { gte: req.periodFrom, lte: req.periodTo };
  const keys = (await data.find("xdar.donorKey", { customerId }, { take: 1000 })).map((k) => String(k.vs));
  const own = await data.find("xdar.payment", { customerId, direction: "in", date }, { take: 20000 });
  const byVs = keys.length ? await data.find("xdar.payment", { vs: { in: keys }, direction: "in", date }, { take: 20000 }) : [];
  const issues: string[] = [];
  const cand = new Map(own.map((p) => [String(p.id), p]));
  for (const p of byVs) {
    if (!p.customerId) cand.set(String(p.id), p);
    else if (String(p.customerId) !== customerId) issues.push(t("@XDAR:RqOtherDonor", { payment: money(p), vs: String(p.vs) }));
  }
  const ids = [...cand.keys()];
  const links = ids.length ? await data.find("xdar.requestPayment", { paymentId: { in: ids } }, { take: 20000 }) : [];
  const linked = new Map(links.map((l) => [String(l.paymentId), String(l.requestId)]));
  const others = [...new Set(links.filter((l) => String(l.requestId) !== String(req.id)).map((l) => String(l.requestId)))];
  const otherNums = new Map((others.length ? await data.find("xdar.request", { id: { in: others } }, { take: 1000 }) : []).map((r) => [String(r.id), String(r.requestNum ?? "")]));
  for (const p of cand.values()) {
    const at = linked.get(String(p.id));
    if (at === String(req.id)) continue;
    if (at) issues.push(t("@XDAR:RqTaken", { payment: money(p), num: otherNums.get(at) ?? "" }));
    else await data.create("xdar.requestPayment", { requestId: req.id, paymentId: p.id, manual: false });
  }
  return recalc(ctx, String(req.id), issues);
}

/**
 * Sedí žádost na kartu dárce? Porovná se jméno a adresa z nejnovější žádosti z webu a jména plátců
 * připojených plateb. Výsledek jen upozorňuje — vystavení potvrzení neblokuje.
 */
async function requestMatch(ctx: EventContext, req: RecordData, links: RecordData[]): Promise<MatchCheck> {
  const data = ctx.data;
  const card = await cardFacts(data, String(req.customerId));
  const [web] = await data.find("xdar.webRequest", { requestId: req.id }, { take: 1, orderBy: { requestedAt: "desc" } });
  const ids = links.map((l) => String(l.paymentId));
  const pays = ids.length ? await data.find("xdar.payment", { id: { in: ids } }, { take: 1000 }) : [];
  const payers = [...new Set(pays.map((p) => String(p.counterName ?? "")).filter(Boolean))];
  return matchCheck(ctx.t, card, web ?? null, payers);
}

/** Součet a stav žádosti podle připojených plateb (vystavená a stornovaná se nemění). */
async function recalc(ctx: EventContext, id: string, issues?: string[]): Promise<string> {
  const data = ctx.data;
  const req = await data.get("xdar.request", id);
  if (!req) return "";
  const links = await data.find("xdar.requestPayment", { requestId: id }, { take: 1000 });
  const sum = links.reduce((a, l) => a + toCents(l.amount), BigInt(0));
  const patch: RecordData = { matchedAmount: fromCents(sum) };
  if (OPEN.includes(String(req.status))) {
    // ruční připojení / odpojení (bez párování) = rozhodl člověk, výhrady párování padají
    const list = issues ?? [];
    patch.status = list.length ? "review" : links.length ? "matched" : "waiting";
    patch.message = list.join("; ").slice(0, 500) || null;
    const chk = await requestMatch(ctx, req, links);
    patch.matchState = chk.state;
    patch.matchNote = chk.note || null;
  }
  await data.update("xdar.request", id, patch);
  return String(patch.status ?? req.status);
}

/** Vystavit potvrzení: spárovaná žádost, dárce s adresou; údaje dárce se uloží k žádosti. Vystavená = nic. */
async function issueRequest(ctx: EventContext, req: RecordData): Promise<ActionOutcome | void> {
  if (req.status === "issued") return;
  if (req.status !== "matched") throw new UserError("@XDAR:ErrNotMatched", { num: String(req.requestNum ?? "") });
  const d = await donorSnapshot(ctx.data, String(req.customerId));
  if (!d.address) throw new UserError("@XDAR:ErrNoAddress", { name: d.name, num: String(req.requestNum ?? "") });
  // nesedící jméno nebo adresa vystavení nebrání, jen se na ně upozorní (rozhodnutí uživatele 16. 12. 2026)
  const warn = String(req.matchState ?? "") === "name" || String(req.matchState ?? "") === "address";
  await ctx.data.update("xdar.request", String(req.id), {
    status: "issued",
    issueDate: today(),
    donorName: d.name.slice(0, 120),
    donorAddress: d.address.slice(0, 250),
    donorRegNo: d.regNo || null,
    donorBirthDate: d.birthDate || null,
    message: null,
  });
  const msg = ctx.t("@XDAR:IssuedMsg", { num: String(req.requestNum ?? "") });
  return warn ? { message: `${msg} ${ctx.t("@XDAR:MtWarn", { note: String(req.matchNote ?? "") })}`, warn: true } : { message: msg };
}

export const requestHandlers: Record<string, ObjectHandlers> = {
  "xdar.request": {
    beforeSave(_ctx, d): ValidationErrors | void {
      if (d.periodFrom && d.periodTo && String(d.periodTo) < String(d.periodFrom)) return { periodTo: "@XDAR:ErrPeriod" };
      if (d.periodFrom && d.year && String(d.periodFrom).slice(0, 4) !== String(d.year)) return { periodFrom: "@XDAR:ErrYear" };
      if (d.periodTo && d.year && String(d.periodTo).slice(0, 4) !== String(d.year)) return { periodTo: "@XDAR:ErrYear" };
    },
    async beforeDelete(ctx, d) {
      if (d.status === "issued") return "@SYS:Locked";
      for (const l of await ctx.data.find("xdar.requestPayment", { requestId: d.id }, { take: 1000 })) await ctx.data.remove("xdar.requestPayment", String(l.id));
      for (const w of await ctx.data.find("xdar.webRequest", { requestId: d.id }, { take: 1000 })) await ctx.data.update("xdar.webRequest", String(w.id), { requestId: null });
    },
    actions: {
      async match(ctx, req) {
        const st = await matchRequest(ctx, req);
        return { message: ctx.t(`@XDAR:Rq${st.charAt(0).toUpperCase()}${st.slice(1)}`) };
      },
      issue: (ctx, req) => issueRequest(ctx, req),
      async cancel(ctx, req) {
        for (const l of await ctx.data.find("xdar.requestPayment", { requestId: req.id }, { take: 1000 })) await ctx.data.remove("xdar.requestPayment", String(l.id));
        await ctx.data.update("xdar.request", String(req.id), { status: "cancelled", matchedAmount: "0.00", message: null });
      },
    },
  },
  "xdar.requestPayment": {
    // ruční připojení: příchozí platba v období žádosti, nepatří jiné žádosti; kdo, kdy a údaje platby
    async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
      if (!isNew) return;
      const req = await ctx.data.get("xdar.request", String(d.requestId));
      if (!req || !OPEN.includes(String(req.status))) return { requestId: "@SYS:Locked" };
      const p = await ctx.data.get("xdar.payment", String(d.paymentId));
      if (!p) return { paymentId: "@SYS:NotFound" };
      if (p.direction !== "in") return { paymentId: "@XDAR:ErrNotIncoming" };
      const day = String(p.date).slice(0, 10);
      if (day < String(req.periodFrom).slice(0, 10) || day > String(req.periodTo).slice(0, 10)) return { paymentId: "@XDAR:ErrOutOfPeriod" };
      const [other] = await ctx.data.find("xdar.requestPayment", { paymentId: p.id }, { take: 1 });
      if (other) return { paymentId: "@XDAR:ErrTaken" };
      Object.assign(d, { date: p.date, amount: p.amount, vs: p.vs ?? null, counterAccount: p.counterAccount ?? null });
      if (d.manual !== false) {
        d.manual = true;
        d.linkedBy = ctx.userName ?? null;
      }
      d.linkedAt = new Date().toISOString();
    },
    async afterSave(ctx, d) {
      await recalc(ctx, String(d.requestId));
    },
    async beforeDelete(ctx, d) {
      const req = await ctx.data.get("xdar.request", String(d.requestId));
      if (req?.status === "issued") return "@SYS:Locked";
    },
    async afterDelete(ctx, d) {
      await recalc(ctx, String(d.requestId));
    },
  },
  "xdar.payment": {
    // platba na vystaveném potvrzení zůstává; jinak se odpojí od žádosti (žádost se přepočte)
    async beforeDelete(ctx, d) {
      for (const l of await ctx.data.find("xdar.requestPayment", { paymentId: d.id }, { take: 10 })) {
        const req = await ctx.data.get("xdar.request", String(l.requestId));
        if (req?.status === "issued") return "@XDAR:ErrPaymentIssued";
        await ctx.data.remove("xdar.requestPayment", String(l.id));
      }
    },
  },
  "gl.journalLine": {
    // smazaný řádek deníku (i se smazaným deníkem) = jeho platba darů zmizí taky
    async beforeDelete(ctx, line) {
      for (const p of await ctx.data.find("xdar.payment", { journalLineId: line.id }, { take: 10 })) await ctx.data.remove("xdar.payment", String(p.id));
    },
  },
  "xdar.importBatch": {
    actions: {
      load: (ctx, batch, file) => loadBatch(ctx, batch, file),
      apply: (ctx, batch) => applyBatch(ctx, batch),
    },
  },
};
