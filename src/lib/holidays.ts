/**
 * Státní svátky a pracovní dny: pravidla svátku (pevné datum, nebo posun od Velikonoční neděle) → data v roce.
 * Bez závislostí, pro server i prohlížeč. Pravidla jsou data (číselník Svátky podle země), ne kód —
 * `DEFAULT_HOLIDAYS` jen předvyplní číselník nové organizace.
 */

export interface HolidayRule {
  name: string;
  country: string;
  /** pevné datum (měsíc 1–12, den) */
  month?: number | null;
  day?: number | null;
  /** posun ve dnech od Velikonoční neděle (Velký pátek −2, Velikonoční pondělí +1) */
  easterOffset?: number | null;
  /** platí od / do roku (včetně); prázdné = vždy */
  fromYear?: number | null;
  toYear?: number | null;
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Velikonoční neděle (gregoriánský kalendář, anonymní algoritmus Meeus/Jones/Butcher) jako YYYY-MM-DD. */
export function easterSunday(y: number): string {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month, day);
}

/** posun data YYYY-MM-DD o dny */
export function addDays(day: string, n: number): string {
  const t = new Date(`${day}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** Datum svátku v roce (null = v tom roce neplatí). */
export function holidayDate(r: HolidayRule, year: number): string | null {
  if ((r.fromYear && year < r.fromYear) || (r.toYear && year > r.toYear)) return null;
  if (r.easterOffset !== null && r.easterOffset !== undefined) return addDays(easterSunday(year), r.easterOffset);
  return r.month && r.day ? iso(year, r.month, r.day) : null;
}

/** Svátky země v roce: datum → název. */
export function holidaysInYear(rules: HolidayRule[], country: string, year: number): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rules) {
    const day = r.country === country ? holidayDate(r, year) : null;
    if (day) out.set(day, out.has(day) ? `${out.get(day)}, ${r.name}` : r.name);
  }
  return out;
}

/** rozdíl dnů b − a (YYYY-MM-DD) */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Nejbližší svátek ke dni (do ±`within` dnů): pravidlo a posun dne od svátku; jinak null. */
export function nearestHoliday(rules: HolidayRule[], day: string, within = 45): { rule: HolidayRule; offset: number } | null {
  const y = Number(day.slice(0, 4));
  let best: { rule: HolidayRule; offset: number } | null = null;
  for (const r of rules)
    for (const yy of [y - 1, y, y + 1]) {
      const d = holidayDate(r, yy);
      if (!d) continue;
      const offset = daysBetween(d, day);
      if (Math.abs(offset) <= within && (!best || Math.abs(offset) < Math.abs(best.offset))) best = { rule: r, offset };
    }
  return best;
}

/** Sobota nebo neděle. */
export const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

/** Pracovní den = není víkend ani svátek (`holidays` = data svátků). */
export const isWorkday = (day: string, holidays: ReadonlySet<string> | ReadonlyMap<string, string>) => !isWeekend(day) && !holidays.has(day);

/** Nejbližší pracovní den ve směru (+1 další, −1 předchozí); den sám, je-li pracovní. */
export function workdayFrom(day: string, dir: 1 | -1, holidays: ReadonlySet<string> | ReadonlyMap<string, string>): string {
  let d = day;
  for (let i = 0; i < 14 && !isWorkday(d, holidays); i++) d = addDays(d, dir);
  return d;
}

/** Výchozí svátky (Česko, zákon č. 245/2000 Sb.; Velký pátek od 2016). */
export const DEFAULT_HOLIDAYS: HolidayRule[] = [
  { country: "CZ", month: 1, day: 1, name: "Den obnovy samostatného českého státu, Nový rok" },
  { country: "CZ", easterOffset: -2, fromYear: 2016, name: "Velký pátek" },
  { country: "CZ", easterOffset: 1, name: "Velikonoční pondělí" },
  { country: "CZ", month: 5, day: 1, name: "Svátek práce" },
  { country: "CZ", month: 5, day: 8, name: "Den vítězství" },
  { country: "CZ", month: 7, day: 5, name: "Den slovanských věrozvěstů Cyrila a Metoděje" },
  { country: "CZ", month: 7, day: 6, name: "Den upálení mistra Jana Husa" },
  { country: "CZ", month: 9, day: 28, name: "Den české státnosti" },
  { country: "CZ", month: 10, day: 28, name: "Den vzniku samostatného československého státu" },
  { country: "CZ", month: 11, day: 17, name: "Den boje za svobodu a demokracii a Mezinárodní den studentstva" },
  { country: "CZ", month: 12, day: 24, name: "Štědrý den" },
  { country: "CZ", month: 12, day: 25, name: "1. svátek vánoční" },
  { country: "CZ", month: 12, day: 26, name: "2. svátek vánoční" },
];
