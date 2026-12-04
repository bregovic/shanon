/**
 * Kalendář: opakování událostí a formát iCalendar (.ics, RFC 5545) – export, pozvánky e-mailem a import.
 * Čisté funkce bez databáze. Časy se ukládají jako okamžik (UTC); celodenní událost = pražský den.
 */
import { addDays, holidayDate, nearestHoliday, type HolidayRule } from "@/lib/holidays";
import { pragueDay, pragueParts, pragueToUtc, TZ } from "@/lib/prague";

export { pragueDay, pragueParts, pragueToUtc };

export type Repeat = "none" | "daily" | "weekly" | "monthly" | "yearly";
/** u měsíčního a ročního opakování: stejné datum, stejný (n-tý) víkend v měsíci, stejný posun od svátku */
export type RepeatBy = "date" | "weekend" | "holiday";

export interface CalEvent {
  id?: string;
  uid?: string | null;
  title: string;
  start: string; // ISO okamžik
  end?: string | null;
  allDay?: boolean;
  location?: string | null;
  description?: string | null;
  repeat?: Repeat | null;
  repeatEvery?: number | null;
  repeatUntil?: string | null; // YYYY-MM-DD (včetně)
  repeatBy?: RepeatBy | null;
  /** pražské dny výskytů, které nahradila upravená kopie (jednotlivě upravený / zrušený výskyt) */
  skip?: string[] | null;
  sequence?: number | null;
}

export interface Occurrence {
  start: Date;
  end: Date;
}

const MAX_OCCURRENCES = 1000;

/** Konec události: zadaný, jinak celodenní = konec dne, jinak +1 hodina. */
function endOf(e: CalEvent, start: Date): Date {
  if (e.end) {
    const end = new Date(e.end);
    if (end.getTime() >= start.getTime()) return end;
  }
  return new Date(start.getTime() + (e.allDay ? 24 : 1) * 3_600_000);
}

/** Posun pražského data o n jednotek opakování (měsíc bez daného dne = null, např. 31. v dubnu). */
function shift(base: { y: number; m: number; d: number }, repeat: Repeat, n: number): { y: number; m: number; d: number } | null {
  if (repeat === "daily" || repeat === "weekly") {
    const t = new Date(Date.UTC(base.y, base.m - 1, base.d + n * (repeat === "weekly" ? 7 : 1)));
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
  }
  const months = repeat === "monthly" ? n : n * 12;
  const t = new Date(Date.UTC(base.y, base.m - 1 + months, base.d));
  if (t.getUTCDate() !== base.d) return null;
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/**
 * Výskyty události v rozmezí [from, to) – opakovaná událost se rozvine, každý výskyt drží pražský čas začátku
 * (schůzka v 9:00 zůstane v 9:00 i po přechodu na letní čas).
 */
export function occurrences(e: CalEvent, from: Date, to: Date, holidays: HolidayRule[] = []): Occurrence[] {
  const start = new Date(e.start);
  if (Number.isNaN(start.getTime())) return [];
  const dur = endOf(e, start).getTime() - start.getTime();
  const repeat = (e.repeat ?? "none") as Repeat;
  const overlaps = (s: Date) => s.getTime() < to.getTime() && s.getTime() + dur > from.getTime();
  if (repeat === "none") return overlaps(start) ? [{ start, end: new Date(start.getTime() + dur) }] : [];
  const every = Math.max(1, Math.floor(Number(e.repeatEvery) || 1));
  const p = pragueParts(start);
  const until = e.repeatUntil ? pragueToUtc(...(e.repeatUntil.split("-").map(Number) as [number, number, number]), 23, 59, 59) : null;
  const dayAt = repeatDays(e, repeat, p, holidays);
  const skip = new Set(e.skip ?? []);
  const out: Occurrence[] = [];
  for (let i = 0, n = 0; n < MAX_OCCURRENCES * 4 && out.length < MAX_OCCURRENCES; i += every, n++) {
    const day = dayAt(i);
    if (!day) continue;
    const [y, m, d] = day.split("-").map(Number);
    const s = pragueToUtc(y, m, d, p.h, p.mi, p.s);
    if (until && s.getTime() > until.getTime()) break;
    if (s.getTime() >= to.getTime()) break;
    if (overlaps(s) && !skip.has(day)) out.push({ start: s, end: new Date(s.getTime() + dur) });
  }
  return out;
}

const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** n-tá sobota měsíce (5 = poslední) */
function nthSaturday(y: number, m: number, n: number): string {
  const first = 1 + ((6 - weekday(ymd(y, m, 1)) + 7) % 7);
  const last = first + 7 * Math.floor((daysInMonth(y, m) - first) / 7);
  return ymd(y, m, n >= 5 ? last : Math.min(first + 7 * (n - 1), last));
}

/**
 * Den i-tého výskytu (pražské YYYY-MM-DD, null = v tom období není).
 * Víkend: start se vztáhne k nejbližší sobotě (pátek +1, neděle −1…), opakuje se n-tý víkend měsíce se stejným posunem.
 * Svátek (roční): posun od nejbližšího svátku (do 45 dnů), opakuje se stejný posun od téhož svátku — i pohyblivého (Velikonoce).
 */
function repeatDays(e: CalEvent, repeat: Repeat, p: { y: number; m: number; d: number }, holidays: HolidayRule[]): (i: number) => string | null {
  const byDate = (i: number) => {
    const day = shift(p, repeat, i);
    return day ? ymd(day.y, day.m, day.d) : null;
  };
  const by = repeat === "monthly" || repeat === "yearly" ? (e.repeatBy ?? "date") : "date";
  const startDay = ymd(p.y, p.m, p.d);
  const months = repeat === "monthly" ? 1 : 12;
  if (by === "weekend") {
    const w = weekday(startDay);
    const back = -((w + 1) % 7);
    const fwd = (6 - w + 7) % 7;
    const toSat = Math.abs(back) <= fwd ? back : fwd;
    const sat = addDays(startDay, toSat);
    const [sy, sm, sd] = sat.split("-").map(Number);
    const n = Math.ceil(sd / 7);
    return (i) => {
      const t = new Date(Date.UTC(sy, sm - 1 + i * months, 1));
      return addDays(nthSaturday(t.getUTCFullYear(), t.getUTCMonth() + 1, n), -toSat);
    };
  }
  if (by === "holiday" && repeat === "yearly") {
    const anchor = nearestHoliday(holidays, startDay);
    if (anchor) {
      const base = Number(addDays(startDay, -anchor.offset).slice(0, 4));
      return (i) => {
        const h = holidayDate(anchor.rule, base + i);
        return h ? addDays(h, anchor.offset) : null;
      };
    }
  }
  return byDate;
}

// ---------------------------------------------------------------------------
// iCalendar
// ---------------------------------------------------------------------------

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const unesc = (s: string) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");

/** řádek nejvýš 75 bajtů, pokračování začíná mezerou */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dateValue = (day: string) => day.replace(/-/g, "");

/** UID události pro kalendáře příjemců (stejný při změně → kalendář událost aktualizuje). */
export const eventUid = (e: CalEvent, domain = "shanon") => e.uid || `${e.id ?? crypto.randomUUID()}@${domain}`;

export interface IcsOptions {
  /** název kalendáře (X-WR-CALNAME) */
  name?: string;
  /** REQUEST = pozvánka e-mailem (organizátor povinný), PUBLISH = export */
  method?: "PUBLISH" | "REQUEST" | "CANCEL";
  organizer?: { name?: string; email: string };
  attendees?: string[];
  /** svátky země firmy (opakování podle svátku) */
  holidays?: HolidayRule[];
}

export function buildIcs(events: CalEvent[], o: IcsOptions = {}): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Shanon//Kalendar//CS", "CALSCALE:GREGORIAN", `METHOD:${o.method ?? "PUBLISH"}`];
  if (o.name) lines.push(`X-WR-CALNAME:${esc(o.name)}`);
  lines.push(`X-WR-TIMEZONE:${TZ}`);
  const now = utcStamp(new Date());
  for (const e of events) {
    const start = new Date(e.start);
    const end = endOf(e, start);
    lines.push("BEGIN:VEVENT", `UID:${eventUid(e)}`, `DTSTAMP:${now}`, `SEQUENCE:${Number(e.sequence) || 0}`);
    if (e.allDay) {
      // celodenní: DTEND je den po posledním dni (výhradně)
      const lastDay = pragueDay(new Date(end.getTime() - 1));
      const next = new Date(`${lastDay}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${dateValue(pragueDay(start))}`, `DTEND;VALUE=DATE:${dateValue(next.toISOString().slice(0, 10))}`);
    } else lines.push(`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`);
    lines.push(`SUMMARY:${esc(e.title)}`);
    if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
    const repeat = e.repeat ?? "none";
    if (repeat !== "none" && (e.repeatBy ?? "date") !== "date" && (repeat === "monthly" || repeat === "yearly")) {
      // víkend / svátek RRULE nevyjádří: výskyty na 5 let dopředu jako RDATE (bez prvního = DTSTART; vynechané řeší EXDATE)
      const occ = occurrences({ ...e, skip: null }, start, new Date(start.getTime() + 5 * 366 * 86_400_000), o.holidays).slice(1, 100);
      if (occ.length) lines.push(e.allDay ? `RDATE;VALUE=DATE:${occ.map((x) => dateValue(pragueDay(x.start))).join(",")}` : `RDATE:${occ.map((x) => utcStamp(x.start)).join(",")}`);
    } else if (repeat !== "none") {
      const parts = [`FREQ=${repeat.toUpperCase()}`];
      if ((Number(e.repeatEvery) || 1) > 1) parts.push(`INTERVAL=${Math.floor(Number(e.repeatEvery))}`);
      if (e.repeatUntil) parts.push(`UNTIL=${utcStamp(pragueToUtc(...(e.repeatUntil.split("-").map(Number) as [number, number, number]), 23, 59, 59))}`);
      lines.push(`RRULE:${parts.join(";")}`);
    }
    if (repeat !== "none") {
      // jednotlivě upravené výskyty: vynechat (upravená kopie je samostatná událost)
      const p = pragueParts(start);
      for (const d of e.skip ?? []) {
        const [y, m, dd] = d.split("-").map(Number);
        lines.push(e.allDay ? `EXDATE;VALUE=DATE:${dateValue(d)}` : `EXDATE:${utcStamp(pragueToUtc(y, m, dd, p.h, p.mi, p.s))}`);
      }
    }
    if (o.organizer) lines.push(`ORGANIZER${o.organizer.name ? `;CN=${esc(o.organizer.name)}` : ""}:mailto:${o.organizer.email}`);
    for (const a of o.attendees ?? []) lines.push(`ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${a}`);
    if (o.method === "CANCEL") lines.push("STATUS:CANCELLED");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** Hodnota data/času z .ics → okamžik; celodenní = pražská půlnoc. Čas bez Z = místní (TZID bereme jako Prahu). */
function parseIcsDate(value: string, params: string): { date: Date; allDay: boolean } | null {
  const v = value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (!h || /VALUE=DATE(?!-)/i.test(params)) return { date: pragueToUtc(+y, +mo, +d), allDay: true };
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0))), allDay: false };
  return { date: pragueToUtc(+y, +mo, +d, +h, +mi, +(s ?? 0)), allDay: false };
}

/**
 * Události z .ics (Google, Outlook, Apple). Opakování: FREQ, INTERVAL, UNTIL; COUNT se převede na UNTIL.
 * Výjimky (EXDATE, RECURRENCE-ID) se nepřenáší – upravený výskyt se přeskočí.
 */
export function parseIcs(text: string): CalEvent[] {
  // rozbalit pokračovací řádky
  const raw = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: CalEvent[] = [];
  let cur: Record<string, { params: string; value: string }> | null = null;
  for (const line of raw) {
    if (/^BEGIN:VEVENT/i.test(line)) cur = {};
    else if (/^END:VEVENT/i.test(line)) {
      if (cur) {
        const ev = toEvent(cur);
        if (ev) out.push(ev);
      }
      cur = null;
    } else if (cur) {
      const i = line.indexOf(":");
      if (i < 0) continue;
      const head = line.slice(0, i);
      const [name, ...params] = head.split(";");
      const key = name.toUpperCase();
      if (!(key in cur)) cur[key] = { params: params.join(";"), value: line.slice(i + 1) };
    }
  }
  return out;
}

function toEvent(p: Record<string, { params: string; value: string }>): CalEvent | null {
  if (p["RECURRENCE-ID"]) return null;
  if (/CANCELLED/i.test(p.STATUS?.value ?? "")) return null;
  const s = p.DTSTART && parseIcsDate(p.DTSTART.value, p.DTSTART.params);
  if (!s) return null;
  const e = p.DTEND && parseIcsDate(p.DTEND.value, p.DTEND.params);
  const ev: CalEvent = {
    uid: p.UID?.value.trim().slice(0, 200) || null,
    title: unesc(p.SUMMARY?.value ?? "").trim().slice(0, 200) || "(bez názvu)",
    start: s.date.toISOString(),
    allDay: s.allDay,
    // celodenní DTEND je výhradní → konec = konec předchozího dne
    end: e ? new Date(e.date.getTime() - (s.allDay ? 1000 : 0)).toISOString() : null,
    location: p.LOCATION ? unesc(p.LOCATION.value).slice(0, 200) : null,
    description: p.DESCRIPTION ? unesc(p.DESCRIPTION.value) : null,
    repeat: "none",
  };
  const rr = p.RRULE?.value;
  if (rr) {
    const r = Object.fromEntries(rr.split(";").map((x) => x.split("=") as [string, string]).map(([k, v]) => [k.toUpperCase(), v]));
    const freq = String(r.FREQ ?? "").toLowerCase();
    if (["daily", "weekly", "monthly", "yearly"].includes(freq)) {
      ev.repeat = freq as Repeat;
      ev.repeatEvery = Math.max(1, Number(r.INTERVAL) || 1);
      if (r.UNTIL) {
        const u = parseIcsDate(r.UNTIL, "");
        if (u) ev.repeatUntil = pragueDay(u.date);
      } else if (r.COUNT) {
        // COUNT → datum posledního výskytu
        const n = Math.max(1, Number(r.COUNT) || 1);
        const occ = occurrences({ ...ev, repeatUntil: null }, new Date(ev.start), new Date("2200-01-01"));
        const last = occ[Math.min(n, occ.length) - 1];
        if (last) ev.repeatUntil = pragueDay(last.start);
      }
    }
  }
  return ev;
}
