/**
 * Banka (obdoba Cash and bank management v D365): bankovní účty, výpisy
 * s importem GPC, párování plateb s otevřenými položkami odběratelů
 * a dodavatelů a zaúčtování úhrad.
 */
import { DAT_FIELDS } from "@/core/dat-fields";
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { defineModule, type DataApi } from "@/core/module";
import { defineObject } from "@/core/object";
import { JournalStatus } from "@/modules/gl";
import { postingAccount } from "@/modules/gl/setup";
import { Vs } from "@/modules/tax/partner-ledger";

export const PaymentKind = defineEnum({
  id: "PaymentKind",
  label: "@BANK:PaymentKind",
  values: [
    { value: "transfer", label: "@BANK:PkTransfer" },
    { value: "cash", label: "@BANK:PkCash" },
    { value: "card", label: "@BANK:PkCard" },
    { value: "cod", label: "@BANK:PkCod" },
  ],
});

export const PayOrderStatus = defineEnum({
  id: "PayOrderStatus",
  label: "@BANK:Status",
  values: [
    { value: "draft", label: "@BANK:PoDraft", color: "warning" },
    { value: "exported", label: "@BANK:PoExported", color: "success" },
    { value: "cancelled", label: "@BANK:PoCancelled", color: "danger" },
  ],
});

export const CheckStatus = defineEnum({
  id: "BankCheckStatus",
  label: "@BANK:Check",
  values: [
    { value: "ok", label: "@BANK:CheckOk", color: "success" },
    { value: "warning", label: "@BANK:CheckWarning", color: "warning" },
    { value: "error", label: "@BANK:CheckError", color: "danger" },
  ],
});

export const ImportStatus = defineEnum({
  id: "BankImportStatus",
  label: "@BANK:Status",
  values: [
    { value: "imported", label: "@BANK:ImpImported", color: "success" },
    { value: "warning", label: "@BANK:ImpWarning", color: "warning" },
    { value: "duplicate", label: "@BANK:ImpDuplicate", color: "subtle" },
    { value: "error", label: "@BANK:ImpError", color: "danger" },
  ],
});

export const MatchKind = defineEnum({
  id: "BankMatchKind",
  label: "@BANK:MatchKind",
  values: [
    { value: "none", label: "@BANK:MatchNone", color: "subtle" },
    { value: "customer", label: "@BANK:MatchCustomer", color: "success" },
    { value: "vendor", label: "@BANK:MatchVendor", color: "success" },
    { value: "customerAdvance", label: "@BANK:MatchCustomerAdvance", color: "success" },
    { value: "vendorAdvance", label: "@BANK:MatchVendorAdvance", color: "success" },
    { value: "ledger", label: "@BANK:MatchLedger", color: "informative" },
    { value: "customerAccount", label: "@BANK:MatchCustomerAccount", color: "warning" },
    { value: "vendorAccount", label: "@BANK:MatchVendorAccount", color: "warning" },
    { value: "rule", label: "@BANK:MatchRule", color: "informative" },
    { value: "posReceipt", label: "@BANK:MatchPosReceipt", color: "success" },
    { value: "customerAgreement", label: "@BANK:MatchCustomerAgreement", color: "success" },
  ],
});

const BankAccountNum = defineEdt({
  id: "BankAccountNum",
  kind: "string",
  label: "@BANK:AccountNum",
  maxLength: 40,
  pattern: /^(\d{1,6}-)?\d{2,10}\/\d{4}$/,
  patternMessage: "@BANK:AccountNumHelp",
  transform: "trim",
});
const Iban = defineEdt({ id: "Iban", kind: "string", label: "@BANK:Iban", maxLength: 34, pattern: /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, transform: "upper" });
const Text100 = defineEdt({ id: "BankText", kind: "string", label: "@BANK:Message", maxLength: 140 });

/** Kódování textového výpisu. */
export const TextEncoding = defineEnum({
  id: "BankTextEncoding",
  label: "@BANK:Encoding",
  values: [
    { value: "cp1250", label: "@BANK:EncCp1250" },
    { value: "utf-8", label: "@BANK:EncUtf8" },
  ],
});

/** Část výpisu: hlavička (řádky „popisek;hodnota“) nebo transakce (sloupce). */
export const FormatSection = defineEnum({
  id: "BankFormatSection",
  label: "@BANK:FormatSection",
  values: [
    { value: "header", label: "@BANK:SecHeader" },
    { value: "line", label: "@BANK:SecLine" },
  ],
});

/** Údaje výpisu, které specifikace umí načíst. */
export const FormatTarget = defineEnum({
  id: "BankFormatTarget",
  label: "@BANK:FormatTarget",
  values: [
    { value: "accountNum", label: "@BANK:TgAccountNum" },
    { value: "iban", label: "@BANK:TgIban" },
    { value: "statementNum", label: "@BANK:TgStatementNum" },
    { value: "dateFrom", label: "@BANK:TgDateFrom" },
    { value: "dateTo", label: "@BANK:TgDateTo" },
    { value: "opening", label: "@BANK:TgOpening" },
    { value: "closing", label: "@BANK:TgClosing" },
    { value: "date", label: "@BANK:TgDate" },
    { value: "amount", label: "@BANK:TgAmount" },
    { value: "counterAccount", label: "@BANK:TgCounterAccount" },
    { value: "counterName", label: "@BANK:TgCounterName" },
    { value: "vs", label: "@BANK:TgVs" },
    { value: "ks", label: "@BANK:TgKs" },
    { value: "ss", label: "@BANK:TgSs" },
    { value: "reference", label: "@BANK:TgReference" },
    { value: "message", label: "@BANK:TgMessage" },
    { value: "note", label: "@BANK:TgNote" },
    { value: "type", label: "@BANK:TgType" },
  ],
});

const FmtText = (id: string, label: string, max: number) => defineEdt({ id, kind: "string", label, maxLength: max });

/**
 * Specifikace bankovního výpisu (CSV): jak soubor poznat (začátek souboru, maska názvu
 * s číslem účtu), technika (kódování, oddělovač, desetinná čárka, formát data) a kde začínají
 * transakce. Údaje = řádky specifikace (údaj ← prefix řádku hlavičky / název sloupce).
 */
export const statementFormat = defineObject({
  id: "bank.statementFormat",
  datLayer: true,
  table: "bank_statement_format",
  label: "@BANK:StatementFormat",
  labelPlural: "@BANK:StatementFormats",
  scope: "company",
  shareable: true,
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    transformationId: { edt: refEdt("sys.transformation", "@BANK:Format"), mandatory: true },
    detect: { edt: FmtText("BankFmtDetect", "@BANK:Detect", 120) },
    fileNamePattern: { edt: FmtText("BankFmtFileName", "@BANK:FileNamePattern", 200) },
    encoding: { edt: enumEdt(TextEncoding), mandatory: true, default: "cp1250" },
    delimiter: { edt: FmtText("BankFmtDelimiter", "@BANK:Delimiter", 3), mandatory: true, default: ";" },
    decimalSeparator: { edt: FmtText("BankFmtDecimal", "@BANK:DecimalSeparator", 1), mandatory: true, default: "," },
    dateFormat: { edt: FmtText("BankFmtDate", "@BANK:DateFormat", 20), mandatory: true, default: "dd.MM.yyyy" },
    linesStart: { edt: FmtText("BankFmtLinesStart", "@BANK:LinesStart", 120) },
    blocked: { edt: Edts.NoYes, label: "@GL:Blocked" },
    ...DAT_FIELDS,
  },
  titleField: "code",
  list: ["code", "name", "transformationId", "detect", "fileNamePattern", "encoding", "blocked"],
  form: [
    { label: "@SYS:General", fields: ["code", "name", "transformationId", "blocked"] },
    { label: "@BANK:Recognition", fields: ["detect", "fileNamePattern", "linesStart"] },
    { label: "@BANK:Technical", fields: ["encoding", "delimiter", "decimalSeparator", "dateFormat"] },
  ],
  unique: [["code"]],
  defaultSort: { field: "code", dir: "asc" },
  lines: [{ object: "bank.statementFormatField", field: "formatId", label: "@BANK:FormatFields" }],
});

export const statementFormatField = defineObject({
  id: "bank.statementFormatField",
  table: "bank_statement_format_field",
  label: "@BANK:FormatField",
  labelPlural: "@BANK:FormatFields",
  scope: "company",
  shareable: true,
  fields: {
    formatId: { edt: refEdt("bank.statementFormat", "@BANK:StatementFormat"), mandatory: true },
    section: { edt: enumEdt(FormatSection), mandatory: true, default: "line" },
    target: { edt: enumEdt(FormatTarget), mandatory: true },
    source: { edt: FmtText("BankFmtSource", "@BANK:Source", 120), mandatory: true },
  },
  titleField: "source",
  list: ["section", "target", "source"],
  form: [{ label: "@SYS:General", fields: ["formatId", "section", "target", "source"] }],
  unique: [["formatId", "section", "target"]],
  defaultSort: { field: "section", dir: "asc" },
});

export const account = defineObject({
  id: "bank.account",
  table: "bank_account",
  label: "@BANK:Account",
  labelPlural: "@BANK:Accounts",
  scope: "company",
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    accountNum: { edt: BankAccountNum },
    iban: { edt: Iban },
    currencyId: { edt: refEdt("sys.currency", "@SYS:Currency") },
    glAccountId: { edt: refEdt("gl.account", "@BANK:GlAccount"), mandatory: true },
    /** specifikace výpisu (CSV): podle ní se načítají výpisy účtu */
    statementFormatId: { edt: refEdt("bank.statementFormat", "@BANK:StatementFormat") },
    /** výchozí účet pro svou měnu (faktura v EUR → výchozí eurový účet); jeden výchozí na měnu */
    isDefault: { edt: Edts.NoYes, label: "@BANK:IsDefault" },
    blocked: { edt: Edts.NoYes, label: "@GL:Blocked" },
  },
  titleField: "code",
  list: ["code", "name", "accountNum", "iban", "currencyId", "isDefault", "glAccountId", "statementFormatId", "blocked"],
  form: [
    { label: "@SYS:General", fields: ["code", "name", "accountNum", "iban", "currencyId", "isDefault", "statementFormatId"] },
    { label: "@GL:Posting", fields: ["glAccountId", "blocked"] },
  ],
  unique: [["code"]],
  defaultSort: { field: "code", dir: "asc" },
  lines: [
    { object: "bank.accountMethod", field: "bankAccountId", label: "@BANK:PaymentMethods" },
    { object: "bank.statement", field: "bankAccountId", label: "@BANK:Statements", owned: false, deletable: true },
  ],
  actions: [{ id: "import", label: "@BANK:Import", upload: ".gpc,.txt,.abo,.csv,.okm,.kmo,.zip" }],
});

export const statement = defineObject({
  id: "bank.statement",
  table: "bank_statement",
  label: "@BANK:Statement",
  labelPlural: "@BANK:Statements",
  scope: "company",
  dataKind: "trans",
  fields: {
    bankAccountId: { edt: refEdt("bank.account", "@BANK:Account"), mandatory: true },
    statementNum: { edt: Edts.Code, label: "@BANK:StatementNum", mandatory: true },
    date: { edt: Edts.TransDate, mandatory: true, default: "$today" },
    openingBalance: { edt: Edts.Balance, label: "@BANK:Opening" },
    credit: { edt: Edts.Amount, label: "@BANK:Credit", readOnly: true },
    debit: { edt: Edts.Amount, label: "@BANK:Debit", readOnly: true },
    closingBalance: { edt: Edts.Balance, label: "@BANK:Closing", readOnly: true },
    status: { edt: enumEdt(JournalStatus), mandatory: true, default: "draft", readOnly: true },
    voucherId: { edt: refEdt("gl.voucher", "@GL:Voucher"), readOnly: true },
    // kontrola při importu: navazující zůstatek, chybějící výpisy
    checkStatus: { edt: enumEdt(CheckStatus), readOnly: true },
    checkMessage: { edt: Edts.Description, label: "@BANK:CheckMessage", readOnly: true },
    /** deník hlavní knihy vytvořený z výpisu */
    journalId: { edt: refEdt("gl.journal", "@BANK:Journal"), readOnly: true },
  },
  related: [{ object: "gl.trans", field: "voucherId", label: "@GL:VoucherLines", ref: "voucherId" }, { object: "tax.trans", field: "voucherId", label: "@TAX:VatShort", ref: "voucherId" }],
  titleField: "statementNum",
  list: ["bankAccountId", "statementNum", "date", "openingBalance", "credit", "debit", "closingBalance", "checkStatus", "checkMessage", "status", "journalId"],
  form: [
    { label: "@SYS:General", fields: ["bankAccountId", "statementNum", "date", "status", "voucherId", "journalId", "checkStatus", "checkMessage"] },
    { label: "@BANK:Balances", fields: ["openingBalance", "credit", "debit", "closingBalance"] },
  ],
  unique: [["bankAccountId", "statementNum"]],
  defaultSort: { field: "date", dir: "desc" },
  lines: [{ object: "bank.statementLine", field: "statementId", label: "@BANK:Lines" }],
  // detail výpisu: rovnou transakce, hlavička v Další ▾ → Hlavička
  compactHeader: true,
  collapseHeader: true,
  actions: [
    { id: "match", label: "@BANK:AutoMatch", when: { field: "status", equals: "draft" } },
    { id: "post", label: "@GL:Post", when: { field: "status", equals: "draft" } },
    { id: "createJournal", label: "@BANK:CreateJournal", bulk: true },
    { id: "unlinkJournal", label: "@BANK:UnlinkJournal", when: { field: "status", equals: "draft" } },
    { id: "recheck", label: "@BANK:Recheck", bulk: true },
  ],
  lockedWhen: { field: "status", equals: "posted" },
  // Zobrazit ▾ Náhled dokladu: účetní zápisy výpisu nanečisto (stejné jako deník z výpisu / Zaúčtovat), nic se neuloží
  postingPreview: "post",
});

export const statementLine = defineObject({
  id: "bank.statementLine",
  table: "bank_statement_line",
  label: "@BANK:Line",
  labelPlural: "@BANK:Lines",
  scope: "company",
  fields: {
    statementId: { edt: refEdt("bank.statement", "@BANK:Statement"), mandatory: true },
    lineNum: { edt: Edts.Int, label: "@BANK:LineNum" },
    date: { edt: Edts.TransDate, mandatory: true },
    amount: { edt: Edts.Amount, label: "@BANK:AmountSigned", mandatory: true },
    vs: { edt: Vs },
    counterAccount: { edt: Edts.Description, label: "@BANK:CounterAccount" },
    message: { edt: Text100 },
    /** název protistrany z výpisu (GPC doplňující údaj, CSV sloupec názvu protiúčtu) */
    counterName: { edt: Text100, label: "@BANK:TgCounterName" },
    matchKind: { edt: enumEdt(MatchKind), readOnly: true, default: "none" },
    customerTransId: { edt: refEdt("ar.trans", "@BANK:CustomerTrans") },
    vendorTransId: { edt: refEdt("ap.trans", "@BANK:VendorTrans") },
    customerAdvanceId: { edt: refEdt("ar.advance", "@AR:Advance") },
    vendorAdvanceId: { edt: refEdt("ap.advance", "@AP:Advance") },
    offsetAccountId: { edt: refEdt("gl.account", "@BANK:OffsetAccount") },
    /** partner podle bankovního účtu protistrany — úhrada na jeho účet bez konkrétní faktury */
    customerId: { edt: refEdt("ar.customer", "@BANK:Customer") },
    vendorId: { edt: refEdt("ap.vendor", "@BANK:Vendor") },
    /** účtenka pokladny placená QR platbou (VS = číslice čísla účtenky) */
    posReceiptId: { edt: refEdt("pos.receipt", "@BANK:PosReceipt"), optionalRef: true },
    /** první platba smlouvy v režimu Kalendář (zaúčtováním se smlouva aktivuje a vznikne faktura) */
    agreementId: { edt: refEdt("ar.agreement", "@BANK:Agreement"), optionalRef: true },
    /** předkontace, podle které se řádek spároval (poplatky, úroky…) */
    postingRuleId: { edt: refEdt("bank.postingRule", "@BANK:PostingRule"), readOnly: true },
    /** deník hlavní knihy, do kterého řádek přešel */
    journalId: { edt: refEdt("gl.journal", "@BANK:Journal"), readOnly: true },
  },
  titleField: "message",
  // v mřížce jen příznak párování; vazby (faktura, záloha) v detailu řádku
  list: ["lineNum", "date", "amount", "vs", "counterAccount", "message", "matchKind", "offsetAccountId", "journalId"],
  form: [
    { label: "@SYS:General", fields: ["statementId", "lineNum", "date", "amount", "vs", "counterAccount", "counterName", "message"] },
    { label: "@BANK:Matching", fields: ["matchKind", "customerTransId", "vendorTransId", "customerAdvanceId", "vendorAdvanceId", "customerId", "vendorId", "posReceiptId", "offsetAccountId", "postingRuleId", "journalId"] },
  ],
  defaultSort: { field: "lineNum", dir: "asc" },
  // vybrané řádky (třeba jen spárované) → deník banky
  actions: [{ id: "createJournal", label: "@BANK:CreateJournal", bulk: true }],
});

export const RuleDirection = defineEnum({
  id: "BankRuleDirection",
  label: "@BANK:RuleDirection",
  values: [
    { value: "any", label: "@BANK:DirAny" },
    { value: "in", label: "@BANK:DirIn" },
    { value: "out", label: "@BANK:DirOut" },
  ],
});

/**
 * Předkontace bankovních transakcí (poplatky, úroky, daně…): řádek výpisu, který nenajde fakturu
 * ani zálohu, se podle textu / protiúčtu / směru spáruje s účtem hlavní knihy.
 */
export const postingRule = defineObject({
  id: "bank.postingRule",
  table: "bank_posting_rule",
  label: "@BANK:PostingRule",
  labelPlural: "@BANK:PostingRules",
  scope: "company",
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    /** text zprávy / popisu obsahuje (bez ohledu na velikost písmen a diakritiku) */
    textContains: { edt: Edts.Description, label: "@BANK:TextContains" },
    /** protiúčet obsahuje (číslo účtu nebo jeho část) */
    counterContains: { edt: Edts.Description, label: "@BANK:CounterContains" },
    direction: { edt: enumEdt(RuleDirection), mandatory: true, default: "any" },
    offsetAccountId: { edt: refEdt("gl.account", "@BANK:OffsetAccount"), mandatory: true },
    priority: { edt: Edts.Int, label: "@BANK:RulePriority", default: 10 },
    active: { edt: Edts.NoYes, label: "@BANK:RuleActive", default: true },
  },
  titleField: "code",
  list: ["code", "name", "textContains", "counterContains", "direction", "offsetAccountId", "priority", "active"],
  form: [
    { label: "@SYS:General", fields: ["code", "name", "priority", "active"] },
    { label: "@BANK:RuleMatch", fields: ["textContains", "counterContains", "direction", "offsetAccountId"] },
  ],
  unique: [["code"]],
  defaultSort: { field: "priority", dir: "asc" },
});

export const MatchMethod = defineEnum({
  id: "BankMatchMethod",
  label: "@BANK:MatchMethod",
  values: [
    { value: "vsInvoice", label: "@BANK:MmVsInvoice" },
    { value: "vsAdvance", label: "@BANK:MmVsAdvance" },
    { value: "vsPosReceipt", label: "@BANK:MmVsPosReceipt" },
    { value: "vsAgreement", label: "@BANK:MmVsAgreement" },
    { value: "counterPartner", label: "@BANK:MmCounterPartner" },
    { value: "rules", label: "@BANK:MmRules" },
  ],
});

/**
 * Pořadí párování transakcí výpisu (Banka → Nastavení): kroky v pořadí, první úspěšný vyhrává.
 * Víc kandidátů (stejný VS u víc dokladů) párování zastaví — rozhodne člověk.
 */
export const matchStep = defineObject({
  id: "bank.matchStep",
  table: "bank_match_step",
  label: "@BANK:MatchStep",
  labelPlural: "@BANK:MatchSteps",
  scope: "company",
  fields: {
    sequence: { edt: Edts.Int, label: "@BANK:RulePriority", mandatory: true },
    method: { edt: enumEdt(MatchMethod), mandatory: true },
    /** u VS: částka musí odpovídat zbývající částce dokladu */
    requireAmount: { edt: Edts.NoYes, label: "@BANK:RequireAmount" },
    active: { edt: Edts.NoYes, label: "@BANK:RuleActive", default: true },
  },
  titleField: "method",
  list: ["sequence", "method", "requireAmount", "active"],
  form: [{ label: "@SYS:General", fields: ["sequence", "method", "requireAmount", "active"] }],
  unique: [["method"]],
  defaultSort: { field: "sequence", dir: "asc" },
});

/** Platební metoda: druh, účet, ze kterého se platí, a formát platebního příkazu (Transformace). */
export const paymentMethod = defineObject({
  id: "bank.paymentMethod",
  datLayer: true,
  table: "bank_payment_method",
  label: "@BANK:PaymentMethod",
  labelPlural: "@BANK:PaymentMethods",
  scope: "company",
  shareable: true,
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    kind: { edt: enumEdt(PaymentKind), mandatory: true, default: "transfer" },
    bankAccountId: { edt: refEdt("bank.account", "@BANK:Account") },
    transformationId: { edt: refEdt("sys.transformation", "@BANK:Format") },
    /** nabídnout v e-shopu (modul shop) */
    eshop: { edt: Edts.NoYes, label: "@BANK:ForEshop", module: "shop" },
    /** nabídnout pracovníkům v Portálu u dokladu (firemní karta, hotovost z pokladny) */
    portal: { edt: Edts.NoYes, label: "@BANK:ForPortal", help: "@BANK:ForPortalHelp", module: "int" },
    blocked: { edt: Edts.NoYes, label: "@GL:Blocked" },
    ...DAT_FIELDS,
  },
  titleField: "code",
  list: ["code", "name", "kind", "transformationId", "eshop", "portal", "blocked"],
  form: [{ label: "@SYS:General", fields: ["code", "name", "kind", "bankAccountId", "transformationId", "eshop", "portal", "blocked"] }],
  unique: [["code"]],
  defaultSort: { field: "code", dir: "asc" },
});

/** Platební příkaz (deník plateb závazků): návrh úhrad, kontrola, export souboru pro banku. */
/** Platební metody bankovního účtu (ABO, SEPA…) — jedna výchozí pro platební příkazy z účtu. */
export const accountMethod = defineObject({
  id: "bank.accountMethod",
  table: "bank_account_method",
  label: "@BANK:PaymentMethod",
  labelPlural: "@BANK:PaymentMethods",
  scope: "company",
  fields: {
    bankAccountId: { edt: refEdt("bank.account", "@BANK:Account"), mandatory: true },
    paymentMethodId: { edt: refEdt("bank.paymentMethod", "@BANK:PaymentMethod"), mandatory: true },
    isDefault: { edt: Edts.NoYes, label: "@BANK:DefaultMethod" },
  },
  titleField: "paymentMethodId",
  list: ["paymentMethodId", "isDefault"],
  form: [{ label: "@SYS:General", fields: ["bankAccountId", "paymentMethodId", "isDefault"] }],
  unique: [["bankAccountId", "paymentMethodId"]],
});

export const paymentOrder = defineObject({
  id: "bank.paymentOrder",
  table: "bank_payment_order",
  label: "@BANK:PaymentOrder",
  labelPlural: "@BANK:PaymentOrders",
  scope: "company",
  fields: {
    orderNum: { edt: Edts.Code, label: "@BANK:OrderNum", mandatory: true, readOnly: true },
    paymentMethodId: { edt: refEdt("bank.paymentMethod", "@BANK:PaymentMethod") }, // povinné: doplní se z bankovního účtu, kontroluje obsluha
    bankAccountId: { edt: refEdt("bank.account", "@BANK:Account") },
    paymentDate: { edt: Edts.TransDate, label: "@BANK:PaymentDate", mandatory: true, default: "$today" },
    dueTo: { edt: Edts.TransDate, label: "@BANK:DueTo" },
    description: { edt: Edts.Description },
    total: { edt: Edts.Amount, label: "@BANK:Total", readOnly: true },
    status: { edt: enumEdt(PayOrderStatus), mandatory: true, default: "draft", readOnly: true },
    exportedAt: { edt: Edts.TransDate, label: "@BANK:ExportedAt", readOnly: true },
  },
  titleField: "orderNum",
  list: ["orderNum", "bankAccountId", "paymentMethodId", "paymentDate", "total", "status", "exportedAt"],
  form: [{ label: "@SYS:General", fields: ["orderNum", "bankAccountId", "paymentMethodId", "paymentDate", "dueTo", "description", "total", "status", "exportedAt"] }],
  numberSeq: { field: "orderNum", seq: "BANKPO" },
  defaultSort: { field: "paymentDate", dir: "desc" },
  compactHeader: true,
  lines: [{ object: "bank.paymentOrderLine", field: "paymentOrderId", label: "@BANK:Payments", inline: true }],
  actions: [
    { id: "suggest", label: "@BANK:Suggest", when: { field: "status", equals: "draft" } },
    { id: "export", label: "@BANK:Export", download: true, downloadNeedsWrite: true },
    { id: "cancel", label: "@BANK:CancelOrder", when: { field: "status", equals: "exported" } },
  ],
  lockedWhen: { field: "status", equals: "exported" },
});

export const paymentOrderLine = defineObject({
  id: "bank.paymentOrderLine",
  table: "bank_payment_order_line",
  label: "@BANK:Payment",
  labelPlural: "@BANK:Payments",
  scope: "company",
  fields: {
    paymentOrderId: { edt: refEdt("bank.paymentOrder", "@BANK:PaymentOrder"), mandatory: true },
    vendorTransId: { edt: refEdt("ap.trans", "@BANK:VendorTrans") },
    vendorId: { edt: refEdt("ap.vendor", "@AP:Partner"), mandatory: true },
    documentNum: { edt: Edts.Description, label: "@BANK:Document" },
    dueDate: { edt: Edts.TransDate, label: "@BANK:DueDate", readOnly: true },
    accountNum: { edt: BankAccountNum, label: "@BANK:PayeeAccount" },
    iban: { edt: Iban },
    bic: { edt: defineEdt({ id: "BankBic", kind: "string", label: "@BANK:Bic", maxLength: 11, transform: "upper" }) },
    amount: { edt: Edts.Amount, label: "@BANK:Amount", mandatory: true },
    currencyId: { edt: refEdt("sys.currency", "@SYS:Currency") },
    vs: { edt: Vs },
    ks: { edt: defineEdt({ id: "BankKs", kind: "string", label: "@BANK:Ks", maxLength: 4, pattern: /^\d{0,4}$/ }) },
    ss: { edt: defineEdt({ id: "BankSs", kind: "string", label: "@BANK:Ss", maxLength: 10, pattern: /^\d{0,10}$/ }) },
    message: { edt: Text100, label: "@BANK:PayeeMessage" },
    warning: { edt: Edts.Description, label: "@BANK:Warning", readOnly: true },
    /** výhrady (nespolehlivý plátce, nezveřejněný účet) vědomě odsouhlaseny */
    approved: { edt: Edts.NoYes, label: "@BANK:Approved" },
  },
  titleField: "documentNum",
  list: ["vendorId", "documentNum", "dueDate", "accountNum", "iban", "amount", "currencyId", "vs", "message", "warning", "approved"],
  form: [
    { label: "@SYS:General", fields: ["paymentOrderId", "vendorTransId", "vendorId", "documentNum", "dueDate", "amount", "currencyId"] },
    { label: "@BANK:PayeeAccount", fields: ["accountNum", "iban", "bic", "vs", "ks", "ss", "message"] },
    { label: "@BANK:Warning", fields: ["warning", "approved"] },
  ],
});

/** Protokol hromadného importu výpisů (soubor → výpis, stav, upozornění). */
export const importLog = defineObject({
  id: "bank.importLog",
  table: "bank_import_log",
  label: "@BANK:ImportLogRow",
  labelPlural: "@BANK:ImportLog",
  scope: "company",
  systemOnly: true,
  fields: {
    fileName: { edt: Edts.Description, label: "@BANK:FileName" },
    accountNum: { edt: Edts.Description, label: "@BANK:AccountNum" },
    statementNum: { edt: Edts.Code, label: "@BANK:StatementNum" },
    date: { edt: Edts.TransDate },
    status: { edt: enumEdt(ImportStatus), mandatory: true },
    message: { edt: Edts.Description, label: "@BANK:CheckMessage" },
    statementId: { edt: refEdt("bank.statement", "@BANK:Statement") },
  },
  titleField: "fileName",
  list: ["fileName", "accountNum", "statementNum", "date", "status", "message", "statementId"],
  form: [{ label: "@SYS:General", fields: ["fileName", "accountNum", "statementNum", "date", "status", "message", "statementId"] }],
  // smazat nahraný výpis (nezaúčtovaný) i s řádkem protokolu
  actions: [{ id: "deleteStatement", label: "@BANK:DeleteStatement", bulk: true }],
  defaultSort: { field: "fileName", dir: "desc" },
});

/** Výchozí platební metody: převod (ABO), převod SEPA, hotovost. */
/** Výchozí specifikace výpisů (veřejné popisy formátů bank) — jen chybějící. */
const FORMATS: { code: string; name: string; detect: string; fileNamePattern: string; linesStart: string; header: [string, string][]; line: [string, string][] }[] = [
  {
    code: "KB",
    name: "Komerční banka – výpis v CSV (KB+)",
    detect: "KB+, vypis v csv",
    fileNamePattern: "^Vypis_(\\d+)_",
    linesStart: "Datum zauctovani",
    header: [["accountNum", "Cislo uctu"], ["iban", "IBAN"], ["statementNum", "Cislo vypisu"], ["dateFrom", "Vypis od"], ["dateTo", "Vypis do"], ["opening", "Pocatecni zustatek"], ["closing", "Konecny zustatek"]],
    line: [["date", "Datum zauctovani"], ["counterAccount", "Protistrana"], ["counterName", "Nazev protiuctu"], ["amount", "Castka"], ["vs", "VS"], ["ks", "KS"], ["ss", "SS"], ["reference", "Identifikace transakce"], ["type", "Typ transakce"], ["note", "Popis pro me"], ["message", "Zprava pro prijemce"]],
  },
];

async function formatSetup(data: DataApi) {
  const [csv] = await data.find("sys.transformation", { code: "CSV" }, { take: 1 });
  if (!csv) return;
  for (const f of FORMATS) {
    if ((await data.find("bank.statementFormat", { code: f.code }, { take: 1 })).length) continue;
    const fmt = await data.create("bank.statementFormat", { code: f.code, name: f.name, transformationId: csv.id, detect: f.detect, fileNamePattern: f.fileNamePattern, linesStart: f.linesStart, encoding: "cp1250", delimiter: ";", decimalSeparator: ",", dateFormat: "dd.MM.yyyy" });
    for (const [target, source] of f.header) await data.create("bank.statementFormatField", { formatId: fmt.id, section: "header", target, source });
    for (const [target, source] of f.line) await data.create("bank.statementFormatField", { formatId: fmt.id, section: "line", target, source });
  }
}

/** Výchozí předkontace (jen chybějící kód): poplatky a úroky. */
async function ruleSetup(data: DataApi) {
  for (const [code, name, textContains, direction, acc] of [
    ["POPL", "Bankovní poplatky", "poplatek", "out", "568"],
    ["UROK", "Připsané úroky", "úrok", "in", "662"],
  ] as const) {
    if ((await data.find("bank.postingRule", { code }, { take: 1 })).length) continue;
    const accountId = await postingAccount(data, acc);
    if (accountId) await data.create("bank.postingRule", { code, name, textContains, direction, offsetAccountId: accountId, priority: 10, active: true });
  }
}

/** Výchozí pořadí párování (jen když firma žádné nemá). */
async function stepSetup(data: DataApi) {
  const have = await data.find("bank.matchStep", {}, { take: 50 });
  if (!have.length) {
    for (const [sequence, method, requireAmount] of [[10, "vsInvoice", false], [20, "vsAdvance", false], [22, "vsAgreement", true], [25, "vsPosReceipt", true], [30, "counterPartner", false], [40, "rules", false]] as const)
      await data.create("bank.matchStep", { sequence, method, requireAmount, active: true });
    return;
  }
  // kroky přidané později doplnit firmám, které pořadí už mají (QR platby z pokladny 19. 11., první platba smlouvy 26. 11. 2026)
  if (!have.some((x) => x.method === "vsPosReceipt")) await data.create("bank.matchStep", { sequence: 25, method: "vsPosReceipt", requireAmount: true, active: true });
  if (!have.some((x) => x.method === "vsAgreement")) await data.create("bank.matchStep", { sequence: 22, method: "vsAgreement", requireAmount: true, active: true });
}

async function bankSetup(data: DataApi) {
  await formatSetup(data);
  await ruleSetup(data);
  await stepSetup(data);
  const tr = async (code: string) => (await data.find("sys.transformation", { code }, { take: 1 }))[0]?.id ?? null;
  // QR platba (i ve stávajících firmách): platba podle QR kódu (SPAYD) — faktury, platba DPH
  if (!(await data.find("bank.paymentMethod", { code: "QR" }, { take: 1 })).length)
    await data.create("bank.paymentMethod", { code: "QR", name: "QR platba", kind: "transfer", transformationId: await tr("SPAYD") });
  // ostatní výchozí metody jen firmě, která žádné vlastní nemá
  if ((await data.find("bank.paymentMethod", {}, { take: 10 })).some((m) => m.code !== "QR")) return;
  await data.create("bank.paymentMethod", { code: "PREVOD", name: "Převodem (ABO)", kind: "transfer", transformationId: await tr("ABO") });
  await data.create("bank.paymentMethod", { code: "SEPA", name: "Převodem (SEPA)", kind: "transfer", transformationId: await tr("SEPA") });
  await data.create("bank.paymentMethod", { code: "HOTOVE", name: "Hotově", kind: "cash" });
}

export default defineModule({
  id: "bank",
  label: "@BANK:Module",
  description: "@BANK:ModuleDesc",
  icon: "BuildingBank",
  dependsOn: ["gl", "ar", "ap"],
  enums: [MatchKind, MatchMethod, RuleDirection, PaymentKind, PayOrderStatus, CheckStatus, ImportStatus, TextEncoding, FormatSection, FormatTarget],
  objects: [statementFormat, statementFormatField, account, accountMethod, statement, statementLine, postingRule, matchStep, paymentMethod, paymentOrder, paymentOrderLine, importLog],
  numberSeqs: [{ code: "BANKPO", name: "@BANK:PaymentOrders", format: "PP{YY}{#####}", usedFor: "bank.paymentOrder" }],
  setup: bankSetup,
  menu: [
    { label: "@BANK:Module", items: [{ object: "bank.statement" }, { object: "gl.journal", href: "/gl/journal?filter.journalType=bank", label: "@GL:JournalsBank", module: "gl" }, { object: "bank.importLog" }, { object: "bank.paymentOrder" }] },
    { label: "@BANK:Module", kind: "functions", items: [{ href: "/bank/import", label: "@BANK:BulkImport" }] },
    { label: "@SYS:Setup", items: [{ object: "bank.account" }, { object: "bank.paymentMethod" }, { object: "bank.matchStep" }, { object: "bank.postingRule" }, { object: "bank.statementFormat" }] },
  ],
  labels: {
    cs: {
      PayInvoice: "Uhradit",
      PayPrivate: "Uhrazeno soukromě",
      PayNoPrivateAccount: "Chybí účet 491 (účet individuálního podnikatele). Založte ho v účtovém rozvrhu.",
      PaidDate: "Datum úhrady",
      PayText: "Úhrada {num}",
      PaidDone: "Uhrazeno: {num} (deník {journal}, účet {account}).",
      PayQr: "QR platba",
      PayQrCaption: "{who} · {amount} {currency} na účet {account}, VS {vs}",
      PayNotPosted: "Uhradit jde jen zaúčtovaný doklad. Nejdřív ho zaúčtujte.",
      PayNothing: "Doklad {num} už je uhrazený.",
      Unpay: "Zrušit úhradu",
      UnpayDone: "Úhrada dokladu {num} zrušena (deník {journals} smazán). Doklad je zase k úhradě.",
      UnpayNone: "Doklad {num} nemá úhradu z tlačítka Uhradit ani Uhrazeno soukromě. Úhradu z výpisu nebo deníku zrušte tam.",
      UnpayJournal: "Úhrada je v deníku {journal} s dalšími řádky nebo DPH. Opravte ji v deníku.",
      PayNoAccount: "Není jasné, z jakého účtu platíte: nastavte výchozí bankovní účet nebo způsob úhrady dokladu.",
      PayNoVendorAccount: "Dodavatel nemá bankovní účet. Doplňte ho v adresáři.",
      Encoding: "Kódování",
      EncCp1250: "Windows-1250 (čeština)",
      EncUtf8: "UTF-8",
      FormatSection: "Část výpisu",
      SecHeader: "Hlavička",
      SecLine: "Transakce",
      FormatTarget: "Údaj",
      TgAccountNum: "Číslo účtu",
      TgIban: "IBAN",
      TgStatementNum: "Číslo výpisu",
      TgDateFrom: "Výpis od",
      TgDateTo: "Výpis do",
      TgOpening: "Počáteční zůstatek",
      TgClosing: "Konečný zůstatek",
      TgDate: "Datum",
      TgAmount: "Částka",
      TgCounterAccount: "Protiúčet",
      TgCounterName: "Název protiúčtu",
      TgVs: "VS",
      TgKs: "KS",
      TgSs: "SS",
      TgReference: "Identifikace transakce",
      TgMessage: "Zpráva pro příjemce",
      TgNote: "Poznámka",
      TgType: "Typ transakce",
      StatementFormat: "Specifikace výpisu",
      IsDefault: "Výchozí pro měnu",
      StatementFormats: "Specifikace výpisů",
      FormatField: "Údaj výpisu",
      FormatFields: "Údaje výpisu",
      Detect: "Začátek souboru",
      FileNamePattern: "Maska názvu souboru (číslo účtu)",
      LinesStart: "Transakce začínají řádkem",
      Delimiter: "Oddělovač",
      DecimalSeparator: "Desetinná čárka",
      DateFormat: "Formát data",
      Recognition: "Rozpoznání souboru",
      Technical: "Technika",
      Source: "Prefix / sloupec",
      CsvNoLines: "Ve výpisu {file} chybí řádek se záhlavím transakcí „{marker}“.",
      CsvBadValue: "Řádek {line}: nečitelná hodnota „{value}“ ({field}).",
      CsvNoFormat: "Soubor {file} neodpovídá žádné specifikaci výpisu (Banka → Specifikace výpisů).",
      DefaultMethod: "Výchozí",
      MethodNotOnAccount: "Platební metoda není přiřazená k tomuto bankovnímu účtu (Banka → Bankovní účty → Platební metody).",
      PaymentKind: "Druh platby",
      PkTransfer: "Převodem",
      PkCash: "Hotově",
      PkCard: "Kartou",
      PkCod: "Dobírka",
      ForEshop: "Pro e-shop",
      ForPortal: "Pro Portál",
      ForPortalHelp: "Pracovníci ji v Portálu vyberou u dokladu (např. firemní karta). Doklad se uloží jako zaplacený tímto způsobem.",
      Status: "Stav",
      PoDraft: "Rozpracovaný",
      PoExported: "Odeslaný do banky",
      PoCancelled: "Zrušený",
      Check: "Kontrola",
      CheckOk: "V pořádku",
      CheckWarning: "Upozornění",
      CheckError: "Chyba",
      CheckMessage: "Zpráva",
      ImpImported: "Načteno",
      ImpWarning: "Načteno s upozorněním",
      ImpDuplicate: "Duplicita",
      ImpError: "Chyba",
      Journal: "Deník HK",
      CreateJournal: "Vytvořit deník HK",
      UnlinkJournal: "Odpojit deník",
      DocInPostedStatement: "Doklad je spárovaný v zaúčtovaném výpisu {num} (řádek {line}) – smazat nejde.",
      UnlinkJournalPosted: "Deník {journal} je zaúčtovaný – odpojit ani smazat ho nejde.",
      Recheck: "Zkontrolovat návaznost",
      PaymentMethod: "Platební metoda",
      PaymentMethods: "Platební metody",
      Format: "Formát příkazu (transformace)",
      PaymentOrder: "Platební příkaz",
      PaymentOrders: "Platební příkazy",
      OrderNum: "Číslo",
      PaymentDate: "Datum splatnosti",
      DueTo: "Faktury splatné do",
      Total: "Celkem",
      ExportedAt: "Odesláno",
      Payment: "Platba",
      Payments: "Platby",
      Suggest: "Navrhnout úhrady",
      Export: "Vytvořit soubor pro banku",
      CancelOrder: "Zrušit odeslání",
      Document: "Doklad",
      DueDate: "Splatnost",
      PayeeAccount: "Účet příjemce",
      Bic: "BIC",
      Amount: "Částka",
      Ks: "Konstantní symbol",
      Ss: "Specifický symbol",
      Message: "Zpráva",
      PayeeMessage: "Zpráva pro příjemce",
      Warning: "Upozornění",
      Approved: "Odsouhlaseno",
      ImportLogRow: "Import výpisu",
      ImportLog: "Importované výpisy",
      FileName: "Soubor",
      BulkImport: "Hromadný import výpisů",
      BulkImportIntro: "Nahrajte výpisy ve formátu GPC, BEST z Komerční banky (.okm, .kmo, i ZIP z MojeBanky) nebo CSV (i víc souborů najednou). Každý výpis se přiřadí firmě a účtu podle čísla účtu, zkontroluje se návaznost zůstatku a pořadí výpisů.",
      Files: "Vybrat soubory",
      Upload: "Načíst",
      NoAccountForStatement: "Účet {account} nemá žádná z vašich firem v Bance.",
      BalanceGap: "Nenavazuje zůstatek: předchozí výpis {prev} končí {closing}, tento začíná {opening}.",
      MissingStatements: "Chybí výpis č. {nums}.",
      NoTransform: "Platební metoda nemá formát příkazu (transformaci) pro export.",
      NoPayerAccount: "Platební metoda nemá bankovní účet s číslem účtu.",
      NoPayeeAccount: "Platba {doc}: chybí účet příjemce.",
      Unreliable: "Nespolehlivý plátce DPH",
      Unpublished: "Účet není zveřejněný v registru DPH",
      Blocked: "Platby s neodsouhlaseným upozorněním: {docs}",
      EmptyOrder: "Příkaz nemá žádné platby.",
      JournalExists: "Výpis {num} už má deník nebo je zaúčtovaný.",
      BulkDone: "Hotovo: {ok} z {n}.",
      MatchCustomerAdvance: "Záloha odběratele",
      MatchVendorAdvance: "Záloha dodavatele",
      AdvanceClosed: "Záloha {doc} je už vyúčtovaná nebo zrušená.",
      Module: "Banka",
      ModuleDesc: "Bankovní účty, import výpisů, párování a zaúčtování úhrad.",
      Account: "Bankovní účet",
      Accounts: "Bankovní účty",
      AccountNum: "Číslo účtu",
      AccountNumHelp: "Číslo účtu ve tvaru 123456789/0800 nebo 19-123456789/0800.",
      Iban: "IBAN",
      GlAccount: "Účet v hlavní knize",
      Statement: "Bankovní výpis",
      Statements: "Bankovní výpisy",
      StatementNum: "Číslo výpisu",
      Opening: "Počáteční zůstatek",
      Credit: "Příjmy",
      Debit: "Výdaje",
      Closing: "Konečný zůstatek",
      Balances: "Zůstatky a obraty",
      Line: "Řádek výpisu",
      Lines: "Řádky výpisu",
      LineNum: "Pořadí",
      AmountSigned: "Částka +/−",
      CounterAccount: "Protiúčet",
      Matching: "Párování",
      MatchKind: "Párování",
      MatchNone: "Nespárováno",
      MatchCustomer: "Odběratel",
      MatchVendor: "Dodavatel",
      MatchLedger: "Účet",
      MatchRule: "Předkontace",
      MatchPosReceipt: "Účtenka (QR platba)",
      MatchCustomerAgreement: "První platba smlouvy",
      MmVsAgreement: "VS smlouvy – první platba (aktivace)",
      Agreement: "Smlouva",
      PosReceipt: "Účtenka (QR platba)",
      MmVsPosReceipt: "VS a částka → účtenka placená QR platbou",
      PosReceiptClosed: "Účtenka {doc} nečeká na QR platbu.",
      PosReceiptAmount: "Částka neodpovídá účtence {doc} ({amount}).",
      DeleteStatement: "Smazat výpis",
      StatementJournalPosted: "Výpis je v zaúčtovaném deníku — smazat ho nejde.",
      MatchCustomerAccount: "Odběratel (bez faktury)",
      MatchVendorAccount: "Dodavatel (bez faktury)",
      Customer: "Odběratel",
      Vendor: "Dodavatel",
      MatchMethod: "Způsob párování",
      MmVsInvoice: "Jednoznačný VS → otevřená faktura",
      MmVsAdvance: "VS → neuhrazená záloha",
      MmCounterPartner: "Bankovní účet protistrany → dodavatel / odběratel",
      MmRules: "Předkontace (text, protiúčet, směr)",
      MatchStep: "Krok párování",
      MatchSteps: "Pořadí párování",
      RequireAmount: "Částka musí sedět",
      PostingRule: "Předkontace",
      PostingRules: "Předkontace transakcí",
      RuleDirection: "Směr",
      DirAny: "Příjem i výdej",
      DirIn: "Příjem",
      DirOut: "Výdej",
      TextContains: "Text obsahuje",
      CounterContains: "Protiúčet obsahuje",
      RulePriority: "Pořadí",
      RuleActive: "Aktivní",
      RuleMatch: "Kdy a kam",
      LineInJournal: "Řádek {line} už je v deníku {journal}.",
      CustomerTrans: "Faktura odběratele",
      VendorTrans: "Faktura dodavatele",
      OffsetAccount: "Protiúčet v hlavní knize",
      Import: "Importovat výpis",
      AutoMatch: "Spárovat",
      ImportNoStatement: "Soubor neobsahuje žádný výpis. Nahrajte výpis ve formátu GPC, BEST (.okm) nebo CSV podle specifikace výpisu.",
      ImportCheck: "Výpis {num} nesedí na součty v hlavičce ({detail}) — neuložil se.",
      ImportOtherAccount: "Výpis je z účtu {file}, ne z účtu {account}.",
      ImportDuplicate: "Výpis {num} už je naimportovaný.",
      OneMatch: "Řádek spárujte jen s jednou položkou nebo jedním účtem.",
      Unmatched: "Nespárované řádky: {lines}. Spárujte je s fakturou nebo zadejte protiúčet.",
      WrongDirection: "Příjem párujte s fakturou odběratele, výdej s fakturou dodavatele.",
      TransClosed: "Faktura {doc} už je uhrazená.",
    },
    en: {
      PayInvoice: "Pay",
      PayPrivate: "Paid privately",
      PayNoPrivateAccount: "Account 491 (sole trader account) is missing. Create it in the chart of accounts.",
      PaidDate: "Payment date",
      PayText: "Payment {num}",
      PaidDone: "Paid: {num} (journal {journal}, account {account}).",
      PayQr: "QR payment",
      PayQrCaption: "{who} · {amount} {currency} to account {account}, VS {vs}",
      PayNotPosted: "Only a posted document can be paid. Post it first.",
      PayNothing: "Document {num} is already paid.",
      Unpay: "Cancel payment",
      UnpayDone: "Payment of {num} cancelled (journal {journals} deleted). The document is open again.",
      UnpayNone: "Document {num} has no payment from Pay or Paid privately. Cancel a payment from a statement or journal there.",
      UnpayJournal: "The payment is in journal {journal} with other lines or VAT. Correct it in the journal.",
      PayNoAccount: "It is unclear which account you pay from: set a default bank account or the document payment method.",
      PayNoVendorAccount: "The vendor has no bank account. Add it in the address book.",
      Encoding: "Encoding",
      EncCp1250: "Windows-1250 (Czech)",
      EncUtf8: "UTF-8",
      FormatSection: "Statement part",
      SecHeader: "Header",
      SecLine: "Transactions",
      FormatTarget: "Value",
      TgAccountNum: "Account number",
      TgIban: "IBAN",
      TgStatementNum: "Statement number",
      TgDateFrom: "Statement from",
      TgDateTo: "Statement to",
      TgOpening: "Opening balance",
      TgClosing: "Closing balance",
      TgDate: "Date",
      TgAmount: "Amount",
      TgCounterAccount: "Counter account",
      TgCounterName: "Counter account name",
      TgVs: "Variable symbol",
      TgKs: "Constant symbol",
      TgSs: "Specific symbol",
      TgReference: "Transaction ID",
      TgMessage: "Message for payee",
      TgNote: "Note",
      TgType: "Transaction type",
      StatementFormat: "Statement specification",
      IsDefault: "Default for currency",
      StatementFormats: "Statement specifications",
      FormatField: "Statement value",
      FormatFields: "Statement values",
      Detect: "File starts with",
      FileNamePattern: "File name mask (account number)",
      LinesStart: "Transactions start with row",
      Delimiter: "Delimiter",
      DecimalSeparator: "Decimal separator",
      DateFormat: "Date format",
      Recognition: "File recognition",
      Technical: "Technical",
      Source: "Prefix / column",
      CsvNoLines: "Statement {file} has no transaction header row „{marker}“.",
      CsvBadValue: "Line {line}: unreadable value „{value}“ ({field}).",
      CsvNoFormat: "File {file} matches no statement specification (Bank → Statement specifications).",
      DefaultMethod: "Default",
      MethodNotOnAccount: "The payment method is not assigned to this bank account (Bank → Bank accounts → Payment methods).",
      PaymentKind: "Payment type",
      PkTransfer: "Transfer",
      PkCash: "Cash",
      PkCard: "Card",
      PkCod: "Cash on delivery",
      ForEshop: "For the e-shop",
      ForPortal: "For the Portal",
      ForPortalHelp: "Workers choose it in the Portal for a document (e.g. a company card). The document is saved as paid this way.",
      Status: "Status",
      PoDraft: "Draft",
      PoExported: "Sent to bank",
      PoCancelled: "Cancelled",
      Check: "Check",
      CheckOk: "OK",
      CheckWarning: "Warning",
      CheckError: "Error",
      CheckMessage: "Message",
      ImpImported: "Imported",
      ImpWarning: "Imported with warning",
      ImpDuplicate: "Duplicate",
      ImpError: "Error",
      Journal: "Ledger journal",
      CreateJournal: "Create ledger journal",
      UnlinkJournal: "Unlink journal",
      DocInPostedStatement: "The document is matched in posted statement {num} (line {line}) and cannot be deleted.",
      UnlinkJournalPosted: "Journal {journal} is posted – it cannot be unlinked or deleted.",
      Recheck: "Check continuity",
      PaymentMethod: "Payment method",
      PaymentMethods: "Payment methods",
      Format: "Order format (transformation)",
      PaymentOrder: "Payment order",
      PaymentOrders: "Payment orders",
      OrderNum: "Number",
      PaymentDate: "Payment date",
      DueTo: "Invoices due by",
      Total: "Total",
      ExportedAt: "Sent",
      Payment: "Payment",
      Payments: "Payments",
      Suggest: "Suggest payments",
      Export: "Create bank file",
      CancelOrder: "Cancel sending",
      Document: "Document",
      DueDate: "Due date",
      PayeeAccount: "Payee account",
      Bic: "BIC",
      Amount: "Amount",
      Ks: "Constant symbol",
      Ss: "Specific symbol",
      Message: "Message",
      PayeeMessage: "Message for payee",
      Warning: "Warning",
      Approved: "Approved",
      ImportLogRow: "Statement import",
      ImportLog: "Imported statements",
      FileName: "File",
      BulkImport: "Bulk statement import",
      BulkImportIntro: "Upload GPC, Komerční banka BEST (.okm, .kmo, or a MojeBanka ZIP) or CSV statements (several files at once). Each statement is assigned to a company and account by account number; balance continuity and statement order are checked.",
      Files: "Choose files",
      Upload: "Import",
      NoAccountForStatement: "None of your companies has account {account} in Bank.",
      BalanceGap: "Balance does not continue: previous statement {prev} ends {closing}, this one starts {opening}.",
      MissingStatements: "Missing statement no. {nums}.",
      NoTransform: "The payment method has no order format (transformation) for export.",
      NoPayerAccount: "The payment method has no bank account with an account number.",
      NoPayeeAccount: "Payment {doc}: payee account missing.",
      Unreliable: "Unreliable VAT payer",
      Unpublished: "Account not published in the VAT register",
      Blocked: "Payments with unapproved warnings: {docs}",
      EmptyOrder: "The order has no payments.",
      JournalExists: "Statement {num} already has a journal or is posted.",
      BulkDone: "Done: {ok} of {n}.",
      MatchCustomerAdvance: "Customer advance",
      MatchVendorAdvance: "Vendor advance",
      AdvanceClosed: "Advance {doc} is already settled or cancelled.",
      Module: "Cash and bank",
      ModuleDesc: "Bank accounts, statement import, payment matching and posting.",
      Account: "Bank account",
      Accounts: "Bank accounts",
      AccountNum: "Account number",
      AccountNumHelp: "Account number like 123456789/0800 or 19-123456789/0800.",
      Iban: "IBAN",
      GlAccount: "Ledger account",
      Statement: "Bank statement",
      Statements: "Bank statements",
      StatementNum: "Statement number",
      Opening: "Opening balance",
      Credit: "Receipts",
      Debit: "Payments",
      Closing: "Closing balance",
      Balances: "Balances",
      Line: "Statement line",
      Lines: "Statement lines",
      LineNum: "Line",
      AmountSigned: "Amount +/−",
      CounterAccount: "Counter account",
      Matching: "Matching",
      MatchKind: "Matching",
      MatchNone: "Not matched",
      MatchCustomer: "Customer",
      MatchVendor: "Vendor",
      MatchLedger: "Account",
      MatchRule: "Posting rule",
      MatchPosReceipt: "Receipt (QR payment)",
      MatchCustomerAgreement: "First agreement payment",
      MmVsAgreement: "Agreement VS – first payment (activation)",
      Agreement: "Agreement",
      PosReceipt: "Receipt (QR payment)",
      MmVsPosReceipt: "VS and amount → receipt paid by QR payment",
      PosReceiptClosed: "Receipt {doc} is not awaiting a QR payment.",
      PosReceiptAmount: "The amount does not match receipt {doc} ({amount}).",
      DeleteStatement: "Delete statement",
      StatementJournalPosted: "The statement is in a posted journal and cannot be deleted.",
      MatchCustomerAccount: "Customer (no invoice)",
      MatchVendorAccount: "Vendor (no invoice)",
      Customer: "Customer",
      Vendor: "Vendor",
      MatchMethod: "Matching method",
      MmVsInvoice: "Unique VS → open invoice",
      MmVsAdvance: "VS → unpaid advance",
      MmCounterPartner: "Counter bank account → vendor / customer",
      MmRules: "Posting rules (text, counter account, direction)",
      MatchStep: "Matching step",
      MatchSteps: "Matching sequence",
      RequireAmount: "Amount must match",
      PostingRule: "Posting rule",
      PostingRules: "Transaction posting rules",
      RuleDirection: "Direction",
      DirAny: "In and out",
      DirIn: "Incoming",
      DirOut: "Outgoing",
      TextContains: "Text contains",
      CounterContains: "Counter account contains",
      RulePriority: "Order",
      RuleActive: "Active",
      RuleMatch: "When and where",
      LineInJournal: "Line {line} is already in journal {journal}.",
      CustomerTrans: "Customer invoice",
      VendorTrans: "Vendor invoice",
      OffsetAccount: "Offset ledger account",
      Import: "Import statement",
      AutoMatch: "Match",
      ImportNoStatement: "The file contains no statement. Upload a GPC, BEST (.okm) or CSV statement.",
      ImportCheck: "Statement {num} does not match the header totals ({detail}) — not saved.",
      ImportOtherAccount: "The statement is for account {file}, not {account}.",
      ImportDuplicate: "Statement {num} has already been imported.",
      OneMatch: "Match a line with one item or one account only.",
      Unmatched: "Unmatched lines: {lines}. Match them with an invoice or enter an offset account.",
      WrongDirection: "Match receipts with customer invoices and payments with vendor invoices.",
      TransClosed: "Invoice {doc} is already settled.",
    },
  },
});
