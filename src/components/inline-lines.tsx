"use client";

/**
 * Řádky dokladu upravované přímo v mřížce (deník jako v AX): každý řádek
 * je řádek tabulky s poli, ukládá se při opuštění řádku nebo Enterem,
 * poslední prázdný řádek slouží k založení dalšího. Pole se stejným
 * `gridColumn` (účet podle druhu) sdílí jeden sloupec — ukáže se to, které
 * podle `visibleWhen` platí.
 *
 * Rychlé pořizování: nový řádek převezme pole z předchozího (`carry`) a u
 * nevyrovnaného dokladu (`balance`) jeho číslo a dorovnávací částku. Enter =
 * uložit a na další řádek (první pole, které se nepřebírá), šipky ↑/↓ = o řádek
 * výš/níž ve stejném sloupci, Tab přeskakuje pole, která se plní sama.
 *
 * Vložení z Excelu (Ctrl+V v buňce): tabulka se rozloží od vybrané buňky doprava a dolů, chybějící řádky se založí
 * (`pasteLinesAction`, vše v jedné transakci). Jediná hodnota se vloží do pole běžně.
 */
import { withBusy } from "@/lib/busy";
import { compactButtons } from "./page";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, makeStyles, MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle, Select, Tab, TabList, Text, Tooltip, tokens } from "@fluentui/react-components";
import { Add20Regular, Delete20Regular, Dismiss20Regular, Tag20Regular } from "@fluentui/react-icons";
import { DimsDialog, DimsEditor, type LineDims } from "./dims-dialog";
import { ColumnMenu, type GridLabels } from "./smart-grid";
import { matchesFilter } from "@/core/filter";
import { deleteRecordsAction, listAction, pasteLinesAction, previewRecordAction, saveRecordAction } from "@/app/actions";
import { triggersPreview } from "./use-preview";
import type { FieldMeta } from "@/lib/meta";
import { formatDateInput, formatDateTimeInput } from "@/lib/date-input";
import { parseClipboardTable, pasteColumns, PASTE_MAX_ROWS } from "@/lib/paste-table";
import { DateInput } from "./date-input";
import { toast } from "./toast";
import { lookupWhere, RecordForm, RefCombobox, type Values } from "./record-form";
import { registerDirtyGrid } from "./unsaved-guard";

type Row = Record<string, unknown>;

interface EditRow {
  key: string;
  id: string | null;
  version?: number;
  values: Values;
  titles: Record<string, string>;
  dirty: boolean;
  error?: string;
}

export interface LineBalance {
  group: string;
  debit: string;
  credit: string;
  selfBalanced?: string | string[];
  /** pole, o které řádek mění vyrovnanost navíc (přičtené DPH) */
  extra?: string;
}

const useStyles = makeStyles({
  // záložky řádků + tlačítka: na mobilu se zalomí a tlačítka jsou jen ikonou (nepřetečou do strany)
  tabsBar: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px", flexWrap: "wrap", rowGap: "4px", "@media (max-width: 768px)": { gap: "4px", ...compactButtons } },
  wrap: { overflow: "auto", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground1 },
  // pevné rozvržení: krátké sloupce drží svou šířku, zbylé místo dostane text
  table: {
    borderCollapse: "collapse",
    tableLayout: "fixed",
    fontSize: tokens.fontSizeBase200,
    // Dimenze a Smazat u řádku jen pod myší / u řádku, ve kterém se píše (dotykové displeje vždy)
    "& td.row-tools > *": { opacity: 0, transitionProperty: "opacity", transitionDuration: tokens.durationFaster },
    "& tr:hover td.row-tools > *, & tr:focus-within td.row-tools > *": { opacity: 1 },
    "@media (hover: none)": { "& td.row-tools > *": { opacity: 1 } },
  },
  sortable: { cursor: "pointer", userSelect: "none", ":hover": { backgroundColor: tokens.colorNeutralBackground2Hover } },
  filter: { display: "flex", gap: "8px", alignItems: "center", marginBottom: "6px" },
  th: {
    position: "sticky",
    top: 0,
    zIndex: 1,
    backgroundColor: tokens.colorNeutralBackground2,
    textAlign: "left",
    padding: "6px 8px",
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: "nowrap",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRight: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  td: { padding: 0, height: "32px", borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, borderRight: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: "middle" },
  /**
   * Buňka s polem jako v tabulce (AX, Excel): pole vyplní celou buňku bez vlastního rámečku a mezer, sloupce dělí
   * jen čára mřížky; buňka, ve které se píše, má rámeček barvy aplikace. Platí pro text, číslo, datum, výběr i odkaz.
   */
  cell: {
    overflow: "hidden",
    "& .fui-Input, & .fui-Combobox, & .fui-Select__select": {
      border: "none",
      borderRadius: 0,
      backgroundColor: "transparent",
      width: "100%",
      minWidth: 0,
      minHeight: "32px",
      boxShadow: "none",
    },
    "& .fui-Select": { width: "100%" },
    // spodní linka Fluentu při psaní nahrazuje rámeček buňky
    "& .fui-Input::after, & .fui-Combobox::after": { display: "none" },
    "& .fui-Input__input, & .fui-Combobox__input": { paddingLeft: "8px", paddingRight: "8px" },
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
    ":focus-within": { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: "-2px", backgroundColor: tokens.colorNeutralBackground1 },
  },
  dirty: { backgroundColor: tokens.colorPaletteYellowBackground1 },
  bad: { backgroundColor: tokens.colorPaletteRedBackground1 },
  newRow: { opacity: 0.85 },
  num: { textAlign: "right" },
  err: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200, padding: "0 8px 4px" },
  total: { fontWeight: tokens.fontWeightSemibold, backgroundColor: tokens.colorNeutralBackground2, "& td": { padding: "0 8px" } },
  ro: { padding: "0 8px", lineHeight: "32px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  open: { boxShadow: `inset 3px 0 0 ${tokens.colorPaletteDarkOrangeBorder2}` },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1, fontWeight: tokens.fontWeightRegular },
  ok: { color: tokens.colorPaletteGreenForeground1, fontWeight: tokens.fontWeightRegular },
  hint: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase100, padding: "4px 8px" },
  // nápověda kláves: na dotykovém telefonu k ničemu
  keys: { "@media (max-width: 768px), (pointer: coarse)": { display: "none" } },
  picked: { backgroundColor: tokens.colorNeutralBackground1Selected },
  current: { outline: `1px solid ${tokens.colorBrandStroke2}`, outlineOffset: "-1px" },
  details: { marginTop: "8px", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground1, padding: "4px 12px 12px" },
});

/** popisky vkládání z Excelu (`@SYS:Paste…`) */
export interface PasteLabels {
  hint: string;
  busy: string;
  done: string;
  failed: string;
  row: string;
  tooWide: string;
  tooMany: string;
  askTitle: string;
  askText: string;
  overwrite: string;
  append: string;
  cancel: string;
  close: string;
}

/** vložená tabulka připravená k uložení: sloupce mřížky, řádky a uložené řádky, na které vychází */
interface PastePlan {
  cols: (number | null)[];
  rows: string[][];
  /** v první řádce tabulky byly nadpisy (číslování řádků v hlášení odpovídá Excelu) */
  head: boolean;
  fromKey: string;
  targets: string[];
}

interface Column {
  key: string;
  label: string;
  fields: FieldMeta[];
  width: number;
  /** nejširší textový sloupec: bere volné místo do šířky formuláře (`width` je pak jen minimum) */
  flex?: boolean;
}

/**
 * Šířka sloupce mřížky podle typu pole: krátké pevné údaje (datum, číslo, kód) úzce, odkaz středně, text podle
 * délky; nejdelší textový sloupec má pevnou čitelnou šířku (`TEXT_WIDTH`).
 */
function columnWidth(f: FieldMeta): number {
  if (f.kind === "bool") return 56;
  if (f.kind === "date") return 96;
  if (f.kind === "decimal") return 100;
  if (f.kind === "int") return 64;
  if (f.kind === "enum") return 120;
  // účet hlavní knihy jen číslem (název v bublině), partner / ostatní s názvem
  if (f.kind === "ref") return f.refCodeOnly ? 110 : 180;
  const len = f.maxLength ?? 60;
  return len <= 10 ? 80 : len <= 20 ? 104 : len <= 60 ? 160 : 220;
}

/** šířka hlavního textového sloupce (popis řádku) */
const TEXT_WIDTH = 320;

/** Odkaz v mřížce: účet hlavní knihy jen číslem („911000 · Fond darů“ → „911000“). */
// objekt s refCodeOnly (účet) a sdílený sloupec (Účet deníku: odběratel / dodavatel / banka…) jen číslem,
// název v bublině po najetí
const gridTitle = (f: FieldMeta, title: string) => (f.refCodeOnly || f.gridColumn ? title.split(" · ")[0] : title);

const visible = (f: FieldMeta, v: Values) => !f.visibleWhen || f.visibleWhen.in.includes(String(v[f.visibleWhen.field] ?? ""));
let seq = 0;
const toEdit = (r: Row): EditRow => ({ key: String(r.id), id: String(r.id), version: r.version as number, values: { ...r, ...((r.ext as Values) ?? {}) }, titles: (r._titles as Record<string, string>) ?? {}, dirty: false });
const num = (v: unknown) => Number(String(v ?? "").replace(/\s/g, "").replace(",", ".")) || 0;
const cents = (v: unknown) => Math.round(num(v) * 100);

/** Rozdíl MD − D po skupinách (doklad deníku) v haléřích, v pořadí řádků. */
function groupDiffs(rows: EditRow[], b?: LineBalance): Map<string, number> {
  const out = new Map<string, number>();
  if (!b) return out;
  for (const r of rows) {
    if (!r.id) continue;
    const g = String(r.values[b.group] ?? "");
    if (!g) continue;
    const self = b.selfBalanced ? (Array.isArray(b.selfBalanced) ? b.selfBalanced : [b.selfBalanced]).some((f) => r.values[f]) : false;
    const d = self ? 0 : cents(r.values[b.debit]) - cents(r.values[b.credit]) + (b.extra ? cents(r.values[b.extra]) : 0);
    out.set(g, (out.get(g) ?? 0) + d);
  }
  return out;
}

export function InlineLines({
  objectId,
  parentField,
  parentId,
  columns: metas,
  defaults,
  initial,
  sortField,
  readOnly,
  lang,
  labels,
  onChanged,
  carry,
  balance,
  details,
  dims,
  toolbar,
  rowActions,
  gridLabels,
}: {
  objectId: string;
  parentField: string;
  parentId: string;
  columns: FieldMeta[];
  defaults: Values;
  initial: Row[];
  sortField?: string;
  readOnly: boolean;
  lang: string;
  labels: {
    open: string;
    remove: string;
    total: string;
    empty: string;
    unbalanced?: string;
    balanced?: string;
    keys?: string;
    /** řazení a hledání v řádcích */
    search?: string;
    shown?: string;
    resetView?: string;
    sortHint?: string;
    select?: string;
    selectAll?: string;
    removeSelected?: string;
    clearSelection?: string;
    newLine?: string;
    paste?: PasteLabels;
    linesTab?: string;
    lineOf?: string;
    detailKeys?: string;
    dims?: { title: string; account: string; offset: string; ok: string; cancel: string; hint: string; button: string; tab: string; none: string };
  };
  onChanged?: () => void;
  carry?: string[];
  balance?: LineBalance;
  /** podrobnosti vybraného řádku pod mřížkou (záložky) */
  details?: { label: string; fields: FieldMeta[]; sections?: { label: string; fields: FieldMeta[] }[] }[];
  /** dimenze účtu / protiúčtu a jejich dialog (Ctrl+Shift+D) */
  dims?: LineDims;
  /** tlačítka vpravo v liště záložek (import, export) */
  toolbar?: React.ReactNode;
  /** tlačítka k vybranému uloženému řádku (Vyrovnat); `reload` načte řádky znovu */
  rowActions?: (p: { lineId: string | null; reload: () => void }) => React.ReactNode;
  /** popisky menu sloupce seznamu (řazení, filtr) — bez nich jen řazení klikem na hlavičku */
  gridLabels?: GridLabels;
}) {
  const s = useStyles();
  const nf = useMemo(() => new Intl.NumberFormat(lang === "en" ? "en-GB" : "cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), [lang]);

  /** nový řádek: výchozí hodnoty + pole předchozího řádku + dorovnání otevřeného dokladu */
  const blankFor = useCallback(
    (saved: EditRow[]): EditRow => {
      const values: Values = { ...defaults };
      const titles: Record<string, string> = {};
      const prev = saved.filter((r) => r.id).at(-1);
      if (prev)
        for (const f of carry ?? []) {
          values[f] = prev.values[f] ?? values[f] ?? null;
          if (prev.titles[f]) titles[f] = prev.titles[f];
        }
      if (balance && prev) {
        const g = String(prev.values[balance.group] ?? "");
        const diff = g ? (groupDiffs(saved, balance).get(g) ?? 0) : 0;
        if (diff !== 0) {
          values[balance.group] = g;
          values[diff > 0 ? balance.credit : balance.debit] = (Math.abs(diff) / 100).toFixed(2);
          values[diff > 0 ? balance.debit : balance.credit] = null;
        }
      }
      return { key: `new${seq++}`, id: null, values, titles, dirty: false };
    },
    [defaults, carry, balance],
  );

  const [rows, setRows] = useState<EditRow[]>(() => {
    const saved = initial.map(toEdit);
    return [...saved, ...(readOnly || saved.length ? [] : [blankFor(saved)])];
  });
  // poslední stav pro obsluhu kláves (hodnota z pole data se zapíše až těsně před uložením)
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  const tbody = useRef<HTMLTableSectionElement>(null);

  // sloupce: pole se stejným gridColumn v jednom sloupci
  const columns = useMemo(() => {
    const out: Column[] = [];
    for (const f of metas) {
      if (f.name === parentField) continue;
      const last = out[out.length - 1];
      if (f.gridColumn && last?.key === f.gridColumn) last.fields.push(f);
      else
        out.push({
          key: f.gridColumn ?? f.name,
          label: f.label,
          fields: [f],
          // aspoň na nadpis (krátké číslo s dlouhým nadpisem: Koeficient nákladů) + ikona menu sloupce, nejvýš 200 px
          width: Math.max(columnWidth(f), Math.min(200, Math.round(f.label.length * 7.2) + 44)),
        });
    }
    // nejdelší textový sloupec (popis, text) bere volné místo, aby mřížka vyplnila šířku formuláře
    // a nepůsobila úzce vedle ostatních skupin polí; `TEXT_WIDTH` je jeho minimum.
    // Na širokém monitoru ji drží v mezích sám formulář, ne mřížka.
    const texts = out.filter((c) => c.fields[0].kind === "string" && (c.fields[0].maxLength ?? 0) >= 100);
    const wide = texts.sort((a, b) => (b.fields[0].maxLength ?? 0) - (a.fields[0].maxLength ?? 0))[0];
    if (wide) {
      wide.width = TEXT_WIDTH;
      wide.flex = true;
    }
    return out;
  }, [metas, parentField]);

  // omezení výběru odkazu (lookupFilter) z hodnot řádku, prázdné z hlavičky (inherit) — jinak nabídka ze všech záznamů
  const withDefaults = (values: Values): Values => {
    const out: Values = { ...values };
    for (const [k, v] of Object.entries(defaults)) if (out[k] === null || out[k] === undefined || out[k] === "") out[k] = v;
    return out;
  };
  // pole, která se plní sama (číslo dokladu, datum z hlavičky): Tab je přeskočí
  const autoCols = useMemo(() => new Set([balance?.group, ...Object.keys(defaults).filter((k) => k === "date")].filter(Boolean) as string[]), [balance, defaults]);
  // Enter skočí na další řádek do prvního sloupce, který se nepřebírá
  const entryCol = useMemo(() => Math.max(0, columns.findIndex((c) => !autoCols.has(c.key) && !(carry ?? []).includes(c.key) && !c.fields.some((f) => f.readOnly))), [columns, autoCols, carry]);
  // po otevření dokladu: kurzor do posledního řádku na první pole, které se neplní samo (deník: Druh účtu)
  const firstCol = useMemo(() => Math.max(0, columns.findIndex((c) => !autoCols.has(c.key) && !c.fields.some((f) => f.readOnly))), [columns, autoCols]);
  useEffect(() => {
    // dotykový telefon: ne (stránka by odskočila k řádkům a vyjela by klávesnice)
    if (readOnly || window.matchMedia("(max-width: 768px), (pointer: coarse)").matches) return;
    const t = setTimeout(() => {
      const trs = tbody.current?.querySelectorAll("tr[data-row]");
      const el = trs?.[trs.length - 1]?.querySelectorAll("td")[firstCol + 1]?.querySelector<HTMLElement>("input:not([type=checkbox]), select");
      el?.focus();
    }, 250);
    return () => clearTimeout(t);
    // jen při otevření
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reload = useCallback(async () => {
    const r = await listAction(objectId, { filter: { [parentField]: parentId }, sort: sortField, dir: "asc", pageSize: 2000 });
    if (!r.ok) return;
    // rozpracované (neuložené) řádky zachovat
    setRows((cur) => {
      const pending = cur.filter((x) => x.dirty);
      const saved = r.data.rows.map(toEdit).map((x) => pending.find((p) => p.id === x.id) ?? x);
      const fresh = pending.filter((p) => !p.id);
      // rozpracovaný prázdný řádek nechat; nový se přidá až šipkou ↓ / tlačítkem (prázdný doklad má jeden hned)
      const keepBlank = cur.filter((x) => !x.id && !x.dirty);
      return [...saved, ...fresh, ...(readOnly || fresh.length ? [] : keepBlank.length ? keepBlank.slice(0, 1) : saved.length ? [] : [blankFor(saved)])];
    });
  }, [objectId, parentField, parentId, sortField, readOnly, blankFor]);

  const update = (key: string, patch: Partial<EditRow>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  // náhled po řádcích: co uložení doplní (číslo dokladu, datum, protiúčet…) — vidět hned
  const fieldNames = useMemo(() => columns.flatMap((c) => c.fields.map((f) => f.name)), [columns]);
  const pre = useRef(new Map<string, { auto: Set<string>; prov: Set<string>; timer?: ReturnType<typeof setTimeout>; seq: number }>());
  const preOf = (key: string) => {
    let x = pre.current.get(key);
    if (!x) pre.current.set(key, (x = { auto: new Set(), prov: new Set(), seq: 0 }));
    return x;
  };
  const previewRow = useCallback(
    (key: string, delay = 200) => {
      if (readOnly) return;
      const st = preOf(key);
      if (st.timer) clearTimeout(st.timer);
      st.timer = setTimeout(async () => {
        const row = rowsRef.current.find((r) => r.key === key);
        if (!row) return;
        const my = ++st.seq;
        const input: Values = { [parentField]: parentId };
        for (const k of fieldNames) if (!st.auto.has(k)) input[k] = typeof row.values[k] === "string" && /^-?[\d\s]+,\d+$/.test(String(row.values[k])) ? String(row.values[k]).replace(/\s/g, "").replace(",", ".") : (row.values[k] ?? null);
        const r = await previewRecordAction(objectId, row.id, input);
        if (!r.ok || my !== st.seq) return;
        setRows((cur) =>
          cur.map((x) => {
            if (x.key !== key) return x;
            const values = { ...x.values };
            const titles = { ...x.titles };
            for (const k of fieldNames) {
              const v = r.data.values[k];
              const empty = values[k] === null || values[k] === undefined || values[k] === "";
              if (!empty && !st.auto.has(k)) continue;
              if (v === null || v === undefined || v === "") continue;
              values[k] = v;
              st.auto.add(k);
              if (r.data.titles[k]) titles[k] = r.data.titles[k];
            }
            st.prov = new Set(r.data.provisional.filter((k) => st.auto.has(k)));
            return { ...x, values, titles };
          }),
        );
      }, delay);
    },
    [objectId, parentField, parentId, fieldNames, readOnly],
  );
  // nový prázdný řádek: hned ukázat číslo dokladu a doplněné hodnoty
  const blankKey = rows.find((r) => !r.id && !r.dirty)?.key;
  useEffect(() => {
    if (blankKey) previewRow(blankKey, 0);
  }, [blankKey, previewRow]);

  const save = async (key: string) => {
    const row = rowsRef.current.find((r) => r.key === key);
    if (!row || !row.dirty || readOnly) return true;
    const values: Values = {};
    for (const c of columns) for (const f of c.fields) if (!f.readOnly) values[f.name] = typeof row.values[f.name] === "string" && f.kind === "decimal" ? String(row.values[f.name]).replace(/\s/g, "").replace(",", ".") || null : (row.values[f.name] ?? null);
    // pole z podrobností a dimenze (nejsou ve sloupcích mřížky)
    for (const d of details ?? []) for (const f of d.fields) if (!f.readOnly) values[f.name] = row.values[f.name] ?? null;
    for (const d of dims?.defs ?? []) for (const p of [dims!.main, dims!.offset].filter(Boolean)) values[`${p}${d.slot}`] = row.values[`${p}${d.slot}`] || null;
    // předběžné číslo dokladu z náhledu neposílat — přidělí ho uložení (posune řadu)
    for (const k of pre.current.get(row.key)?.prov ?? []) delete values[k];
    values[parentField] = parentId;
    const res = await saveRecordAction(objectId, row.id, values, row.version);
    if (!res.ok) {
      update(row.key, { error: [res.message, ...Object.values(res.errors ?? {})].filter(Boolean).join(" · ") });
      return false;
    }
    update(row.key, { dirty: false, error: undefined, id: String(res.data.id) });
    await reload();
    onChanged?.();
    return true;
  };

  // rozepsaný řádek hlásit hlídání odchodu: odchod ze stránky se zeptá a Uložit ho uloží
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    const id = `${objectId}:${parentId}`;
    return registerDirtyGrid(id, {
      dirty: () => rowsRef.current.some((r) => r.dirty),
      save: async () => {
        for (const r of rowsRef.current) if (r.dirty) await saveRef.current(r.key);
      },
    });
  }, [objectId, parentId]);


  const focusCell = (rowIdx: number, colIdx: number) =>
    requestAnimationFrame(() => {
      const trs = [...(tbody.current?.querySelectorAll("tr[data-row]") ?? [])];
      const tr = trs[Math.max(0, Math.min(rowIdx, trs.length - 1))];
      // první sloupec je zaškrtnutí řádku
      const el = tr?.querySelectorAll("td")[colIdx + (readOnly ? 0 : 1)]?.querySelector<HTMLElement>("input:not([type=checkbox]), select, button");
      el?.focus();
      if (el instanceof HTMLInputElement) el.select();
    });
  const rowIndex = (key: string) => [...(tbody.current?.querySelectorAll("tr[data-row]") ?? [])].findIndex((t) => t.getAttribute("data-row") === key);

  const onKey = async (e: React.KeyboardEvent, row: EditRow, colIdx: number) => {
    const t = e.target as HTMLElement;
    const combo = t.getAttribute("role") === "combobox";
    const expanded = combo && t.getAttribute("aria-expanded") === "true";
    // Ctrl+Shift+D = dialog dimenzí řádku
    if (dims && e.ctrlKey && e.shiftKey && (e.key === "D" || e.key === "d")) {
      e.preventDefault();
      setDimRow(row.key);
      return;
    }
    // Enter: ve výběru s otevřenou nabídkou vybírá, jinak další pole řádku (na posledním uloží řádek)
    if (e.key === "Enter" && !expanded) {
      e.preventDefault();
      // hodnota pole (datum se převádí při Enteru) se do stavu propíše až po vykreslení
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const tr = (e.target as HTMLElement).closest("tr");
      const inputs = [...(tr?.querySelectorAll<HTMLElement>("input:not([type=checkbox]), select") ?? [])].filter((x) => x.tabIndex !== -1);
      const at = inputs.findIndex((x) => x === e.target || x.contains(e.target as Node));
      // Shift+Enter = předchozí pole (jako Shift+Tab)
      if (e.shiftKey) {
        if (at > 0) {
          inputs[at - 1].focus();
          if (inputs[at - 1] instanceof HTMLInputElement) (inputs[at - 1] as HTMLInputElement).select();
        }
      } else if (at >= 0 && at + 1 < inputs.length) {
        inputs[at + 1].focus();
        if (inputs[at + 1] instanceof HTMLInputElement) (inputs[at + 1] as HTMLInputElement).select();
      } else await save(row.key);
      return;
    }
    // ↓ na posledním řádku: uložit a přidat nový řádek (číslo dokladu podle vyrovnanosti)
    if (e.key === "ArrowDown" && !e.altKey && !expanded && (t.tagName !== "SELECT" || e.ctrlKey) && rowIndex(row.key) === (tbody.current?.querySelectorAll("tr[data-row]").length ?? 0) - 1) {
      e.preventDefault();
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      if (!row.id && !rowsRef.current.find((x) => x.key === row.key)?.dirty) return;
      // nový řádek začíná účtem (první pole, které se nepřebírá)
      await addRow(row.key);
      return;
    }
    // Alt+šipka nechat výběru (rozbalí nabídku), jinak šipky = o řádek výš / níž
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey && !expanded && (t.tagName !== "SELECT" || e.ctrlKey)) {
      e.preventDefault();
      // opuštěním řádku se uloží (onBlur řádku)
      focusCell(rowIndex(row.key) + (e.key === "ArrowDown" ? 1 : -1), colIdx);
    }
  };

  /** Uložit řádek (pokud je rozpracovaný) a přidat nový pod něj. */
  const addRow = async (fromKey?: string, colIdx?: number) => {
    if (fromKey && !(await save(fromKey))) return;
    await new Promise((r) => setTimeout(r, 0));
    setRows((cur) => (cur.some((x) => !x.id && !x.dirty) ? cur : [...cur, blankFor(cur)]));
    requestAnimationFrame(() => focusCell(rowsRef.current.length, colIdx ?? entryCol));
  };

  // vybraný (aktivní) řádek: podrobnosti pod mřížkou
  const [active, setActive] = useState<string | null>(null);
  const activeRow = rows.find((r) => r.key === active) ?? null;
  const [tab, setTab] = useState("lines");
  const detailRef = useRef<HTMLDivElement>(null);
  const savedRows = rows.filter((r) => r.id);
  // vybraný uložený řádek, jinak poslední uložený (prázdný nový řádek podrobnosti nemá)
  const current = (activeRow?.id ? activeRow : null) ?? savedRows[savedRows.length - 1] ?? null;
  // záložka podrobností: kurzor do prvního pole vybraného řádku
  const openTab = (v: string) => {
    if (v !== "lines" && current && activeRow?.key !== current.key) setActive(current.key);
    setTab(v);
    if (v !== "lines") setTimeout(() => detailRef.current?.querySelector<HTMLElement>("input, select, button")?.focus(), 60);
  };
  // šipky ↑/↓ v podrobnostech = předchozí / další řádek (rozpracovaný se uloží)
  const stepRow = async (dir: 1 | -1) => {
    if (!current) return;
    const i = savedRows.findIndex((r) => r.key === current.key);
    const next = savedRows[i + dir];
    if (!next) return;
    if (current.dirty) await save(current.key);
    setActive(next.key);
    setTimeout(() => detailRef.current?.querySelector<HTMLElement>("input, select, button")?.focus(), 30);
  };
  const [dimRow, setDimRow] = useState<string | null>(null);
  const dimTarget = rows.find((r) => r.key === dimRow) ?? null;
  const patchRow = (key: string, patch: Values) =>
    setRows((cur) => cur.map((r) => (r.key === key ? { ...r, values: { ...r.values, ...patch }, dirty: true, error: undefined } : r)));
  const applyDims = async (key: string, patch: Values) => {
    patchRow(key, patch);
    setDimRow(null);
    await new Promise((r) => setTimeout(r, 0));
    await save(key);
  };

  const totals = useMemo(() => {
    const t: Record<string, number> = {};
    for (const c of columns) {
      const f = c.fields[0];
      if (f.kind !== "decimal" || f.noTotal) continue;
      t[c.key] = rows.reduce((a, r) => a + (r.id ? num(r.values[f.name]) : 0), 0);
    }
    return t;
  }, [rows, columns]);

  // výběr řádků (zaškrtnutí na začátku řádku, Shift = rozsah) a hromadné mazání
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // řazení a hledání v řádcích — jen pohled, pořadí řádků dokladu se nemění; nové (neuložené) řádky vždy dole
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const cellText = useCallback(
    (r: EditRow, c: Column) =>
      c.fields
        .map((f) => {
          const v = r.values[f.name];
          return f.kind === "ref" ? (r.titles[f.name] ?? "") : f.kind === "enum" ? (f.options?.find((o) => o.value === v)?.label ?? "") : f.kind === "date" ? formatDateInput(v, lang) : f.kind === "datetime" ? formatDateTimeInput(v, lang) : String(v ?? "");
        })
        .join(" "),
    [lang],
  );
  const shownRows = useMemo(() => {
    const fold = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const words = fold(q).split(/\s+/).filter(Boolean);
    let out = words.length ? rows.filter((r) => !r.id || r.dirty || words.every((w) => fold(columns.map((c) => cellText(r, c)).join(" ")).includes(w))) : rows;
    for (const [key, expr] of Object.entries(filters)) {
      const c = columns.find((x) => x.key === key);
      if (!c) continue;
      out = out.filter((r) => {
        if (!r.id || r.dirty) return true;
        const f = c.fields.find((x) => r.values[x.name] !== null && r.values[x.name] !== undefined && r.values[x.name] !== "") ?? c.fields[0];
        return matchesFilter(f.kind, expr, { text: cellText(r, c), raw: r.values[f.name] });
      });
    }
    if (sort) {
      const c = columns.find((x) => x.key === sort.key);
      if (c) {
        const f = c.fields[0];
        const key = (r: EditRow): string | number => {
          const field = c.fields.find((x) => r.values[x.name] !== null && r.values[x.name] !== undefined && r.values[x.name] !== "") ?? f;
          const v = r.values[field.name];
          if (field.kind === "decimal" || field.kind === "int") return v === null || v === undefined || v === "" ? Number.NEGATIVE_INFINITY : num(v);
          if (field.kind === "ref") return fold(r.titles[field.name] ?? "");
          return fold(String(v ?? ""));
        };
        const saved = out.filter((r) => r.id);
        const fresh = out.filter((r) => !r.id);
        out = [...saved.sort((a, b) => (key(a) < key(b) ? -sort.dir : key(a) > key(b) ? sort.dir : 0)), ...fresh];
      }
    }
    return out;
  }, [rows, q, sort, filters, columns, cellText]);
  const toggleSort = (key: string) => setSort((cur) => (!cur || cur.key !== key ? { key, dir: 1 } : cur.dir === 1 ? { key, dir: -1 } : null));
  const [bulkError, setBulkError] = useState<string>();
  const lastPick = useRef<string | null>(null);
  const savedIds = rows.filter((r) => r.id).map((r) => r.id!);
  const pick = (id: string, on: boolean, range: boolean) => {
    const a = lastPick.current ? savedIds.indexOf(lastPick.current) : -1;
    const b = savedIds.indexOf(id);
    const ids = range && a >= 0 ? savedIds.slice(Math.min(a, b), Math.max(a, b) + 1) : [id];
    lastPick.current = id;
    setSelected((cur) => {
      const n = new Set(cur);
      for (const x of ids) {
        if (on) n.add(x);
        else n.delete(x);
      }
      return n;
    });
  };
  const removeSelected = async () => {
    const ids = savedIds.filter((x) => selected.has(x));
    if (!ids.length) return;
    const res = await withBusy({ kind: "delete", n: ids.length }, () => deleteRecordsAction(objectId, ids));
    if (!res.ok) return setBulkError(res.message);
    setBulkError(undefined);
    setSelected(new Set());
    await reload();
    onChanged?.();
  };

  // vložení z Excelu: od vybrané buňky doprava a dolů, přes konec řádků se zakládají nové
  const [pasteAsk, setPasteAsk] = useState<PastePlan | null>(null);
  const [pasteErrors, setPasteErrors] = useState<string[] | null>(null);
  const pasting = useRef(false);
  const onPaste = async (e: React.ClipboardEvent, row: EditRow, colIdx: number) => {
    if (readOnly || !labels.paste) return;
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\r\n]/.test(text)) return;
    const table = parseClipboardTable(text);
    // jediná buňka (Excel za ni přidá konec řádku) = běžné vložení do pole
    if (!table.length || (table.length === 1 && table[0].length === 1)) return;
    e.preventDefault();
    if (pasting.current) return;
    const { cols, rows: data } = pasteColumns(table, columns.map((c) => c.label), colIdx);
    if (!data.length) return;
    if (cols.some((c) => c !== null && c >= columns.length)) return setPasteErrors([labels.paste.tooWide]);
    if (data.length > PASTE_MAX_ROWS) return setPasteErrors([labels.paste.tooMany]);
    setPasteErrors(null);
    const at = shownRows.findIndex((r) => r.key === row.key);
    const targets = row.id ? shownRows.slice(at, at + data.length).filter((r) => r.id) : [];
    const plan: PastePlan = { cols, rows: data, head: data.length < table.length, fromKey: row.key, targets: targets.map((r) => r.key) };
    // rozepsaná změna uloženého řádku se napřed uloží (vkládá se do aktuální verze)
    for (const r of targets) if (r.dirty && !(await save(r.key))) return;
    if (targets.length) setPasteAsk(plan);
    else await runPaste(plan);
  };
  const runPaste = async (plan: PastePlan) => {
    const L = labels.paste;
    if (!L || pasting.current) return;
    pasting.current = true;
    const fresh = rowsRef.current.find((r) => r.key === plan.fromKey && !r.id);
    const typed = !!fresh?.dirty;
    try {
      const pasted = new Set(plan.cols.flatMap((c) => (c === null ? [] : columns[c].fields.map((f) => f.name))));
      const amounts = balance ? [balance.debit, balance.credit] : [];
      // částka z dorovnání nesmí zůstat vedle vložené částky na druhé straně
      const skip = new Set(amounts.some((a) => pasted.has(a)) ? amounts : []);
      const values = (v: Values, without: (k: string) => boolean) =>
        Object.fromEntries(Object.entries(v).filter(([k, x]) => !without(k) && x !== null && x !== undefined && x !== "" && typeof x !== "object").map(([k, x]) => [k, typeof x === "string" && /^-?[\d\s]+,\d+$/.test(x) ? x.replace(/\s/g, "").replace(",", ".") : x]));
      const prev = rowsRef.current.filter((r) => r.id).at(-1);
      const carried: Values = { ...defaults };
      for (const f of carry ?? []) carried[f] = prev?.values[f] ?? carried[f];
      // prázdná buňka vloženého sloupce zůstane prázdná, nepřebírá se z předchozího řádku
      const base = values(carried, (k) => pasted.has(k) && !(k in defaults));
      // rozepsaný nový řádek, do kterého se vkládá: co v něm už je, bez hodnot z náhledu (doplní je uložení)
      const auto = pre.current.get(plan.fromKey)?.auto ?? new Set<string>();
      const own = fresh && typed ? values(fresh.values, (k) => auto.has(k) || skip.has(k)) : undefined;
      // během vkládání ho opuštění řádku nesmí uložit podruhé
      if (fresh && typed) update(fresh.key, { dirty: false });
      const res = await withBusy({ kind: "text", text: L.busy }, () =>
        pasteLinesAction(objectId, {
          parentField,
          parentId,
          columns: plan.cols.map((c) => (c === null ? [] : columns[c].fields.map((f) => f.name))),
          base,
          rows: plan.rows.map((cells, i) => {
            const t = plan.targets[i] ? rowsRef.current.find((r) => r.key === plan.targets[i]) : undefined;
            return { id: t?.id ?? null, version: t?.version, cells, ...(i === 0 && own ? { base: own } : {}) };
          }),
        }),
      );
      if (!res.ok || res.data.errors.length) {
        if (fresh && typed) update(fresh.key, { dirty: true });
        setPasteErrors(res.ok ? res.data.errors.map((x) => `${L.row.replace("{n}", String(x.row + (plan.head ? 1 : 0)))}${x.column ? ` · ${x.column}` : ""}: ${x.message}`) : [res.message]);
        return;
      }
      if (fresh) setRows((cur) => cur.filter((r) => r.key !== fresh.key));
      // nové řádky označit: Smazat vezme vložení zpět
      setSelected(new Set(res.data.ids));
      toast(L.done.replace("{created}", String(res.data.created)).replace("{updated}", String(res.data.updated)));
      for (const w of res.data.warnings) toast(w, "warning");
      await reload();
      onChanged?.();
    } catch (e) {
      if (fresh && typed) update(fresh.key, { dirty: true });
      throw e;
    } finally {
      pasting.current = false;
    }
  };

  const diffs = useMemo(() => groupDiffs(rows, balance), [rows, balance]);

  const cell = (row: EditRow, c: Column, colIdx: number) => {
    // visibleWhen v mřížce jen vybírá mezi poli sdíleného sloupce; samostatné pole zůstane (Množství u výkazu)
    const f = c.fields.length === 1 ? c.fields[0] : (c.fields.find((x) => visible(x, row.values)) ?? null);
    if (!f) return null;
    const v = row.values[f.name];
    const set = (value: unknown, title?: string) => {
      const st = preOf(row.key);
      st.auto.delete(f.name);
      st.prov.delete(f.name);
      update(row.key, { values: { ...row.values, [f.name]: value }, titles: title !== undefined ? { ...row.titles, [f.name]: title } : row.titles, dirty: true, error: undefined });
      if (triggersPreview(f.kind)) previewRow(row.key);
    };
    if (readOnly || f.readOnly) {
      const shown = f.kind === "ref" ? gridTitle(f, row.titles[f.name] ?? "") : f.kind === "date" ? formatDateInput(v, lang) : f.kind === "datetime" ? formatDateTimeInput(v, lang) : f.kind === "enum" ? f.options?.find((o) => o.value === v)?.label : f.kind === "decimal" && v !== null && v !== undefined && v !== "" ? nf.format(Number(v)) : v;
      return (
        <div className={`${s.ro} ${f.kind === "decimal" ? s.num : ""}`} title={f.kind === "ref" ? (row.titles[f.name] ?? undefined) : undefined}>
          {String(shown ?? "")}
        </div>
      );
    }
    const skip = autoCols.has(c.key) ? { tabIndex: -1 } : {};
    const common = { onKeyDown: (e: React.KeyboardEvent) => void onKey(e, row, colIdx), ...skip };
    switch (f.kind) {
      case "enum":
        return (
          <Select size="small" value={String(v ?? "")} onChange={(_, d) => set(d.value || null)} {...common} aria-label={f.label}>
            {!f.mandatory && <option value="">—</option>}
            {f.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        );
      case "ref":
        return (
          <div onKeyDown={common.onKeyDown} title={row.titles[f.name] ?? undefined}>
            <RefCombobox compact f={f} where={lookupWhere(f, withDefaults(row.values))} value={String(v ?? "")} title={gridTitle(f, row.titles[f.name] ?? "")} disabled={false} openLabel={labels.open} onBeforeOpen={() => (row.dirty ? save(row.key) : undefined)} onChange={(_, value, title) => set(value, title)} />
          </div>
        );
      case "bool":
        return <Checkbox checked={!!v} onChange={(_, d) => set(!!d.checked)} aria-label={f.label} />;
      case "date":
      case "datetime":
        return <DateInput size="small" autoComplete="off" lang={lang} time={f.kind === "datetime"} value={(v as string) ?? null} onChange={(iso) => set(iso)} {...common} aria-label={f.label} />;
      case "decimal":
      case "int":
        return <Input size="small" inputMode="decimal" autoComplete="off" value={v === null || v === undefined ? "" : String(v)} input={{ style: { textAlign: "right" } }} onChange={(_, d) => set(d.value)} {...common} aria-label={f.label} />;
      default:
        return <Input size="small" autoComplete="off" style={{ width: "100%" }} value={String(v ?? "")} onChange={(_, d) => set(d.value)} {...common} aria-label={f.label} />;
    }
  };

  const groupOpen = (r: EditRow) => !!balance && !!r.id && (diffs.get(String(r.values[balance.group] ?? "")) ?? 0) !== 0;

  const tabsBar = (
    <div className={s.tabsBar}>
      <TabList selectedValue={tab} onTabSelect={(_, d) => openTab(String(d.value))}>
        <Tab value="lines">{labels.linesTab ?? "Řádky"}</Tab>
        {(details ?? []).map((d, i) => (
          <Tab key={i} value={String(i)} disabled={!current}>
            {d.label}
          </Tab>
        ))}
        {dims && labels.dims && (
          <Tab value="dims" disabled={!current}>
            {labels.dims.tab}
          </Tab>
        )}
      </TabList>
      <span style={{ flex: 1 }} />
      {/* vlastní tlačítka sekce (Import, akce řádku) napřed, ať dvojice Nový a Smazat drží ve všech sekcích
          stejné místo úplně vpravo; neaktivní místo mizející (mazání řádků je vedle jejich zakládání) */}
      {rowActions?.({ lineId: current?.id ?? null, reload: () => void reload() })}
      {toolbar}
      {!readOnly && (
        <>
          <Button size="small" appearance="subtle" icon={<Add20Regular />} disabled={rows.some((r) => !r.id)} onClick={() => void addRow()}>
            {labels.newLine ?? "Nový řádek"}
          </Button>
          <Button size="small" appearance="subtle" icon={<Delete20Regular />} disabled={selected.size === 0} onClick={() => void removeSelected()}>
            {selected.size > 1 ? `${labels.remove ?? "Smazat"} (${selected.size})` : (labels.remove ?? "Smazat")}
          </Button>
        </>
      )}
    </div>
  );

  if (tab !== "lines" && current)
    return (
      <div>
        {tabsBar}
        <div
          ref={detailRef}
          className={s.details}
          onKeyDown={(e) => {
            const t = e.target as HTMLElement;
            const expanded = t.getAttribute("aria-expanded") === "true";
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey && !expanded && t.tagName !== "SELECT") {
              e.preventDefault();
              void stepRow(e.key === "ArrowDown" ? 1 : -1);
            }
            // Esc z karty řádku: rozepsaný řádek se napřed uloží (dřív se mlčky zahodil)
            if (e.key === "Escape") {
              const dirty = current.dirty;
              const key = current.key;
              openTab("lines");
              if (dirty) void save(key);
            }
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node) && current.dirty) void save(current.key);
          }}
        >
          <Text weight="semibold" block style={{ padding: "8px 0" }}>
            {(labels.lineOf ?? "Řádek {n} z {count}").replace("{n}", String(savedRows.findIndex((r) => r.key === current.key) + 1)).replace("{count}", String(savedRows.length))}
            {" · "}
            {[current.values[balance?.group ?? ""], ...columns.flatMap((c) => c.fields.filter((f) => f.kind === "ref" && visible(f, current.values)).map((f) => current.titles[f.name])).slice(0, 1), current.values.text]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {tab !== "dims" && details?.[Number(tab)] && (
            <RecordForm
              groups={details[Number(tab)].sections ?? [{ label: "", fields: details[Number(tab)].fields }]}
              columns={4}
              values={current.values}
              titles={current.titles}
              errors={{}}
              readOnly={readOnly}
              openLabel={labels.open}
              onChange={(name, value, title, also) =>
                update(current.key, { values: { ...current.values, [name]: value, ...also }, titles: title !== undefined ? { ...current.titles, [name]: title } : current.titles, dirty: true, error: undefined })
              }
            />
          )}
          {tab === "dims" && dims && labels.dims && (
            <DimsEditor
              key={current.key}
              dims={dims}
              values={current.values}
              labels={labels.dims}
              onChange={(patch) => update(current.key, { values: { ...current.values, ...patch }, dirty: true, error: undefined })}
              onDone={() => void stepRow(1)}
            />
          )}
          <Text block className={s.hint} style={{ paddingTop: 8 }}>
            {labels.detailKeys ?? "↑/↓ = předchozí / další řádek · Esc = zpět na řádky"}
          </Text>
        </div>
        {dims && labels.dims && dimTarget && (
          <DimsDialog open dims={dims} values={dimTarget.values} labels={labels.dims} onOk={(patch) => void applyDims(dimTarget.key, patch)} onCancel={() => setDimRow(null)} />
        )}
      </div>
    );

  return (
    <div>
      {tabsBar}
      {(rows.filter((r) => r.id).length > 5 || Object.keys(filters).length > 0) && (
        <div className={s.filter}>
          <Input size="small" value={q} onChange={(_, d) => setQ(d.value)} placeholder={labels.search ?? "Hledat v řádcích"} aria-label={labels.search ?? "Hledat v řádcích"} style={{ width: 260 }} />
          {(q || sort || Object.keys(filters).length > 0) && (
            <Text size={200} className={s.hint}>
              {(labels.shown ?? "Zobrazeno {n} z {total}").replace("{n}", String(shownRows.filter((r) => r.id).length)).replace("{total}", String(rows.filter((r) => r.id).length))}
            </Text>
          )}
          {(q || sort || Object.keys(filters).length > 0) && (
            <Button
              size="small"
              appearance="subtle"
              onClick={() => {
                setQ("");
                setSort(null);
                setFilters({});
              }}
            >
              {labels.resetView ?? "Zrušit řazení a hledání"}
            </Button>
          )}
        </div>
      )}
      {pasteErrors && labels.paste && (
        <MessageBar intent="error" layout="multiline" style={{ marginBottom: 6 }}>
          <MessageBarBody>
            <MessageBarTitle>{labels.paste.failed}</MessageBarTitle>
            <div style={{ maxHeight: 160, overflow: "auto" }}>
              {pasteErrors.map((x, i) => (
                <div key={i}>{x}</div>
              ))}
            </div>
          </MessageBarBody>
          <MessageBarActions containerAction={<Button appearance="transparent" size="small" icon={<Dismiss20Regular />} aria-label={labels.paste.close} onClick={() => setPasteErrors(null)} />} />
        </MessageBar>
      )}
      {pasteAsk && labels.paste && (
        <Dialog open onOpenChange={(_, d) => !d.open && setPasteAsk(null)}>
          <DialogSurface>
            <DialogBody>
              <DialogTitle>{labels.paste.askTitle}</DialogTitle>
              <DialogContent>{labels.paste.askText.replace("{n}", String(pasteAsk.targets.length))}</DialogContent>
              <DialogActions>
                <Button onClick={() => setPasteAsk(null)}>{labels.paste.cancel}</Button>
                <Button
                  onClick={() => {
                    setPasteAsk(null);
                    void runPaste(pasteAsk);
                  }}
                >
                  {labels.paste.overwrite}
                </Button>
                <Button
                  appearance="primary"
                  onClick={() => {
                    setPasteAsk(null);
                    void runPaste({ ...pasteAsk, targets: [] });
                  }}
                >
                  {labels.paste.append}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
      <div className={s.wrap} style={{ maxHeight: "calc(100vh - 260px)" }}>
        <table
          className={s.table}
          // vyplní šířku formuláře; součet sloupců je minimum (užší obrazovka = posouvání do strany).
          // Volné místo bere sloupec `flex` (má width: auto, zbytek má pevné px a `table-layout: fixed`).
          style={{ width: "100%", minWidth: columns.reduce((a, c) => a + c.width, (readOnly ? 0 : 32) + (dims ? 40 : 8)) }}
        >
          <thead>
            <tr>
              {!readOnly && (
                <th className={s.th} style={{ width: 32 }}>
                  <Checkbox
                    aria-label={labels.selectAll ?? "Vybrat vše"}
                    checked={savedIds.length > 0 && savedIds.every((x) => selected.has(x)) ? true : selected.size ? "mixed" : false}
                    onChange={(_, d) => setSelected(d.checked === true ? new Set(savedIds) : new Set())}
                    tabIndex={-1}
                  />
                </th>
              )}
              {columns.map((c) =>
                gridLabels ? (
                  <th key={c.key} className={s.th} style={{ width: c.flex ? "auto" : c.width, padding: 0 }} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                    <ColumnMenu
                      col={{ ...c.fields[0], name: c.key, label: c.label, align: c.fields[0].kind === "decimal" || c.fields[0].kind === "int" ? "right" : c.fields[0].align }}
                      view={{ filters, sort: sort?.key, dir: sort?.dir === -1 ? "desc" : "asc" }}
                      labels={gridLabels}
                      onSort={(d) => setSort({ key: c.key, dir: d === "asc" ? 1 : -1 })}
                      onFilter={(v) =>
                        setFilters((cur) => {
                          const n = { ...cur };
                          if (v.trim()) n[c.key] = v;
                          else delete n[c.key];
                          return n;
                        })
                      }
                    />
                  </th>
                ) : (
                <th
                  key={c.key}
                  className={`${s.th} ${s.sortable} ${c.fields[0].kind === "decimal" ? s.num : ""}`}
                  style={{ width: c.flex ? "auto" : c.width }}
                  onClick={() => toggleSort(c.key)}
                  aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
                  title={labels.sortHint ?? "Seřadit (klikněte znovu pro opačné pořadí, potřetí zrušit)"}
                >
                  {c.label}
                  {sort?.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                </th>
                ),
              )}
              <th className={s.th} style={{ width: dims ? 40 : 8 }} />
            </tr>
          </thead>
          <tbody ref={tbody}>
            {shownRows.map((r) => (
              <RowView key={r.key} row={r} s={s} open={groupOpen(r)} picked={!!r.id && selected.has(r.id)} current={r.key === active} focusable={readOnly} onEnter={() => setActive(r.key)} onLeave={() => void save(r.key)}>
                {!readOnly && (
                  <td className={s.td} style={{ textAlign: "center" }}>
                    {r.id && (
                      <Checkbox
                        aria-label={labels.select ?? "Vybrat"}
                        checked={selected.has(r.id)}
                        tabIndex={-1}
                        onClick={(e) => {
                          e.preventDefault();
                          pick(r.id!, !selected.has(r.id!), e.shiftKey);
                        }}
                      />
                    )}
                  </td>
                )}
                {columns.map((c, i) => (
                  <td key={c.key} className={`${s.td} ${s.cell}`} onPaste={(e) => void onPaste(e, r, i)}>
                    {cell(r, c, i)}
                  </td>
                ))}
                <td className={`${s.td} row-tools`} style={{ whiteSpace: "nowrap" }}>
                  {!readOnly && dims && labels.dims && (
                    <Tooltip content={`${labels.dims.button} (Ctrl+Shift+D)`} relationship="label">
                      <Button size="small" appearance="subtle" tabIndex={-1} icon={<Tag20Regular />} onMouseDown={(e) => e.preventDefault()} onClick={() => setDimRow(r.key)} />
                    </Tooltip>
                  )}
                </td>
              </RowView>
            ))}
            {!rows.some((r) => r.id) && readOnly && (
              <tr>
                <td className={s.td} colSpan={columns.length + 1}>
                  <Text>{labels.empty}</Text>
                </td>
              </tr>
            )}
            <tr className={s.total}>
              {!readOnly && <td className={s.td} />}
              {columns.map((c, i) => (
                <td key={c.key} className={`${s.td} ${s.num}`}>
                  {i === 0 ? <span style={{ float: "left" }}>{labels.total}</span> : c.key in totals ? nf.format(totals[c.key]) : ""}
                </td>
              ))}
              <td className={s.td} />
            </tr>
          </tbody>
        </table>
      </div>
      {!readOnly && (selected.size > 0 || bulkError) && (
        <div className={s.hint} style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {selected.size > 0 && (
            <Button size="small" appearance="subtle" onClick={() => setSelected(new Set())}>
              {labels.clearSelection ?? "Zrušit výběr"}
            </Button>
          )}
          {bulkError && <span className={s.warn}>{bulkError}</span>}
        </div>
      )}
      {!readOnly && labels.paste && (
        <div className={s.hint}>
          <span className={s.keys}>{labels.paste.hint}</span>
        </div>
      )}
      {balance && rows.some((r) => r.id) && (
        <div className={s.hint}>
          {/* vyrovnanost hlídá Ověřit a Zaúčtovat; dole jen nápověda kláves */}
          {!readOnly && labels.keys ? <span className={s.keys}>{labels.keys}</span> : null}
        </div>
      )}
      {dims && labels.dims && dimTarget && (
        <DimsDialog open dims={dims} values={dimTarget.values} labels={labels.dims} onOk={(patch) => void applyDims(dimTarget.key, patch)} onCancel={() => setDimRow(null)} />
      )}
    </div>
  );
}

/** Řádek: uloží se, když z něj odejde fokus (klik jinam, Tab za poslední pole, šipka). */
function RowView({ row, s, open, picked, current, focusable, onEnter, onLeave, children }: { row: EditRow; s: ReturnType<typeof useStyles>; open: boolean; picked?: boolean; current?: boolean; focusable?: boolean; onEnter?: () => void; onLeave: () => void; children: React.ReactNode }) {
  return (
    <>
      <tr
        data-row={row.key}
        className={[row.error ? s.bad : row.dirty ? s.dirty : !row.id ? s.newRow : "", open ? s.open : "", picked ? s.picked : "", current ? s.current : ""].join(" ").trim() || undefined}
        // zaúčtovaný doklad nemá v řádku co zaostřit (jen texty), tak řádek vybere klik —
        // jinak by záložky Obecné a Dimenze pořád ukazovaly poslední řádek
        tabIndex={focusable ? 0 : undefined}
        onClick={onEnter}
        onFocus={onEnter}
        onBlur={(e) => {
          const to = e.relatedTarget as Node | null;
          // přechod do vyskakovacího výběru (combobox) není opuštění řádku
          if (to && (e.currentTarget.contains(to) || (to as HTMLElement).closest?.("[role=listbox]"))) return;
          // hodnota pole (datum) se propíše až po vykreslení
          requestAnimationFrame(() => onLeave());
        }}
      >
        {children}
      </tr>
      {row.error && (
        <tr>
          <td colSpan={99} className={s.err}>
            {row.error}
          </td>
        </tr>
      )}
    </>
  );
}
