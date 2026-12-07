/**
 * Zaměstnanci — pracovněprávní vztahy, automatická docházka a žádosti (etapa 1, bez mezd).
 *
 * Vztah (`hr.employment`): HPP / zkrácený úvazek / DPP / DPČ / statutár; podmínky ve verzích s platností od
 * (`hr.employmentTerms`: týdenní doba, pracovní dny, začátek, přestávka, nárok na dovolenou). Docházka (`hr.attendance`)
 * se u pracovního poměru generuje z platné verze podmínek a svátků (plán = odpracováno), výjimky přepisují plán
 * schválené žádosti (`hr.request`: dovolená, sick day, lékař, cesta, home office, náhradní volno, přesčas, neplacené
 * volno). DPP a DPČ plán nemají — zadává se skutečnost. Uzavřený měsíc (`hr.attendancePeriod`) už měnit nejde.
 * Výpočty a obsluhy v `attendance.ts`.
 */
import { defineEdt, defineEnum, Edts, enumEdt, refEdt } from "@/core/edt";
import { defineObject } from "@/core/object";

export const EmploymentKind = defineEnum({
  id: "HrEmploymentKind",
  label: "@HR:EmploymentKind",
  values: [
    { value: "full", label: "@HR:EkFull", color: "brand" },
    { value: "part", label: "@HR:EkPart" },
    { value: "dpp", label: "@HR:EkDpp", color: "informative" },
    { value: "dpc", label: "@HR:EkDpc", color: "informative" },
    { value: "statutory", label: "@HR:EkStatutory", color: "subtle" },
    // spolupráce mimo pracovní poměr (OSVČ, výpomoc): sazba za den / hodinu, vyúčtování měsíce přijatým dokladem
    { value: "contractor", label: "@HR:EkContractor", color: "important" },
  ],
});

/** Jednotka sazby spolupráce. */
export const RateUnit = defineEnum({
  id: "HrRateUnit",
  label: "@HR:RateUnit",
  values: [
    { value: "day", label: "@HR:RuDay" },
    { value: "hour", label: "@HR:RuHour" },
  ],
});

/** Druh záznamu docházky / žádosti. */
export const AttKind = defineEnum({
  id: "HrAttKind",
  label: "@HR:AttKind",
  values: [
    { value: "work", label: "@HR:AkWork", color: "success" },
    { value: "holiday", label: "@HR:AkHoliday", color: "subtle" },
    { value: "vacation", label: "@HR:AkVacation", color: "brand" },
    { value: "sickDay", label: "@HR:AkSickDay", color: "warning" },
    { value: "sick", label: "@HR:AkSick", color: "danger" },
    { value: "doctor", label: "@HR:AkDoctor", color: "warning" },
    { value: "trip", label: "@HR:AkTrip", color: "informative" },
    { value: "homeOffice", label: "@HR:AkHomeOffice", color: "informative" },
    { value: "compOff", label: "@HR:AkCompOff" },
    { value: "overtime", label: "@HR:AkOvertime", color: "important" },
    { value: "unpaid", label: "@HR:AkUnpaid" },
  ],
});

export const AttSource = defineEnum({
  id: "HrAttSource",
  label: "@HR:AttSource",
  values: [
    { value: "plan", label: "@HR:SrcPlan" },
    { value: "request", label: "@HR:SrcRequest" },
    { value: "manual", label: "@HR:SrcManual" },
  ],
});

export const RequestStatus = defineEnum({
  id: "HrRequestStatus",
  label: "@SYS:Status",
  values: [
    { value: "submitted", label: "@HR:RqSubmitted", color: "warning" },
    { value: "approved", label: "@HR:RqApproved", color: "success" },
    { value: "rejected", label: "@HR:RqRejected", color: "danger" },
    { value: "cancelled", label: "@HR:RqCancelled", color: "subtle" },
  ],
});

export const PeriodStatus = defineEnum({
  id: "HrPeriodStatus",
  label: "@SYS:Status",
  values: [
    { value: "open", label: "@HR:PsOpen", color: "brand" },
    { value: "closed", label: "@HR:PsClosed", color: "success" },
  ],
});

const DayHours = defineEdt({ id: "HrDayHours", kind: "decimal", label: "@HR:Hours", precision: 7, scale: 2, align: "right" });
const WorkDays = defineEdt({ id: "HrWorkDays", kind: "string", label: "@HR:WorkDays", maxLength: 7, pattern: /^[1-7]{0,7}$/, patternMessage: "@HR:WorkDaysHelp" });
const TimeOfDay = defineEdt({ id: "HrTime", kind: "string", label: "@HR:Time", maxLength: 5, pattern: /^([01]\d|2[0-3]):[0-5]\d$/, patternMessage: "@HR:TimeHelp" });
const Period = defineEdt({ id: "HrPeriod", kind: "string", label: "@HR:Period", maxLength: 7, pattern: /^\d{4}-(0[1-9]|1[0-2])$/, patternMessage: "@HR:PeriodHelp" });
const Weeks = defineEdt({ id: "HrWeeks", kind: "decimal", label: "@HR:VacationWeeks", precision: 5, scale: 2, align: "right" });

/** Parametry Zaměstnanců (jeden záznam za firmu). */
export const hrParameters = defineObject({
  id: "hr.parameters",
  table: "hr_parameters",
  label: "@HR:Parameters",
  labelPlural: "@HR:Parameters",
  scope: "company",
  fields: {
    code: { edt: Edts.Code, mandatory: true, default: "HR", readOnly: true },
    /** schvalovatel žádostí, když vztah nemá nadřízeného */
    approver: { edt: Edts.User, label: "@HR:Approver", help: "@HR:ApproverHelp" },
    /** sick day: dnů za rok (0 = firma sick day nemá) */
    sickDays: { edt: Edts.Int, label: "@HR:SickDays", default: 0, help: "@HR:SickDaysHelp" },
    sickDayAuto: { edt: Edts.NoYes, label: "@HR:SickDayAuto", help: "@HR:SickDayAutoHelp" },
  },
  titleField: "code",
  list: ["code", "approver", "sickDays", "sickDayAuto"],
  form: [{ label: "@SYS:General", fields: ["approver", "sickDays", "sickDayAuto"] }],
  unique: [["code"]],
});

/** Pracovněprávní vztah zaměstnance (jeden člověk může mít víc vztahů, např. HPP + DPP). */
export const employment = defineObject({
  id: "hr.employment",
  table: "hr_employment",
  label: "@HR:Employment",
  labelPlural: "@HR:Employments",
  scope: "company",
  dataKind: "master",
  numberSeq: { field: "employmentNum", seq: "HREMP" },
  fields: {
    employmentNum: { edt: Edts.Code, label: "@HR:EmploymentNum", mandatory: true },
    employeeId: { edt: refEdt("hr.employee", "@HR:Employee"), mandatory: true },
    kind: { edt: enumEdt(EmploymentKind), mandatory: true, default: "full" },
    signedDate: { edt: Edts.TransDate, label: "@HR:SignedDate" },
    startDate: { edt: Edts.TransDate, label: "@HR:StartDate", mandatory: true },
    endDate: { edt: Edts.TransDate, label: "@HR:EndDate", help: "@HR:EndDateHelp" },
    probationEnd: { edt: Edts.TransDate, label: "@HR:ProbationEnd" },
    position: { edt: Edts.Description, label: "@HR:Position" },
    workplace: { edt: Edts.Description, label: "@HR:Workplace" },
    /** nadřízený = schvalovatel žádostí */
    manager: { edt: Edts.User, label: "@HR:Manager", help: "@HR:ManagerHelp" },
    // zůstatek dovolené v aktuálním roce (hodiny) — přepočet při schválení a uzávěrce
    vacationYear: { edt: Edts.Int, label: "@HR:VacationYear", readOnly: true },
    vacationEntitled: { edt: DayHours, label: "@HR:VacationEntitled", readOnly: true },
    vacationCarried: { edt: DayHours, label: "@HR:VacationCarried", help: "@HR:VacationCarriedHelp" },
    vacationUsed: { edt: DayHours, label: "@HR:VacationUsed", readOnly: true },
    vacationLeft: { edt: DayHours, label: "@HR:VacationLeft", readOnly: true },
    sickDaysUsed: { edt: Edts.Int, label: "@HR:SickDaysUsed", readOnly: true },
    note: { edt: Edts.Notes },
  },
  titleField: "employmentNum",
  list: ["employmentNum", "employeeId", "kind", "startDate", "endDate", "position", "manager", "vacationLeft"],
  form: [
    { label: "@HR:Employment", fields: ["employmentNum", "employeeId", "kind", "signedDate", "startDate", "endDate", "probationEnd", "position", "workplace", "manager"] },
    { label: "@HR:Vacation", fields: ["vacationYear", "vacationEntitled", "vacationCarried", "vacationUsed", "vacationLeft", "sickDaysUsed"] },
    { label: "@SYS:Notes", fields: ["note"] },
  ],
  unique: [["employmentNum"]],
  indexes: [["employeeId"]],
  defaultSort: { field: "employmentNum", dir: "asc" },
  lines: [
    {
      object: "hr.employmentTerms",
      field: "employmentId",
      label: "@HR:Terms",
      inline: true,
      // v mřížce to hlavní, zbytek vybrané verze pod ní
      details: [
        { label: "@SYS:General", fields: ["dayStart", "breakMinutes", "vacationWeeks", "note"] },
        { label: "@HR:Pay", fields: ["payRate", "rateUnit", "assetId", "accountId"] },
      ],
    },
    { object: "hr.request", field: "employmentId", label: "@HR:Requests", owned: false },
    { object: "hr.attendance", field: "employmentId", label: "@HR:Attendance", owned: false },
  ],
  actions: [
    { id: "generate", label: "@HR:Generate", icon: "refresh", group: "process" },
    { id: "recalcVacation", label: "@HR:RecalcVacation", icon: "calc", group: "process" },
  ],
});

/** Verze podmínek vztahu (platí od data do další verze): rozvržení pracovní doby a dovolená. */
export const employmentTerms = defineObject({
  id: "hr.employmentTerms",
  table: "hr_employment_terms",
  label: "@HR:TermsVersion",
  labelPlural: "@HR:Terms",
  scope: "company",
  fields: {
    employmentId: { edt: refEdt("hr.employment", "@HR:Employment"), mandatory: true },
    validFrom: { edt: Edts.TransDate, label: "@HR:ValidFrom2", mandatory: true },
    weeklyHours: { edt: DayHours, label: "@HR:WeeklyHours", mandatory: true, default: 40 },
    workDays: { edt: WorkDays, mandatory: true, default: "12345", help: "@HR:WorkDaysHelp" },
    dayStart: { edt: TimeOfDay, label: "@HR:DayStart", default: "08:00" },
    breakMinutes: { edt: Edts.Int, label: "@HR:BreakMinutes", default: 30 },
    vacationWeeks: { edt: Weeks, default: 4 },
    // předvyplnit docházku podle pracovních dnů i mimo pracovní poměr (výpomoc, která chodí denně)
    planned: { edt: Edts.NoYes, label: "@HR:Planned", help: "@HR:PlannedHelp" },
    // sazba spolupráce: vyúčtování měsíce = odpracované dny / hodiny × sazba
    payRate: { edt: Edts.Price, label: "@HR:PayRate", help: "@HR:PayRateHelp" },
    rateUnit: { edt: enumEdt(RateUnit), default: "day" },
    // kde se pracuje (karta majetku) — docházka a vyúčtování ji převezmou
    assetId: { edt: refEdt("fa.asset", "@HR:WorkAsset"), optionalRef: true, module: "fa" },
    // účet nákladu vyúčtování (prázdné = 518); mimo podnikání např. 491 (účet individuálního podnikatele)
    accountId: { edt: refEdt("gl.account", "@HR:PayAccount"), optionalRef: true, module: "gl", help: "@HR:PayAccountHelp" },
    note: { edt: Edts.Description },
  },
  titleField: "validFrom",
  list: ["validFrom", "workDays", "weeklyHours", "planned", "payRate", "rateUnit", "assetId"],
  form: [
    { label: "@SYS:General", fields: ["employmentId", "validFrom", "weeklyHours", "workDays", "dayStart", "breakMinutes", "vacationWeeks", "planned", "note"] },
    { label: "@HR:Pay", fields: ["payRate", "rateUnit", "assetId", "accountId"] },
  ],
  unique: [["employmentId", "validFrom"]],
  defaultSort: { field: "validFrom", dir: "asc" },
});

/** Docházka za den (víc záznamů za den: půlden dovolené + práce). */
export const attendance = defineObject({
  id: "hr.attendance",
  table: "hr_attendance",
  label: "@HR:AttendanceDay",
  labelPlural: "@HR:Attendance",
  scope: "company",
  dataKind: "trans",
  fields: {
    employmentId: { edt: refEdt("hr.employment", "@HR:Employment"), mandatory: true },
    employeeId: { edt: refEdt("hr.employee", "@HR:Employee"), readOnly: true },
    date: { edt: Edts.TransDate, mandatory: true },
    kind: { edt: enumEdt(AttKind), mandatory: true, default: "work" },
    hours: { edt: DayHours, mandatory: true },
    start: { edt: TimeOfDay, label: "@HR:Start" },
    end: { edt: TimeOfDay, label: "@HR:End" },
    source: { edt: enumEdt(AttSource), mandatory: true, default: "manual", readOnly: true },
    requestId: { edt: refEdt("hr.request", "@HR:Request"), readOnly: true },
    assetId: { edt: refEdt("fa.asset", "@HR:WorkAsset"), optionalRef: true, module: "fa" },
    note: { edt: Edts.Description },
  },
  titleField: "date",
  list: ["date", "employeeId", "employmentId", "kind", "hours", "start", "end", "assetId", "source", "note"],
  form: [{ label: "@SYS:General", fields: ["employmentId", "employeeId", "date", "kind", "hours", "start", "end", "assetId", "source", "requestId", "note"] }],
  indexes: [["employmentId", "date"], ["employeeId", "date"], ["requestId"]],
  defaultSort: { field: "date", dir: "desc" },
});

/** Žádost zaměstnance (Portál nebo aplikace) ke schválení nadřízeným. */
export const request = defineObject({
  id: "hr.request",
  table: "hr_request",
  label: "@HR:Request",
  labelPlural: "@HR:Requests",
  scope: "company",
  numberSeq: { field: "requestNum", seq: "HRREQ" },
  fields: {
    requestNum: { edt: Edts.Code, label: "@HR:RequestNum", mandatory: true },
    employeeId: { edt: refEdt("hr.employee", "@HR:Employee"), mandatory: true },
    employmentId: { edt: refEdt("hr.employment", "@HR:Employment"), help: "@HR:RequestEmploymentHelp" },
    kind: { edt: enumEdt(AttKind), mandatory: true, default: "vacation" },
    dateFrom: { edt: Edts.TransDate, label: "@HR:DateFrom", mandatory: true },
    dateTo: { edt: Edts.TransDate, label: "@HR:DateTo" },
    hours: { edt: DayHours, help: "@HR:RequestHoursHelp" },
    note: { edt: Edts.Description },
    status: { edt: enumEdt(RequestStatus), mandatory: true, default: "submitted", readOnly: true },
    approver: { edt: Edts.User, label: "@HR:Approver", readOnly: true },
    decidedBy: { edt: Edts.User, label: "@HR:DecidedBy", readOnly: true },
    decision: { edt: Edts.Description, label: "@HR:Decision" },
    totalHours: { edt: DayHours, label: "@HR:TotalHours", readOnly: true },
  },
  titleField: "requestNum",
  list: ["requestNum", "employeeId", "kind", "dateFrom", "dateTo", "hours", "totalHours", "status", "approver"],
  form: [
    { label: "@HR:Request", fields: ["requestNum", "employeeId", "employmentId", "kind", "dateFrom", "dateTo", "hours", "note"] },
    { label: "@HR:Approval", fields: ["status", "approver", "decidedBy", "decision", "totalHours"] },
  ],
  unique: [["requestNum"]],
  indexes: [["employeeId", "dateFrom"], ["status"]],
  defaultSort: { field: "dateFrom", dir: "desc" },
  lockedWhen: { field: "status", equals: "approved" },
  actions: [
    { id: "approve", label: "@HR:Approve", icon: "approve", when: { field: "status", equals: "submitted" }, bulk: true },
    { id: "reject", label: "@HR:Reject", icon: "reject", when: { field: "status", equals: "submitted" } },
    { id: "cancel", label: "@HR:CancelRequest", icon: "cancel", when: { field: "status", in: ["submitted", "approved"] } },
  ],
});

/** Měsíc docházky: uzavřený měsíc nejde měnit (pozdější změna = oprava v dalším měsíci). */
export const attendancePeriod = defineObject({
  id: "hr.attendancePeriod",
  table: "hr_attendance_period",
  label: "@HR:AttendancePeriod",
  labelPlural: "@HR:AttendancePeriods",
  scope: "company",
  dataKind: "trans",
  fields: {
    period: { edt: Period, mandatory: true },
    status: { edt: enumEdt(PeriodStatus), mandatory: true, default: "open", readOnly: true },
    closedBy: { edt: Edts.User, label: "@HR:ClosedBy", readOnly: true },
    closedAt: { edt: Edts.DateTime, label: "@HR:ClosedAt", readOnly: true },
    pending: { edt: Edts.Int, label: "@HR:PendingRequests", readOnly: true },
    settledAt: { edt: Edts.DateTime, label: "@HR:SettledAt", readOnly: true },
  },
  titleField: "period",
  list: ["period", "status", "closedBy", "closedAt", "pending", "settledAt"],
  form: [{ label: "@SYS:General", fields: ["period", "status", "closedBy", "closedAt", "pending", "settledAt"] }],
  unique: [["period"]],
  defaultSort: { field: "period", dir: "desc" },
  actions: [
    { id: "close", label: "@HR:ClosePeriod", icon: "done", when: { field: "status", equals: "open" } },
    { id: "reopen", label: "@HR:ReopenPeriod", icon: "unpost", when: { field: "status", equals: "closed" }, adminOnly: true },
    // spolupráce se sazbou → koncept přijatého dokladu na dodavatele pracovníka (řádek za kartu majetku a sazbu)
    { id: "settle", label: "@HR:Settle", icon: "post", module: "ap", when: { field: "status", equals: "closed" } },
  ],
});
