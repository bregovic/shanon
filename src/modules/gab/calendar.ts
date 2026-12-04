/**
 * Firemní kalendář (modul Adresář): kalendáře a události s opakováním, pozvánky adresátům (.ics e-mailem),
 * export a import .ics. Přehled nejbližších akcí je na úvodní stránce u úkolů, měsíc na /gab/month.
 */
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { UserError, type DataApi, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { defineObject } from "@/core/object";
import { buildIcs, occurrences, parseIcs, pragueDay, type CalEvent, type Repeat, type RepeatBy } from "./ics";
import { companyHolidays } from "./holidays";
import { presenceFromResponses } from "./attendees";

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
  },
  titleField: "name",
  list: ["name", "isDefault", "color"],
  form: [{ label: "@GAB:Calendar", fields: ["name", "isDefault", "color", "description"] }],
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
  fields: {
    title: { edt: EventTitle, mandatory: true },
    calendarId: { edt: refEdt("gab.calendar", "@GAB:Calendar"), help: "@GAB:EventCalendarHelp" },
    allDay: { edt: Edts.NoYes, label: "@GAB:EventAllDay" },
    start: { edt: Edts.DateTime, label: "@GAB:EventStart", mandatory: true },
    end: { edt: Edts.DateTime, label: "@GAB:EventEnd", help: "@GAB:EventEndHelp", aliases: ["konec akce", "do", "end"] },
    location: { edt: EventPlace },
    description: { edt: Edts.Notes },
    subjectId: { edt: refEdt("gab.subject", "@GAB:EventSubject"), help: "@GAB:EventSubjectHelp", aliases: ["týká se", "tyka se", "organizátor", "organizer"] },
    price: { edt: Edts.Price, help: "@GAB:EventPriceHelp", aliases: ["cena", "price"] },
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
  },
  titleField: "title",
  list: ["start", "end", "title", "location", "calendarId", "repeat", "subjectId", "price"],
  form: [
    { label: "@GAB:Event", fields: ["title", "calendarId", "allDay", "start", "end", "location", "subjectId", "price", "cancelled", "description"] },
    { label: "@GAB:EventRepeat", fields: ["repeat", "repeatBy", "repeatEvery", "repeatUntil", "parentId", "occurrenceDate"] },
    { label: "@GAB:EventInvite", fields: ["listId", "attendees", "invitedAt", "sequence", "uid"] },
  ],
  defaultSort: { field: "start", dir: "desc" },
  // upravené výskyty řady: smažou se s ní
  lines: [
    // pozvaní, jejich odpovědi z pozvánky a skutečná účast (revize při vyúčtování)
    { object: "gab.eventAttendee", field: "eventId", label: "@GAB:Attendees", inline: true, columns: ["subjectId", "name", "email", "response", "responseNote", "attended", "note"] },
    { object: "gab.event", field: "parentId", label: "@GAB:EventOccurrences", columns: ["occurrenceDate", "start", "end", "title", "cancelled"] },
  ],
  actions: [
    { id: "presenceFromResponses", label: "@GAB:AttFromResponses", icon: "check" },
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

const fileName = (s: string) => (s.replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^_+|_+$/g, "") || "kalendar").slice(0, 60);

export const calendarHandlers: Record<string, ObjectHandlers> = {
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
      if (!d.uid) d.uid = `${crypto.randomUUID()}@shanon`;
      if (d.end && d.start && new Date(String(d.end)).getTime() < new Date(String(d.start)).getTime()) return { end: "@GAB:EventEndBeforeStart" } as ValidationErrors;
      if (d.repeatUntil && d.start && String(d.repeatUntil).slice(0, 10) < new Date(String(d.start)).toISOString().slice(0, 10)) return { repeatUntil: "@GAB:EventUntilBeforeStart" } as ValidationErrors;
      if (!d.repeat) d.repeat = "none";
      if (!d.repeatBy) d.repeatBy = "date";
      // změna už rozeslané události: vyšší pořadí, aby ji kalendáře pozvaných přepsaly
      if (!isNew && d.invitedAt) d.sequence = (Number(d.sequence) || 0) + 1;
    },
    actions: {
      /** Skutečná účast podle odpovědí z pozvánky (jen nezadaná), pak se upraví, kdo nepřišel / přišel navíc. */
      async presenceFromResponses(ctx, e) {
        const n = await presenceFromResponses(ctx.data, String(e.id));
        return { message: ctx.t("@GAB:AttFromResponsesDone", { n: String(n) }) };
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
        const copy = await ctx.data.create("gab.event", {
          ...Object.fromEntries(["title", "calendarId", "allDay", "location", "description", "subjectId", "price", "listId", "attendees"].map((f) => [f, e[f] ?? null])),
          start: occ.start.toISOString(),
          end: occ.end.toISOString(),
          repeat: "none",
          parentId: e.id,
          occurrenceDate: day,
        });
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
