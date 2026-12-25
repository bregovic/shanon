/**
 * Tabulka ze schránky (Excel, Tabulky Google): buňky oddělené tabulátorem, řádky koncem řádku; buňka s novým
 * řádkem, tabulátorem nebo uvozovkou je v uvozovkách. Prázdné řádky a sloupce na konci se zahodí, prázdný řádek uvnitř zůstane.
 */
/** Vše jde v jedné transakci (limit 20 s) — větší tabulky patří do Importu. */
export const PASTE_MAX_ROWS = 200;

export function parseClipboardTable(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const endRow = () => {
    row.push(cell.trim());
    out.push(row);
    row = [];
    cell = "";
  };
  // uvozovky jen kolem celé buňky; text začínající uvozovkou bez ukončení (") se bere doslova
  const quoted = (i: number) => /^"(?:[^"]|"")*"(?=\t|\r|\n|$)/.test(text.slice(i));
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === "" && quoted(i)) q = true;
    else if (c === "\t") {
      row.push(cell.trim());
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else cell += c;
  }
  if (cell !== "" || row.length) endRow();
  while (out.length && out[out.length - 1].every((x) => !x)) out.pop();
  const width = Math.max(0, ...out.map((r) => r.reduce((n, x, i) => (x ? i + 1 : n), 0)));
  return out.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Sloupce tabulky → sloupce mřížky. První řádek se samými nadpisy mřížky = záhlaví: sloupce podle nadpisů
 * (v libovolném pořadí) a řádek se nevkládá. Jinak po sobě od sloupce, do kterého se vkládá.
 */
export function pasteColumns(table: string[][], labels: string[], from: number): { cols: (number | null)[]; rows: string[][] } {
  const head = table[0] ?? [];
  const keys = labels.map(fold);
  const byLabel = head.map((h) => (h ? keys.indexOf(fold(h)) : null));
  const used = byLabel.filter((x) => x !== null);
  if (used.length && !used.includes(-1) && new Set(used).size === used.length) return { cols: byLabel, rows: table.slice(1) };
  return { cols: head.map((_, i) => from + i), rows: table };
}
