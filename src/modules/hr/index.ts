/**
 * Zaměstnanci (hr) — karta zaměstnance ve firmě (= úvazek) a přístup do aplikace Portál.
 *
 * Identita napříč firmami: stejné osobní číslo v několika firmách tenanta = jeden člověk s jedním
 * přihlášením do Portálu (účet `sys_portal_account`, osobní číslo + heslo), firmy = jeho platné karty.
 * Účtenky, které zaměstnanec zaplatil, se zalistují na dodavatele zaměstnance (profil ZAM, 333)
 * a proplatí platebním příkazem. Pracovněprávní vztahy, automatická docházka a žádosti: `employment.ts`, `attendance.ts`.
 */
import { defineEdt, defineEnum, Edts, enumEdt, refEdt } from "@/core/edt";
import { defineModule } from "@/core/module";
import { defineObject } from "@/core/object";
import { attendanceJob } from "./attendance";
import { AttKind, AttSource, EmploymentKind, PeriodStatus, RateUnit, RequestStatus, attendance, attendancePeriod, employment, employmentTerms, hrParameters, request } from "./employment";
import { employmentLabels } from "./employment-labels";
import { DIM_NAMES, dimFields } from "@/modules/gl";

const PersonalNum = defineEdt({ id: "HrPersonalNum", kind: "string", label: "@HR:PersonalNum", maxLength: 20, pattern: /^[A-Za-z0-9._-]{1,20}$/, patternMessage: "@HR:PersonalNumHelp", transform: "upper" });

export const employee = defineObject({
  id: "hr.employee",
  table: "hr_employee",
  label: "@HR:Employee",
  labelPlural: "@HR:Employees",
  scope: "company",
  dataKind: "master",
  // lidé s přístupem (podpisy, portál) se při čištění firmy nemažou
  dataCleanup: "keep",
  fields: {
    personalNum: { edt: PersonalNum, mandatory: true, help: "@HR:PersonalNumHelp" },
    firstName: { edt: Edts.Name, label: "@HR:FirstName", mandatory: true },
    lastName: { edt: Edts.Name, label: "@HR:LastName", mandatory: true },
    // osoba v adresáři (import adresáře se sloupcem Osobní číslo zaměstnance založí / přiřadí)
    subjectId: { edt: refEdt("gab.subject", "@HR:Subject"), optionalRef: true, help: "@HR:SubjectHelp" },
    name: { edt: Edts.Name, readOnly: true },
    email: { edt: Edts.Email, help: "@HR:EmailHelp" },
    phone: { edt: Edts.Phone },
    position: { edt: Edts.Description, label: "@HR:Position" },
    validFrom: { edt: Edts.TransDate, label: "@HR:ValidFrom" },
    validTo: { edt: Edts.TransDate, label: "@HR:ValidTo" },
    active: { edt: Edts.NoYes, default: true },
    /** přístup do aplikace Portál (účtenky, později žádosti) */
    portalAccess: { edt: Edts.NoYes, label: "@HR:PortalAccess", default: true },
    /** dodavatel pro proplácení výdajů (profil ZAM) — založí se s první účtenkou */
    // dodavatel pro proplácení výdajů (prázdné = při prvním dokladu k proplacení se založí s profilem ZAM)
    vendorId: { edt: refEdt("ap.vendor", "@HR:Vendor"), optionalRef: true, help: "@HR:VendorHelp" },
    /** uživatel systému = tento zaměstnanec (výkaz práce předvyplní „mě“) */
    userId: { edt: Edts.User, help: "@HR:UserHelp", allUsers: true },
    portalInvitedAt: { edt: Edts.DateTime, label: "@HR:PortalInvitedAt", readOnly: true },
    portalLastLogin: { edt: Edts.DateTime, label: "@HR:PortalLastLogin", readOnly: true },
    note: { edt: Edts.Notes },
    // výchozí finanční dimenze — zdědí se ze subjektu adresáře při založení zaměstnance
    ...dimFields(),
  },
  titleField: "personalNum",
  // osobní číslo z řady (ručně zadané zůstane) — stejné pro ruční založení, z adresáře i ze žádosti o přístup
  numberSeq: { field: "personalNum", seq: "HREMPNUM" },
  list: ["personalNum", "name", "email", "position", "validFrom", "validTo", "active", "portalAccess", "portalLastLogin"],
  form: [
    { label: "@HR:Employee", fields: ["personalNum", "firstName", "lastName", "subjectId", "email", "phone", "position", "validFrom", "validTo", "active", "userId"] },
    { label: "@HR:Portal", fields: ["portalAccess", "portalInvitedAt", "portalLastLogin", "vendorId"] },
    { label: "@GL:Dimensions", fields: DIM_NAMES },
    { label: "@SYS:Notes", fields: ["note"] },
  ],
  unique: [["personalNum"]],
  defaultSort: { field: "personalNum", dir: "asc" },
  actions: [
    { id: "invite", label: "@HR:Invite", icon: "mail", outside: true, bulk: true },
    // dodavatel pro proplácení jedním klepnutím (osoba + dodavatel s profilem ZAM), jen když ho zaměstnanec nemá
    { id: "createVendor", label: "@HR:CreateVendor", module: "ap", when: { field: "vendorId", equals: null }, bulk: true },
  ],
});

/** Hodiny výkazu (součet v řádku Celkem). */
const Hours = defineEdt({ id: "HrHours", kind: "decimal", label: "@HR:Hours", precision: 9, scale: 2, align: "right" });

export const LineStatus = defineEnum({
  id: "HrTimesheetLineStatus",
  label: "@SYS:Status",
  values: [
    { value: "open", label: "@HR:StOpen" },
    { value: "invoiced", label: "@HR:StInvoiced", color: "success" },
  ],
});

/** Stav pracovního výkazu (fakturační období). */
export const TimesheetStatus = defineEnum({
  id: "HrTimesheetStatus",
  label: "@SYS:Status",
  values: [
    { value: "open", label: "@HR:TsOpen", color: "brand" },
    { value: "closed", label: "@HR:TsClosed", color: "warning" },
    { value: "invoiced", label: "@HR:TsInvoiced", color: "success" },
  ],
});

/** Sazby a částky výkazů vidí jen ten, kdo smí číst Kontrakty (zaměstnanec s právem jen na výkazy ne). */
const PRICES = "hr.contract";

/**
 * Kontrakt: práce pro odběratele (měna, zaokrouhlení hodin, platnost). Řádky = činnosti / projekty s vlastní sazbou,
 * položkou faktury a příznakem fakturovatelné; činnost jen pro jednoho zaměstnance, prázdné = pro všechny.
 */
export const contract = defineObject({
  id: "hr.contract",
  table: "hr_contract",
  label: "@HR:Contract",
  labelPlural: "@HR:Contracts",
  scope: "company",
  fields: {
    contractNum: { edt: Edts.Code, label: "@HR:ContractNum", mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    customerId: { edt: refEdt("ar.customer", "@HR:Customer"), optionalRef: true },
    /** prázdné = účetní měna firmy */
    currencyId: { edt: refEdt("sys.currency", "@SYS:Currency") },
    roundingHours: { edt: Hours, label: "@HR:RoundingHours", default: 0.25, help: "@HR:RoundingHoursHelp" },
    validFrom: { edt: Edts.TransDate, label: "@HR:ValidFrom2" },
    validTo: { edt: Edts.TransDate, label: "@HR:ValidTo2" },
    active: { edt: Edts.NoYes, default: true },
    note: { edt: Edts.Notes },
  },
  titleField: "contractNum",
  list: ["contractNum", "name", "customerId", "currencyId", "validFrom", "validTo", "active"],
  form: [
    { label: "@HR:Contract", fields: ["contractNum", "name", "customerId", "currencyId", "roundingHours", "validFrom", "validTo", "active"] },
    { label: "@SYS:Notes", fields: ["note"] },
  ],
  unique: [["contractNum"]],
  numberSeq: { field: "contractNum", seq: "HRCONTRACT" },
  defaultSort: { field: "contractNum", dir: "asc" },
  lines: [
    { object: "hr.activity", field: "contractId", label: "@HR:Activities", inline: true },
    { object: "hr.timesheetLine", field: "contractId", label: "@HR:TimesheetLines", owned: false },
  ],
  actions: [{ id: "invoice", label: "@HR:Invoice", icon: "post", module: "ar", bulk: true, input: { name: "dateTo", label: "@HR:InvoiceTo", kind: "date" } }],
});

export const activity = defineObject({
  id: "hr.activity",
  table: "hr_activity",
  label: "@HR:Activity",
  labelPlural: "@HR:Activities",
  scope: "company",
  fields: {
    contractId: { edt: refEdt("hr.contract", "@HR:Contract"), mandatory: true },
    /** položka (mytí podlah, konzultace…): doplní kód, název a sazbu z prodejní ceny */
    itemId: { edt: refEdt("inv.item", "@HR:Item"), optionalRef: true, help: "@HR:ItemHelp" },
    // kód a název: prázdné = z položky (povinné ověří obsluha)
    code: { edt: Edts.Code },
    name: { edt: Edts.Name },
    billable: { edt: Edts.NoYes, label: "@HR:Billable", default: true },
    rate: { edt: Edts.Price, label: "@HR:Rate", help: "@HR:RateHelp", readWith: PRICES },
    /** jednotka sazby: prázdné / hodina = vykazují se hodiny, jinak množství (m², ks…); z položky */
    unitId: { edt: refEdt("inv.unit", "@HR:Unit"), optionalRef: true, help: "@HR:UnitHelp" },
    /** jen pro tohoto zaměstnance (prázdné = všichni na kontraktu) */
    employeeId: { edt: refEdt("hr.employee", "@HR:Employee") },
    active: { edt: Edts.NoYes, default: true },
  },
  titleField: "code",
  list: ["itemId", "code", "name", "billable", "rate", "unitId", "employeeId", "active"],
  form: [{ label: "@SYS:General", fields: ["contractId", "itemId", "code", "name", "billable", "rate", "unitId", "employeeId", "active"] }],
  unique: [["contractId", "code"]],
  defaultSort: { field: "code", dir: "asc" },
});

/**
 * Pracovní výkaz = fakturační období (společné pro všechny zaměstnance a kontrakty): řádky se zadávají do něj,
 * Vyfakturovat z něj vystaví fakturu za každý kontrakt. Stav Otevřený → Uzavřený (nové řádky ne) → Vyfakturovaný.
 * Řádek bez výkazu dostane nejnovější otevřený (obsahující jeho datum), jinak se založí výkaz za měsíc.
 */
export const timesheet = defineObject({
  id: "hr.timesheet",
  table: "hr_timesheet",
  label: "@HR:Timesheet",
  labelPlural: "@HR:Timesheets",
  scope: "company",
  fields: {
    timesheetNum: { edt: Edts.Code, label: "@HR:TimesheetNum", mandatory: true },
    /** prázdné = podle období (Prosinec 2026) */
    name: { edt: Edts.Name },
    period: { edt: Edts.TransDate, label: "@HR:PeriodFrom", default: "$today", mandatory: true },
    /** prázdné = konec měsíce data Od */
    periodTo: { edt: Edts.TransDate, label: "@HR:PeriodTo" },
    status: { edt: enumEdt(TimesheetStatus), mandatory: true, default: "open", readOnly: true },
    totalHours: { edt: Hours, label: "@HR:TotalHours", readOnly: true },
    billableHours: { edt: Hours, label: "@HR:BillableHours", readOnly: true },
    note: { edt: Edts.Description },
    /** starší výkazy (zaměstnanec × měsíc, do 12/2026) */
    employeeId: { edt: refEdt("hr.employee", "@HR:Employee") },
  },
  titleField: "timesheetNum",
  list: ["timesheetNum", "name", "period", "periodTo", "status", "totalHours", "billableHours", "note"],
  form: [{ label: "@HR:Timesheet", fields: ["timesheetNum", "name", "period", "periodTo", "status", "totalHours", "billableHours", "note"] }],
  unique: [["timesheetNum"]],
  numberSeq: { field: "timesheetNum", seq: "HRTIMESHEET" },
  defaultSort: { field: "period", dir: "desc" },
  compactHeader: true,
  lines: [
    {
      object: "hr.timesheetLine",
      field: "timesheetId",
      label: "@SYS:Lines",
      inline: true,
      // kontrakt (z činnosti) a jednotka (z činnosti) se doplní samy; množství jen u činností v jednotkách
      columns: ["date", "description", "activityId", "hours", "qty", "employeeId", "billable", "rate", "amount", "status"],
      // datum = dnes (výchozí), činnost z předchozího řádku / naposledy použitá
      carry: ["activityId"],
    },
  ],
  actions: [
    { id: "close", label: "@HR:Close", when: { field: "status", equals: "open" }, bulk: true },
    { id: "reopen", label: "@HR:Reopen", when: { field: "status", equals: "closed" } },
    { id: "invoice", label: "@HR:Invoice", icon: "post", module: "ar", bulk: true },
  ],
});

/** id ve zdrojovém systému — i složené z víc sloupců (Timesheet ID-datum-reference) */
const ExternalId = defineEdt({ id: "HrExternalId", kind: "string", label: "@HR:ExternalId", maxLength: 80 });

export const timesheetLine = defineObject({
  id: "hr.timesheetLine",
  table: "hr_timesheet_line",
  label: "@HR:TimesheetLine",
  labelPlural: "@HR:TimesheetLines",
  scope: "company",
  fields: {
    /** prázdné = výkaz zaměstnance za měsíc data (založí se) */
    timesheetId: { edt: refEdt("hr.timesheet", "@HR:Timesheet"), aliases: ["výkaz", "vykaz"] },
    date: { edt: Edts.TransDate, mandatory: true, default: "$today", aliases: ["datum", "den", "work date", "started"] },
    employeeId: { edt: refEdt("hr.employee", "@HR:Employee"), aliases: ["zaměstnanec", "zamestnanec", "pracovník", "pracovnik", "author", "user", "worker"] },
    /** prázdné = kontrakt vybrané činnosti */
    contractId: { edt: refEdt("hr.contract", "@HR:Contract"), aliases: ["kontrakt", "zakázka", "zakazka", "projekt", "project"] },
    activityId: { edt: refEdt("hr.activity", "@HR:Activity"), lookupFilter: { contractId: "contractId" }, rememberLast: true, aliases: ["činnost", "cinnost", "typ", "activity", "work type"] },
    /** u činnosti v hodinách povinné (ověří obsluha), u činnosti v jednotkách odpracovaný čas (nepovinně) */
    hours: { edt: Hours, aliases: ["hodiny", "čas", "cas", "time spent", "time", "hours"] },
    /** množství v jednotce činnosti (m², ks…); u hodinové činnosti = hodiny */
    qty: { edt: Edts.Qty, label: "@HR:Qty", visibleWhen: { field: "byQty", in: [true] }, aliases: ["množství", "mnozstvi", "počet", "pocet", "quantity", "qty"] },
    unitId: { edt: refEdt("inv.unit", "@HR:Unit"), optionalRef: true, readOnly: true },
    /** činnost se vykazuje v jednotkách (ne v hodinách) — formulář pak ukáže Množství */
    byQty: { edt: Edts.NoYes, label: "@HR:ByQty", default: false, readOnly: true },
    description: { edt: Edts.Description, aliases: ["popis", "text", "work description", "comment", "summary"] },
    billable: { edt: Edts.NoYes, label: "@HR:Billable", default: true, help: "@HR:BillableHelp" },
    /** místo práce (karta majetku) — vyúčtování spolupráce na něj dá náklad */
    assetId: { edt: refEdt("fa.asset", "@HR:WorkAsset"), optionalRef: true, module: "fa" },
    rate: { edt: Edts.Price, label: "@HR:Rate", readOnly: true, readWith: PRICES },
    amount: { edt: Edts.AmountCur, label: "@HR:Amount", readOnly: true, readWith: PRICES },
    currencyId: { edt: refEdt("sys.currency", "@SYS:Currency"), readOnly: true },
    customerId: { edt: refEdt("ar.customer", "@HR:Customer"), optionalRef: true, readOnly: true },
    status: { edt: enumEdt(LineStatus), mandatory: true, default: "open", readOnly: true },
    invoiceId: { edt: refEdt("ar.invoice", "@HR:InvoiceRef"), optionalRef: true, readOnly: true },
    /** den docházky, ze kterého řádek vznikl (Portál) — mění se a maže s ním */
    attendanceId: { edt: refEdt("hr.attendance", "@HR:AttendanceDay"), readOnly: true },
    /** id záznamu ve zdrojovém systému (Jira, cDesk…) — opakovaný import ho aktualizuje */
    externalId: { edt: ExternalId, aliases: ["issue key", "worklog id", "id"] },
  },
  titleField: "date",
  list: ["date", "description", "activityId", "hours", "qty", "employeeId", "contractId", "assetId", "billable", "rate", "amount", "status"],
  form: [
    { label: "@SYS:General", fields: ["date", "description", "activityId", "hours", "qty", "unitId", "employeeId", "contractId", "assetId", "billable"] },
    { label: "@HR:Billing", fields: ["rate", "amount", "currencyId", "customerId", "status", "invoiceId", "timesheetId", "attendanceId", "externalId"] },
  ],
  unique: [["externalId"]],
  indexes: [["contractId", "status", "date"], ["employeeId", "date"], ["attendanceId"]],
  defaultSort: { field: "date", dir: "desc" },
  lockedWhen: { field: "status", equals: "invoiced" },
  quickEntry: {
    label: "@HR:QuickEntry",
    // kontrakt omezí nabídku činností (lookupFilter); bez práva na Kontrakty se pole nezobrazí
    fields: ["date", "description", "contractId", "activityId", "hours", "qty"],
    keep: ["date", "contractId", "activityId"],
    day: "date",
    owner: "employeeId",
    sum: "hours",
    show: ["description", "activityId", "hours"],
  },
});

export default defineModule({
  id: "hr",
  label: "@HR:Module",
  description: "@HR:ModuleDesc",
  icon: "People",
  dependsOn: ["sys"],
  objects: [employee, contract, activity, timesheet, timesheetLine, hrParameters, employment, employmentTerms, attendance, request, attendancePeriod],
  enums: [LineStatus, TimesheetStatus, EmploymentKind, RateUnit, AttKind, AttSource, RequestStatus, PeriodStatus],
  menu: [
    { label: "@HR:Module", items: [{ object: "hr.employee" }, { object: "hr.timesheet" }, { object: "hr.timesheetLine", href: "/hr/timesheetLine?quick=1", label: "@HR:QuickEntry" }, { object: "hr.timesheetLine" }, { object: "hr.contract" }] },
    { label: "@HR:Attendance", items: [{ object: "hr.employment" }, { object: "hr.request" }, { object: "hr.attendance" }, { object: "hr.attendancePeriod" }] },
    { label: "@SYS:Setup", kind: "setup", items: [{ object: "hr.parameters" }] },
  ],
  numberSeqs: [
    { code: "HREMPNUM", name: "@HR:Employees", format: "{####}", usedFor: "hr.employee" },
    { code: "HRCONTRACT", name: "@HR:Contracts", format: "KON{#####}", usedFor: "hr.contract" },
    { code: "HRTIMESHEET", name: "@HR:Timesheets", format: "VYK{YY}{#####}", usedFor: "hr.timesheet" },
    { code: "HREMP", name: "@HR:Employments", format: "PPV{#####}", usedFor: "hr.employment" },
    { code: "HRREQ", name: "@HR:Requests", format: "ZAD{YY}{#####}", usedFor: "hr.request" },
  ],
  jobs: [{ id: "hr.attendance", label: "@HR:JobAttendance", run: attendanceJob, default: { recurrence: "days", every: 1, at: "04:00" } }],
  labels: {
    cs: {
      ...employmentLabels.cs,
      Module: "Zaměstnanci",
      ModuleDesc: "Karty zaměstnanců a přístup do aplikace Portál (účtenky, žádosti)",
      Employee: "Zaměstnanec",
      Employees: "Zaměstnanci",
      PersonalNum: "Osobní číslo",
      PersonalNumHelp: "Nový zaměstnanec dostane další číslo z řady, lze ho přepsat: písmena, číslice, tečka, pomlčka (do 20 znaků). Stejné číslo v jiné firmě = tentýž člověk s jedním přihlášením.",
      EmployeeExists: "{name} už zaměstnance má.",
      FirstName: "Jméno",
      LastName: "Příjmení",
      EmailHelp: "Na tento e-mail přijde pozvánka do Portálu.",
      Position: "Pozice",
      ValidFrom: "Úvazek od",
      ValidTo: "Úvazek do",
      Portal: "Portál",
      PortalAccess: "Přístup do Portálu",
      Subject: "Osoba v adresáři",
      SubjectHelp: "Záznam adresáře zaměstnance (adresy, kontakty, účet). Import adresáře se sloupcem Osobní číslo ho přiřadí sám.",
      Vendor: "Dodavatel pro proplácení",
      CreateVendor: "Vytvořit dodavatele pro proplácení",
      VendorHelp: "Na něj se zalistují doklady k proplacení (účtenky z portálu, doklady s vyplněným zaměstnancem). Prázdné = založí se sám s účtovacím profilem ZAM.",
      PortalInvitedAt: "Pozvánka odeslána",
      PortalLastLogin: "Poslední přihlášení",
      Invite: "Poslat pozvánku do Portálu",
      InviteNoEmail: "Zaměstnanec {num} nemá e-mail.",
      InviteNoAccess: "Zaměstnanec {num} nemá přístup do Portálu.",
      InviteSent: "Pozvánka odeslána: {email}",
      UserHelp: "Uživatel systému, který je tímto zaměstnancem – nový pracovní výkaz mu předvyplní jeho kartu. Nabízí všechny uživatele organizace; kdo k firmě nemá přístup, dostane ho při uložení (bez rolí).",
      UserTaken: "Uživatel už je přiřazen jinému zaměstnanci.",
      Hours: "Hodiny",
      StOpen: "K fakturaci",
      StInvoiced: "Vyfakturováno",
      Contract: "Kontrakt",
      Contracts: "Kontrakty",
      ContractNum: "Číslo kontraktu",
      Customer: "Odběratel",
      RoundingHours: "Zaokrouhlení hodin",
      RoundingHoursHelp: "Hodiny řádku výkazu se zaokrouhlí nahoru na tento násobek (0,25 = čtvrthodiny). 0 = nezaokrouhlovat.",
      ValidFrom2: "Platnost od",
      ValidTo2: "Platnost do",
      Activity: "Činnost",
      Activities: "Činnosti a sazby",
      Billable: "Fakturovatelná",
      Rate: "Sazba za hodinu",
      Item: "Položka faktury",
      ItemHelp: "Vaše položka (služba) – doplní kód, název a sazbu z prodejní ceny; faktura z ní vezme DPH a účet tržeb.",
      RateHelp: "Prázdné = prodejní cena položky. Jiná dohodnutá cena pro zákazníka = vyplňte.",
      Unit: "Jednotka",
      UnitHelp: "Za co je sazba. Prázdné nebo hodina = výkaz v hodinách; jiná jednotka (m², ks) = ve výkazu se zadává množství. Prázdné = jednotka položky.",
      Qty: "Množství",
      QtyRequired: "Činnost se vykazuje v jednotkách – vyplňte množství.",
      ByQty: "V jednotkách",
      QuickEntry: "Zadat práci",
      HoursRequired: "Vyplňte hodiny.",
      Timesheet: "Pracovní výkaz",
      Timesheets: "Pracovní výkazy",
      TimesheetNum: "Číslo výkazu",
      Period: "Měsíc",
      PeriodFrom: "Období od",
      PeriodTo: "Období do",
      TsOpen: "Otevřený",
      TsClosed: "Uzavřený",
      TsInvoiced: "Vyfakturovaný",
      Close: "Uzavřít",
      Reopen: "Otevřít",
      TimesheetClosed: "Výkaz {num} je uzavřený – řádek zadejte do otevřeného výkazu.",
      TimesheetInvoicedReopen: "Vyfakturovaný výkaz nejde otevřít – nejdřív smažte jeho faktury.",
      NoContract: "Vyberte činnost.",
      BillableHelp: "Fakturovatelné = přefakturuje se odběrateli kontraktu. Vlastní práce bez kontraktu (stavba firmy) je nefakturovatelná.",
      WorkNoteRequired: "Napište, co jste dělal(a) — podle toho se práce vyúčtuje.",
      SettleNoLines: "{name}: {n} dní docházky bez výkazu práce — nezaplaceno, doplňte výkaz.",
      NothingToInvoiceTs: "Výkaz {num} nemá nic k fakturaci.",
      InvoicedTs: "Výkaz {num}: vystaveno faktur {count}.",
      TotalHours: "Hodin celkem",
      BillableHours: "Fakturovatelných hodin",
      TimesheetLine: "Řádek výkazu",
      TimesheetLines: "Řádky výkazů",
      Amount: "Částka",
      InvoiceRef: "Faktura",
      ExternalId: "Id ve zdroji",
      Billing: "Fakturace",
      Invoice: "Vyfakturovat",
      InvoiceTo: "Vyfakturovat práci do",
      NoEmployee: "Vyberte zaměstnance (nebo ho přiřaďte svému uživateli na kartě zaměstnance).",
      ActivityOtherContract: "Činnost patří jinému kontraktu.",
      ActivityOtherEmployee: "Činnost je jen pro jiného zaměstnance.",
      ContractNotValid: "Kontrakt k tomuto datu neplatí.",
      NoCustomer: "Kontrakt nemá odběratele.",
      NothingToInvoice: "Kontrakt {num} nemá do {date} nic k fakturaci.",
      InvoiceText: "Práce {from} – {to}",
      Invoiced: "Faktura {num}: {hours} h",
    },
    en: {
      ...employmentLabels.en,
      Module: "Employees",
      ModuleDesc: "Employee cards and access to the Portal app (receipts, requests)",
      Employee: "Employee",
      Employees: "Employees",
      PersonalNum: "Personal number",
      PersonalNumHelp: "A new employee gets the next number from the sequence; it can be overwritten: letters, digits, dot, dash (up to 20). The same number in another company = the same person with one sign-in.",
      EmployeeExists: "{name} already has an employee.",
      FirstName: "First name",
      LastName: "Last name",
      EmailHelp: "The Portal invitation is sent to this e-mail.",
      Position: "Position",
      ValidFrom: "Employed from",
      ValidTo: "Employed to",
      Portal: "Portal",
      PortalAccess: "Portal access",
      Subject: "Person in directory",
      SubjectHelp: "The employee's directory record (addresses, contacts, account). Importing the directory with a Personal number column links it automatically.",
      Vendor: "Vendor for reimbursement",
      CreateVendor: "Create reimbursement vendor",
      VendorHelp: "Documents to reimburse are listed to this vendor (portal receipts, documents with the employee filled in). Empty = created automatically with the ZAM posting profile.",
      PortalInvitedAt: "Invitation sent",
      PortalLastLogin: "Last sign-in",
      Invite: "Send Portal invitation",
      InviteNoEmail: "Employee {num} has no e-mail.",
      InviteNoAccess: "Employee {num} has no Portal access.",
      InviteSent: "Invitation sent: {email}",
      UserHelp: "System user who is this employee – a new timesheet is prefilled with their card. Offers all users of the organization; a user without access to the company gets it on save (no roles).",
      UserTaken: "The user is already assigned to another employee.",
      Hours: "Hours",
      StOpen: "To invoice",
      StInvoiced: "Invoiced",
      Contract: "Contract",
      Contracts: "Contracts",
      ContractNum: "Contract number",
      Customer: "Customer",
      RoundingHours: "Hours rounding",
      RoundingHoursHelp: "Timesheet line hours are rounded up to this multiple (0.25 = quarter hours). 0 = no rounding.",
      ValidFrom2: "Valid from",
      ValidTo2: "Valid to",
      Activity: "Activity",
      Activities: "Activities and rates",
      Billable: "Billable",
      Rate: "Hourly rate",
      Item: "Invoice item",
      ItemHelp: "Your item (service) – fills in code, name and rate from the sales price; the invoice takes VAT and revenue account from it.",
      RateHelp: "Empty = item sales price. A different price agreed with the customer = fill in.",
      Unit: "Unit",
      UnitHelp: "What the rate is for. Empty or hour = timesheet in hours; another unit (m², pcs) = enter quantity in the timesheet. Empty = item unit.",
      Qty: "Quantity",
      QtyRequired: "This activity is reported in units – enter the quantity.",
      ByQty: "In units",
      QuickEntry: "Log work",
      HoursRequired: "Enter the hours.",
      Timesheet: "Timesheet",
      Timesheets: "Timesheets",
      TimesheetNum: "Timesheet number",
      Period: "Month",
      PeriodFrom: "Period from",
      PeriodTo: "Period to",
      TsOpen: "Open",
      TsClosed: "Closed",
      TsInvoiced: "Invoiced",
      Close: "Close",
      Reopen: "Reopen",
      TimesheetClosed: "Timesheet {num} is closed – enter the line into an open timesheet.",
      TimesheetInvoicedReopen: "An invoiced timesheet cannot be reopened – delete its invoices first.",
      NoContract: "Choose the activity.",
      BillableHelp: "Billable = re-invoiced to the contract customer. Own work without a contract (company construction) is non-billable.",
      WorkNoteRequired: "Write what you did — the work is settled from it.",
      SettleNoLines: "{name}: {n} attendance days without a timesheet — not paid, add the timesheet.",
      NothingToInvoiceTs: "Timesheet {num} has nothing to invoice.",
      InvoicedTs: "Timesheet {num}: {count} invoices issued.",
      TotalHours: "Total hours",
      BillableHours: "Billable hours",
      TimesheetLine: "Timesheet line",
      TimesheetLines: "Timesheet lines",
      Amount: "Amount",
      InvoiceRef: "Invoice",
      ExternalId: "Source id",
      Billing: "Billing",
      Invoice: "Invoice",
      InvoiceTo: "Invoice work up to",
      NoEmployee: "Choose the employee (or assign it to your user on the employee card).",
      ActivityOtherContract: "The activity belongs to another contract.",
      ActivityOtherEmployee: "The activity is for another employee only.",
      ContractNotValid: "The contract is not valid on this date.",
      NoCustomer: "The contract has no customer.",
      NothingToInvoice: "Contract {num} has nothing to invoice up to {date}.",
      InvoiceText: "Work {from} – {to}",
      Invoiced: "Invoice {num}: {hours} h",
    },
  },
});
