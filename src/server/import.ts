/**
 * Obecný import do libovolného číselníku (CSV, XML, Excel).
 *
 * - Sloupce se spárují s poli objektu podle názvu pole, popisku (cs i en)
 *   nebo aliasů (`FieldDef.aliases`) — bez ohledu na diakritiku a velikost.
 * - Odkazy se dohledají podle kódu cílového záznamu (titleField) nebo názvu,
 *   výčty podle hodnoty i popisku, čísla v českém zápisu (1 234,50 Kč).
 * - Existující záznam (podle unikátního klíče, např. čísla položky; u dokladů
 *   bez něj podle čísla z číselné řady) se aktualizuje; prázdná buňka hodnotu nemění.
 *   Zamčený doklad (zaúčtovaná faktura) jde změnit jen v polích editableWhenLocked.
 * - Vše v jedné transakci přes datovou službu (oprávnění, validace, události).
 *   Při jediné chybě se neuloží nic a vrátí se seznam chyb po řádcích;
 *   „Zkontrolovat“ projde vše stejně a na konci transakci vrátí.
 */
import "server-only";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { XMLParser } from "fast-xml-parser";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type RecordData } from "@/core/module";
import { isSingleton, type FieldDef, type ObjectDef } from "@/core/object";
import { coerce } from "@/core/validate";
import { fillLabel, resolveLabel, type Lang } from "@/core/labels";
import { labelTable, registry } from "@/registry";
import { can } from "@/core/security";
import { extFields, forgetReads, getObject, handlersFor, inTenant, type Ctx, type Session } from "./data";
import { imageMime, safeFileName } from "./docuref";
import { defaultStorage, isLinkStorageId, linkConfig, storageFor } from "./storage";
import { isXls, parseXls } from "./xls";
import { unzipFiles, zipFiles } from "./zip";
import { parsePragueDateTime, pragueParts } from "@/lib/prague";

export const IMPORT_MAX_ROWS = 5000;

export interface ImportTable {
  headers: string[];
  rows: string[][];
}

export interface ImportColumn {
  header: string;
  field: string | null;
  label: string | null;
  /** mapped = importuje se, computed = pole počítá systém, ignored = neznámý sloupec */
  status: "mapped" | "computed" | "ignored";
  /** sloupec svázaného záznamu (`ObjectDef.importLines[child]`), `field` = pole svázaného objektu */
  child?: number;
}

/** Sloupec svázaného záznamu v importu / exportu: „Adresa: Ulice“. */
export interface LineColumn {
  idx: number;
  object: string;
  name: string;
  field: FieldDef;
  header: string;
}

/**
 * Sloupce svázaných záznamů (`ObjectDef.importLines`), které uživatel smí (`write` = import, `read` = export):
 * zapnutý modul a právo na objekt, bez skrytých polí (modul pole vypnutý).
 */
export function importLineColumns(ctx: Ctx, def: ObjectDef, lang: Lang, mode: "read" | "write"): LineColumn[] {
  const out: LineColumn[] = [];
  (def.importLines ?? []).forEach((spec, idx) => {
    const cdef = registry.objects.get(spec.object);
    if (!cdef || !ctx.modules.has(spec.object.split(".")[0]) || !can(ctx.perms, spec.object, mode)) return;
    const objLabel = resolveLabel(labelTable, cdef.label, lang);
    for (const name of spec.fields) {
      const f = cdef.fields[name];
      if (!f || f.secret || (f.module && !ctx.modules.has(f.module))) continue;
      out.push({ idx, object: spec.object, name, field: f, header: `${objLabel}: ${fieldLabel(f, lang)}` });
    }
  });
  return out;
}

/** Svázané záznamy k nadřazeným (jedním dotazem na objekt): id nadřazeného → po `importLines` seznam záznamů. */
export async function loadImportLines(s: Session, def: ObjectDef, cols: LineColumn[], parents: RecordData[]): Promise<Map<string, RecordData[][]>> {
  const out = new Map<string, RecordData[][]>();
  const specs = def.importLines ?? [];
  for (const p of parents) out.set(String(p.id), specs.map(() => []));
  const ids = parents.map((p) => String(p.id));
  for (const idx of [...new Set(cols.map((c) => c.idx))]) {
    const spec = specs[idx];
    const cdef = getObject(spec.object);
    for (let i = 0; i < ids.length; i += 1000) {
      const rows = await s.sys().find(spec.object, { [spec.field]: { in: ids.slice(i, i + 1000) } }, 100_000);
      await s.attachRefTitles(cdef, rows);
      for (const r of rows) out.get(String(r[spec.field]))?.[idx].push(r);
    }
  }
  return out;
}

/** Záznam s víc svázanými = víc řádků (hodnoty záznamu se opakují, svázané po jednom do řádku). */
export function expandImportLines(parents: RecordData[], lines: Map<string, RecordData[][]>): { parent: RecordData; lines: (RecordData | null)[] }[] {
  const out: { parent: RecordData; lines: (RecordData | null)[] }[] = [];
  for (const p of parents) {
    const l = lines.get(String(p.id)) ?? [];
    const n = Math.max(1, ...l.map((x) => x.length));
    for (let i = 0; i < n; i++) out.push({ parent: p, lines: l.map((x) => x[i] ?? null) });
  }
  return out;
}

export interface ImportReport {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  columns: ImportColumn[];
  /** povinná pole, pro která v souboru chybí sloupec */
  missing: string[];
  errors: { row: number; column: string | null; message: string }[];
  /** neblokující: záznam se uloží (např. bez obrázku, který nebyl mezi soubory) */
  warnings: { row: number; column: string | null; message: string }[];
  applied: boolean;
  /** import zpracovala dávka jiného objektu (`ObjectDef.importVia`): otevřít ji ke kontrole */
  open?: string;
  /** zpráva dávky (souhrn načtení) */
  message?: string;
  /** mapování vybrané podle hlavičky souboru */
  mapName?: string;
  /** víc souborů najednou: výsledek po souborech */
  files?: { name: string; created: number; updated: number; errors: number; map?: string }[];
}

// ---------------------------------------------------------------------------
// Čtení souboru
// ---------------------------------------------------------------------------

/** UTF-8 (i s BOM), jinak Windows-1250 — tak ukládá CSV český Excel. */
export function decodeText(buf: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^\uFEFF/, "");
  } catch {
    return new TextDecoder("windows-1250").decode(buf);
  }
}

export function parseCsv(text: string): ImportTable {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const delim = [";", "\t", ","].reduce((best, d) => (count(d) > count(best) ? d : best), ";");
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    out.push(row);
  }
  const [headers = [], ...rows] = out;
  return { headers: headers.map((h) => h.trim()), rows };
}

/**
 * XML: záznamy = první opakující se prvek (<polozky><polozka>…</polozka>…),
 * hodnoty z podřízených prvků i atributů.
 */
export function parseXml(text: string): ImportTable {
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", parseTagValue: false, trimValues: true }).parse(text);
  const isRec = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
  const flat = (o: RecordData) => Object.entries(o).filter(([k, v]) => k !== "#text" && (typeof v !== "object" || v === null));
  const find = (node: unknown): RecordData[] | null => {
    if (Array.isArray(node) && node.some(isRec)) return node.filter(isRec) as RecordData[];
    if (isRec(node)) {
      for (const v of Object.values(node as RecordData)) {
        const r = find(v);
        if (r) return r;
      }
      // jediný záznam (bez opakování)
      const vals = Object.values(node as RecordData);
      if (vals.length && vals.every((v) => typeof v !== "object" || v === null) && Object.keys(node as RecordData).some((k) => k !== "?xml")) return [node as RecordData];
    }
    return null;
  };
  const top = Object.fromEntries(Object.entries(doc as RecordData).filter(([k]) => k !== "?xml"));
  const recs = find(top) ?? [];
  const headers: string[] = [];
  for (const r of recs) for (const [k] of flat(r)) if (!headers.includes(k)) headers.push(k);
  const rows = recs.map((r) => headers.map((h) => (r[h] === undefined || r[h] === null ? "" : String(r[h]))));
  return { headers, rows };
}

/** Jmenné prostory, jejichž prvky ExcelJS čte bez předpony (core.xml naopak čte s cp: / dc: — ten se nemění). */
const UNPREFIXED_NS = [
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties",
  "http://schemas.openxmlformats.org/package/2006/relationships",
  "http://schemas.openxmlformats.org/package/2006/content-types",
];

/**
 * XML sešitu s předponou jmenného prostoru (`<x:workbook>`, `<ap:Properties>` — exporty z OpenXML SDK, např. IGS)
 * ExcelJS nepřečte: předponu u kořenového prvku těchto jmenných prostorů odstranit a sešit přebalit.
 */
export function unprefixXlsx(buf: Buffer): Buffer {
  const files = unzipFiles(buf, 2000).map((f) => {
    if (!/\.(xml|rels)$/i.test(f.name)) return f;
    const text = f.data.toString("utf8").replace(/^\uFEFF/, "");
    const root = /<([A-Za-z_][\w.-]*):[A-Za-z_][\w.-]*[\s>/]/.exec(text.replace(/<\?[^>]*\?>/g, ""));
    const p = root?.[1];
    const ns = p ? new RegExp(`xmlns:${p}="([^"]*)"`).exec(text)?.[1] : undefined;
    if (!p || !ns || !UNPREFIXED_NS.includes(ns)) return { name: f.name, data: Buffer.from(text, "utf8") };
    let out = text.replace(new RegExp(`<(/?)${p}:`, "g"), "<$1");
    out = /\sxmlns="/.test(out) ? out.replace(new RegExp(`\\sxmlns:${p}="[^"]*"`), "") : out.replace(`xmlns:${p}=`, "xmlns=");
    return { name: f.name, data: Buffer.from(out, "utf8") };
  });
  return zipFiles(files, { paths: true });
}

export async function parseXlsx(buf: Buffer): Promise<ImportTable> {
  let wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    // nestandardní zápis XML (předpony) — znovu po úpravě, jinak srozumitelná chyba místo pádu stránky
    wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(unprefixXlsx(buf) as unknown as ArrayBuffer);
    } catch {
      throw new UserError("@SYS:ImportUnreadable");
    }
  }
  const ws = wb.worksheets[0];
  const out: string[][] = [];
  ws?.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let i = 1; i <= ws.columnCount; i++) {
      const v = row.getCell(i).value;
      cells.push(
        v === null || v === undefined
          ? ""
          : v instanceof Date
            ? // Excel drží místní čas buňky jako UTC: bez času jen datum, s časem „RRRR-MM-DD HH:MM“ (pražský čas)
              v.toISOString().slice(11, 16) === "00:00"
              ? v.toISOString().slice(0, 10)
              : `${v.toISOString().slice(0, 10)} ${v.toISOString().slice(11, 16)}`
            : typeof v === "object" && "result" in v
              ? String(v.result ?? "")
              : typeof v === "object" && "text" in v
                ? String(v.text)
                : String(v),
      );
    }
    out.push(cells);
  });
  return withHeaderRow(out);
}

/**
 * Tabulka z listu Excelu: řádky s nadpisem nad tabulkou („Výkaz práce“, datum) přeskočit — záhlaví je první řádek,
 * který má aspoň dvě různé hodnoty a aspoň 60 % hodnot nejširšího řádku (z prvních 20).
 */
export function withHeaderRow(all: string[][]): ImportTable {
  // různé hodnoty — sloučená buňka nadpisu („Výkaz práce“ přes tři sloupce) vrací stejný text v každém sloupci
  const filled = (r: string[]) => new Set(r.map((c) => String(c ?? "").trim()).filter(Boolean)).size;
  const widest = Math.max(0, ...all.slice(0, 20).map(filled));
  const at = all.findIndex((r) => filled(r) >= Math.min(2, widest) && filled(r) >= Math.ceil(widest * 0.6));
  const start = at < 0 ? 0 : at;
  const [headers = [], ...rows] = all.slice(start);
  const width = Math.max(headers.length, ...rows.map((r) => r.length));
  return { headers: headers.map((h) => String(h ?? "").trim()), rows: rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? "")) };
}

export async function readTable(name: string, buf: Buffer): Promise<ImportTable> {
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b) return parseXlsx(buf); // ZIP = .xlsx
  if (isXls(buf)) {
    // starý Excel (.xls): první list, záhlaví = první řádek tabulky (nadpis nad ní se přeskočí)
    return withHeaderRow(parseXls(buf).filter((r) => r.some((c) => c.trim() !== "")));
  }
  const text = decodeText(buf);
  return /^\s*</.test(text) || /\.xml$/i.test(name) ? parseXml(text) : parseCsv(text);
}

// ---------------------------------------------------------------------------
// Párování sloupců a převod hodnot
// ---------------------------------------------------------------------------

export const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const fieldLabel = (f: FieldDef, lang: Lang) => resolveLabel(labelTable, f.label ?? f.edt.label, lang);

/**
 * Sloupec „Přílohy (odkaz)“: soubory jiného systému jen odkazem (nic se nekopíruje), u každého objektu s přílohami.
 * Hodnota = řádky `<úložiště>:<klíč> | <název souboru>` (úložiště jen ke čtení, `SHANON_LINK_<ÚLOŽIŠTĚ>_*` v prostředí);
 * další odkaz i na navazujícím řádku souboru (řádky dokladu). Opakovaný import stejný odkaz nezdvojí.
 */
export const LINK_FIELD = "@links";
const LINK_HEADERS = new Set(["prilohyodkaz", "prilohaodkaz", "prilohyodkazy", "attachmentlinks", "attachmentlink"]);
const LINK_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  gif: "image/gif",
  eml: "message/rfc822",
  txt: "text/plain",
  xml: "application/xml",
  isdoc: "application/xml",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export interface ImportLink {
  storage: string;
  key: string;
  name: string;
  mime: string;
}

/** Hodnota sloupce odkazů → odkazy; chybný řádek = text chyby. */
export function parseLinks(raw: string): { links: ImportLink[]; error: string | null } {
  const links: ImportLink[] = [];
  for (const line of raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^([a-z][a-z0-9]{1,9}):([^|]+?)\s*(?:\|\s*(.+))?$/.exec(line);
    if (!m || !isLinkStorageId(m[1])) return { links, error: line };
    const key = m[2].trim();
    const name = safeFileName((m[3] ?? key.split("/").pop() ?? key).trim());
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    links.push({ storage: m[1], key, name, mime: LINK_MIME[ext] ?? "application/octet-stream" });
  }
  return { links, error: null };
}

/** Odkazy k záznamu — jen ty, které ještě nemá (podle úložiště a klíče). */
async function storeLinks(s: Session, objectId: string, recordId: string, links: ImportLink[]) {
  if (!links.length) return;
  const tenantId = s.ctx.tenantId;
  const have = await s.tx.sysDocuRef.findMany({ where: { tenantId, objectId, recordId, kind: "file", storageKey: { in: links.map((l) => l.key) } }, select: { storage: true, storageKey: true } });
  const seen = new Set(have.map((h) => `${h.storage}:${h.storageKey}`));
  const fresh = links.filter((l) => !seen.has(`${l.storage}:${l.key}`) && seen.add(`${l.storage}:${l.key}`));
  if (!fresh.length) return;
  await s.tx.sysDocuRef.createMany({
    data: fresh.map((l) => ({ tenantId, objectId, recordId, kind: "file", name: l.name, mime: l.mime, size: null, storage: l.storage, storageKey: l.key, createdBy: s.ctx.userId })),
  });
  await s.audit(objectId, recordId, "docuref", null, Object.fromEntries(fresh.map((l) => [`link:${l.storage}:${l.key}`, l.name])));
}

/** Aktivní dimenze tenanta (`Ctx.dims`) — nadpis sloupce dimenze je její název, ne „Finanční dimenze“. */
export type DimCols = { slot: number; name: string; code?: string }[];

/**
 * Nadpis sloupce šablony. Všech šest polí dim1…dim6 má stejný popisek „Finanční dimenze“, takže
 * samotný popisek by dal šest stejných nadpisů a import by kromě prvního takový sloupec zahodil
 * (nejednoznačný). U pole dimenze proto název dimenze v tenantovi (Středisko, Zakázka…), a nezná-li
 * volající dimenze nebo firma žádné nemá, název pole (`dim1`) — ten párovač sloupců bere vždy.
 */
export function columnHeader(name: string, f: FieldDef, lang: Lang, dims?: DimCols): string {
  if (!f.dimSlot) return fieldLabel(f, lang);
  return dims?.find((x) => x.slot === f.dimSlot)?.name ?? name;
}

/** Sloupec → pole. Přednost má název pole, pak popisky, pak aliasy. */
export function mapColumns(def: ObjectDef, headers: string[], lang: Lang, lines: LineColumn[] = [], dims?: DimCols): ImportColumn[] {
  const keys = new Map<string, string>();
  const add = (k: string, field: string) => {
    const n = norm(k);
    if (n && !keys.has(n)) keys.set(n, field);
  };
  const fields = Object.entries(def.fields);
  for (const [n] of fields) add(n, n);
  for (const [n, f] of fields) for (const l of ["cs", "en"] as Lang[]) add(fieldLabel(f, l), n);
  for (const [n, f] of fields) for (const a of f.aliases ?? []) add(a, n);
  // dimenze podle názvu i kódu v tenantovi („Středisko“, „STR“) — popisek mají všechny stejný
  for (const [n, f] of fields) {
    const d = f.dimSlot ? dims?.find((x) => x.slot === f.dimSlot) : undefined;
    if (d) {
      add(d.name, n);
      if (d.code) add(d.code, n);
    }
  }
  // svázané záznamy: „Adresa: Ulice“ (cs i en popisek, i název pole „Adresa: street“)
  const lineKeys = new Map<string, LineColumn>();
  for (const c of lines) {
    const cdef = getObject(c.object);
    for (const l of ["cs", "en"] as Lang[]) {
      const o = resolveLabel(labelTable, cdef.label, l);
      for (const k of [`${o}: ${fieldLabel(c.field, l)}`, `${o}: ${c.name}`]) if (!lineKeys.has(norm(k))) lineKeys.set(norm(k), c);
    }
  }
  const used = new Set<string>();
  return headers.map((header) => {
    if (LINK_HEADERS.has(norm(header)) && !keys.has(norm(header))) {
      if (used.has(LINK_FIELD)) return { header, field: null, label: null, status: "ignored" as const };
      used.add(LINK_FIELD);
      return { header, field: LINK_FIELD, label: header, status: "mapped" as const };
    }
    const lc = lineKeys.get(norm(header));
    if (lc && !keys.has(norm(header))) {
      const k = `${lc.idx}:${lc.name}`;
      if (used.has(k)) return { header, field: null, label: null, status: "ignored" as const };
      used.add(k);
      return { header, field: lc.name, label: lc.header, status: "mapped" as const, child: lc.idx };
    }
    const field = keys.get(norm(header)) ?? null;
    if (!field || used.has(field)) return { header, field: null, label: null, status: "ignored" as const };
    used.add(field);
    const f = def.fields[field];
    // obrázek je jen pro čtení ve formuláři, ale import ho nastaví ze souboru; číslo dokladu z řady = klíč pro aktualizaci
    const key = def.numberSeq?.field === field;
    return { header, field, label: fieldLabel(f, lang), status: f.readOnly && !f.image && !key ? ("computed" as const) : ("mapped" as const) };
  });
}

const BOOL_TRUE = new Set(["ano", "a", "yes", "y", "true", "1", "x", "pravda"]);
const BOOL_FALSE = new Set(["ne", "n", "no", "false", "0", "nepravda"]);

/** Hodnota z buňky → tvar, který přijme datová služba. Vrací [hodnota, chyba]. */
export function cellValue(f: FieldDef, raw: string, lang: Lang): [unknown, string | null] {
  const v = raw.trim();
  switch (f.edt.kind) {
    case "decimal":
    case "int": {
      let s = v.replace(/[\s ]/g, "").replace(/(kč|czk|eur|€|%)$/i, "");
      if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
      return [s.replace(",", "."), null];
    }
    case "date": {
      // i s časem (02.11.2026 20:22, 2026-11-02T08:00) — u data se čas zahodí
      const m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(v);
      const iso = /^(\d{4}-\d{2}-\d{2})[T ]\d{1,2}:\d{2}/.exec(v);
      return [m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : iso ? iso[1] : v, null];
    }
    case "datetime": {
      // datum a čas v pražském čase (15. 1. 2027 9:00, 2027-01-15 09:00); samotné datum = půlnoc
      const d = parsePragueDateTime(v);
      return d ? [d.toISOString(), null] : [v, "@SYS:InvalidDate"];
    }
    case "bool": {
      if (v === "✓" || v === "✔") return [true, null]; // zaškrtnuté v exportu do Excelu
      const n = norm(v);
      if (BOOL_TRUE.has(n)) return [true, null];
      if (BOOL_FALSE.has(n)) return [false, null];
      return [v, "@SYS:InvalidValue"];
    }
    case "enum": {
      const e = registry.enums.get(f.edt.enumId!)!;
      // kód hodnoty, popisek (cs / en) i jeho část: „Zboží / výrobek“ přijme „ZBOZI“, „Zboží“ i „výrobek“
      const n = norm(v);
      const names = (x: (typeof e.values)[number]) =>
        (["cs", "en"] as Lang[]).flatMap((l) => {
          const label = resolveLabel(labelTable, x.label, l);
          return [label, ...label.split(/[/,]/)];
        });
      const hit = e.values.find((x) => norm(x.value) === n || names(x).some((t) => norm(t) === n));
      return hit ? [hit.value, null] : [v, "@SYS:InvalidValue"];
    }
    default:
      void lang;
      return [v, null];
  }
}

// ---------------------------------------------------------------------------
// Běh importu
// ---------------------------------------------------------------------------

/**
 * Odkazy zadané textem (kód, název, „kód · název“) → id záznamu. Číselník se načte jednou na objekt a transakci.
 * Společné pro import ze souboru a vkládání řádků ze schránky (`paste-lines.ts`).
 */
export function refResolver(s: Session) {
  // odkazy: kód / název cílového záznamu → id (načte se jednou na objekt)
  const lookups = new Map<string, Map<string, string | null>>();
  // všechny záznamy se stejným klíčem (nejednoznačný kód → výběr podle lookupFilter řádku)
  const candidates = new Map<string, Map<string, RecordData[]>>();
  const lookup = async (target: string) => {
    if (lookups.has(target)) return lookups.get(target)!;
    const tdef = getObject(target);
    const m = new Map<string, string | null>();
    const all = new Map<string, RecordData[]>();
    candidates.set(target, all);
    let current: RecordData | null = null;
    const put = (k: unknown, id: string) => {
      const n = norm(String(k ?? ""));
      if (!n) return;
      m.set(n, m.has(n) && m.get(n) !== id ? null : id); // null = nejednoznačné
      if (current && !(all.get(n) ?? []).includes(current)) all.set(n, [...(all.get(n) ?? []), current]);
    };
    const rows = await s.sys().find(target, {}, 20000);
    // záznam bez vlastního názvu (dodavatel, odběratel) i podle názvu odkazu (subjektu)
    const refField = tdef.list.find((f) => tdef.fields[f]?.edt.kind === "ref");
    if (refField && !("name" in tdef.fields)) await s.attachRefTitles(tdef, rows);
    for (const r of rows) {
      current = r;
      put(r[tdef.titleField], String(r.id));
      if ("name" in tdef.fields && tdef.titleField !== "name") put(r.name, String(r.id));
      else if (refField) put((r._titles as Record<string, string> | undefined)?.[refField], String(r.id));
    }
    lookups.set(target, m);
    return m;
  };
  /**
   * Odkaz, který v mapě není: záznam mohl vzniknout až během tohoto importu (subjekt
   * účastníka ze řádku výš zakládá obsluha). Dohledá se jedním dotazem podle názvu
   * a doplní do mapy; jednoznačná shoda, jinak nic (hádat se nesmí).
   */
  const lookupLate = async (target: string, raw: string) => {
    const tdef = getObject(target);
    const m = lookups.get(target)!;
    for (const field of [tdef.titleField, ...("name" in tdef.fields && tdef.titleField !== "name" ? ["name"] : [])]) {
      const hits = await s.sys().find(target, { [field]: raw }, 2);
      if (hits.length === 1) {
        const id = String(hits[0].id);
        m.set(norm(raw), id);
        return id;
      }
      if (hits.length > 1) return undefined;
    }
    return undefined;
  };
  /** id záznamu; null = nejednoznačné (víc záznamů se stejným kódem), undefined = nenalezeno */
  const resolve = async (f: FieldDef, raw: string, values: RecordData): Promise<string | null | undefined> => {
    const target = f.edt.refObject!;
    const map = await lookup(target);
    // export dává „kód · název“ — stačí kód
    const code = raw.includes(" · ") ? raw.split(" · ")[0].trim() : raw;
    // účet zadaný syntetikou (604) = 604000
    const keyOf = [norm(raw), norm(code), target === "gl.account" && /^\d{3}$/.test(code) ? `${code}000` : ""].find((k) => k && map.has(k));
    let id = keyOf ? map.get(keyOf) : undefined;
    if (id === null && f.lookupFilter) {
      // stejný kód u víc záznamů: ten, který odpovídá řádku (činnost kontraktu z řádku)
      const cands = candidates.get(target)?.get(norm(raw)) ?? candidates.get(target)?.get(norm(code)) ?? [];
      const fit = cands.filter((r) => Object.entries(f.lookupFilter!).every(([tf, src]) => values[src] === undefined || String(r[tf]) === String(values[src])));
      if (fit.length === 1) id = String(fit[0].id);
    }
    return id === undefined ? lookupLate(target, code) : id;
  };
  /** už načtená mapa objektu (záznam založený importem se do ní přidá) */
  const loaded = (target: string) => lookups.get(target);
  return { lookup, loaded, resolve };
}

/** chyba svázaného záznamu (`importLines[idx]`) — hlášení u jeho sloupců */
class LineError extends Error {
  constructor(
    public error: UserError,
    public idx: number,
  ) {
    super("line");
  }
}
/** chyby řádku už jsou v hlášení, řádek se jen vrátí */
class LineFailed extends Error {}

class Rollback extends Error {
  constructor(public report: ImportReport) {
    super("rollback");
  }
}

/** Soubory obrázků k importu: cesta (jak ji zná uživatel) → obsah. */
export type ImageSource = (path: string) => { name: string; data: Buffer } | null;

const normPath = (p: string) => p.trim().replace(/\\/g, "/").replace(/^\.?\//, "").toLowerCase();

/** Obrázky nahrané v prohlížeči (složka): spárování podle konce cesty, jinak podle názvu souboru. */
export function imagesFromUploads(files: { path: string; data: Buffer }[]): ImageSource {
  const list = files.map((f) => ({ key: normPath(f.path), name: f.path.split(/[\\/]/).pop()!, data: f.data }));
  return (raw) => {
    const p = normPath(raw);
    const hit =
      list.find((f) => f.key === p || f.key.endsWith(`/${p}`) || p.endsWith(`/${f.key}`)) ??
      (() => {
        const base = p.split("/").pop();
        const same = list.filter((f) => f.key.split("/").pop() === base);
        return same.length === 1 ? same[0] : undefined;
      })();
    return hit ? { name: hit.name, data: hit.data } : null;
  };
}

/** Řádků v jedné transakci zápisu (obrázky a události se do limitu transakce 20 s vejdou). */
export const IMPORT_BATCH = 200;

export async function importRecords(
  ctx: Ctx,
  objectId: string,
  table: ImportTable,
  opts: { dryRun: boolean; lang: Lang; images?: ImageSource; fixed?: RecordData },
  client?: PrismaClient,
): Promise<ImportReport> {
  // pole zapnutých rozšíření firmy (`ext`) se importují stejně jako vlastní pole objektu
  const def = withExtFields(ctx, getObject(objectId));
  if (def.systemOnly || !can(ctx.perms, def.id, "write") || !ctx.modules.has(def.id.split(".")[0])) throw new UserError("@SYS:NoAccess");
  const t = (ref: string, p?: Record<string, string>) => fillLabel(resolveLabel(labelTable, ref, opts.lang), p);
  const rows = table.rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (rows.length > IMPORT_MAX_ROWS) throw new UserError("@SYS:ImportTooMany", { max: String(IMPORT_MAX_ROWS) });
  // dimenze firmy pro nadpisy sloupců (Středisko, STR): `Ctx.dims` plní jen přihlášení, takže import
  // ze skriptu, z REST API i z dávky si je musí načíst sám — jinak takový sloupec zahodí jako neznámý
  const dims =
    ctx.dims ??
    (Object.values(def.fields).some((f) => f.dimSlot) && ctx.modules.has("gl")
      ? (await inTenant(ctx, (s) => s.sys().find("gl.dimension", { active: true }, 6), client)).map((d) => ({ slot: Number(d.position), name: String(d.name), code: String(d.code) }))
      : undefined);

  const lineCols = importLineColumns(ctx, def, opts.lang, "write");
  const columns = mapColumns(def, table.headers, opts.lang, lineCols, dims);
  // odkazy omezené jiným polem (činnost podle kontraktu) až po ostatních — výběr mezi stejnými kódy podle řádku
  const mapped = columns
    .map((c, i) => ({ ...c, i }))
    .filter((c) => c.status === "mapped" && c.child === undefined && c.field !== LINK_FIELD)
    .sort((a, b) => Number(!!def.fields[a.field!].lookupFilter) - Number(!!def.fields[b.field!].lookupFilter));
  if (!mapped.length) throw new UserError("@SYS:ImportNoColumns");
  const has = new Set(mapped.map((c) => c.field));
  // klíč pro aktualizaci: první unikátní kombinace, kterou soubor obsahuje
  // (doklady bez unikátního klíče: číslo z číselné řady — export faktur → úprava → import aktualizuje)
  const key = def.unique?.find((u) => u.every((f) => has.has(f))) ?? (def.numberSeq && has.has(def.numberSeq.field) ? [def.numberSeq.field] : null);
  // pevné hodnoty (řádky dokladu: rodič) se do souboru nepíší
  const fixed = opts.fixed ?? {};
  const missing = Object.entries(def.fields)
    .filter(([n, f]) => f.mandatory && !f.readOnly && f.default === undefined && def.numberSeq?.field !== n && !has.has(n) && !(n in fixed))
    .map(([, f]) => fieldLabel(f, opts.lang));

  const report: ImportReport = { total: rows.length, created: 0, updated: 0, skipped: table.rows.length - rows.length, columns, missing, errors: [], warnings: [], applied: false };
  const err = (row: number, column: string | null, message: string) => {
    if (report.errors.length < 200) report.errors.push({ row, column, message });
  };
  // první datový řádek = řádek 2 souboru (pod hlavičkou)
  const lineNo = (i: number) => table.rows.indexOf(rows[i]) + 2;
  // sloupec odkazů na soubory jiného systému (jen ke čtení)
  const linkCol = columns.findIndex((c) => c.field === LINK_FIELD);
  const rowLinks = (i: number): ImportLink[] | null => {
    const raw = linkCol < 0 ? "" : (rows[i][linkCol] ?? "").trim();
    if (!raw) return [];
    const { links, error } = parseLinks(raw);
    if (error) {
      err(lineNo(i), columns[linkCol].header, t("@SYS:ImportLinkInvalid", { value: error }));
      return null;
    }
    for (const st of new Set(links.map((l) => l.storage)))
      if (!linkConfig(st) && !report.warnings.some((w) => w.column === columns[linkCol].header))
        report.warnings.push({ row: lineNo(i), column: columns[linkCol].header, message: t("@SYS:ImportLinkNoStorage", { storage: st }) });
    return links;
  };

  // svázané záznamy (adresy, kontakty subjektu): řádek se stejnými hodnotami záznamu jako předchozí = další svázaný téhož záznamu
  const childCols = columns.map((c, i) => ({ ...c, i })).filter((c) => c.status === "mapped" && c.child !== undefined);
  const parentKey = (r: string[]) => mapped.map((c) => (r[c.i] ?? "").trim()).join("\u0001");
  const cont = rows.map((r, i) => childCols.length > 0 && i > 0 && parentKey(r) === parentKey(rows[i - 1]));

  // průchod řádků [from, to) v jedné transakci; write = uložit (jinak jen kontrola, transakce se vrátí)
  const pass = (from: number, to: number, write: boolean) =>
    inTenant(
      ctx,
      async (s) => {
          const { lookup, loaded, resolve } = refResolver(s);

          // hodnoty podle celého souboru (výkaz za období importu) — jen nové záznamy, které je nemají
          let fileDefaults: RecordData = {};
          const hooks = handlersFor(ctx, objectId).filter((h) => h.importDefaults);
          if (hooks.length) {
            const plain = rows.map((cells) => {
              const v: RecordData = {};
              for (const c of mapped) {
                const f = def.fields[c.field!];
                const raw = (cells[c.i] ?? "").trim();
                if (raw && f.edt.kind !== "ref" && !f.image && !f.file) v[c.field!] = cellValue(f, raw, opts.lang)[0];
                else if (raw && f.edt.kind === "ref") v[c.field!] = raw;
              }
              return { ...v, ...fixed };
            });
            for (const h of hooks) Object.assign(fileDefaults, (await h.importDefaults!(s.sys().eventCtx(objectId), plain)) ?? {});
            fileDefaults = Object.fromEntries(Object.entries(fileDefaults).filter(([k]) => !has.has(k) && !(k in fixed)));
          }

          // chyba řádku → hlášení u sloupce (pole svázaného záznamu u jeho sloupce)
          const rowError = (e: UserError, i: number, idx?: number) => {
            const fields = Object.entries(e.fields ?? {});
            if (!fields.length) err(lineNo(i), null, t(e.label, e.params));
            for (const [name, msg] of fields) {
              const odef = idx === undefined ? def : getObject(def.importLines![idx].object);
              const col = columns.find((c) => c.field === name && c.child === idx)?.header ?? (odef.fields[name] ? fieldLabel(odef.fields[name], opts.lang) : name);
              err(lineNo(i), col, t(msg));
            }
          };
          // svázané záznamy řádku: najít (jedinečný klíč objektu, jinak `match` u téhož záznamu) → upravit, jinak založit
          const saveLines = async (i: number, parent: RecordData) => {
            const cells = rows[i];
            for (const [idx, spec] of (def.importLines ?? []).entries()) {
              const cols = childCols.filter((c) => c.child === idx);
              if (!cols.length) continue;
              const cdef = getObject(spec.object);
              const v: RecordData = {};
              let bad = false;
              for (const c of cols) {
                const raw = (cells[c.i] ?? "").trim();
                if (!raw) continue;
                const f = cdef.fields[c.field!];
                if (f.edt.kind === "ref") {
                  const map = await lookup(f.edt.refObject!);
                  const code = raw.includes(" · ") ? raw.split(" · ")[0].trim() : raw;
                  // účet zadaný syntetikou (491) = 491000 — jako u hlavičky
                  const id = map.get(norm(raw)) ?? map.get(norm(code)) ?? (f.edt.refObject === "gl.account" && /^\d{3}$/.test(code) ? map.get(`${code}000`) : undefined);
                  if (!id) {
                    err(lineNo(i), c.header, t(id === null ? "@SYS:ImportAmbiguous" : "@SYS:ImportNotFound", { value: raw }));
                    bad = true;
                  } else v[c.field!] = id;
                  continue;
                }
                const [val, e] = cellValue(f, raw, opts.lang);
                if (e) {
                  err(lineNo(i), c.header, `${t(e)} (${raw})`);
                  bad = true;
                } else v[c.field!] = val;
              }
              if (bad) throw new LineFailed();
              if (!Object.keys(v).length) continue;
              const uk = cdef.unique?.find((u) => u.every((k) => v[k] !== undefined));
              const where: RecordData = {};
              if (uk) for (const k of uk) where[k] = coerce(cdef.fields[k].edt, v[k], registry)[0];
              else {
                // jen podle sloupců, které soubor má (účet jen číslem: IBAN dopočítá uložení); výčet bez sloupce = výchozí
                where[spec.field] = parent.id;
                for (const k of spec.match) {
                  const raw = v[k] !== undefined ? v[k] : cols.some((c) => c.field === k) ? null : cdef.fields[k].default;
                  // povinné pole bez hodnoty v DB prázdné být nemůže (uložení ho stejně odmítne)
                  if (raw === undefined || ((raw === null || raw === "") && cdef.fields[k].mandatory)) continue;
                  where[k] = raw === null || raw === "" ? null : coerce(cdef.fields[k].edt, raw, registry)[0];
                }
              }
              const matchable = uk || spec.match.some((k) => v[k] !== undefined);
              const found = matchable ? (((await s.sys().find(spec.object, where, 1))[0]?.id as string) ?? null) : null;
              const data: RecordData = { ...v, [spec.field]: parent.id };
              if (!found) for (const h of handlersFor(ctx, spec.object)) await h.fromParent?.(s.sys().eventCtx(spec.object), parent, data);
              try {
                await s.save(spec.object, found, data);
              } catch (e) {
                if (e instanceof UserError) throw new LineError(e, idx);
                throw e;
              }
            }
          };
          let last: RecordData | null = null;

          for (let i = from; i < to; i++) {
            // další svázaný záznam téhož záznamu (předchozí řádek); záznam s chybou = přeskočit
            if (cont[i]) {
              if (!last) continue;
              await s.tx.$executeRawUnsafe("SAVEPOINT shanon_import_row");
              try {
                await saveLines(i, last);
                const more = rowLinks(i);
                if (more === null) throw new LineFailed();
                if (write) await storeLinks(s, objectId, String(last.id), more);
                await s.tx.$executeRawUnsafe("RELEASE SAVEPOINT shanon_import_row");
              } catch (e) {
                await s.tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT shanon_import_row");
                forgetReads(s.tx);
                if (e instanceof LineError) rowError(e.error, i, e.idx);
                else if (!(e instanceof LineFailed)) throw e;
              }
              continue;
            }
            last = null;
            const cells = rows[i];
            const values: RecordData = {};
            const images: { field: string; file: { name: string; data: Buffer } }[] = [];
            let bad = false;
            for (const c of mapped) {
              const raw = (cells[c.i] ?? "").trim();
              if (raw === "") continue;
              const f = def.fields[c.field!];
              if (f.image) {
                // chybějící nebo vadný obrázek záznam neblokuje — uloží se bez něj
                const file = opts.images?.(raw) ?? null;
                const mime = file ? imageMime(file.data) : null;
                const warn = (message: string) => report.warnings.length < 200 && report.warnings.push({ row: lineNo(i), column: c.header, message });
                if (!file) warn(t("@SYS:ImageNotFound", { path: raw }));
                else if (!mime) warn(`${t("@SYS:ImageInvalid")} (${raw})`);
                else images.push({ field: c.field!, file });
                continue;
              }
              if (f.edt.kind === "ref") {
                const id = await resolve(f, raw, values);
                if (!id) {
                  err(lineNo(i), c.header, t(id === null ? "@SYS:ImportAmbiguous" : "@SYS:ImportNotFound", { value: raw }));
                  bad = true;
                } else values[c.field!] = id;
                continue;
              }
              const [v, e] = cellValue(f, raw, opts.lang);
              if (e) {
                err(lineNo(i), c.header, `${t(e)} (${raw})`);
                bad = true;
              } else values[c.field!] = v;
            }
            const links = rowLinks(i);
            if (links === null) bad = true;
            if (bad) continue;

            let existingId: string | null = null;
            if (isSingleton(def)) {
              // parametry modulu: jeden záznam firmy, žádný jedinečný klíč — import ho má upravit,
              // ne zakládat druhý (jinak u přenosu nastavení spadne na „Firma už parametry … má“)
              existingId = ((await s.sys().find(objectId, {}, 1))[0]?.id as string) ?? null;
            } else if (key && key.every((k) => values[k] !== undefined)) {
              const where: RecordData = {};
              for (const k of key) where[k] = coerce(def.fields[k].edt, values[k], registry)[0];
              existingId = ((await s.sys().find(objectId, where, 1))[0]?.id as string) ?? null;
            } else if (!key) {
              // bez jedinečného klíče: podle `importKey` (IČO subjektu, jméno + narození…) — klíče postupně, první
              // jednoznačná shoda, která ostatním polím klíčů neodporuje (stejné jméno, jiné datum narození = jiný člověk);
              // víc shod = nic dalšího nezkoušet (raději nový záznam než přepsat cizí)
              const keyFields = [...new Set(def.importKey?.flat() ?? [])];
              const same = (f: string, a: unknown, b: unknown) => {
                const n = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? "")).slice(0, def.fields[f].edt.kind === "date" ? 10 : undefined).trim().toLowerCase();
                return !n(a) || !n(b) || n(a) === n(b);
              };
              for (const k of def.importKey?.filter((ks) => ks.every((f) => values[f] !== undefined && values[f] !== "")) ?? []) {
                const hit = await s.sys().find(objectId, Object.fromEntries(k.map((f) => [f, coerce(def.fields[f].edt, values[f], registry)[0]])), 2);
                if (hit.length === 1 && keyFields.every((f) => values[f] === undefined || same(f, coerce(def.fields[f].edt, values[f], registry)[0], hit[0][f]))) existingId = String(hit[0].id);
                if (hit.length) break;
              }
            }
            await s.tx.$executeRawUnsafe("SAVEPOINT shanon_import_row");
            try {
              Object.assign(values, fixed);
              if (!existingId) for (const [k, v] of Object.entries(fileDefaults)) if (values[k] === undefined) values[k] = v;
              const saved = await s.save(objectId, existingId, values);
              // odkaz na záznam téhož souboru (strom kategorií): přidat do vyhledávání
              const self = loaded(objectId);
              if (self) {
                for (const k of [saved[def.titleField], "name" in def.fields ? saved.name : null]) {
                  const n = norm(String(k ?? ""));
                  if (n) self.set(n, String(saved.id));
                }
              }
              // obrázky jen při zápisu (kontrola nanečisto je jen ověří)
              if (write) for (const im of images) await storeImage(s, objectId, String(saved.id), im.field, saved[im.field] as string | null, im.file);
              await saveLines(i, saved);
              if (write) await storeLinks(s, objectId, String(saved.id), links ?? []);
              await s.tx.$executeRawUnsafe("RELEASE SAVEPOINT shanon_import_row");
              last = saved;
              if (existingId) report.updated++;
              else report.created++;
            } catch (e) {
              await s.tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT shanon_import_row");
              forgetReads(s.tx); // vrácené zápisy řádku nesmí zůstat v paměti čtení
              if (e instanceof LineError) rowError(e.error, i, e.idx);
              else if (e instanceof UserError) rowError(e, i);
              else if (!(e instanceof LineFailed)) throw e;
            }
          }
        if (report.errors.length || !write) throw new Rollback(report);
      },
      client,
    ).catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });

  // 1) kontrola celého souboru nanečisto (vše nebo nic: chyba kdekoli = nic se neuloží)
  await pass(0, rows.length, false);
  if (report.errors.length || opts.dryRun) {
    return report;
  }
  // 2) zápis: malý soubor najednou, velký po dávkách (transakce má limit 20 s — obrázky jsou pomalé);
  //    počty a varování spočítá zápis znovu
  report.created = 0;
  report.updated = 0;
  report.warnings = [];
  for (let from = 0, to = 0; from < rows.length; from = to) {
    // svázané záznamy téhož záznamu nedělit mezi dávky
    to = Math.min(rows.length, from + IMPORT_BATCH);
    while (to < rows.length && cont[to]) to++;
    await pass(from, to, true);
    if (report.errors.length) return report; // dávka s chybou se vrátila, předchozí zůstaly (opakovaný import je aktualizuje)
  }
  report.applied = true;
  return report;
}

/**
 * Obrázek záznamu v transakci importu: stejný soubor (název a velikost) se
 * znovu neukládá, jinak nová příloha a stará se smaže.
 */
async function storeImage(s: Session, objectId: string, recordId: string, field: string, current: string | null, file: { name: string; data: Buffer }) {
  const tenantId = s.ctx.tenantId;
  const name = safeFileName(file.name);
  if (current) {
    const old = await s.tx.sysDocuRef.findFirst({ where: { id: current, tenantId } });
    if (old && old.name === name && old.size === file.data.length) return;
    if (old) {
      if (old.storageKey) await storageFor(old.storage).remove(s.tx, tenantId, old.storageKey);
      await s.tx.sysDocuRef.delete({ where: { id: old.id } });
    }
  }
  const storage = defaultStorage();
  const key = await storage.put(s.tx, tenantId, file.data);
  const ref = await s.tx.sysDocuRef.create({
    data: { tenantId, objectId, recordId, kind: "file", name, mime: imageMime(file.data)!, size: file.data.length, storage: storage.id, storageKey: key, createdBy: s.ctx.userId },
  });
  await s.save(objectId, recordId, { [field]: ref.id }, { system: true });
}

/** Tabulka šablony importu: hlavička z popisků polí, která lze importovat, a řádky záznamů v tvaru pro import. */
export function importTemplateTable(
  def: ObjectDef,
  lang: Lang,
  hidden: string[] = [],
  rows?: RecordData[],
  /** svázané záznamy (`importLines`): sloupce a záznamy k řádkům (víc svázaných = víc řádků) */
  lines?: { cols: LineColumn[]; data?: Map<string, RecordData[][]> },
  /** aktivní dimenze tenanta — nadpis sloupce dimenze je její název */
  dims?: DimCols,
): { head: string[]; body: string[][]; fields: string[]; records: RecordData[] } {
  // tajné údaje nikdy; obrázek v šabloně s daty prázdný = beze změny (vyplněný název souboru = nahraje se ze složky)
  const cols = Object.entries(def.fields).filter(([n, f]) => (!f.readOnly || f.image) && !f.file && !f.secret && !hidden.includes(n));
  const lcols = (lines?.cols ?? []).filter((c) => !c.field.readOnly);
  const head = [...cols.map(([n, f]) => columnHeader(n, f, lang, dims)), ...lcols.map((c) => c.header)];
  const expanded = lcols.length && lines?.data ? expandImportLines(rows ?? [], lines.data) : (rows ?? []).map((parent) => ({ parent, lines: [] as (RecordData | null)[] }));
  const body = expanded.map(({ parent: r, lines: l }) => [
    ...cols.map(([n, f]) => (f.image ? "" : templateCell(f, r, n, lang))),
    ...lcols.map((c) => (l[c.idx] ? templateCell(c.field, l[c.idx]!, c.name, lang) : "")),
  ]);
  return { head, body, fields: [...cols.map(([n]) => n), ...lcols.map(() => "")], records: expanded.map((e) => e.parent) };
}

/** Šablona CSV: hlavička z popisků polí, která lze importovat. */
export function importTemplate(...args: Parameters<typeof importTemplateTable>): string {
  const { head, body } = importTemplateTable(...args);
  const cell = (s: string) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return "﻿" + [head, ...body].map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
}

/** Definice objektu i s poli zapnutých rozšíření (import, šablona, export) — hodnoty rozšíření jsou v `ext`. */
export function withExtFields(ctx: Pick<Ctx, "extensions">, def: ObjectDef): ObjectDef {
  const xf = extFields(ctx, def.id);
  return Object.keys(xf).length ? { ...def, fields: { ...def.fields, ...xf } } : def;
}

/** Hodnota záznamu do šablony s daty — v tom tvaru, který import přijme zpět (odkaz „kód · název“, výčet popiskem). */
function templateCell(f: FieldDef, r: RecordData, name: string, lang: Lang): string {
  // pole rozšíření je v `ext` (vlastní pole objektu má v řádku klíč vždy)
  const v = r[name] !== undefined ? r[name] : (r.ext as RecordData | undefined)?.[name];
  if (v === null || v === undefined || v === "") return "";
  switch (f.edt.kind) {
    case "ref":
      return String((r._titles as Record<string, string> | undefined)?.[name] ?? v);
    case "enum": {
      const e = registry.enums.get(f.edt.enumId!);
      const hit = e?.values.find((x) => x.value === v);
      return hit ? resolveLabel(labelTable, hit.label, lang) : String(v);
    }
    case "bool":
      return v === true ? (lang === "cs" ? "ano" : "yes") : lang === "cs" ? "ne" : "no";
    case "date": {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v instanceof Date ? v.toISOString() : String(v));
      return m ? `${Number(m[3])}.${Number(m[2])}.${m[1]}` : String(v);
    }
    case "datetime": {
      const d = new Date(v instanceof Date ? v : String(v));
      if (Number.isNaN(d.getTime())) return String(v);
      const p = pragueParts(d);
      return `${p.d}.${p.m}.${p.y} ${p.h}:${String(p.mi).padStart(2, "0")}`;
    }
    case "decimal":
      return lang === "cs" ? String(v).replace(".", ",") : String(v);
    default:
      return v instanceof Date ? v.toISOString() : String(v);
  }
}

/** Pravidlo mapování importu (int.importMapLine). */
export interface ImportMapRule {
  kind: string;
  source: string | null;
  field: string;
  target: string | null;
}

/**
 * Mapování importu na tabulku souboru (před spárováním sloupců): Sloupec = přejmenovat sloupec zdroje na pole,
 * Hodnota = převést text ve sloupci pole (bez ohledu na velikost a diakritiku), Pevná hodnota = doplnit pole
 * (nový sloupec, nebo prázdné buňky). Pole se zadává názvem nebo popiskem.
 */
export function applyImportMap(objectId: string, table: ImportTable, rules: ImportMapRule[], lang: Lang): ImportTable {
  const def = getObject(objectId);
  const fieldOf = (f: string) => {
    const name = mapColumns(def, [f], lang)[0].field;
    if (!name) throw new UserError("@INT:MapUnknownField", { field: f });
    return name;
  };
  const headers = [...table.headers];
  const rows = table.rows.map((r) => [...r]);
  const src = (h: string) => table.headers.findIndex((x) => norm(x) === norm(h));
  for (const r of rules.filter((x) => x.kind === "column" && x.source)) {
    const name = fieldOf(r.field);
    if (/\{[^}]+\}/.test(String(r.source))) {
      // složený sloupec: {Timesheet ID}-{Daily reporting - Date} → nový sloupec pole (klíč řádku z víc sloupců)
      const parts = [...String(r.source).matchAll(/\{([^}]+)\}/g)].map((m) => [m[0], src(m[1])] as const);
      headers.push(name);
      for (const [row, orig] of rows.map((x, k) => [x, table.rows[k]] as const)) {
        let v = String(r.source);
        for (const [token, i] of parts) v = v.replace(token, i < 0 ? "" : String(orig[i] ?? "").trim());
        // dlouhý klíč (popis činnosti v klíči): začátek + otisk celého textu — stále stejný pro stejný řádek
        row[headers.length - 1] = v.length > 60 ? `${v.slice(0, 51)}~${createHash("sha1").update(v).digest("hex").slice(0, 8)}` : v;
      }
      continue;
    }
    headers.forEach((h, i) => {
      if (norm(h) === norm(String(r.source))) headers[i] = name;
    });
  }
  // sloupce použité jen ve složeném sloupci se samy nepárují (Timesheet ID ≠ pole Výkaz)
  const plain = new Set(rules.filter((x) => x.kind === "column" && x.source && !/\{/.test(String(x.source))).map((x) => norm(String(x.source))));
  for (const r of rules.filter((x) => x.kind === "column" && /\{[^}]+\}/.test(String(x.source ?? ""))))
    for (const m of String(r.source).matchAll(/\{([^}]+)\}/g)) {
      const i = src(m[1]);
      if (i >= 0 && !plain.has(norm(m[1])) && headers[i] === table.headers[i]) headers[i] = "";
    }
  const colOf = (name: string) => mapColumns(def, headers, lang).findIndex((c) => c.field === name);
  for (const r of rules.filter((x) => x.kind === "fixed")) {
    const name = fieldOf(r.field);
    let i = colOf(name);
    if (i < 0) {
      headers.push(name);
      i = headers.length - 1;
      for (const row of rows) row[i] = "";
    }
    for (const row of rows) if (!String(row[i] ?? "").trim()) row[i] = String(r.target ?? "");
  }
  const values = new Map<number, Map<string, string>>();
  // Hodnota „*“ = jinak (každá jiná neprázdná hodnota sloupce)
  const otherwise = new Map<number, string>();
  for (const r of rules.filter((x) => x.kind === "value" && String(x.source ?? "").trim() === "*")) {
    const i = colOf(fieldOf(r.field));
    if (i >= 0) otherwise.set(i, String(r.target ?? ""));
  }
  for (const r of rules.filter((x) => x.kind === "value" && x.source !== null && String(x.source).trim() !== "*")) {
    const i = colOf(fieldOf(r.field));
    if (i < 0) continue;
    const m = values.get(i) ?? new Map<string, string>();
    m.set(norm(String(r.source ?? "")), String(r.target ?? ""));
    values.set(i, m);
  }
  for (const row of rows) {
    for (const [i, m] of values) {
      const v = m.get(norm(String(row[i] ?? "")));
      if (v !== undefined) row[i] = v;
      else if (otherwise.has(i) && String(row[i] ?? "").trim()) row[i] = otherwise.get(i)!;
    }
    for (const [i, v] of otherwise) if (!values.has(i) && String(row[i] ?? "").trim()) row[i] = v;
  }
  // Vynechat řádek: pole = hodnota (řádek Celkem pod tabulkou); prázdná hodnota = řádky bez hodnoty v poli
  const skips = rules
    .filter((x) => x.kind === "skip")
    .map((x) => ({ i: colOf(fieldOf(x.field)), v: norm(String(x.target ?? "")) }))
    .filter((x) => x.i >= 0);
  const kept = skips.length ? rows.filter((row) => !skips.some((x) => norm(String(row[x.i] ?? "")) === x.v)) : rows;
  return { headers, rows: kept };
}

/**
 * Mapování podle hlavičky souboru: to, jehož všechny „Sloupce souboru“ soubor má (nejvíc shodných vyhrává;
 * mapování bez sloupců se samo nevybírá). Null = žádné / nejednoznačné.
 */
export function detectImportMap<M extends { headers?: unknown }>(maps: M[], fileHeaders: string[]): M | null {
  const have = new Set(fileHeaders.map(norm));
  const scored = maps
    .map((m) => ({ m, cols: String(m.headers ?? "").split(/[;\n]/).map((x) => norm(x)).filter(Boolean) }))
    .filter((x) => x.cols.length && x.cols.every((c) => have.has(c)))
    .sort((a, b) => b.cols.length - a.cols.length);
  if (!scored.length || (scored[1] && scored[1].cols.length === scored[0].cols.length)) return null;
  return scored[0].m;
}
