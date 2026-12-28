/**
 * Reporty (obdoba Financial reports / SSRS sestav v AX): definice v modulu,
 * jedna obecná stránka /report/<modul>/<report> s parametry, výsledkem,
 * řádkem Celkem a exportem do Excelu. Výpočet jen přes DataApi — oprávnění
 * hlídá datová služba (`requires` = objekty, které uživatel musí smět číst).
 */
import type { DataApi, FileInfo, RecordData } from "./module";
import type { LabelRef } from "./labels";

export type ReportParamKind = "date" | "bool" | "dimension" | "ref" | "text";

export interface ReportParam {
  name: string;
  label: LabelRef;
  kind: ReportParamKind;
  /** výchozí: "$monthStart", "$prevMonthStart", "$prevMonthEnd", "$today", "$yearStart" nebo hodnota */
  default?: string | boolean;
  /** kind "ref": objekt, ze kterého se vybírá (výběr nabídne jeho záznamy) */
  refObject?: string;
}

export interface ReportColumn {
  name: string;
  label: LabelRef;
  kind: "string" | "amount";
  /** sloupec se sčítá v řádku Celkem */
  total?: boolean;
}

export interface ReportResult {
  columns: ReportColumn[];
  rows: RecordData[];
  /** mezisoučty / oddíly (zvýrazněné řádky) mají `_level` 1 */
}

export interface ReportRunContext {
  companyId: string | null;
  /** zapnuté moduly organizace */
  modules?: ReadonlySet<string>;
  /** pole s titulkem objektu (číslo dokladu) */
  titleField?: (objectId: string) => string | null;
  t: (ref: LabelRef, p?: Record<string, string>) => string;
}

/**
 * Soubor ke stažení vedle výsledku sestavy (CSV pro cizí systém). Skládání souboru (oddělovač,
 * uvozovky, konce řádků, kódování) dělá jádro — sestava dodá jen buňky jako texty.
 */
export interface ReportFileDef {
  id: string;
  label: LabelRef;
  /** název souboru bez přípony; `{od}` a `{do}` nahradí parametry `dateFrom` / `dateTo` */
  fileName: string;
  /** kódování: starší systémy (AX 2012) čtou jednobajtové Windows-1250, jinak UTF-8 s BOM */
  charset?: "utf8" | "cp1250";
  /** oddělovač sloupců, výchozí „;“ */
  delimiter?: string;
  /** řádek s názvy sloupců; bez něj začíná soubor rovnou daty (importy to tak často chtějí) */
  header?: string[];
  build(data: DataApi, params: RecordData, ctx: ReportRunContext): Promise<string[][]>;
}

/** Doklad s přílohami do společného PDF. */
export interface ReportDocument {
  date: string;
  num: string;
  externalNum: string;
  partner: string;
  gross: string;
  /** měna částky (kód) */
  currency: string;
  files: FileInfo[];
  /** přidat i vlastní tisk dokladu (vydaná faktura) */
  print?: { object: string; id: string };
}

/** Přílohy dokladů sestavy sloučené do jednoho PDF (seznam vpředu); sestava dodá doklady, soubor složí jádro. */
export interface ReportAttachmentsDef {
  id: string;
  label: LabelRef;
  /** název bez přípony, `{od}` a `{do}` jako u `ReportFileDef` */
  fileName: string;
  documents(data: DataApi, params: RecordData, ctx: ReportRunContext): Promise<ReportDocument[]>;
}

export interface ReportDef {
  id: string;
  label: LabelRef;
  description?: LabelRef;
  /** objekty, které uživatel musí smět číst */
  requires: string[];
  params: ReportParam[];
  run(data: DataApi, params: RecordData, ctx: ReportRunContext): Promise<ReportResult>;
  /** soubory ke stažení (tlačítka v liště sestavy) */
  files?: (ReportFileDef | ReportAttachmentsDef)[];
}

export function defineReport(def: ReportDef): ReportDef {
  return def;
}

/** Výchozí hodnoty parametrů ($today, $monthStart, $yearStart). */
export function defaultParams(def: ReportDef, today = new Date()): RecordData {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const map: Record<string, string> = {
    $today: iso(today),
    $monthStart: iso(new Date(Date.UTC(y, m, 1))),
    $prevMonthStart: iso(new Date(Date.UTC(y, m - 1, 1))),
    $prevMonthEnd: iso(new Date(Date.UTC(y, m, 0))),
    $yearStart: `${y}-01-01`,
  };
  return Object.fromEntries(def.params.map((p) => [p.name, typeof p.default === "string" && p.default in map ? map[p.default] : (p.default ?? null)]));
}
