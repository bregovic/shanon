/**
 * Zadávání data jako v AX: „d“ (nebo „t“, „dnes“) = dnes, „d+3“ / „d-1“ / „+3“ = posun
 * o dny, „15“ = 15. aktuálního měsíce, „1511“ = 15. 11. letos, „151126“ / „15112026“,
 * „15.11.“, „15.11.26“, „15/11/2026“, ISO „2026-11-15“. Vrací ISO datum, null pro
 * prázdné, undefined pro neplatné.
 */
import { pragueParts, pragueToUtc } from "./prague";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function make(y: number, m: number, d: number): string | undefined {
  if (y < 100) y += 2000;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? iso(dt) : undefined;
}

export function parseDateInput(text: string, today = new Date()): string | null | undefined {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  const rel = /^(?:d|t|dnes|today)?\s*([+-])\s*(\d{1,4})$/.exec(s);
  if (["d", "t", "dnes", "today"].includes(s)) return iso(today);
  if (rel) {
    const d = new Date(today);
    d.setDate(d.getDate() + (rel[1] === "-" ? -1 : 1) * Number(rel[2]));
    return iso(d);
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return make(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[./-](\d{1,2})[./-]?(\d{2}|\d{4})?$/.exec(s.replace(/\s+/g, ""));
  if (m) return make(m[3] ? +m[3] : today.getFullYear(), +m[2], +m[1]);
  if (/^\d+$/.test(s)) {
    const y = today.getFullYear();
    const mo = today.getMonth() + 1;
    if (s.length <= 2) return make(y, mo, +s);
    if (s.length === 4) return make(y, +s.slice(2, 4), +s.slice(0, 2));
    if (s.length === 6) return make(+s.slice(4, 6), +s.slice(2, 4), +s.slice(0, 2));
    if (s.length === 8) return make(+s.slice(4, 8), +s.slice(2, 4), +s.slice(0, 2));
  }
  return undefined;
}

/** ISO → zobrazení podle jazyka (cs 15.11.2026, en 15/11/2026). */
export function formatDateInput(v: unknown, lang: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
  if (!m) return "";
  return lang === "en" ? `${m[3]}/${m[2]}/${m[1]}` : `${+m[3]}.${+m[2]}.${m[1]}`;
}

/** „9“, „930“, „0930“, „9:30“, „9.30“ → [hodina, minuta]; jinak undefined. */
function parseTime(s: string): [number, number] | undefined {
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(s);
  if (!m) return undefined;
  const [h, mi] = [+m[1], +(m[2] ?? 0)];
  return h < 24 && mi < 60 ? [h, mi] : undefined;
}

/**
 * Datum a čas (pražský čas): datum se zkratkami jako `parseDateInput`, čas za mezerou („d+1 9“, „1512 18:30“,
 * „15.12.2026 9:00“); samotný čas („14:00“) změní jen čas. Bez času zůstane dosavadní čas (`current`), jinak 0:00.
 * Vrací ISO okamžik, null pro prázdné, undefined pro neplatné.
 */
export function parseDateTimeInput(text: string, current?: string | null, today = new Date()): string | null | undefined {
  const s = text.trim();
  if (!s) return null;
  const cur = current ? pragueParts(new Date(current)) : null;
  const tokens = s.split(/\s+/);
  const timeOnly = tokens.length === 1 && s.includes(":") ? parseTime(s) : undefined;
  // čas za mezerou: „9“, „930“, „9:30“, „9.30“ — ne rok ani měsíc za datem s tečkou („15. 11. 2026“, „15. 11“)
  const last = tokens[tokens.length - 1];
  const timeLike = tokens.length > 1 && (/^\d{1,2}[:.]\d{2}$/.test(last) || (/^\d{1,4}$/.test(last) && !tokens[tokens.length - 2].endsWith(".")));
  let time = timeOnly ?? (timeLike ? parseTime(last) : undefined);
  let day = timeOnly ? (cur ? `${cur.y}-${cur.m}-${cur.d}` : parseDateInput("d", today)) : parseDateInput((time ? tokens.slice(0, -1) : tokens).join(" "), today);
  // „d + 1“: poslední číslo nebylo čas
  if (!day && time && !timeOnly) [time, day] = [undefined, parseDateInput(s, today)];
  if (!day) return undefined;
  const [y, m, d] = day.split("-").map(Number);
  const [h, mi] = time ?? (cur ? [cur.h, cur.mi] : [0, 0]);
  return pragueToUtc(y, m, d, h, mi).toISOString();
}

/** ISO okamžik → pražské datum a čas podle jazyka (cs 15.11.2026 9:30, en 15/11/2026 09:30). */
export function formatDateTimeInput(v: unknown, lang: string): string {
  if (!v) return "";
  const t = new Date(String(v));
  if (Number.isNaN(t.getTime())) return "";
  const p = pragueParts(t);
  const mm = String(p.mi).padStart(2, "0");
  return lang === "en" ? `${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}/${p.y} ${String(p.h).padStart(2, "0")}:${mm}` : `${p.d}.${p.m}.${p.y} ${p.h}:${mm}`;
}
