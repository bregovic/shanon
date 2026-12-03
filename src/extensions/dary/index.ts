/**
 * Rozšíření „Dary a potvrzení o daru“ (pro nadace a spolky).
 *
 * Etapa 1: nad bankovním deníkem (tlačítko Zpracovat platby darů) podle pravidel z variabilního symbolu
 * a dalších polí výpisu určí typ partnera, protiúčet a finanční dimenze, najde dárce podle bankovního účtu
 * protistrany (jinak založí kartu odběratele s účtem) a výsledek každé platby zapíše do Plateb darů
 * (v pořádku / ke kontrole s důvodem). Deník jen předvyplní — účtuje účetní.
 *
 * Schéma VS, účty a texty jsou nastavení firmy (Pravidla podle VS, Parametry), ne kód: repo je veřejné.
 */
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { defineExtension } from "@/core/module";
import { defineObject } from "@/core/object";
import { processJournal } from "./process";

export const DarSource = defineEnum({
  id: "XDarSource",
  label: "@XDAR:Source",
  values: [
    { value: "vs", label: "@XDAR:SrcVs" },
    { value: "counterAccount", label: "@XDAR:SrcCounterAccount" },
    { value: "counterName", label: "@XDAR:SrcCounterName" },
    { value: "text", label: "@XDAR:SrcText" },
  ],
});
export const DarDirection = defineEnum({
  id: "XDarDirection",
  label: "@XDAR:Direction",
  values: [
    { value: "any", label: "@XDAR:DirAny" },
    { value: "in", label: "@XDAR:DirIn" },
    { value: "out", label: "@XDAR:DirOut" },
  ],
});
export const DarPartnerType = defineEnum({
  id: "XDarPartnerType",
  label: "@XDAR:PartnerType",
  values: [
    { value: "organization", label: "@XDAR:Organization" },
    { value: "person", label: "@XDAR:Person" },
  ],
});
export const DarNameCase = defineEnum({
  id: "XDarNameCase",
  label: "@XDAR:NameCase",
  values: [
    { value: "capsToTitle", label: "@XDAR:CapsToTitle" },
    { value: "keep", label: "@XDAR:KeepCase" },
  ],
});
export const DarStatus = defineEnum({
  id: "XDarStatus",
  label: "@XDAR:Status",
  values: [
    { value: "ok", label: "@XDAR:StOk" },
    { value: "check", label: "@XDAR:StCheck" },
  ],
});

const Account = (label: string) => refEdt("gl.account", label);
const RecId = (id: string, label: string) => defineEdt({ id, kind: "string", label, maxLength: 36 });

const parameters = defineObject({
  id: "xdar.parameters",
  table: "xdar_parameters",
  label: "@XDAR:Parameters",
  labelPlural: "@XDAR:Parameters",
  scope: "company",
  fields: {
    /** dimenze účelu daru (např. DAR); kód hodnoty dává pravidlo, chybějící u příjmu = ke kontrole */
    purposeDimensionId: { edt: refEdt("gl.dimension", "@XDAR:PurposeDimension") },
    /** protiúčet příchozího daru, když ho žádné pravidlo neurčí (neroztříděné dary) */
    incomingAccountId: { edt: Account("@XDAR:IncomingAccount") },
    /** skupina nově zakládaných odběratelů (prázdné = výchozí chování odběratelů) */
    customerGroupId: { edt: refEdt("ar.group", "@XDAR:CustomerGroup"), optionalRef: true },
    nameCase: { edt: enumEdt(DarNameCase), mandatory: true, default: "capsToTitle" },
  },
  titleField: "nameCase",
  list: ["purposeDimensionId", "incomingAccountId", "customerGroupId", "nameCase"],
  form: [{ label: "@SYS:General", fields: ["purposeDimensionId", "incomingAccountId", "customerGroupId", "nameCase"] }],
});

const rule = defineObject({
  id: "xdar.rule",
  table: "xdar_rule",
  label: "@XDAR:Rule",
  labelPlural: "@XDAR:Rules",
  scope: "company",
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    priority: { edt: Edts.Int, label: "@XDAR:Priority", default: 10 },
    active: { edt: Edts.NoYes, default: true },
    // podmínka: část zdrojového pole (text vč. vodicích nul) od pozice o délce = hodnota
    source: { edt: enumEdt(DarSource), mandatory: true, default: "vs" },
    start: { edt: defineEdt({ id: "XDarStart", kind: "int", label: "@XDAR:Start", align: "right" }), mandatory: true, default: 1 },
    length: { edt: defineEdt({ id: "XDarLength", kind: "int", label: "@XDAR:Length", align: "right" }) },
    /** prázdné = část pole je přímo kód hodnoty dimenze */
    value: { edt: defineEdt({ id: "XDarValue", kind: "string", label: "@XDAR:Value", maxLength: 40 }), help: "@XDAR:ValueHelp" },
    /** směr pohybu, pro který kód platí; jiný směr = ke kontrole */
    direction: { edt: enumEdt(DarDirection), mandatory: true, default: "any" },
    // výsledek
    partnerType: { edt: enumEdt(DarPartnerType) },
    accountId: { edt: Account("@XDAR:OffsetAccount") },
    dimensionId: { edt: refEdt("gl.dimension", "@XDAR:Dimension") },
    dimValue: { edt: defineEdt({ id: "XDarDimValue", kind: "string", label: "@XDAR:DimValue", maxLength: 20 }), help: "@XDAR:DimValueHelp" },
  },
  titleField: "code",
  list: ["priority", "code", "name", "source", "start", "length", "value", "direction", "partnerType", "accountId", "dimensionId", "dimValue", "active"],
  form: [
    { label: "@SYS:General", fields: ["code", "name", "priority", "active"] },
    { label: "@XDAR:Condition", fields: ["source", "start", "length", "value", "direction"] },
    { label: "@XDAR:Result", fields: ["partnerType", "accountId", "dimensionId", "dimValue"] },
  ],
  unique: [["code"]],
  defaultSort: { field: "priority", dir: "asc" },
});

const payment = defineObject({
  id: "xdar.payment",
  table: "xdar_payment",
  label: "@XDAR:Payment",
  labelPlural: "@XDAR:Payments",
  scope: "company",
  fields: {
    // vazby na deník a výpis bez cizího klíče: rozšíření nesmí bránit mazání v jádru (zmizelý řádek se uklidí)
    journalLineId: { edt: RecId("XDarJournalLine", "@XDAR:JournalLine"), mandatory: true, readOnly: true },
    journalId: { edt: RecId("XDarJournal", "@XDAR:Journal"), readOnly: true },
    journalNum: { edt: defineEdt({ id: "XDarJournalNum", kind: "string", label: "@XDAR:Journal", maxLength: 20 }), readOnly: true },
    /** řádek výpisu = identita bankovní transakce (trvá i po zaúčtování deníku) */
    statementLineId: { edt: RecId("XDarStatementLine", "@XDAR:StatementLine"), readOnly: true },
    date: { edt: Edts.TransDate, readOnly: true },
    amount: { edt: Edts.Amount, readOnly: true },
    direction: { edt: enumEdt(DarDirection), readOnly: true },
    vs: { edt: defineEdt({ id: "XDarVs", kind: "string", label: "@XDAR:Vs", maxLength: 10 }), readOnly: true },
    counterAccount: { edt: defineEdt({ id: "XDarCounterAccount", kind: "string", label: "@XDAR:CounterAccount", maxLength: 60 }), readOnly: true },
    counterName: { edt: defineEdt({ id: "XDarCounterName", kind: "string", label: "@XDAR:CounterName", maxLength: 100 }), readOnly: true },
    customerId: { edt: refEdt("ar.customer", "@XDAR:Donor"), optionalRef: true },
    partnerType: { edt: enumEdt(DarPartnerType), readOnly: true },
    accountId: { edt: Account("@XDAR:OffsetAccount"), readOnly: true },
    purpose: { edt: defineEdt({ id: "XDarPurpose", kind: "string", label: "@XDAR:Purpose", maxLength: 20 }), readOnly: true },
    /** nová karta dárce vznikla tímto zpracováním */
    newCustomer: { edt: Edts.NoYes, label: "@XDAR:NewCustomer", readOnly: true },
    status: { edt: enumEdt(DarStatus), mandatory: true, default: "check", readOnly: true },
    message: { edt: defineEdt({ id: "XDarMessage", kind: "string", label: "@XDAR:Message", maxLength: 500 }), readOnly: true },
    /** co zpracování na řádek deníku zapsalo (opakovaný běh pozná své hodnoty od ručních) */
    applied: { edt: defineEdt({ id: "XDarApplied", kind: "string", label: "@XDAR:Applied", maxLength: 500 }), readOnly: true },
  },
  titleField: "vs",
  list: ["date", "amount", "direction", "vs", "counterAccount", "counterName", "customerId", "partnerType", "accountId", "purpose", "status", "message", "journalNum"],
  form: [
    { label: "@SYS:General", fields: ["date", "amount", "direction", "vs", "counterAccount", "counterName", "status", "message"] },
    { label: "@XDAR:Result", fields: ["customerId", "newCustomer", "partnerType", "accountId", "purpose"] },
    { label: "@XDAR:Source", fields: ["journalNum"] },
  ],
  unique: [["journalLineId"]],
  defaultSort: { field: "date", dir: "desc" },
  systemOnly: true,
});

export default defineExtension({
  id: "dary",
  label: "@XDAR:Name",
  description: "@XDAR:Desc",
  help: "@XDAR:Help",
  keywords: ["dar", "dárce", "nadace", "spolek", "potvrzení", "VS", "variabilní symbol", "předkontace", "bankovní deník"],
  visibility: "public",
  owner: "core",
  dependsOn: ["gl", "bank", "ar"],
  labelPrefix: "XDAR",
  actions: {
    "gl.journal": [{ id: "xdarProcess", label: "@XDAR:Process", when: { field: "status", equals: "draft" } }],
  },
  handlers: {
    "gl.journal": {
      actions: {
        xdarProcess: (ctx, journal) => processJournal(ctx, journal),
      },
    },
  },
  module: {
    icon: "Gift",
    dependsOn: ["gl", "bank", "ar"],
    enums: [DarSource, DarDirection, DarPartnerType, DarNameCase, DarStatus],
    objects: [parameters, rule, payment],
    menu: [
      { label: "@XDAR:Name", items: [{ object: "xdar.payment" }] },
      { label: "@SYS:Setup", items: [{ object: "xdar.parameters" }, { object: "xdar.rule" }] },
    ],
  },
  labels: {
    cs: {
      Name: "Dary",
      Desc: "Zpracování darů z bankovního deníku: dárci, protiúčty a účel daru podle pravidel z variabilního symbolu.",
      Help:
        "Na bankovním deníku přibude tlačítko Zpracovat platby darů. U každé platby:\n" +
        "• pravidla podle VS (pozice, délka, hodnota) určí typ dárce, protiúčet a dimenzi účelu daru a ověří směr platby;\n" +
        "• dárce se najde podle bankovního účtu protistrany, jinak se založí karta odběratele s tímto účtem;\n" +
        "• na řádek deníku se doplní protiúčet a dimenze (dárce, účel), ručně zadané hodnoty se nepřepisují;\n" +
        "• výsledek je v Dary → Platby darů, sporné platby ve stavu Ke kontrole s důvodem.\n" +
        "Nastavení: Dary → Parametry (dimenze účelu, účet neroztříděných darů) a Pravidla podle VS.",
      Parameters: "Parametry darů",
      PurposeDimension: "Dimenze účelu daru",
      IncomingAccount: "Účet neroztříděných darů",
      CustomerGroup: "Skupina nových dárců",
      NameCase: "Jméno dárce z výpisu",
      CapsToTitle: "Velká písmena upravit (NOVÁK JAN → Novák Jan)",
      KeepCase: "Ponechat jak je ve výpisu",
      Rule: "Pravidlo podle VS",
      Rules: "Pravidla podle VS",
      Priority: "Pořadí",
      Source: "Zdroj",
      SrcVs: "Variabilní symbol",
      SrcCounterAccount: "Účet protistrany",
      SrcCounterName: "Název protistrany",
      SrcText: "Text řádku",
      Start: "Od pozice",
      Length: "Délka",
      Value: "Hodnota",
      ValueHelp: "Prázdné = část zdroje je přímo kód hodnoty dimenze (např. 2.–3. znak VS = účel daru).",
      Direction: "Směr",
      DirAny: "Oba směry",
      DirIn: "Příchozí",
      DirOut: "Odchozí",
      PartnerType: "Typ dárce",
      Organization: "Právnická osoba",
      Person: "Fyzická osoba",
      OffsetAccount: "Protiúčet",
      Dimension: "Dimenze",
      DimValue: "Hodnota dimenze",
      DimValueHelp: "Prázdné = vezme se část zdroje podle pozice a délky.",
      Condition: "Podmínka",
      Result: "Výsledek",
      Payment: "Platba daru",
      Payments: "Platby darů",
      JournalLine: "Řádek deníku",
      Journal: "Deník",
      StatementLine: "Řádek výpisu",
      Vs: "VS",
      CounterAccount: "Účet protistrany",
      CounterName: "Název protistrany",
      Donor: "Dárce",
      Purpose: "Účel daru",
      NewCustomer: "Nová karta",
      Status: "Stav",
      StOk: "V pořádku",
      StCheck: "Ke kontrole",
      Message: "Důvod",
      Applied: "Zapsáno",
      Process: "Zpracovat platby darů",
      Done: "Zpracováno {n} plateb: {ok} v pořádku, {check} ke kontrole, nových dárců {created}.",
      NoLines: "Deník nemá řádky s platbou.",
      NoParameters: "Nejdřív vyplňte Dary → Parametry.",
      MsgDirection: "Kód {code} platí pro {dir} platby",
      MsgConflict: "Pravidla {a} a {b} dávají různé {field}",
      MsgUnknownValue: "Neznámý kód {code} dimenze {dim}",
      MsgNoPurpose: "Chybí účel daru ({dim})",
      MsgNoAccount: "Protiúčet neurčilo žádné pravidlo",
      MsgSharedAccount: "Účet {account} mají v adresáři různé subjekty",
      MsgManyCustomers: "Subjekt má víc karet odběratele",
      MsgNoName: "Z výpisu nejde přečíst jméno dárce",
      MsgNoCounter: "Platba nemá účet protistrany",
      MsgManual: "Ručně zadané {field} ({value}) se nepřepsalo na {new}",
      MsgNotLedger: "Řádek má jiný druh účtu než Hlavní kniha, protiúčet se nedoplnil",
      FieldAccount: "protiúčet",
      FieldPartnerType: "typ dárce",
    },
    en: {
      Name: "Donations",
      Desc: "Process donations from the bank journal: donors, offset accounts and donation purpose by variable-symbol rules.",
      Help:
        "Adds Process donations to the bank journal. For each payment:\n" +
        "• variable-symbol rules (position, length, value) set the donor type, offset account and purpose dimension and check the direction;\n" +
        "• the donor is found by the counterparty bank account, otherwise a customer with that account is created;\n" +
        "• the journal line gets the offset account and dimensions (donor, purpose); manual values are kept;\n" +
        "• results are in Donations → Donation payments, disputed ones To check with a reason.\n" +
        "Setup: Donations → Parameters (purpose dimension, unsorted donations account) and Variable-symbol rules.",
      Parameters: "Donation parameters",
      PurposeDimension: "Purpose dimension",
      IncomingAccount: "Unsorted donations account",
      CustomerGroup: "Group of new donors",
      NameCase: "Donor name from statement",
      CapsToTitle: "Fix capitals (NOVAK JAN → Novak Jan)",
      KeepCase: "Keep as in statement",
      Rule: "Variable-symbol rule",
      Rules: "Variable-symbol rules",
      Priority: "Order",
      Source: "Source",
      SrcVs: "Variable symbol",
      SrcCounterAccount: "Counterparty account",
      SrcCounterName: "Counterparty name",
      SrcText: "Line text",
      Start: "From position",
      Length: "Length",
      Value: "Value",
      ValueHelp: "Empty = the part of the source is the dimension value code (e.g. VS characters 2–3 = purpose).",
      Direction: "Direction",
      DirAny: "Both directions",
      DirIn: "Incoming",
      DirOut: "Outgoing",
      PartnerType: "Donor type",
      Organization: "Legal entity",
      Person: "Individual",
      OffsetAccount: "Offset account",
      Dimension: "Dimension",
      DimValue: "Dimension value",
      DimValueHelp: "Empty = take the part of the source by position and length.",
      Condition: "Condition",
      Result: "Result",
      Payment: "Donation payment",
      Payments: "Donation payments",
      JournalLine: "Journal line",
      Journal: "Journal",
      StatementLine: "Statement line",
      Vs: "Var. symbol",
      CounterAccount: "Counterparty account",
      CounterName: "Counterparty name",
      Donor: "Donor",
      Purpose: "Purpose",
      NewCustomer: "New card",
      Status: "Status",
      StOk: "OK",
      StCheck: "To check",
      Message: "Reason",
      Applied: "Applied",
      Process: "Process donations",
      Done: "Processed {n} payments: {ok} OK, {check} to check, new donors {created}.",
      NoLines: "The journal has no payment lines.",
      NoParameters: "Fill in Donations → Parameters first.",
      MsgDirection: "Code {code} is for {dir} payments",
      MsgConflict: "Rules {a} and {b} give different {field}",
      MsgUnknownValue: "Unknown code {code} of dimension {dim}",
      MsgNoPurpose: "Donation purpose missing ({dim})",
      MsgNoAccount: "No rule set the offset account",
      MsgSharedAccount: "Account {account} belongs to several parties",
      MsgManyCustomers: "The party has several customer cards",
      MsgNoName: "Donor name cannot be read from the statement",
      MsgNoCounter: "The payment has no counterparty account",
      MsgManual: "Manual {field} ({value}) kept instead of {new}",
      MsgNotLedger: "The line has another account type than ledger, offset account not set",
      FieldAccount: "offset account",
      FieldPartnerType: "donor type",
    },
  },
});
