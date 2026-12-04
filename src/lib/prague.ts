/** Pražský čas: okamžik ↔ místní datum a čas (letní / zimní čas podle data). Bez závislostí, pro server i prohlížeč. */

export const TZ = "Europe/Prague";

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

/**
 * Datum a čas z textu (import, zadání) → okamžik. „15. 1. 2027 9:00“, „2027-01-15 09:00“, „2027-01-15T09:00“
 * = pražský čas; s „Z“ nebo posunem (+01:00) jak je; samotné datum = pražská půlnoc. Nerozpoznané = null.
 */
export function parsePragueDateTime(text: string): Date | null {
  const v = text.trim();
  const cz = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(v);
  if (cz) return pragueToUtc(+cz[3], +cz[2], +cz[1], +(cz[4] ?? 0), +(cz[5] ?? 0), +(cz[6] ?? 0));
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(v);
  if (!iso) return null;
  if (iso[7]) {
    const d = new Date(v.replace(" ", "T"));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return pragueToUtc(+iso[1], +iso[2], +iso[3], +(iso[4] ?? 0), +(iso[5] ?? 0), +(iso[6] ?? 0));
}
