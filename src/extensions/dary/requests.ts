/**
 * Rozšíření Dary, etapa 2: žádosti o potvrzení daru, jejich import (náhled, shoda, změny) a párování s platbami.
 *
 * - Žádost = požadavek jednoho dárce na jednorázové nebo souhrnné potvrzení za období; připojené platby jsou řádky
 *   `xdar.requestPayment` (platba = řádek výpisu, vazba trvá i po zaúčtování deníku). Jedna platba patří nejvýš jedné žádosti.
 * - Import: dávka načte CSV / Excel, řádky porovná se žádostmi (ID žádosti, jinak otisk řádku) a ukáže
 *   nové / beze změny / změněné / chybné; Založit žádosti založí nové a změněné jen s potvrzením (Přepsat).
 * - Párování: příchozí dary v období žádosti podle celého VS a účtu protistrany (oba známé = musí souhlasit).
 */
import { createHash } from "node:crypto";
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { UserError, type ActionFile, type ActionOutcome, type DataApi, type EventContext, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { defineObject } from "@/core/object";
import { fromCents, toCents } from "@/core/money";
import { accountIdentity, DarPartnerType, donorName } from "./model";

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
    { value: "review", label: "@XDAR:RqReview" },
    { value: "matched", label: "@XDAR:RqMatched" },
    { value: "issued", label: "@XDAR:RqIssued" },
    { value: "cancelled", label: "@XDAR:RqCancelled" },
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
const ACTIVE = ["waiting", "review", "matched", "issued"];

// pole žádosti, která přicházejí ze souboru (pořadí = otisk řádku)
const DATA_FIELDS = ["externalId", "requestedAt", "docType", "kind", "personType", "firstName", "lastName", "donorName", "birthDate", "regNo", "street", "city", "zip", "country", "email", "bankAccount", "vs", "periodFrom", "periodTo", "giftDate", "expectedAmount", "currency", "frequency", "months", "showOnWeb", "showInReport", "showAmount"] as const;

export const request = defineObject({
  id: "xdar.request",
  table: "xdar_request",
  label: "@XDAR:Request",
  labelPlural: "@XDAR:Requests",
  scope: "company",
  numberSeq: { field: "requestNum", seq: "XDARREQ" },
  fields: {
    requestNum: { edt: S("XDarRequestNum", "@XDAR:RequestNum", 20), readOnly: true },
    status: { edt: enumEdt(RequestStatus), mandatory: true, default: "waiting", readOnly: true },
    message: { edt: S("XDarRqMessage", "@XDAR:Message", 500), readOnly: true },
    /** identifikátor žádosti ve zdroji (formulář na webu); bez něj otisk řádku */
    externalId: { edt: S("XDarExternalId", "@XDAR:ExternalId", 80), aliases: ["zadost_id", "id žádosti", "id zadosti"] },
    source: { edt: S("XDarSourceFile", "@XDAR:SourceFile", 200), readOnly: true },
    requestedAt: { edt: Edts.TransDate, label: "@XDAR:RequestedAt" },
    docType: { edt: S("XDarDocType", "@XDAR:DocType", 80) },
    kind: { edt: enumEdt(RequestKind), mandatory: true, default: "single" },
    personType: { edt: enumEdt(DarPartnerType), mandatory: true, default: "person" },
    firstName: { edt: S("XDarFirstName", "@XDAR:FirstName", 60) },
    lastName: { edt: S("XDarLastName", "@XDAR:LastName", 60) },
    donorName: { edt: S("XDarDonorName", "@XDAR:DonorName", 120), mandatory: true },
    birthDate: { edt: Edts.TransDate, label: "@XDAR:BirthDate" },
    regNo: { edt: Edts.RegNo },
    street: { edt: S("XDarStreet", "@XDAR:Street", 120) },
    city: { edt: S("XDarCity", "@XDAR:City", 80) },
    zip: { edt: S("XDarZip", "@XDAR:Zip", 10) },
    country: { edt: Edts.CountryCode, default: "CZ" },
    email: { edt: Edts.Email },
    bankAccount: { edt: S("XDarBankAccount", "@XDAR:BankAccount", 60) },
    /** celý variabilní symbol (text, vč. vodicích nul) */
    vs: { edt: S("XDarRqVs", "@XDAR:Vs", 10) },
    periodFrom: { edt: Edts.TransDate, label: "@XDAR:PeriodFrom" },
    periodTo: { edt: Edts.TransDate, label: "@XDAR:PeriodTo" },
    giftDate: { edt: Edts.TransDate, label: "@XDAR:GiftDate" },
    expectedAmount: { edt: Edts.Amount, label: "@XDAR:ExpectedAmount" },
    currency: { edt: S("XDarCurrency", "@XDAR:Currency", 3) },
    frequency: { edt: S("XDarFrequency", "@XDAR:Frequency", 40) },
    months: { edt: Edts.Int, label: "@XDAR:Months" },
    showOnWeb: { edt: Edts.NoYes, label: "@XDAR:ShowOnWeb" },
    showInReport: { edt: Edts.NoYes, label: "@XDAR:ShowInReport" },
    showAmount: { edt: Edts.NoYes, label: "@XDAR:ShowAmount" },
    customerId: { edt: refEdt("ar.customer", "@XDAR:Donor"), optionalRef: true },
    matchedAmount: { edt: Edts.Amount, label: "@XDAR:MatchedAmount", readOnly: true },
    rowHash: { edt: S("XDarRowHash", "@XDAR:RowHash", 64), readOnly: true },
    notes: { edt: Edts.Notes },
  },
  titleField: "requestNum",
  list: ["requestNum", "requestedAt", "donorName", "personType", "vs", "bankAccount", "kind", "periodFrom", "periodTo", "expectedAmount", "matchedAmount", "status", "message", "customerId"],
  form: [
    { label: "@SYS:General", fields: ["requestNum", "status", "message", "kind", "docType", "requestedAt", "periodFrom", "periodTo", "giftDate", "expectedAmount", "currency", "frequency", "months", "matchedAmount"] },
    { label: "@XDAR:DonorTab", fields: ["personType", "donorName", "firstName", "lastName", "birthDate", "regNo", "street", "city", "zip", "country", "email", "bankAccount", "vs", "customerId"] },
    { label: "@XDAR:Publicity", fields: ["showOnWeb", "showInReport", "showAmount"] },
    { label: "@XDAR:Source", fields: ["externalId", "source", "notes"] },
  ],
  lines: [{ object: "xdar.requestPayment", field: "requestId", label: "@XDAR:LinkedPayments", columns: ["paymentId", "date", "amount", "vs", "counterAccount", "manual", "reason", "linkedBy", "linkedAt"] }],
  unique: [["externalId"]],
  defaultSort: { field: "requestNum", dir: "desc" },
  lockedWhen: { field: "status", equals: "issued" },
  actions: [
    { id: "match", label: "@XDAR:Match", bulk: true },
    { id: "cancel", label: "@XDAR:Cancel", when: { field: "status", in: ["waiting", "review", "matched"] } },
  ],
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
  id: "xdar.importBatch",
  table: "xdar_import_batch",
  label: "@XDAR:ImportBatch",
  labelPlural: "@XDAR:ImportBatches",
  scope: "company",
  fields: {
    fileName: { edt: S("XDarImFile", "@XDAR:SourceFile", 200), readOnly: true },
    loadedAt: { edt: Edts.DateTime, label: "@XDAR:LoadedAt", readOnly: true },
    summary: { edt: S("XDarImSummary", "@XDAR:Summary", 500), readOnly: true },
    applied: { edt: Edts.NoYes, label: "@XDAR:Applied", readOnly: true },
  },
  titleField: "fileName",
  list: ["fileName", "loadedAt", "summary", "applied"],
  form: [{ label: "@SYS:General", fields: ["fileName", "loadedAt", "summary", "applied"] }],
  lines: [{ object: "xdar.importLine", field: "batchId", label: "@XDAR:ImportLines", owned: true, columns: ["rowNum", "status", "apply", "externalId", "donorName", "vs", "message", "requestId"] }],
  defaultSort: { field: "loadedAt", dir: "desc" },
  actions: [
    { id: "load", label: "@XDAR:Load", upload: ".csv,.xlsx,.xls,.txt" },
    { id: "apply", label: "@XDAR:ApplyImport", when: { field: "applied", equals: false } },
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
    message: { edt: S("XDarIlMsg", "@XDAR:Message", 1000), readOnly: true },
    values: { edt: defineEdt({ id: "XDarIlValues", kind: "text", label: "@XDAR:Values" }), readOnly: true },
    requestId: { edt: refEdt("xdar.request", "@XDAR:Request"), optionalRef: true, readOnly: true },
  },
  titleField: "rowNum",
  list: ["rowNum", "status", "apply", "externalId", "donorName", "vs", "message", "requestId"],
  form: [{ label: "@SYS:General", fields: ["batchId", "rowNum", "status", "apply", "externalId", "donorName", "vs", "message", "requestId"] }],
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

const yes = (v: string) => /^(ano|a|yes|y|1|true|x)$/i.test(v.trim());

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

/** Řádek souboru → hodnoty žádosti a chyby. Období bez zadání: od data daru / žádosti (−7 dní), do = otevřené. */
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
  for (const f of ["showOnWeb", "showInReport", "showAmount"]) v[f] = yes(get(f));
  if (!v.periodFrom) {
    const start = (v.giftDate ?? v.requestedAt) as string | null;
    v.periodFrom = start ? addDays(start, -7) : null;
  }
  if (v.periodFrom && v.periodTo && String(v.periodTo) < String(v.periodFrom)) errors.push("@XDAR:ErrPeriod");
  return { values: v, errors: [...new Set(errors)] };
}

/** Otisk řádku = přesná shoda obsahu (žádost bez ID ze zdroje). */
export const rowHash = (v: RecordData) => createHash("sha256").update(DATA_FIELDS.filter((f) => f !== "externalId").map((f) => String(v[f] ?? "")).join("\u001f")).digest("hex");

const same = (a: unknown, b: unknown) => {
  const x = a === null || a === undefined || a === "" ? "" : String(a);
  const y = b === null || b === undefined || b === "" ? "" : String(b);
  if (x === y) return true;
  const n = Number(x);
  return x !== "" && y !== "" && Number.isFinite(n) && n === Number(y);
};

async function loadBatch(ctx: EventContext, batch: RecordData, file?: ActionFile) {
  if (!file) throw new UserError("@SYS:Required");
  if (batch.applied) throw new UserError("@SYS:Locked");
  const data = ctx.data;
  const t = ctx.t;
  // čtení souborů je serverová knihovna (CSV, Excel) — načte se až při importu, registr ji nepotřebuje
  const { readTable } = await import("@/server/import");
  const table = await readTable(file.name, file.data);
  const idx = new Map<string, number>();
  table.headers.forEach((h, i) => {
    for (const [f, names] of Object.entries(COLUMNS)) if (!idx.has(f) && names.some((n) => norm(n) === norm(h))) idx.set(f, i);
  });
  const unknown = table.headers.filter((_, i) => ![...idx.values()].includes(i) && table.headers[i].trim());
  if (!idx.has("vs") && !idx.has("bankAccount")) throw new UserError("@XDAR:ErrColumns");
  for (const l of await data.find("xdar.importLine", { batchId: batch.id }, { take: 10000 })) await data.remove("xdar.importLine", String(l.id));
  const counts = { new: 0, same: 0, changed: 0, error: 0 };
  const seen = new Map<string, number>();
  for (const [i, row] of table.rows.entries()) {
    if (!row.some((c) => c.trim())) continue;
    const rowNum = i + 2;
    const { values, errors } = requestFromRow((f) => (idx.has(f) ? (row[idx.get(f)!] ?? "") : ""));
    const hash = rowHash(values);
    const key = values.externalId ? `id:${String(values.externalId)}` : `h:${hash}`;
    const msgs = errors.map((e) => t(e));
    if (seen.has(key)) msgs.push(t("@XDAR:ErrDuplicateRow", { row: String(seen.get(key)) }));
    seen.set(key, rowNum);
    let status = msgs.length ? "error" : "new";
    let requestId: string | null = null;
    if (!msgs.length) {
      const [have] = values.externalId ? await data.find("xdar.request", { externalId: values.externalId }, { take: 1 }) : await data.find("xdar.request", { rowHash: hash }, { take: 1 });
      if (have) {
        requestId = String(have.id);
        const diff = DATA_FIELDS.filter((f) => !same(have[f], values[f]));
        if (!diff.length) status = "same";
        else if (have.status === "issued") {
          status = "error";
          msgs.push(t("@XDAR:ErrIssued", { num: String(have.requestNum) }));
        } else {
          status = "changed";
          msgs.push(diff.map((f) => `${t(fieldLabel(f))}: ${String(have[f] ?? "–")} → ${String(values[f] ?? "–")}`).join("; "));
        }
      }
    }
    counts[status as keyof typeof counts]++;
    await data.create("xdar.importLine", {
      batchId: batch.id,
      rowNum,
      status,
      apply: false,
      externalId: values.externalId,
      donorName: values.donorName,
      vs: values.vs,
      message: msgs.join("; ").slice(0, 1000) || null,
      values: JSON.stringify(values),
      requestId,
    });
  }
  const summary = t("@XDAR:LoadSummary", { new: String(counts.new), same: String(counts.same), changed: String(counts.changed), error: String(counts.error) }) + (unknown.length ? ` ${t("@XDAR:IgnoredColumns", { cols: unknown.join(", ") })}` : "");
  await data.update("xdar.importBatch", String(batch.id), { fileName: file.name.slice(0, 200), loadedAt: new Date().toISOString(), summary: summary.slice(0, 500) });
  return { message: summary, warn: counts.error + counts.changed > 0 };
}

const LABEL_OF: Record<string, string> = { externalId: "ExternalId", requestedAt: "RequestedAt", docType: "DocType", kind: "RequestKind", personType: "PartnerType", firstName: "FirstName", lastName: "LastName", donorName: "DonorName", birthDate: "BirthDate", regNo: "RegNo", street: "Street", city: "City", zip: "Zip", country: "Country", email: "Email", bankAccount: "BankAccount", vs: "Vs", periodFrom: "PeriodFrom", periodTo: "PeriodTo", giftDate: "GiftDate", expectedAmount: "ExpectedAmount", currency: "Currency", frequency: "Frequency", months: "Months", showOnWeb: "ShowOnWeb", showInReport: "ShowInReport", showAmount: "ShowAmount" };
const fieldLabel = (f: string) => `@XDAR:${LABEL_OF[f] ?? f}`;

async function applyBatch(ctx: EventContext, batch: RecordData): Promise<ActionOutcome> {
  const data = ctx.data;
  const lines = await data.find("xdar.importLine", { batchId: batch.id }, { take: 10000, orderBy: { rowNum: "asc" } });
  if (!lines.length) throw new UserError("@XDAR:NothingLoaded");
  let created = 0;
  let updated = 0;
  for (const l of lines) {
    if (l.status !== "new" && !(l.status === "changed" && l.apply)) continue;
    const values = JSON.parse(String(l.values)) as RecordData;
    const fields = { ...values, rowHash: rowHash(values), source: String(batch.fileName ?? "").slice(0, 200) };
    let id: string;
    if (l.status === "new") {
      id = String((await data.create("xdar.request", { ...fields, status: "waiting" })).id);
      created++;
    } else {
      id = String(l.requestId);
      await data.update("xdar.request", id, fields);
      updated++;
    }
    await data.update("xdar.importLine", String(l.id), { status: "done", requestId: id });
  }
  await data.update("xdar.importBatch", String(batch.id), { applied: true });
  return { message: ctx.t("@XDAR:ApplyDone", { created: String(created), updated: String(updated) }) };
}

// ---------------------------------------------------------------------------
// Párování
// ---------------------------------------------------------------------------

const sameAccount = (a: unknown, b: unknown) => {
  const x = accountIdentity(a);
  const y = accountIdentity(b);
  return !!x && !!y && x.digits === y.digits && (!x.bank || !y.bank || x.bank === y.bank);
};
const money = (p: RecordData) => `${String(p.date)} ${String(p.amount)}`;

/** Spáruje žádost s příchozími dary. Vrací nový stav. */
export async function matchRequest(ctx: EventContext, req: RecordData): Promise<string> {
  const data = ctx.data;
  const t = ctx.t;
  if (!ACTIVE.includes(String(req.status)) || req.status === "issued") return String(req.status);
  const where: RecordData = { direction: "in" };
  if (req.periodFrom || req.periodTo) where.date = { ...(req.periodFrom ? { gte: req.periodFrom } : {}), ...(req.periodTo ? { lte: req.periodTo } : {}) };
  const all = await data.find("xdar.payment", where, { take: 20000 });
  const vs = String(req.vs ?? "");
  const byVs = vs ? all.filter((p) => String(p.vs ?? "") === vs) : null;
  const byAcc = req.bankAccount ? all.filter((p) => sameAccount(p.counterAccount, req.bankAccount)) : null;
  const issues: string[] = [];
  let hits: RecordData[];
  if (byVs && byAcc) {
    hits = byVs.filter((p) => byAcc.includes(p));
    if (!hits.length && byVs.length && byAcc.length) issues.push(t("@XDAR:RqIdentity", { vs: byVs.map(money).join(", "), acc: byAcc.map(money).join(", ") }));
  } else hits = byVs ?? byAcc ?? [];

  // platby už připojené k jiné aktivní žádosti
  const links = await data.find("xdar.requestPayment", { requestId: req.id }, { take: 1000 });
  const mine = new Set(links.map((l) => String(l.paymentId)));
  const free: RecordData[] = [];
  for (const p of hits) {
    if (mine.has(String(p.id))) continue;
    const [other] = await data.find("xdar.requestPayment", { paymentId: p.id }, { take: 1 });
    if (other) {
      const o = await data.get("xdar.request", String(other.requestId));
      issues.push(t("@XDAR:RqTaken", { payment: money(p), num: String(o?.requestNum ?? "") }));
    } else free.push(p);
  }
  // jednorázová = jedna platba; víc kandidátů rozhodne člověk
  let take = free;
  if (req.kind !== "summary") {
    if (links.length && free.length) {
      take = [];
    } else if (free.length > 1) {
      issues.push(t("@XDAR:RqMany", { list: free.map(money).join(", ") }));
      take = [];
    }
  }
  // dárci plateb: různé karty nebo jiná než na žádosti = ke kontrole
  const donors = new Set([...take, ...links].map((p) => String(("customerId" in p ? p.customerId : null) ?? "")).filter(Boolean));
  for (const l of links) {
    const p = await data.get("xdar.payment", String(l.paymentId));
    if (p?.customerId) donors.add(String(p.customerId));
  }
  if (req.customerId) donors.add(String(req.customerId));
  if (donors.size > 1) {
    issues.push(t("@XDAR:RqDonors"));
    take = [];
  }
  for (const p of take) {
    await data.create("xdar.requestPayment", { requestId: req.id, paymentId: p.id, manual: false });
  }
  const customerId: string | null = req.customerId ? String(req.customerId) : ([...donors][0] ?? null);
  if (customerId && take.length) await fillDonorCard(data, String(customerId), req);
  return recalc(ctx, String(req.id), issues, customerId);
}

/** Součet a stav žádosti podle připojených plateb (vystavená a stornovaná se nemění). */
async function recalc(ctx: EventContext, id: string, issues: string[] = [], customerId?: string | null): Promise<string> {
  const data = ctx.data;
  const req = await data.get("xdar.request", id);
  if (!req) return "";
  const links = await data.find("xdar.requestPayment", { requestId: id }, { take: 1000 });
  const sum = links.reduce((a, l) => a + toCents(l.amount), BigInt(0));
  const patch: RecordData = { matchedAmount: fromCents(sum) };
  if (customerId !== undefined && customerId && !req.customerId) patch.customerId = customerId;
  if (req.status !== "issued" && req.status !== "cancelled") {
    patch.status = issues.length ? "review" : links.length ? "matched" : "waiting";
    patch.message = issues.join("; ").slice(0, 500) || null;
  }
  await data.update("xdar.request", id, patch);
  return String(patch.status ?? req.status);
}

/**
 * Karta dárce z ověřené žádosti: doplní jen chybějící (adresa, IČO, e-mail) a jméno zkrácené výpisem
 * (GPC má 20 znaků — „IMPERA sprint otevře“ → celý název ze žádosti). Nic jiného nepřepisuje.
 */
async function fillDonorCard(data: DataApi, customerId: string, req: RecordData) {
  const c = await data.get("ar.customer", customerId);
  const s = c?.subjectId ? await data.get("gab.subject", String(c.subjectId)) : null;
  if (!s) return;
  const patch: RecordData = {};
  const name = String(req.donorName ?? "");
  const cur = String(s.name ?? "");
  const fold = (x: string) => norm(x);
  if (name && cur.length >= 18 && cur.length < name.length && fold(name).startsWith(fold(cur))) patch.name = name.slice(0, 120);
  if (!s.regNo && req.regNo) patch.regNo = req.regNo;
  if (!s.email && req.email) patch.email = req.email;
  if (Object.keys(patch).length) await data.update("gab.subject", String(s.id), patch);
  if (req.city) {
    const [addr] = await data.find("gab.address", { subjectId: s.id }, { take: 1 });
    if (!addr) await data.create("gab.address", { subjectId: s.id, kind: "registered", street: req.street ?? null, city: req.city, zipCode: req.zip ?? null, country: req.country ?? "CZ" });
  }
}

export const requestHandlers: Record<string, ObjectHandlers> = {
  "xdar.request": {
    beforeSave(_ctx, d): ValidationErrors | void {
      if (d.vs !== undefined && d.vs !== null && d.vs !== "") {
        d.vs = String(d.vs).replace(/\s/g, "");
        if (!/^\d{1,10}$/.test(String(d.vs))) return { vs: "@XDAR:ErrVs" };
      }
      if (d.bankAccount && !accountIdentity(d.bankAccount)) return { bankAccount: "@XDAR:ErrAccount" };
      if (d.periodFrom && d.periodTo && String(d.periodTo) < String(d.periodFrom)) return { periodTo: "@XDAR:ErrPeriod" };
    },
    async beforeDelete(ctx, d) {
      if (d.status === "issued") return "@SYS:Locked";
      for (const l of await ctx.data.find("xdar.requestPayment", { requestId: d.id }, { take: 1000 })) await ctx.data.remove("xdar.requestPayment", String(l.id));
    },
    actions: {
      async match(ctx, req) {
        const st = await matchRequest(ctx, req);
        return { message: ctx.t(`@XDAR:Rq${st.charAt(0).toUpperCase()}${st.slice(1)}`) };
      },
      async cancel(ctx, req) {
        for (const l of await ctx.data.find("xdar.requestPayment", { requestId: req.id }, { take: 1000 })) await ctx.data.remove("xdar.requestPayment", String(l.id));
        await ctx.data.update("xdar.request", String(req.id), { status: "cancelled", matchedAmount: "0.00" });
      },
    },
  },
  "xdar.requestPayment": {
    // ruční připojení: platba nesmí patřit jiné žádosti; kdo, kdy a údaje platby
    async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
      if (!isNew) return;
      const req = await ctx.data.get("xdar.request", String(d.requestId));
      if (!req || req.status === "issued" || req.status === "cancelled") return { requestId: "@SYS:Locked" };
      const p = await ctx.data.get("xdar.payment", String(d.paymentId));
      if (!p) return { paymentId: "@SYS:NotFound" };
      if (p.direction !== "in") return { paymentId: "@XDAR:ErrNotIncoming" };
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
  "xdar.importBatch": {
    actions: {
      load: (ctx, batch, file) => loadBatch(ctx, batch, file),
      apply: (ctx, batch) => applyBatch(ctx, batch),
    },
  },
};
