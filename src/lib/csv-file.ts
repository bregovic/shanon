/**
 * Skládání CSV souboru pro cizí systémy: oddělovač, uvozovky, konce řádků CRLF a kódování.
 * Starší systémy (AX 2012) čtou jednobajtové Windows-1250, moderní UTF-8 (s BOM, aby Excel
 * poznal diakritiku). Jedno místo pro všechny exporty — formát se nikde nepíše znovu.
 */

/**
 * Znaky Windows-1250 na pozicích 0x80–0xFF; `\u0000` = pozice, kterou kódování nemá.
 * (Pořadí je dané normou, nesahat na něj.)
 */
const CP1250_HIGH =
  "€\u0000‚\u0000„…†‡\u0000‰Š‹ŚŤŽŹ" +
  "\u0000‘’“”•–—\u0000™š›śťžź" +
  " ˇ˘Ł¤Ą¦§¨©Ş«¬­®Ż" +
  "°±˛ł´µ¶·¸ąş»Ľ˝ľż" +
  "ŔÁÂĂÄĹĆÇČÉĘËĚÍÎĎ" +
  "ĐŃŇÓÔŐÖ×ŘŮÚŰÜÝŢß" +
  "ŕáâăäĺćçčéęëěíîď" +
  "đńňóôőö÷řůúűüýţ˙";

const CP1250_MAP = (() => {
  const map = new Map<string, number>();
  for (let i = 0; i < CP1250_HIGH.length; i++) {
    if (CP1250_HIGH[i] !== "\u0000") map.set(CP1250_HIGH[i], 0x80 + i);
  }
  return map;
})();

function toCp1250(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // znak mimo kódování se nahradí otazníkem — lepší než rozsypaný soubor
    out[i] = code < 0x80 ? code : (CP1250_MAP.get(text[i]) ?? 0x3f);
  }
  return out;
}

export interface CsvOptions {
  delimiter?: string;
  charset?: "utf8" | "cp1250";
  header?: string[];
}

/** Buňka v uvozovkách, jen když to obsah vyžaduje (oddělovač, uvozovka, konec řádku). */
const cell = (v: string, d: string) => (v.includes(d) || v.includes('"') || /[\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

export function csvText(rows: string[][], opts: CsvOptions = {}): string {
  const d = opts.delimiter ?? ";";
  const all = opts.header ? [opts.header, ...rows] : rows;
  return all.map((r) => r.map((v) => cell(v ?? "", d)).join(d)).join("\r\n") + (all.length ? "\r\n" : "");
}

export function csvBytes(rows: string[][], opts: CsvOptions = {}): Uint8Array {
  const text = csvText(rows, opts);
  if (opts.charset === "cp1250") return toCp1250(text);
  const utf8 = new TextEncoder().encode(text);
  const out = new Uint8Array(utf8.length + 3);
  out.set([0xef, 0xbb, 0xbf]);
  out.set(utf8, 3);
  return out;
}
