/**
 * Firemní kalendář (modul Adresář): kalendáře a události s opakováním, pozvánky adresátům (.ics e-mailem),
 * export a import .ics. Přehled nejbližších akcí je na úvodní stránce u úkolů, měsíc na /gab/month.
 */
import { eventDefaults } from "./parameters";
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { UserError, type DataApi, type EventContext, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { notify } from "@/modules/sys/notify";
import { defineObject } from "@/core/object";
import { buildIcs, occurrences, parseIcs, pragueDay, type CalEvent, type Repeat, type RepeatBy } from "./ics";
import { companyHolidays } from "./holidays";
import { attendeePartners, presenceFromResponses } from "./attendees";
import { EventPortal, EventSplit, SettlePayment, SettleType, TravelMode, eventClaims, eventOffsetJournal, settleEvent } from "./expenses";
import { eventSettleJournal, reopenSettlement } from "./settle-journal";
import { DIM_NAMES, dimFields } from "@/modules/gl";
import { closeWorkItems, createWorkItem } from "@/modules/wf/work";

export const EventRepeat = defineEnum({
  id: "GabEventRepeat",
  label: "@GAB:EventRepeat",
  values: [
    { value: "none", label: "@GAB:RepeatNone" },
    { value: "daily", label: "@GAB:RepeatDaily" },
    { value: "weekly", label: "@GAB:RepeatWeekly" },
    { value: "monthly", label: "@GAB:RepeatMonthly" },
    { value: "yearly", label: "@GAB:RepeatYearly" },
  ],
});

export const EventRepeatBy = defineEnum({
  id: "GabEventRepeatBy",
  label: "@GAB:RepeatBy",
  values: [
    { value: "date", label: "@GAB:RepeatByDate" },
    { value: "weekend", label: "@GAB:RepeatByWeekend" },
    { value: "holiday", label: "@GAB:RepeatByHoliday" },
  ],
});

const EventTitle = defineEdt({ id: "GabEventTitle", kind: "string", label: "@GAB:EventTitle", maxLength: 200 });
const EventPlace = defineEdt({ id: "GabEventPlace", kind: "string", label: "@GAB:EventLocation", maxLength: 200 });
const EventUid = defineEdt({ id: "GabEventUid", kind: "string", label: "@GAB:EventUid", maxLength: 200 });
const Attendees = defineEdt({ id: "GabEventAttendees", kind: "string", label: "@GAB:EventAttendees", maxLength: 1000 });
const CalColor = defineEdt({ id: "GabCalendarColor", kind: "string", label: "@GAB:CalendarColor", maxLength: 7, pattern: /^#[0-9a-fA-F]{6}$/, patternMessage: "@GAB:CalendarColorHelp" });

const REPEATS = { field: "repeat", in: ["daily", "weekly", "monthly", "yearly"] };
const EventImage = defineEdt({ id: "GabEventImage", kind: "string", label: "@SYS:Image", maxLength: 36 });

/** Termín akce: opakovaný termín (kalendář s potvrzováním) čeká na potvrzení organizátorem, teprve pak pozvánky. */
export const EventState = defineEnum({
  id: "GabEventState",
  label: "@GAB:EventState",
  values: [
    { value: "confirmed", label: "@GAB:EventConfirmed", color: "success" },
    { value: "toConfirm", label: "@GAB:EventToConfirm", color: "warning" },
  ],
});

export const calendar = defineObject({
  id: "gab.calendar",
  table: "gab_calendar",
  label: "@GAB:Calendar",
  labelPlural: "@GAB:Calendars",
  scope: "company",
  fields: {
    name: { edt: Edts.Name, mandatory: true },
    color: { edt: CalColor, default: "#0f6cbd" },
    isDefault: { edt: Edts.NoYes, label: "@GAB:CalendarDefault", help: "@GAB:CalendarDefaultHelp" },
    description: { edt: Edts.Notes },
    // připomínky organizátorovi (dávka gab.eventReminders): pozvánky neodeslané / termín opakované akce k potvrzení
    remindDays: { edt: Edts.Int, label: "@GAB:CalRemindDays", default: 7, help: "@GAB:CalRemindDaysHelp" },
    confirmRecurring: { edt: Edts.NoYes, label: "@GAB:CalConfirmRecurring", help: "@GAB:CalConfirmRecurringHelp" },
    notifyEmail: { edt: Edts.Email, label: "@GAB:CalNotifyEmail", help: "@GAB:CalNotifyEmailHelp" },
    // z adresáře firmy (osoby): narozeniny podle data narození, svátky podle křestního jména
    birthdays: { edt: Edts.NoYes, label: "@GAB:CalBirthdays", help: "@GAB:CalBirthdaysHelp" },
    nameDays: { edt: Edts.NoYes, label: "@GAB:CalNameDays", help: "@GAB:CalNameDaysHelp" },
  },
  titleField: "name",
  list: ["name", "isDefault", "color"],
  form: [
    { label: "@GAB:Calendar", fields: ["name", "isDefault", "color", "description"] },
    { label: "@GAB:CalOrganizer", fields: ["remindDays", "confirmRecurring", "notifyEmail"] },
    { label: "@GAB:CalFromSubjects", fields: ["birthdays", "nameDays"] },
  ],
  defaultSort: { field: "name", dir: "asc" },
  // události patří kalendáři: přidat, upravit i importovat (Excel / CSV) přímo tady, smažou se s kalendářem
  lines: [{ object: "gab.event", field: "calendarId", label: "@GAB:Events", columns: ["start", "end", "title", "location", "repeat", "subjectId", "price"] }],
  actions: [
    { id: "importIcs", label: "@GAB:CalendarImport", upload: ".ics,text/calendar" },
    { id: "exportIcs", label: "@GAB:CalendarExport", download: true },
  ],
});

export const event = defineObject({
  id: "gab.event",
  table: "gab_event",
  label: "@GAB:Event",
  labelPlural: "@GAB:Events",
  scope: "company",
  dataKind: "trans",
  fields: {
    title: { edt: EventTitle, mandatory: true },
    calendarId: { edt: refEdt("gab.calendar", "@GAB:Calendar"), help: "@GAB:EventCalendarHelp" },
    allDay: { edt: Edts.NoYes, label: "@GAB:EventAllDay" },
    start: { edt: Edts.DateTime, label: "@GAB:EventStart", mandatory: true, dateOnlyWhen: { field: "allDay", in: ["true"] } },
    end: { edt: Edts.DateTime, label: "@GAB:EventEnd", help: "@GAB:EventEndHelp", aliases: ["konec akce", "do", "end"], dateOnlyWhen: { field: "allDay", in: ["true"] } },
    location: { edt: EventPlace, mapLink: true },
    description: { edt: Edts.Notes },
    subjectId: { edt: refEdt("gab.subject", "@GAB:EventSubject"), help: "@GAB:EventSubjectHelp", aliases: ["týká se", "tyka se", "organizátor", "organizer"] },
    price: { edt: Edts.Price, help: "@GAB:EventPriceHelp", aliases: ["cena", "price"] },
    /** měna, ve které se na akci platí (zájezd do zahraničí); prázdné = účetní měna firmy */
    currencyId: { edt: refEdt("sys.currency", "@SYS:Currency"), help: "@GAB:EventCurrencyHelp" },
    // pozvaní: distribuční seznam (gab.mailingList) a / nebo adresy
    listId: { edt: refEdt("gab.mailingList", "@GAB:EventList"), help: "@GAB:EventListHelp" },
    attendees: { edt: Attendees, help: "@GAB:EventAttendeesHelp" },
    repeat: { edt: enumEdt(EventRepeat), mandatory: true, default: "none" },
    repeatEvery: { edt: Edts.Int, label: "@GAB:RepeatEvery", default: 1, help: "@GAB:RepeatEveryHelp", visibleWhen: REPEATS },
    repeatUntil: { edt: Edts.TransDate, label: "@GAB:RepeatUntil", help: "@GAB:RepeatUntilHelp", visibleWhen: REPEATS },
    repeatBy: { edt: enumEdt(EventRepeatBy), default: "date", help: "@GAB:RepeatByHelp", visibleWhen: { field: "repeat", in: ["monthly", "yearly"] } },
    // jednotlivě upravený výskyt opakované události: kopie s odkazem na řadu a původním dnem (řada ho vynechá)
    parentId: { edt: refEdt("gab.event", "@GAB:EventParent"), readOnly: true },
    occurrenceDate: { edt: Edts.TransDate, label: "@GAB:EventOccurrenceDay", readOnly: true },
    cancelled: { edt: Edts.NoYes, label: "@GAB:EventCancelled", help: "@GAB:EventCancelledHelp" },
    // pro kalendáře pozvaných: stejné UID + vyšší SEQUENCE = změna téže události
    uid: { edt: EventUid, readOnly: true },
    sequence: { edt: Edts.Int, label: "@GAB:EventSequence", readOnly: true, default: 0 },
    invitedAt: { edt: Edts.DateTime, label: "@GAB:EventInvitedAt", readOnly: true },
    organizer: { edt: Edts.User, label: "@GAB:EventOrganizer", help: "@GAB:EventOrganizerHelp" },
    state: { edt: enumEdt(EventState), mandatory: true, default: "confirmed", readOnly: true },
    // vzhled stránky odpovědi na pozvánku
    logo: { edt: EventImage, label: "@GAB:EventLogo", image: true, readOnly: true, help: "@GAB:EventLogoHelp" },
    backgroundImage: { edt: EventImage, label: "@GAB:EventBackground", image: true, readOnly: true, help: "@GAB:EventBackgroundHelp" },
    // nepovinná fotka pozadí na výšku pro mobil (jako u portálu), jinak se použije ta hlavní
    backgroundImageMobile: { edt: EventImage, label: "@GAB:EventBackgroundMobile", image: true, readOnly: true, help: "@GAB:EventBackgroundMobileHelp" },
    // výdaje a vyúčtování akce: dělení výdajů, Portál pro účastníky, výchozí dimenze dokladů akce
    splitMode: { edt: enumEdt(EventSplit), mandatory: true, default: "equal", help: "@GAB:EventSplitHelp" },
    expensePortal: { edt: enumEdt(EventPortal), mandatory: true, default: "none", help: "@GAB:EventPortalHelp" },
    /** nákupní seznam na stránce pozvánky (žádanky, seznamy podle obchodů) */
    shoppingList: { edt: Edts.NoYes, label: "@GAB:ShoppingList", help: "@GAB:ShoppingListHelp" },
    /** cestovní náhrady (jízda vlastním autem): výpočet z Parametrů adresáře, sazby a palivo naposledy zadané, jinak z parametrů */
    travelMode: { edt: enumEdt(TravelMode), help: "@GAB:TravelModeHelp" },
    /** Faktura / Deník (soukromé osoby); výchozí z Parametrů adresáře */
    settleType: { edt: enumEdt(SettleType), help: "@GAB:SettleTypeHelp" },
    /** Deník: platby přes organizaci, nebo vzájemně mezi účastníky; výchozí z Parametrů adresáře */
    settlePayment: { edt: enumEdt(SettlePayment), help: "@GAB:SettlePaymentHelp", visibleWhen: { field: "settleType", in: ["journal"] } },
    /** vyúčtování navrženo (deník): od té chvíle se podíly samy nepřepočítávají a výdaje z pozvánky nejdou */
    settledAt: { edt: Edts.DateTime, label: "@GAB:SettledAt", readOnly: true },
    settlementSentAt: { edt: Edts.DateTime, label: "@GAB:SettlementSentAt", readOnly: true },
    settleJournalId: { edt: refEdt("gl.journal", "@GAB:SettleJournalRef"), readOnly: true, optionalRef: true, module: "gl" },
    /** vzájemné platby: rozpracovaný deník potvrzených převodů (zápočty) */
    mutualJournalId: { edt: refEdt("gl.journal", "@GAB:TransferJournal"), readOnly: true, optionalRef: true, module: "gl" },
    carRate: { edt: Edts.Price, label: "@GAB:EventCarRate", help: "@GAB:EventCarRateHelp", rememberLast: true, visibleWhen: { field: "travelMode", in: ["law"] } },
    /** mezi přáteli: příspěvek na opotřebení auta za km */
    wearRate: { edt: Edts.Price, label: "@GAB:EventWearRate", help: "@GAB:EventWearRateHelp", rememberLast: true, visibleWhen: { field: "travelMode", in: ["friends"] } },
    fuelPrice: { edt: Edts.Price, label: "@GAB:EventFuelPrice", help: "@GAB:EventFuelPriceHelp", rememberLast: true },
    ...Object.fromEntries(Object.entries(dimFields()).map(([k, f]) => [k, { ...f, module: "gl" }])),
    /** poslední navržený zápočet (deník) výdajů a pohledávek účastníků */
    offsetJournalId: { edt: refEdt("gl.journal", "@GAB:OffsetJournal"), readOnly: true, optionalRef: true, module: "gl" },
  },
  titleField: "title",
  list: ["start", "end", "title", "location", "calendarId", "repeat", "subjectId", "price"],
  form: [
    { label: "@GAB:Event", fields: ["title", "calendarId", "allDay", "start", "end", "location", "subjectId", "organizer", "state", "price", "cancelled", "description"] },
    { label: "@GAB:EventRepeat", fields: ["repeat", "repeatBy", "repeatEvery", "repeatUntil", "parentId", "occurrenceDate"] },
    { label: "@GAB:EventInvite", fields: ["listId", "attendees", "invitedAt", "sequence", "uid"] },
    { label: "@GAB:EventLook", fields: ["logo", "backgroundImage", "backgroundImageMobile"] },
    { label: "@GAB:EventExpenses", fields: ["currencyId", "settleType", "settlePayment", "settledAt", "settleJournalId", "mutualJournalId", "settlementSentAt", "splitMode", "expensePortal", "shoppingList", "travelMode", "carRate", "wearRate", "fuelPrice", "offsetJournalId"] },
    { label: "@GL:Dimensions", fields: DIM_NAMES },
  ],
  defaultSort: { field: "start", dir: "desc" },
  // upravené výskyty řady: smažou se s ní
  lines: [
    // pozvaní, jejich odpovědi z pozvánky a skutečná účast (revize při vyúčtování)
    { object: "gab.eventAttendee", field: "eventId", label: "@GAB:Attendees", inline: true, details: [{ label: "@GAB:AttSubject", fields: ["subjectId", "contactId"] }], columns: ["name", "contactId", "email", "inviteStatus", "response", "arriveDate", "leaveDate", "attended", "costWeight", "expPaid", "expShare", "expBalance", "claimInvoiceId", "responseNote", "note"] },
    { object: "gab.eventExpense", field: "eventId", label: "@GAB:Expenses", columns: ["date", "kind", "description", "payerId", "km", "amount", "forAll", "documentId", "apInvoiceId"] },
    { object: "gab.eventShop", field: "eventId", label: "@GAB:Shops", columns: ["name", "buyerId", "status", "vendorId", "expenseId", "orderId"] },
    { object: "gab.eventRequest", field: "eventId", label: "@GAB:Requests", columns: ["shopId", "description", "qty", "unit", "attendeeId", "personal", "status"] },
    { object: "gab.eventTransfer", field: "eventId", label: "@GAB:Transfers", columns: ["fromId", "toId", "amount", "paidAt", "confirmedBy", "journalId"] },
    { object: "gab.event", field: "parentId", label: "@GAB:EventOccurrences", columns: ["occurrenceDate", "start", "end", "title", "cancelled"] },
  ],
  actions: [
    { id: "confirm", label: "@GAB:EventConfirm", icon: "approve", when: { field: "state", equals: "toConfirm" } },
    { id: "presenceFromResponses", label: "@GAB:AttFromResponses", icon: "check" },
    { id: "attendeePartners", label: "@GAB:AttPartners", icon: "partner" },
    { id: "settle", label: "@GAB:Settle", icon: "calc" },
    { id: "claims", label: "@GAB:Claims", icon: "money", module: "ar", when: { field: "settleType", in: ["invoice"] } },
    { id: "offset", label: "@GAB:Offset", icon: "calc", module: "gl", when: { field: "settleType", in: ["invoice"] } },
    { id: "settleJournal", label: "@GAB:SettleJournal", icon: "calc", module: "gl", when: { field: "settleType", in: ["journal"] } },
    { id: "reopenSettlement", label: "@GAB:ReopenSettlement", icon: "unpost", module: "gl", when: { field: "settleType", in: ["journal"] } },
    { id: "sendSettlement", label: "@GAB:SendSettlement", icon: "mail", outside: true, when: { field: "settleType", in: ["journal"] } },
    { id: "editOccurrence", label: "@GAB:EventEditOccurrence", icon: "copy", when: REPEATS, input: { name: "date", label: "@GAB:EventOccurrenceDay", kind: "date" } },
    { id: "invite", label: "@GAB:EventSendInvite", icon: "mail", outside: true },
    { id: "ics", label: "@GAB:EventDownloadIcs", download: true },
  ],
});

/** Záznam události → tvar pro .ics a opakování. */
export function toCalEvent(r: RecordData): CalEvent {
  return {
    id: String(r.id),
    uid: (r.uid as string) || null,
    title: String(r.title ?? ""),
    start: new Date(String(r.start)).toISOString(),
    end: r.end ? new Date(String(r.end)).toISOString() : null,
    allDay: !!r.allDay,
    location: (r.location as string) || null,
    description: (r.description as string) || null,
    repeat: ((r.repeat as string) || "none") as Repeat,
    repeatEvery: Number(r.repeatEvery) || 1,
    repeatUntil: r.repeatUntil ? String(r.repeatUntil).slice(0, 10) : null,
    repeatBy: ((r.repeatBy as string) || "date") as RepeatBy,
    sequence: Number(r.sequence) || 0,
  };
}

/** Řada + dny jejích upravených výskytů (vynechají se), pro výpočet výskytů a .ics. */
export async function withSkips(data: DataApi, rows: RecordData[]): Promise<CalEvent[]> {
  const series = rows.filter((r) => (r.repeat ?? "none") !== "none").map((r) => r.id);
  const kids = series.length ? await data.find("gab.event", { parentId: { in: series } }, { take: 20000 }) : [];
  const skip = new Map<string, string[]>();
  for (const k of kids) if (k.occurrenceDate) skip.set(String(k.parentId), [...(skip.get(String(k.parentId)) ?? []), String(k.occurrenceDate).slice(0, 10)]);
  return rows.map((r) => ({ ...toCalEvent(r), skip: skip.get(String(r.id)) ?? null }));
}

/** Výchozí kalendář firmy (založí se v nastavení modulu). */
export async function defaultCalendar(data: DataApi): Promise<string | null> {
  const all = await data.find("gab.calendar", {}, { take: 50 });
  return String((all.find((c) => c.isDefault) ?? all[0])?.id ?? "") || null;
}

/** Nastavení modulu: firma bez kalendáře dostane „Firemní kalendář“. */
export async function calendarSetup(data: DataApi, t: (l: string) => string = (x) => x) {
  if ((await data.find("gab.calendar", {}, { take: 1 })).length) return;
  await data.create("gab.calendar", { name: t("@GAB:CalendarCompany"), isDefault: true, color: "#0f6cbd" });
}

/** pole, jejichž změna po rozeslání = nová verze pro pozvané (ne odeslání, pořadí, stav) */
const CHANGE_FIELDS = ["title", "start", "end", "allDay", "location", "description", "repeat", "repeatEvery", "repeatUntil", "repeatBy", "cancelled"];

/** Kopie jednoho výskytu řady (řada ho pak vynechá); `extra` = stav termínu apod. */
export async function occurrenceCopy(data: DataApi, e: RecordData, day: string, occ: { start: Date; end: Date }, extra: RecordData = {}) {
  return data.create("gab.event", {
    ...Object.fromEntries(["title", "calendarId", "allDay", "location", "description", "subjectId", "price", "listId", "attendees", "organizer", "logo", "backgroundImage", "backgroundImageMobile", "currencyId"].map((f) => [f, e[f] ?? null])),
    start: occ.start.toISOString(),
    end: occ.end.toISOString(),
    repeat: "none",
    parentId: e.id,
    occurrenceDate: day,
    ...extra,
  });
}

/**
 * Dávka připomínek organizátorům (gab.eventReminders, denně): v kalendáři s „Připomenout N dní předem“
 * 1) termíny opakovaných akcí v horizontu (kalendář s potvrzováním) se založí jako „K potvrzení“ + úkol Potvrďte termín,
 * 2) potvrzené akce v horizontu s pozvanými, kterým pozvánka neodešla → úkol Pošlete pozvánky.
 */
export async function eventReminders(ctx: EventContext): Promise<string> {
  const data = ctx.data;
  const now = new Date();
  let confirm = 0;
  let invite = 0;
  const task = async (e: RecordData, kind: "confirm" | "invite", day: string) => {
    const [y, m, d] = day.split("-");
    const r = await createWorkItem(data, {
      title: ctx.t(kind === "confirm" ? "@GAB:TaskConfirm" : "@GAB:TaskInvite", { title: String(e.title), date: `${Number(d)}. ${Number(m)}. ${y}` }),
      assignedTo: (e.organizer as string) || null,
      dueDate: day,
      ref: { object: "gab.event", id: String(e.id), title: String(e.title) },
      sourceKey: `gab.event:${e.id}:${kind}`,
    });
    if (!r && e.organizer)
      await notify(data, { kind: "warning", title: kind === "confirm" ? "@GAB:TaskConfirm" : "@GAB:TaskInvite", params: { title: String(e.title), date: `${Number(d)}. ${Number(m)}. ${y}` }, href: `/gab/event/${e.id}`, key: `gab.event:${e.id}:${kind}`, userId: String(e.organizer) });
  };
  const holidays = await companyHolidays(data);
  for (const cal of await data.find("gab.calendar", {}, { take: 100 })) {
    const days = Number(cal.remindDays) || 0;
    if (days <= 0) continue;
    const horizon = new Date(now.getTime() + days * 86400_000);
    if (cal.confirmRecurring) {
      const series = (await data.find("gab.event", { calendarId: cal.id, parentId: null }, { take: 2000 })).filter((e) => e.repeat && e.repeat !== "none" && !e.cancelled);
      const copies = series.length ? await data.find("gab.event", { parentId: { in: series.map((e) => String(e.id)) } }, { take: 10000 }) : [];
      const have = new Set(copies.map((c) => `${c.parentId}|${String(c.occurrenceDate ?? "").slice(0, 10)}`));
      for (const e of series)
        for (const occ of occurrences(toCalEvent(e), now, horizon, holidays)) {
          const day = pragueDay(occ.start);
          if (have.has(`${e.id}|${day}`)) continue;
          const copy = await occurrenceCopy(data, e, day, occ, { state: "toConfirm" });
          await task(copy, "confirm", day);
          confirm++;
        }
    }
    const due = await data.find("gab.event", { calendarId: cal.id, start: { gte: now.toISOString(), lte: horizon.toISOString() } }, { take: 2000 });
    // akce s pozvanými, kterým pozvánka neodešla / čeká změna — jedním dotazem
    const sentIds = due.filter((e) => e.invitedAt).map((e) => String(e.id));
    const pendingOf = new Set(
      sentIds.length ? (await data.find("gab.eventAttendee", { eventId: { in: sentIds }, inviteStatus: { in: ["none", "changed"] } }, { take: 100_000 })).map((a) => String(a.eventId)) : [],
    );
    // akce s ručně přidanými účastníky (bez seznamu i adres) — také k pozvání
    const bare = due.filter((e) => !e.listId && !String(e.attendees ?? "").trim()).map((e) => String(e.id));
    const withPeople = new Set(bare.length ? (await data.find("gab.eventAttendee", { eventId: { in: bare } }, { take: 100_000 })).map((a) => String(a.eventId)) : []);
    for (const e of due) {
      if (e.cancelled || (e.repeat && e.repeat !== "none")) continue;
      const day = pragueDay(new Date(String(e.start)));
      if (e.state === "toConfirm") {
        await task(e, "confirm", day);
        continue;
      }
      if (!e.listId && !String(e.attendees ?? "").trim() && !withPeople.has(String(e.id))) continue;
      if (e.invitedAt && !pendingOf.has(String(e.id))) continue;
      await task(e, "invite", day);
      invite++;
    }
  }
  return ctx.t("@GAB:JobEventRemindersDone", { confirm: String(confirm), invite: String(invite) });
}

const fileName = (s: string) => (s.replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^_+|_+$/g, "") || "kalendar").slice(0, 60);

export const calendarHandlers: Record<string, ObjectHandlers> = {
  // smazaný navržený zápočet: akce na něj přestane odkazovat (jde navrhnout znovu)
  "gl.journal": {
    async beforeDelete(ctx, j) {
      if (ctx.modules && !ctx.modules.has("gab")) return;
      for (const e of await ctx.data.find("gab.event", { offsetJournalId: String(j.id) }, { take: 50 })) await ctx.data.update("gab.event", String(e.id), { offsetJournalId: null });
      // smazaný deník vyúčtování: akce se zase otevře pro výdaje
      for (const e of await ctx.data.find("gab.event", { settleJournalId: String(j.id) }, { take: 50 })) await reopenSettlement(ctx.data, String(e.id), false);
    },
  },
  "gab.calendar": {
    async afterSave(ctx, d) {
      // výchozí může být jen jeden
      if (!d.isDefault) return;
      for (const c of await ctx.data.find("gab.calendar", { isDefault: true }, { take: 50 }))
        if (String(c.id) !== String(d.id)) await ctx.data.update("gab.calendar", String(c.id), { isDefault: false });
    },
    actions: {
      /** Import .ics: nové události založí, už importované (stejné UID v kalendáři) aktualizuje. */
      async importIcs(ctx, cal, file) {
        if (!file) throw new UserError("@SYS:InvalidValue");
        const events = parseIcs(file.data.toString("utf8"));
        if (!events.length) throw new UserError("@GAB:CalendarImportEmpty");
        const uids = events.map((e) => e.uid).filter(Boolean) as string[];
        const have = new Map(
          (uids.length ? await ctx.data.find("gab.event", { calendarId: cal.id, uid: { in: uids } }, { take: uids.length + 10 }) : []).map((e) => [String(e.uid), String(e.id)]),
        );
        let created = 0;
        let updated = 0;
        for (const e of events) {
          const data: RecordData = {
            calendarId: cal.id,
            title: e.title,
            start: e.start,
            end: e.end ?? null,
            allDay: !!e.allDay,
            location: e.location ?? null,
            description: e.description ?? null,
            repeat: e.repeat ?? "none",
            repeatEvery: e.repeatEvery ?? 1,
            repeatUntil: e.repeatUntil ?? null,
            uid: e.uid ?? null,
          };
          const id = e.uid ? have.get(e.uid) : undefined;
          if (id) {
            await ctx.data.update("gab.event", id, data);
            updated++;
          } else {
            await ctx.data.create("gab.event", data);
            created++;
          }
        }
        return { message: ctx.t("@GAB:CalendarImported", { created: String(created), updated: String(updated) }) };
      },
    },
    downloads: {
      async exportIcs(ctx, cal) {
        const events = (await ctx.data.find("gab.event", { calendarId: cal.id }, { take: 20000 })).filter((e) => !e.cancelled);
        return { name: `${fileName(String(cal.name))}.ics`, mime: "text/calendar; charset=utf-8", data: buildIcs(await withSkips(ctx.data, events), { name: String(cal.name), holidays: await companyHolidays(ctx.data) }) };
      },
    },
  },
  "gab.event": {
    async beforeSave(ctx, d, isNew) {
      if (!d.calendarId) d.calendarId = await defaultCalendar(ctx.data);
      if (isNew && !d.organizer && ctx.userId) d.organizer = ctx.userId;
      if (isNew || !d.travelMode) await eventDefaults(ctx.data, d);
      if (!d.state) d.state = "confirmed";
      if (!d.uid) d.uid = `${crypto.randomUUID()}@shanon`;
      if (d.end && d.start && new Date(String(d.end)).getTime() < new Date(String(d.start)).getTime()) return { end: "@GAB:EventEndBeforeStart" } as ValidationErrors;
      if (d.repeatUntil && d.start && String(d.repeatUntil).slice(0, 10) < new Date(String(d.start)).toISOString().slice(0, 10)) return { repeatUntil: "@GAB:EventUntilBeforeStart" } as ValidationErrors;
      if (!d.repeat) d.repeat = "none";
      if (!d.repeatBy) d.repeatBy = "date";
      // změna už rozeslané události: vyšší pořadí, aby ji kalendáře pozvaných přepsaly, a pozvaní čekají na změnu
      if (!isNew && d.invitedAt) {
        const before = await ctx.data.get("gab.event", String(d.id));
        const key = (r: RecordData | null) => JSON.stringify(CHANGE_FIELDS.map((f) => (r?.[f] instanceof Date ? (r[f] as Date).toISOString() : (r?.[f] ?? null))));
        if (before && key(before) !== key(d)) {
          d.sequence = (Number(d.sequence) || 0) + 1;
          for (const a of await ctx.data.find("gab.eventAttendee", { eventId: d.id, inviteStatus: "sent" }, { take: 5000 }))
            await ctx.data.update("gab.eventAttendee", String(a.id), { inviteStatus: "changed" });
        }
      }
    },
    actions: {
      /** Potvrdit termín (opakovaná akce s potvrzováním): pak jdou poslat pozvánky, úkol organizátora se uzavře. */
      async confirm(ctx, e) {
        await ctx.data.update("gab.event", String(e.id), { state: "confirmed" });
        await closeWorkItems(ctx.data, { sourceKey: `gab.event:${e.id}:confirm` });
      },
      /** Skutečná účast podle odpovědí z pozvánky (jen nezadaná), pak se upraví, kdo nepřišel / přišel navíc. */
      async presenceFromResponses(ctx, e) {
        const n = await presenceFromResponses(ctx.data, String(e.id));
        return { message: ctx.t("@GAB:AttFromResponsesDone", { n: String(n) }) };
      },
      /** Účastníkům dodavatele + odběratele (profil ZAM) a přístup do Portálu. */
      async attendeePartners(ctx, e) {
        const r = await attendeePartners(ctx.data, String(e.id), ctx.modules);
        return { message: ctx.t("@GAB:AttPartnersDone", { vendors: String(r.vendors), customers: String(r.customers), portal: String(r.portal), skipped: String(r.skipped.length) }) };
      },
      /** Rozúčtovat výdaje: Zaplatil / Podíl / Rozdíl u účastníků. */
      async settle(ctx, e) {
        const r = await settleEvent(ctx.data, String(e.id));
        if (r.unassigned.length) ctx.data.warn?.("@GAB:SettleUnassigned", { list: r.unassigned.slice(0, 5).join(", ") });
        return { message: ctx.t("@GAB:SettleDone", { total: r.total, n: String(r.rows.filter((x) => x.share !== "0.00").length) }) };
      },
      /** Vyúčtovat deníkem: čistý rozdíl každého účastníka proti vnitřnímu zúčtování, deník k zaúčtování. */
      async settleJournal(ctx, e) {
        for (const m of ["gl", "ar", "ap"]) if (ctx.modules && !ctx.modules.has(m)) throw new UserError("@GAB:SettleJournalModules");
        const r = await eventSettleJournal(ctx.data, String(e.id), ctx.t, ctx.modules);
        if (r.skipped.length) ctx.data.warn?.("@GAB:SettleJournalSkipped", { list: r.skipped.slice(0, 8).join(", ") });
        return { message: ctx.t("@GAB:SettleJournalDone", { n: String(r.lines) }), ...(r.journalId ? { open: { object: "gl.journal", id: r.journalId } } : {}) };
      },
      /** Zrušit vyúčtování: akce zase přijímá výdaje, nezaúčtovaný deník a nepotvrzené převody se smažou. */
      async reopenSettlement(ctx, e) {
        await reopenSettlement(ctx.data, String(e.id));
        return { message: ctx.t("@GAB:ReopenDone") };
      },
      /** Pohledávky: vydaná faktura (koncept) každému účastníkovi na jeho podíl. */
      async claims(ctx, e) {
        if (ctx.modules && !ctx.modules.has("ar")) throw new UserError("@SYS:InvalidValue");
        const r = await eventClaims(ctx.data, String(e.id), ctx.t);
        return { message: ctx.t("@GAB:ClaimsDone", { n: String(r.created), skipped: r.skipped.join(", ") || "–" }) };
      },
      /** Navrhnout zápočet: deník pohledávek proti výdajům účastníků, otevře se k ověření a zaúčtování. */
      async offset(ctx, e) {
        for (const m of ["gl", "ar", "ap"]) if (ctx.modules && !ctx.modules.has(m)) throw new UserError("@SYS:InvalidValue");
        const r = await eventOffsetJournal(ctx.data, String(e.id), ctx.t);
        if (r.missing.length) ctx.data.warn?.("@GAB:OffsetMissing", { list: r.missing.slice(0, 8).join(", ") });
        if (!r.journalId) return { message: ctx.t("@GAB:OffsetNone") };
        return { message: ctx.t("@GAB:OffsetDone", { n: String(r.lines) }), open: { object: "gl.journal", id: r.journalId } };
      },
      /** Upravit jeden výskyt: kopie výskytu daného dne (řada ho vynechá); už upravený se jen otevře. */
      async editOccurrence(ctx, e, _file, input) {
        const day = String(input?.date ?? "").slice(0, 10);
        const [have] = await ctx.data.find("gab.event", { parentId: e.id, occurrenceDate: day }, { take: 1 });
        if (have) return { open: { object: "gab.event", id: String(have.id) } };
        const [y, m, d] = day.split("-").map(Number);
        const from = new Date(Date.UTC(y, m - 1, d - 1));
        const occ = occurrences(toCalEvent(e), from, new Date(Date.UTC(y, m - 1, d + 2)), await companyHolidays(ctx.data)).find((o) => pragueDay(o.start) === day);
        if (!occ) throw new UserError("@GAB:EventNoOccurrence", { date: `${d}. ${m}. ${y}` });
        const copy = await occurrenceCopy(ctx.data, e, day, occ);
        return { open: { object: "gab.event", id: String(copy.id) } };
      },
    },
    downloads: {
      async ics(ctx, e) {
        return { name: `${fileName(String(e.title))}.ics`, mime: "text/calendar; charset=utf-8", data: buildIcs(await withSkips(ctx.data, [e]), { holidays: await companyHolidays(ctx.data) }) };
      },
    },
  },
};
