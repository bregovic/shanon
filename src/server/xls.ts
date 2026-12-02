/**
 * Čtení starého formátu Excelu (.xls, BIFF8 v kontejneru OLE2 / CFB) — první list jako tabulka textů.
 * Jen to, co import potřebuje: texty (sdílené i přímé), čísla (NUMBER, RK, MULRK), vzorce s výsledkem, ano/ne;
 * číslo ve formátu data → RRRR-MM-DD. Bez knihoven (ExcelJS umí jen .xlsx).
 */

const SIG = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const END = 0xfffffffe;
const FREE = 0xffffffff;

export const isXls = (buf: Buffer) => buf.length >= 512 && buf.subarray(0, 8).equals(SIG);

/** Proud „Workbook“ z kontejneru CFB. */
function workbookStream(buf: Buffer): Buffer {
  const secSize = 1 << buf.readUInt16LE(30);
  const miniSize = 1 << buf.readUInt16LE(32);
  const dirStart = buf.readUInt32LE(48);
  const miniCutoff = buf.readUInt32LE(56);
  const miniFatStart = buf.readUInt32LE(60);
  let difatNext = buf.readUInt32LE(68);
  // hlavička zabírá celý první sektor (512 B ve verzi 3, 4096 B ve verzi 4)
  const sector = (n: number) => buf.subarray((n + 1) * secSize, (n + 2) * secSize);
  // DIFAT: 109 položek v hlavičce, další v řetězu sektorů
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = buf.readUInt32LE(76 + i * 4);
    if (s !== FREE && s !== END) fatSectors.push(s);
  }
  for (let guard = 0; difatNext !== END && difatNext !== FREE && guard < 10000; guard++) {
    const d = sector(difatNext);
    for (let i = 0; i < secSize / 4 - 1; i++) {
      const s = d.readUInt32LE(i * 4);
      if (s !== FREE && s !== END) fatSectors.push(s);
    }
    difatNext = d.readUInt32LE(secSize - 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) {
    const d = sector(s);
    for (let i = 0; i < secSize / 4; i++) fat.push(d.readUInt32LE(i * 4));
  }
  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    for (let s = start; s !== END && s !== FREE && s < table.length && out.length <= table.length; s = table[s]) out.push(s);
    return out;
  };
  const read = (start: number) => Buffer.concat(chain(start, fat).map(sector));
  const dir = read(dirStart);
  let root: { start: number; size: number } | null = null;
  let wb: { start: number; size: number } | null = null;
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = dir.readUInt16LE(o + 64);
    const name = dir.subarray(o, o + Math.max(0, nameLen - 2)).toString("utf16le");
    const type = dir[o + 66];
    const e = { start: dir.readUInt32LE(o + 116), size: dir.readUInt32LE(o + 120) };
    if (type === 5) root = e;
    else if (type === 2 && (name === "Workbook" || name === "Book")) wb = e;
  }
  if (!wb) throw new Error("xls: Workbook stream not found");
  if (wb.size >= miniCutoff || !root) return read(wb.start).subarray(0, wb.size);
  // malý proud: v mini proudu (řetěz kořene), sektory podle mini FAT
  const miniFat: number[] = [];
  const mf = read(miniFatStart);
  for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(mf.readUInt32LE(i));
  const container = read(root.start);
  return Buffer.concat(chain(wb.start, miniFat).map((n) => container.subarray(n * miniSize, (n + 1) * miniSize))).subarray(0, wb.size);
}

interface Rec {
  type: number;
  data: Buffer;
}

function records(s: Buffer, from = 0): Rec[] {
  const out: Rec[] = [];
  for (let o = from; o + 4 <= s.length; ) {
    const type = s.readUInt16LE(o);
    const len = s.readUInt16LE(o + 2);
    out.push({ type, data: s.subarray(o + 4, o + 4 + len) });
    o += 4 + len;
  }
  return out;
}

/** Sdílené texty (SST + CONTINUE): text může přejít do dalšího záznamu, ten pak začíná novým příznakem komprese. */
function sharedStrings(chunks: Buffer[]): string[] {
  let ci = 0;
  let pos = 8; // celkem + unikátních
  const out: string[] = [];
  const need = () => {
    if (pos >= chunks[ci].length) {
      ci++;
      pos = 0;
    }
  };
  const u8 = () => {
    need();
    return chunks[ci][pos++];
  };
  const u16 = () => u8() | (u8() << 8);
  const u32 = () => (u16() | (u16() << 16)) >>> 0;
  const skip = (n: number) => {
    for (let i = 0; i < n; i++) u8();
  };
  const count = chunks[0].readUInt32LE(4);
  for (let k = 0; k < count && ci < chunks.length; k++) {
    let cch = u16();
    const flags = u8();
    let wide = (flags & 1) !== 0;
    const runs = flags & 8 ? u16() : 0;
    const ext = flags & 4 ? u32() : 0;
    let str = "";
    while (cch > 0) {
      if (pos >= chunks[ci].length) {
        ci++;
        pos = 0;
        if (ci >= chunks.length) break;
        wide = (chunks[ci][pos++] & 1) !== 0; // nový příznak na začátku CONTINUE
      }
      const avail = Math.floor((chunks[ci].length - pos) / (wide ? 2 : 1));
      const take = Math.min(avail, cch);
      const part = chunks[ci].subarray(pos, pos + take * (wide ? 2 : 1));
      str += wide ? part.toString("utf16le") : part.toString("latin1");
      pos += part.length;
      cch -= take;
      if (take === 0 && cch > 0) pos = chunks[ci].length;
    }
    skip(runs * 4 + ext);
    out.push(str);
  }
  return out;
}

/** Text XLUnicodeString (LABEL, STRING, FORMAT): délka 8/16 bitů, příznak, znaky. */
function xlString(d: Buffer, o: number, lenBytes: 1 | 2): string {
  const cch = lenBytes === 2 ? d.readUInt16LE(o) : d[o];
  const wide = (d[o + lenBytes] & 1) !== 0;
  const start = o + lenBytes + 1;
  return wide ? d.subarray(start, start + cch * 2).toString("utf16le") : d.subarray(start, start + cch).toString("latin1");
}

function rkValue(rk: number): number {
  let v: number;
  if (rk & 2) v = rk >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4);
    v = b.readDoubleLE(0);
  }
  return rk & 1 ? v / 100 : v;
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** Sériové číslo data Excelu (systém 1900) → RRRR-MM-DD. */
function serialDate(n: number): string {
  const ms = Math.round((n - 25569) * 86400000);
  return new Date(ms).toISOString().slice(0, 10);
}

/** První list sešitu .xls jako řádky textů (prázdné buňky = ""). */
export function parseXls(buf: Buffer): string[][] {
  const s = workbookStream(buf);
  const globals = records(s);
  const formats = new Map<number, string>();
  const xfFormat: number[] = [];
  let sst: string[] = [];
  let sheetPos: number | null = null;
  for (let i = 0; i < globals.length; i++) {
    const r = globals[i];
    if (r.type === 0x041e) formats.set(r.data.readUInt16LE(0), xlString(r.data, 2, 2));
    else if (r.type === 0x00e0) xfFormat.push(r.data.readUInt16LE(2));
    else if (r.type === 0x0085 && sheetPos === null && r.data[5] === 0) sheetPos = r.data.readUInt32LE(0);
    else if (r.type === 0x00fc) {
      const chunks = [r.data];
      while (globals[i + 1]?.type === 0x003c) chunks.push(globals[++i].data);
      sst = sharedStrings(chunks);
    } else if (r.type === 0x000a) break; // konec globální části
  }
  if (sheetPos === null) return [];
  const isDate = (xf: number) => {
    const f = xfFormat[xf];
    if (f === undefined) return false;
    if (BUILTIN_DATE.has(f)) return true;
    const code = (formats.get(f) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    return /[dy]/i.test(code) || (/m/i.test(code) && !/[#0?]/.test(code));
  };
  const rows: string[][] = [];
  const put = (row: number, col: number, v: string) => {
    while (rows.length <= row) rows.push([]);
    const r = rows[row];
    while (r.length < col) r.push("");
    r[col] = v;
  };
  const num = (row: number, col: number, xf: number, v: number) => put(row, col, isDate(xf) ? serialDate(v) : String(v));
  const sheet = records(s, sheetPos);
  let pendingFormula: [number, number] | null = null;
  for (const r of sheet.slice(1)) {
    const d = r.data;
    if (r.type === 0x000a) break;
    switch (r.type) {
      case 0x00fd: // LABELSST
        put(d.readUInt16LE(0), d.readUInt16LE(2), sst[d.readUInt32LE(6)] ?? "");
        break;
      case 0x0204: // LABEL
        put(d.readUInt16LE(0), d.readUInt16LE(2), xlString(d, 6, 2));
        break;
      case 0x0203: // NUMBER
        num(d.readUInt16LE(0), d.readUInt16LE(2), d.readUInt16LE(4), d.readDoubleLE(6));
        break;
      case 0x027e: // RK
        num(d.readUInt16LE(0), d.readUInt16LE(2), d.readUInt16LE(4), rkValue(d.readInt32LE(6)));
        break;
      case 0x00bd: {
        // MULRK: řada RK v jednom řádku
        const row = d.readUInt16LE(0);
        const first = d.readUInt16LE(2);
        const n = (d.length - 6) / 6;
        for (let k = 0; k < n; k++) num(row, first + k, d.readUInt16LE(4 + k * 6), rkValue(d.readInt32LE(6 + k * 6)));
        break;
      }
      case 0x0205: // BOOLERR
        if (d[7] === 0) put(d.readUInt16LE(0), d.readUInt16LE(2), d[6] ? "1" : "0");
        break;
      case 0x0006: {
        // FORMULA: výsledek číslo, nebo text v následujícím záznamu STRING
        const row = d.readUInt16LE(0);
        const col = d.readUInt16LE(2);
        if (d.readUInt16LE(12) !== 0xffff) num(row, col, d.readUInt16LE(4), d.readDoubleLE(6));
        else if (d[6] === 0) pendingFormula = [row, col];
        else if (d[6] === 1) put(row, col, d[8] ? "1" : "0");
        break;
      }
      case 0x0207: // STRING (výsledek vzorce)
        if (pendingFormula) put(pendingFormula[0], pendingFormula[1], xlString(d, 0, 2));
        pendingFormula = null;
        break;
    }
  }
  return rows.map((r) => r.map((c) => c ?? ""));
}
