/**
 * Kalendář: opakování událostí a formát iCalendar (.ics, RFC 5545) – export, pozvánky e-mailem a import.
 * Čisté funkce bez databáze. Časy se ukládají jako okamžik (UTC); celodenní událost = pražský den.
 */

export type Repeat = "none" | "daily" | "weekly" | "monthly" | "yearly";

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
  sequence?: number | null;
}

export interface Occurrence {
  start: Date;
  end: Date;
}

const TZ = "Europe/Prague";
const MAX_OCCURRENCES = 1000;

/** Pražské datum a čas okamžiku. */
export function pragueParts(d: Date): { y: number; m: number; d: number; h: number; mi: number; s: number } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Pražský místní čas → okamžik (letní / zimní čas podle data). */
export function pragueToUtc(y: number, m: number, d: number, h = 0, mi = 0, s = 0): Date {
  const guess = Date.UTC(y, m - 1, d, h, mi, s);
  // posun Prahy v daném okamžiku; dvakrát kvůli přechodu času
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = pragueParts(new Date(t));
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
    t = guess - (asUtc - t);
  }
  return new Date(t);
}

/** pražský den okamžiku jako YYYY-MM-DD */
export function pragueDay(d: Date): string {
  const p = pragueParts(d);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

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
export function occurrences(e: CalEvent, from: Date, to: Date): Occurrence[] {
  const start = new Date(e.start);
  if (Number.isNaN(start.getTime())) return [];
  const dur = endOf(e, start).getTime() - start.getTime();
  const repeat = (e.repeat ?? "none") as Repeat;
  const overlaps = (s: Date) => s.getTime() < to.getTime() && s.getTime() + dur > from.getTime();
  if (repeat === "none") return overlaps(start) ? [{ start, end: new Date(start.getTime() + dur) }] : [];
  const every = Math.max(1, Math.floor(Number(e.repeatEvery) || 1));
  const p = pragueParts(start);
  const until = e.repeatUntil ? pragueToUtc(...(e.repeatUntil.split("-").map(Number) as [number, number, number]), 23, 59, 59) : null;
  const out: Occurrence[] = [];
  for (let i = 0, n = 0; n < MAX_OCCURRENCES * 4 && out.length < MAX_OCCURRENCES; i += every, n++) {
    const day = shift(p, repeat, i);
    if (!day) continue;
    const s = pragueToUtc(day.y, day.m, day.d, p.h, p.mi, p.s);
    if (until && s.getTime() > until.getTime()) break;
    if (s.getTime() >= to.getTime()) break;
    if (overlaps(s)) out.push({ start: s, end: new Date(s.getTime() + dur) });
  }
  return out;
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
    if (repeat !== "none") {
      const parts = [`FREQ=${repeat.toUpperCase()}`];
      if ((Number(e.repeatEvery) || 1) > 1) parts.push(`INTERVAL=${Math.floor(Number(e.repeatEvery))}`);
      if (e.repeatUntil) parts.push(`UNTIL=${utcStamp(pragueToUtc(...(e.repeatUntil.split("-").map(Number) as [number, number, number]), 23, 59, 59))}`);
      lines.push(`RRULE:${parts.join(";")}`);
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
