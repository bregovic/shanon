"use client";

/**
 * Detail záznamu na celé stránce — pro doklady s řádky a akcemi (deník,
 * účetní doklad). Hlavička je formulář, řádky jsou grid + šuplík.
 */
import { withBusy } from "@/lib/busy";
import { toast } from "./toast";
import { useUnsavedGuard } from "./unsaved-guard";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  ToggleButton,
  Dialog,
  Field,
  Input,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  makeStyles,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  MessageBar,
  MessageBarBody,
  Tab,
  TabList,
  tokens,
  ToolbarDivider,
  Text,
  Textarea,
} from "@fluentui/react-components";
import { actionIcon } from "./action-icon";
import { DateInput } from "./date-input";
import QRCode from "qrcode";
import { PrintDialog, type PrintDialogLabels } from "./print-dialog";
import { printInFrame } from "@/lib/print-frame";
import { printHref } from "@/lib/station-print";
import { WorkflowBar, type WorkflowBarLabels } from "./workflow-bar";
import type { WorkflowBarData } from "@/server/workflow-bar";
import type { ActionIcon as ActionIconName } from "@/core/object";
import { Add24Regular, ArrowClockwise24Regular, ArrowDownload24Regular, ArrowUpload24Regular, Copy24Regular, Delete24Regular, DocumentPdf24Regular, DocumentSearch24Regular, Edit24Regular, Open24Regular, PanelRight24Regular, Print24Regular, QuestionCircle24Regular, Save24Regular } from "@fluentui/react-icons";
import { AttachmentPreview } from "./attachment-preview";
import { BulkEditButton } from "./bulk-edit";
import { PostingPreviewDrawer } from "./posting-preview";
import type { LineDims } from "./dims-dialog";
import { LineDimsPanel } from "./line-dims-panel";
import { ChevronDown20Regular, ChevronUp20Regular, People24Regular } from "@fluentui/react-icons";
import { bulkRecordAction, deleteRecordsAction, runRecordAction, runUploadAction, saveRecordAction, duplicateRecordAction, settleSaveAction } from "@/app/actions";
import { objectHref, type FieldMeta } from "@/lib/meta";
import type { UiLabels } from "@/server/ui";
import { DeleteDialog } from "./delete-dialog";
import { DocuRefButton } from "./docuref-panel";
import { HistoryButton } from "./history-panel";
import { RecordMailsButton } from "./record-mails-panel";
import { ImportButton } from "./import-dialog";
import { InlineLines } from "./inline-lines";
import { LinePickButton, type LinePickSpec } from "./line-pick";
import { SettleDialog } from "./settle-dialog";
import { MarkSettleDialog } from "./mark-settle-dialog";
import { StationDiag } from "./station-diag";
import { ActionBar, Crumbs, PageContent, Spacer, compactButtons } from "./page";
import { RecordDrawer } from "./record-drawer";
import { RecordForm, type FormGroup, type Values } from "./record-form";
import { useShortcuts } from "./shortcuts";
import { goBack } from "@/lib/nav-back";
import { triggersPreview, usePreview } from "./use-preview";
import { SmartGrid } from "./smart-grid";
import { Feed, type FeedSpec } from "./feed";

type Row = Record<string, unknown>;

export interface LineSpec {
  objectId: string;
  field: string;
  /** řádky odkazovaného záznamu (`lines[].via`): klíč místo id záznamu */
  parentKey?: string;
  label: string;
  titleField: string;
  columns: FieldMeta[];
  groups: FormGroup[];
  defaults: Values;
  editable: boolean;
  /** jen Smazat (přehled samostatných záznamů, `lines[].deletable`) */
  deletable?: boolean;
  /** menu Funkce u vybraného řádku (`lines[].settle`): Vyrovnat…, Zrušit vyrovnání */
  settle?: { menu: string; settle: string; clear: string };
  /** řádky jsou samostatné doklady — dvojklik otevře jejich stránku */
  overview: boolean;
  /** úprava přímo v mřížce (deník) */
  inline?: boolean;
  carry?: string[];
  balance?: { group: string; debit: string; credit: string; selfBalanced?: string | string[]; extra?: string };
  details?: { label: string; fields: FieldMeta[] }[];
  dims?: LineDims;
  /** řádek má akce — dvojklik otevře jeho stránku */
  openInPage?: boolean;
  /** hromadné akce nad vybranými řádky */
  bulkActions?: { id: string; label: string; icon?: ActionIconName }[];
  /** pole hromadné změny vybraných řádků (`ObjectDef.bulkEdit`) */
  bulkEdit?: FieldMeta[];
  /** funkce dokladu zopakovat nad mřížkou řádků (`lines[].parentActions`) */
  parentActions?: boolean;
  sortField?: string;
  /** diskuze jako proud příspěvků (`lines[].feed`) */
  feed?: FeedSpec;
  /** tlačítko Vybrat… (zaškrtávací seznam, `lines[].pick`) */
  pick?: LinePickSpec;
  /** výběr řádků vybraného řádku (`lines[].pick` objektu řádků: výdaj → Za koho) */
  rowPick?: { lineObject: string; spec: LinePickSpec; visibleWhen?: { field: string; in: unknown[] } };
  initial: { rows: Row[]; total: number; totals?: Record<string, string> };
}

export interface ObjectDetailProps {
  objectId: string;
  id: string | null;
  crumbs: { label: string; href?: string }[];
  groups: FormGroup[];
  values: Values;
  titles: Record<string, string>;
  version?: number;
  recordTitle: string;
  /** originál vedle formuláře (`ObjectDef.attachmentPreview`): výchozí zobrazení */
  attachmentPreview?: "open" | "closed";
  readOnly: boolean;
  /** přílohy jdou přidávat i k zamčenému dokladu */
  canAttach: boolean;
  canDelete: boolean;
  /** Duplikovat (i zamčený doklad — kopie je nový koncept) */
  canDuplicate?: boolean;
  /** kopie záznamu: pole klíče s původní hodnotou — uložit až po změně (pole → původní hodnota) */
  mustChange?: { fields: Record<string, string>; text: string };
  /** tisk podle šablony (Tiskové sestavy) */
  printHref?: string;
  /** další sestavy dokladu (šablona podle kódu, např. splátkový kalendář) — v nabídce Tisk */
  printExtras?: { code: string; label: string }[];
  /** Tisk rovnou do tiskárny, bez náhledu (účtenka — `PrintableDef.directPrint`) */
  printDirect?: boolean;
  /** texty tiskového dialogu */
  printDialog?: PrintDialogLabels;
  /** hlavička jako kompaktní pruh (deník), řádky přes celou stránku */
  compactHeader?: boolean;
  /** parametry (`isSingleton`): formulář jako seznam — řádek = parametr s popisem a hodnotou, hledání */
  parameters?: { search: string; none: string };
  collapseHeader?: boolean;
  /**
   * nový doklad s číselnou řadou a řádky: uloží se sám po vyplnění povinných
   * polí (výběr odběratele) — dostane číslo a hned jdou zadávat řádky
   */
  autoCreate?: boolean;
  /** text místo řádků u nového dokladu */
  newLinesHint?: string;
  actions: { id: string; label: string; icon?: ActionIconName; upload?: string; download?: boolean; disabled?: boolean; group?: "process" | "print" | "inquiry" | "more" | "dev"; confirm?: { value: string; text: string }; dialog?: "markSettle" | "stationDiag"; /** před spuštěním zadat datum (Označit jako zaplacené) nebo komentář (Zamítnout) */ input?: { name: string; label: string; kind?: "date" | "text" } }[];
  /** Náhled dokladu (zaúčtování nanečisto) — dokud jde zaúčtovat */
  postingPreview?: boolean;
  /** pole s číslem / kódem záznamu (souhrn sbalené hlavičky, klik = uložit nový doklad) */
  titleField?: string;
  /** Smazat se ukáže i u zamčeného dokladu (neaktivní) — rozložení lišty se nemění */
  showDelete?: boolean;
  lines: LineSpec[];
  /** proužek workflow (běh nad záznamem: krok, tlačítka řešitele, historie) */
  workflow?: { data: WorkflowBarData; labels: WorkflowBarLabels } | null;
  /** upozornění obsluh nad detailem (`ObjectHandlers.notice`) */
  notices?: { intent: "info" | "warning"; text: string }[];
  /** návod k agendě (Nápověda) */
  helpHref?: string;
  helpLabel?: string;
  /** související doklady (tlačítka v liště, neaktivní bez záznamů) */
  related?: { label: string; href: string; count: number }[];
  lang: string;
  labels: UiLabels;
}

const useStyles = makeStyles({
  card: {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: "20px 24px",
  },
  linesHead: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px", "@media (max-width: 768px)": { flexWrap: "wrap", gap: "4px", ...compactButtons } },
  // lišta akcí se záložkami pod hlavní lištou
  pane: {
    backgroundColor: tokens.colorNeutralBackground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    padding: "0 16px 4px",
  },
  paneButtons: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "2px", minHeight: "32px", paddingTop: "2px" },
  // originál dokladu vedle formuláře; na užší obrazovce pod sebou
  split: { display: "grid", gridTemplateColumns: "minmax(0, 3fr) minmax(320px, 2fr)", gap: "12px", alignItems: "start", "@media (max-width: 1100px)": { gridTemplateColumns: "minmax(0, 1fr)" } },
  splitMain: { display: "flex", flexDirection: "column", gap: "16px", minWidth: 0 },
  linesTitle: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, marginRight: "auto" },
});

/** Vyrovnat: dialog otevřených položek salda k vybranému řádku deníku. */
function SettleButton({ label, lineId, lang, onSaved }: { label: { menu: string; settle: string; clear: string }; lineId: string | null; lang: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const clear = async () => {
    if (!lineId) return;
    const r = await settleSaveAction(lineId, []);
    if (!r.ok) setError(r.message);
    else {
      setError(undefined);
      onSaved();
    }
  };
  return (
    <>
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <Button appearance="subtle" disabled={!lineId} title={error}>
            {label.menu} ▾
          </Button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem onClick={() => setOpen(true)}>{label.settle}…</MenuItem>
            <MenuItem onClick={() => void clear()}>{label.clear}</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>
      {error && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{error}</Text>}
      <SettleDialog lineId={lineId} open={open} lang={lang} onClose={() => setOpen(false)} onSaved={() => (setOpen(false), onSaved())} />
    </>
  );
}

/** funkce dokladu nad mřížkou řádků: běží nad dokladem (jeden doklad vzniká ze skupiny řádků) */
export type LineFunction = { id: string; label: string; icon?: React.ReactElement; disabled?: boolean; onClick: () => void };

function Lines({ spec, parentId, lang, labels, parentActions, functions }: { spec: LineSpec; parentId: string; lang: string; labels: UiLabels; parentActions?: ObjectDetailProps["actions"]; functions?: LineFunction[] }) {
  if (spec.feed) return <Feed spec={spec.feed} lineObject={spec.objectId} lineField={spec.field} label={spec.label} parentId={parentId} rows={spec.initial.rows} editable={spec.editable} lang={lang} sendEnabled={!!spec.feed.send && !!parentActions?.some((a) => a.id === spec.feed!.send!.action && !a.disabled)} />;
  return <GridLines spec={spec} parentId={parentId} lang={lang} labels={labels} functions={spec.parentActions ? functions : undefined} />;
}

/** vybraný řádek dokladu (dimenze pod řádky): uložení řádku stránku překreslí, výběr má zůstat */
const pickedLine = new Map<string, string>();

function GridLines({ spec, parentId, lang, labels, functions }: { spec: LineSpec; parentId: string; lang: string; labels: UiLabels; functions?: LineFunction[] }) {
  const s = useStyles();
  const pickKey = `${spec.objectId}:${parentId}`;
  const [focusLine] = useState(() => (spec.dims && !spec.inline ? pickedLine.get(pickKey) : undefined));
  const [selected, setSelected] = useState<Row[]>([]);
  useEffect(() => {
    if (selected.length === 1) pickedLine.set(pickKey, String(selected[0].id));
  }, [selected, pickKey]);
  const [confirmLines, setConfirmLines] = useState(false);
  const [reload, setReload] = useState(0);
  const [drawer, setDrawer] = useState<{ open: boolean; id: string | null; title: string }>({ open: false, id: null, title: "" });
  const [error, setError] = useState<string>();
  const router = useRouter();

  const open = (row: Row | null) =>
    setDrawer({ open: true, id: row ? String(row.id) : null, title: row ? String(row[spec.titleField] ?? spec.label) : "" });

  return (
    <section>
      {spec.inline && spec.pick && spec.editable && (
        <div style={{ marginBottom: 4 }}>
          <LinePickButton spec={spec.pick} lineObject={spec.objectId} parentId={parentId} />
        </div>
      )}
      {!spec.inline && (
      <div className={s.linesHead}>
        <div className={s.linesTitle}>{spec.label}</div>
        {spec.pick && spec.editable && <LinePickButton spec={spec.pick} lineObject={spec.objectId} parentId={parentId} onSaved={() => setReload((n) => n + 1)} />}
        {/* export řádků dokladu; import do vlastních řádků (rodič je pevný) */}
        {spec.editable && <ImportButton objectId={spec.objectId} labels={labels.importer} fixed={{ [spec.field]: parentId }} onDone={() => (setReload((n) => n + 1), router.refresh())} />}
        <Button
          appearance="subtle"
          icon={<ArrowDownload24Regular />}
          title={labels.export}
          aria-label={labels.export}
          onClick={() => (window.location.href = `/api/export/${spec.objectId}?filter=${encodeURIComponent(JSON.stringify({ [spec.field]: parentId }))}`)}
        />
        {(functions ?? []).map((f) => (
          <Button key={f.id} size="small" appearance="subtle" icon={f.icon} disabled={f.disabled} onClick={f.onClick}>
            {f.label}
          </Button>
        ))}
        {/* hromadné akce nad vybranými řádky */}
        {(spec.bulkActions ?? []).map((a) => (
          <Button
            key={a.id}
            appearance="primary"
            icon={actionIcon(a)}
            disabled={!selected.length}
            onClick={async () => {
              const r = await bulkRecordAction(spec.objectId, selected.map((x) => String(x.id)), a.id);
              if (!r.ok) setError(r.message);
              else if (r.data.errors?.length) setError(r.data.errors.join(" · "));
              else setError(undefined);
              setReload((n) => n + 1);
              router.refresh();
            }}
          >
            {a.label}
          </Button>
        ))}
        {spec.editable && !!spec.bulkEdit?.length && (
          <BulkEditButton
            objectId={spec.objectId}
            ids={selected.map((x) => String(x.id))}
            fields={spec.bulkEdit}
            labels={{ ...labels.bulkEdit, cancel: labels.drawer.cancel, open: labels.drawer.open }}
            onSaved={() => {
              setReload((n) => n + 1);
              router.refresh();
            }}
          />
        )}
        {spec.rowPick && !spec.inline && (
          <LinePickButton
            spec={spec.rowPick.spec}
            lineObject={spec.rowPick.lineObject}
            parentId={selected.length === 1 ? String(selected[0].id) : ""}
            disabled={selected.length !== 1}
            icon={<People24Regular />}
            onSaved={() => setReload((n) => n + 1)}
          />
        )}
        {(spec.editable || spec.deletable) && !spec.inline && (
          <>
            {spec.editable && (
              <>
                <Button icon={<Add24Regular />} onClick={() => open(null)}>
                  {labels.actions.new}
                </Button>
                <Button icon={<Edit24Regular />} disabled={selected.length !== 1} onClick={() => open(selected[0])}>
                  {labels.actions.edit}
                </Button>
              </>
            )}
            <Button icon={<Delete24Regular />} disabled={selected.length === 0} onClick={() => setConfirmLines(true)}>
              {labels.actions.delete}
            </Button>
            <DeleteDialog
              open={confirmLines}
              objectId={spec.objectId}
              ids={selected.map((x) => String(x.id))}
              labels={labels.actions}
              onClose={() => setConfirmLines(false)}
              onConfirm={async (ids) => {
                setConfirmLines(false);
                const r = await withBusy({ kind: "delete", n: ids.length }, () => deleteRecordsAction(spec.objectId, ids));
                if (!r.ok) setError(r.message);
                else {
                  setError(undefined);
                  setReload((n) => n + 1);
                  router.refresh();
                }
              }}
            />
          </>
        )}
      </div>
      )}
      {error && (
        <MessageBar intent="error" style={{ marginBottom: 8 }}>
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}
      {spec.inline ? (
        <InlineLines
          // výběr řádků (Vybrat…) změní řádky zvenčí: mřížka se načte znovu
          key={spec.pick ? spec.initial.rows.map((r) => String(r.id)).join(",") : undefined}
          toolbar={
            <>
              {/* funkce dokladu i tady: při pořizování řádků není potřeba chodit nahoru do lišty */}
              {(functions ?? []).map((f) => (
                <Button key={f.id} size="small" appearance="subtle" icon={f.icon} disabled={f.disabled} onClick={f.onClick}>
                  {f.label}
                </Button>
              ))}
              {spec.editable && <ImportButton objectId={spec.objectId} labels={labels.importer} fixed={{ [spec.field]: parentId }} onDone={() => (setReload((n) => n + 1), router.refresh())} />}
              <Button
                appearance="subtle"
                icon={<ArrowDownload24Regular />}
                title={labels.export}
                aria-label={labels.export}
                onClick={() => (window.location.href = `/api/export/${spec.objectId}?filter=${encodeURIComponent(JSON.stringify({ [spec.field]: parentId }))}`)}
              />
            </>
          }
          rowActions={spec.settle ? ({ lineId, reload }) => <SettleButton label={spec.settle!} lineId={lineId} lang={lang} onSaved={() => (reload(), router.refresh())} /> : undefined}
          objectId={spec.objectId}
          parentField={spec.field}
          parentId={parentId}
          columns={spec.columns}
          defaults={spec.defaults}
          initial={spec.initial.rows}
          sortField={spec.sortField}
          readOnly={!spec.editable}
          carry={spec.carry}
          balance={spec.balance}
          details={spec.details}
          dims={spec.dims}
          gridLabels={labels.grid}
          lang={lang}
          labels={{ open: labels.drawer.open, remove: labels.actions.delete, total: labels.grid.total ?? "Σ", empty: labels.grid.empty ?? "", unbalanced: labels.grid.linesUnbalanced, balanced: labels.grid.linesBalanced, keys: labels.grid.linesKeys, select: labels.grid.select, selectAll: labels.grid.selectAll, removeSelected: labels.grid.removeSelected, clearSelection: labels.grid.clearSelection, newLine: labels.grid.newLine, paste: labels.grid.paste, linesTab: spec.label || labels.grid.linesTab, lineOf: labels.grid.lineOf, detailKeys: labels.grid.detailKeys, search: labels.grid.linesSearch, shown: labels.grid.linesShown, resetView: labels.grid.linesReset, sortHint: labels.grid.linesSortHint, dims: labels.dims }}
          onChanged={() => router.refresh()}
        />
      ) : (
      <SmartGrid
        fill
        objectId={spec.objectId}
        columns={spec.columns}
        lang={lang}
        labels={labels.grid}
        initial={spec.initial}
        fixed={{ [spec.field]: parentId }}
        selectable={spec.editable || !!spec.bulkActions?.length || !!spec.dims}
        reloadKey={reload}
        focusId={focusLine && spec.initial.rows.some((r) => String(r.id) === focusLine) ? focusLine : undefined}
        maxHeight="420px"
        onOpen={spec.overview || spec.openInPage ? (row) => router.push(objectHref(spec.objectId, String(row.id))) : spec.editable ? open : undefined}
        onSelectionChange={setSelected}
      />
      )}
      {/* dimenze vybraného řádku pod mřížkou; jediný řádek dokladu se ukáže rovnou */}
      {!spec.inline && spec.dims && (() => {
        const lineId = selected.length === 1 ? String(selected[0].id) : !selected.length && spec.initial.rows.length === 1 ? String(spec.initial.rows[0].id) : null;
        return <LineDimsPanel key={`${lineId}:${reload}`} objectId={spec.objectId} lineId={lineId} titleField={spec.titleField} dims={spec.dims} readOnly={!spec.editable} labels={labels.dims} />;
      })()}
      {spec.editable && !spec.inline && (
        <RecordDrawer
          objectId={spec.objectId}
          id={drawer.id}
          open={drawer.open}
          title={drawer.title}
          groups={spec.groups}
          defaults={spec.defaults}
          fixed={{ [spec.field]: parentId }}
          pick={spec.rowPick}
          labels={labels.drawer}
          onClose={() => setDrawer((d) => ({ ...d, open: false }))}
          onSaved={() => {
            setDrawer((d) => ({ ...d, open: false }));
            setReload((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

/** Akce, která si vyžádá soubor (import výpisu apod.). */
function UploadButton({ label, accept, disabled, onFile }: { label: string; accept: string; disabled: boolean; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button icon={<ArrowUpload24Regular />} disabled={disabled} onClick={() => ref.current?.click()}>
        {label}
      </Button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
    </>
  );
}

export function ObjectDetailView(p: ObjectDetailProps) {
  const s = useStyles();
  const router = useRouter();
  // Obnovit (Shift+R): rozepsané změny přežijí i nové načtení stránky (jiná verze záznamu = nový mount)
  const stashKey = p.id ? `refresh:${p.objectId}:${p.id}` : null;
  const [restored] = useState<Values | null>(() => {
    if (!stashKey || typeof window === "undefined") return null;
    const raw = sessionStorage.getItem(stashKey);
    if (!raw) return null;
    sessionStorage.removeItem(stashKey);
    try {
      return JSON.parse(raw) as Values;
    } catch {
      return null;
    }
  });
  const changed = useRef<Set<string>>(new Set(Object.keys(restored ?? {})));
  const [values, setValues] = useState<Values>(() => ({ ...p.values, ...restored }));
  const [titles, setTitles] = useState(p.titles);
  const [linesKey, setLinesKey] = useState(0);
  // stejná verze záznamu (bez nového mountu): hodnoty ze serveru, rozepsané změny zůstanou
  const firstValues = useRef(p.values);
  useEffect(() => {
    if (firstValues.current === p.values) return;
    firstValues.current = p.values;
    // obnoveno bez nového mountu: odložené změny už nejsou potřeba (jinak by se vrátily při příštím otevření)
    if (stashKey) sessionStorage.removeItem(stashKey);
    setValues((v) => ({ ...p.values, ...Object.fromEntries([...changed.current].map((k) => [k, v[k]])) }));
    setTitles((x) => ({ ...p.titles, ...Object.fromEntries([...changed.current].filter((k) => k in x).map((k) => [k, x[k]])) }));
  }, [p.values, p.titles, stashKey]);
  const refresh = () => {
    if (stashKey && changed.current.size) sessionStorage.setItem(stashKey, JSON.stringify(Object.fromEntries([...changed.current].map((k) => [k, values[k] ?? null]))));
    setLinesKey((n) => n + 1);
    router.refresh();
  };
  const [errors, setErrors] = useState<Record<string, string>>(() => Object.fromEntries(Object.keys(p.mustChange?.fields ?? {}).map((f) => [f, p.mustChange!.text])));
  const [message, setMessage] = useState<{ intent: "error" | "success"; text: string }>();
  const [busy, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [posting, setPosting] = useState(false);
  const [printing, setPrinting] = useState(false);
  // šablona další sestavy (kód) pro tiskový dialog; null = výchozí šablona dokladu
  const [printTpl, setPrintTpl] = useState<string | null>(null);
  const printSrc = p.printHref && printTpl ? `${p.printHref}?template=${encodeURIComponent(printTpl)}` : p.printHref;
  // uložený doklad s mřížkou řádků (deník): hlavička sbalená do souhrnu, rozbalí se tlačítkem
  const collapsible = !!p.compactHeader && !!p.id && (p.lines.some((l) => l.inline) || (!!p.collapseHeader && p.lines.length > 0));
  const [headerOpen, setHeaderOpen] = useState(!collapsible);
  // náhled: číslo nového dokladu a hodnoty, které uložení doplní — vidět hned
  const allFields = useMemo(() => p.groups.flatMap((g) => g.fields), [p.groups]);
  const pv = usePreview(p.objectId, p.id, { fields: useMemo(() => allFields.map((f) => f.name), [allFields]), disabled: p.readOnly });
  const applyPreview = useCallback((vals: Values, t: Record<string, string>) => {
    setValues((v) => ({ ...v, ...vals }));
    setTitles((x) => ({ ...x, ...t }));
  }, []);
  // nový záznam: kurzor do prvního prázdného povinného pole (deník: Popis), ať jde rovnou psát
  useEffect(() => {
    if (p.id || p.readOnly) return;
    // kopie: kurzor na konec kódu (doplnit příponu)
    const key = Object.keys(p.mustChange?.fields ?? {})[0];
    if (key) {
      const t = setTimeout(() => {
        const el = document.querySelector<HTMLInputElement>(`[data-field="${key}"] input`);
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 150);
      return () => clearTimeout(t);
    }
    const f = allFields.find((x) => x.mandatory && !x.readOnly && (p.values[x.name] === null || p.values[x.name] === undefined || p.values[x.name] === ""));
    if (!f) return;
    const t = setTimeout(() => document.querySelector<HTMLElement>(`[data-field="${f.name}"] input, [data-field="${f.name}"] textarea`)?.focus(), 150);
    return () => clearTimeout(t);
    // jen při otevření nového záznamu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!p.id && !p.readOnly) pv.run(p.values, applyPreview, 0);
    // jen pro nový záznam při otevření
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // neuložené změny (změna pole uživatelem) — při odchodu dotaz Uložit / Neukládat / Zpět
  const dirtyRef = useRef(!!restored);
  const doSave = async (current: Values = values, stay = true): Promise<boolean> => {
    // kopie: klíč (kód) se musí změnit, jinak by šlo o tentýž záznam
    const same = Object.entries(p.mustChange?.fields ?? {}).filter(([f, orig]) => String(current[f] ?? "").trim() === orig.trim());
    if (!p.id && same.length) {
      setErrors((e) => ({ ...e, ...Object.fromEntries(same.map(([f]) => [f, p.mustChange!.text])) }));
      setMessage({ intent: "error", text: p.mustChange!.text });
      return false;
    }
    const editable = p.groups.flatMap((g) => g.fields).filter((f) => !f.readOnly);
    const v: Values = {};
    for (const f of editable) v[f.name] = current[f.name] ?? null;
    const res = await saveRecordAction(p.objectId, p.id, pv.strip(v), p.version);
    if (!res.ok) {
      setErrors(res.errors ?? {});
      setMessage({ intent: "error", text: res.message });
      return false;
    }
    dirtyRef.current = false;
    setErrors({});
    setMessage(undefined);
    const warns = (res.data as { _warnings?: string[] })._warnings;
    toast(warns?.length ? warns.join(" · ") : p.labels.actions.saved, warns?.length ? "warning" : "success");
    if (!stay) return true;
    if (!p.id) router.replace(objectHref(p.objectId, String(res.data.id)));
    else router.refresh();
    return true;
  };
  const save = (current: Values = values) => start(async () => void (await doSave(current)));
  const unsaved = useUnsavedGuard(() => dirtyRef.current && !p.readOnly, () => doSave(values, false));

  // Duplikovat: doklad s řadou se zkopíruje i s řádky, jinak nový záznam s předvyplněnými hodnotami
  const duplicate = () =>
    start(async () => {
      const r = await duplicateRecordAction(p.objectId, p.id!);
      if (!r.ok || !r.data) return setMessage({ intent: "error", text: r.ok ? "" : r.message });
      router.push("id" in r.data ? objectHref(p.objectId, r.data.id) : `${objectHref(p.objectId, "new")}?copy=${p.id}`);
    });

  // funkce dokladu zopakované nad mřížkou řádků (`lines[].parentActions`): zpracování + Náhled dokladu,
  // v pořadí z definice objektu. Běží nad dokladem, ne nad řádkem.
  const lineFunctions: LineFunction[] = [
    ...p.actions.filter((a) => (a.group ?? "process") === "process" && !a.upload && !a.download).map((a) => ({ id: a.id, label: a.label, icon: actionIcon(a), disabled: busy || !!a.disabled, onClick: () => act(a.id) })),
    ...(p.postingPreview && p.id ? [{ id: "posting", label: p.labels.posting.preview, icon: <DocumentSearch24Regular />, onClick: () => setPosting(true) }] : []),
  ];

  // nevratná akce s potvrzením opsáním hodnoty (Smazat firmu s daty)
  const [typed, setTyped] = useState<{ id: string; label: string; value: string; text: string; input: string; /** zadání z předchozího dialogu (datum) */ carry?: Record<string, string> } | null>(null);
  const [dialog, setDialog] = useState<"markSettle" | "stationDiag" | null>(null);
  // akce vrátila QR kód (QR platba přijaté faktury): obrázek + popisek
  const [qr, setQr] = useState<{ img: string; caption: string; title: string } | null>(null);
  // akce se zadáním data (Označit jako zaplacené): dialog s předvyplněným dneškem
  const [ask, setAsk] = useState<{ id: string; label: string; name: string; fieldLabel: string; value: string | null; text?: boolean } | null>(null);
  const act = (actionId: string, input?: Record<string, string>) => {
    const a = p.actions.find((x) => x.id === actionId);
    // akce s vlastním dialogem (Označit k vyrovnání)
    if (a?.dialog) return setDialog(a.dialog);
    if (a?.input && !input) {
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague" }).format(new Date());
      if (a.input.kind === "text") return setAsk({ id: a.id, label: a.label, name: a.input.name, fieldLabel: a.input.label, value: "", text: true });
      return setAsk({ id: a.id, label: a.label, name: a.input.name, fieldLabel: a.input.label, value: today });
    }
    if (a?.confirm && typed?.id !== actionId) return setTyped({ id: a.id, label: a.label, value: a.confirm.value, text: a.confirm.text, input: "", carry: input });
    setTyped(null);
    return start(async () => {
      // rozepsané změny (např. příjemce v konceptu e-mailu) uložit, ať akce pracuje s nimi
      if (dirtyRef.current && !p.readOnly && !(await doSave(values, false))) return;
      const res = await withBusy({ kind: "text", text: a?.label ?? "" }, () => runRecordAction(p.objectId, p.id!, actionId, input));
      if (res.ok && res.data?.warnings?.length) toast(res.data.warnings.join(" · "), "warning");
      if (res.ok && res.data?.message) toast(res.data.message, res.data.warn ? "warning" : "success");
      if (res.ok && res.data?.qr) {
        const { text, caption } = res.data.qr;
        void QRCode.toDataURL(text, { margin: 1, width: 280, errorCorrectionLevel: "M" }).then((img) => setQr({ img, caption, title: a?.label ?? "" }));
        return;
      }
      if (!res.ok) setMessage({ intent: "error", text: res.message });
      // stažení ze serveru (instalace Shanonu pro Windows): obyčejná navigace, ne stránka aplikace
      else if (res.data?.open?.startsWith("/api/")) {
        // instalátor si odkaz najde v záznamu o stažení, záložně ve schránce
        if (res.data.open.startsWith("/api/station/installer/")) void navigator.clipboard?.writeText(new URL(res.data.open, window.location.href).href).catch(() => undefined);
        window.location.assign(res.data.open);
      }
      else if (res.data?.open) router.push(res.data.open);
      else if (a?.confirm) router.push(objectHref(p.objectId));
      else {
        setMessage(undefined);
        router.refresh();
      }
    });
  };

  // stažení souboru (XML pro úřad, ISDOC…): chyba se ukáže v aplikaci, ne jako holá textová stránka
  const download = (actionId: string) =>
    start(async () => {
      const res = await fetch(`/api/download/${p.objectId}/${p.id}/${actionId}`);
      if (!res.ok) {
        setMessage({ intent: "error", text: (await res.text()).slice(0, 500) || res.statusText });
        return;
      }
      setMessage(undefined);
      const cd = res.headers.get("Content-Disposition") ?? "";
      const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] ?? /filename="?([^";]+)"?/i.exec(cd)?.[1] ?? actionId);
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      router.refresh();
    });

  const upload = (actionId: string, file: File) =>
    start(async () => {
      const fd = new FormData();
      fd.set("objectId", p.objectId);
      fd.set("id", p.id!);
      fd.set("actionId", actionId);
      fd.set("file", file);
      const res = await runUploadAction(fd);
      if (!res.ok) setMessage({ intent: "error", text: res.message });
      else {
        setMessage(undefined);
        toast(p.labels.actions.saved);
        router.refresh();
      }
    });

  const remove = () =>
    start(async () => {
      setConfirm(false);
      const res = await withBusy({ kind: "delete", n: 1 }, () => deleteRecordsAction(p.objectId, [p.id!]));
      if (!res.ok) setMessage({ intent: "error", text: res.message });
      else router.replace(objectHref(p.objectId));
    });

  // standard: Shift+S / Ctrl+S uložit, Shift+D smazat, Esc zpět na seznam
  // (když je otevřený šuplík řádku, zkratky patří jemu)
  const drawerOpen = () => !!document.querySelector(".fui-DrawerBody");
  // vybraná záložka lišty akcí — pamatuje se po objektech (localStorage)
  const [paneChosen, setPaneTab] = useState<string | null>(null);
  const paneStored = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return localStorage.getItem(`pane:${p.objectId}`) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const paneTab = paneChosen ?? paneStored;
  const choosePaneTab = (k: string) => {
    setPaneTab(k);
    try {
      localStorage.setItem(`pane:${p.objectId}`, k);
    } catch {
      /* bez localStorage */
    }
  };
  // originál vedle formuláře: volba se pamatuje po objektech
  const [previewChosen, setPreviewChosen] = useState<string | null>(null);
  const previewStored = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return localStorage.getItem(`preview:${p.objectId}`) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const preview = !!p.id && !!p.attachmentPreview && (previewChosen || previewStored || p.attachmentPreview) === "open";
  const showPreview = (on: boolean) => {
    const v = on ? "open" : "closed";
    setPreviewChosen(v);
    try {
      localStorage.setItem(`preview:${p.objectId}`, v);
    } catch {
      /* bez localStorage */
    }
  };
  useShortcuts(
    {
      save: !p.readOnly ? () => !drawerOpen() && save() : undefined,
      refresh: p.id ? () => !drawerOpen() && refresh() : undefined,
      delete: p.canDelete ? () => !drawerOpen() && setConfirm(true) : undefined,
      // Esc = zpět tam, odkud uživatel přišel (třeba z faktury na dodavatele), jinak na seznam
      escape: () => unsaved.guard(() => goBack(router, p.crumbs[p.crumbs.length - 1]?.href)),
    },
    !confirm,
  );

  return (
    <>
      <ActionBar>
        <Crumbs items={[...p.crumbs, { label: p.recordTitle }]} />
        <Spacer />
        {p.id && (
          <Button appearance="subtle" icon={<ArrowClockwise24Regular />} title={`${p.labels.actions.refresh} (Shift+R)`} aria-label={p.labels.actions.refresh} disabled={busy} onClick={refresh} />
        )}
        {(!p.readOnly || p.id) && (
          <Button data-main appearance="primary" icon={<Save24Regular />} title={`${p.labels.actions.save} (Shift+S)`} disabled={busy || p.readOnly} onClick={() => save()}>
            {p.labels.actions.save}
          </Button>
        )}
        {p.id && (
          <>
            <ToolbarDivider />
            <DocuRefButton objectId={p.objectId} recordId={p.id} recordTitle={p.recordTitle} canWrite={p.canAttach} labels={p.labels.docuref} />
            {p.attachmentPreview && (
              <ToggleButton checked={preview} icon={<PanelRight24Regular />} title={p.labels.attachmentPreview.show} onClick={() => showPreview(!preview)}>
                {p.labels.attachmentPreview.show}
              </ToggleButton>
            )}
            <HistoryButton objectId={p.objectId} recordId={p.id} recordTitle={p.recordTitle} labels={p.labels.history} />
            <RecordMailsButton objectId={p.objectId} recordId={p.id} recordTitle={p.recordTitle} labels={p.labels.recordMails} />
          </>
        )}
        {(p.canDelete || p.showDelete) && (
          <>
            <ToolbarDivider />
            <Button icon={<Delete24Regular />} disabled={busy || !p.canDelete} onClick={() => setConfirm(true)}>
              {p.labels.actions.delete}
            </Button>
          </>
        )}
        {p.helpHref && <Button appearance="subtle" icon={<QuestionCircle24Regular />} title={p.helpLabel} aria-label={p.helpLabel} onClick={() => router.push(p.helpHref!)} />}
      </ActionBar>
      {(() => {
        // lišta akcí se záložkami (Action pane D365): Zpracování / Tisk / Zobrazit / Další; tlačítka vybrané záložky pod ní
        type Entry = { key: string; label: string; icon?: React.ReactElement; disabled?: boolean; onClick?: () => void; node?: React.ReactElement };
        const fromAction = (a: (typeof p.actions)[number]): Entry =>
          a.upload
            ? { key: a.id, label: a.label, node: <UploadButton key={a.id} label={a.label} accept={a.upload} disabled={busy || !!a.disabled} onFile={(f) => upload(a.id, f)} /> }
            : { key: a.id, label: a.label, icon: a.download ? <ArrowDownload24Regular /> : actionIcon(a), disabled: busy || !!a.disabled, onClick: () => (a.download ? download(a.id) : act(a.id)) };
        const tabs: { key: string; label: string; entries: Entry[] }[] = [
          { key: "process", label: p.labels.groups.process, entries: p.actions.filter((a) => (a.group ?? "process") === "process").map(fromAction) },
          {
            key: "print",
            label: p.labels.groups.print,
            entries: [
              ...(p.printHref
                ? [
                    { key: "print", label: p.labels.actions.print, icon: <Print24Regular />, onClick: () => (p.printDirect ? void printHref(p.printHref!, () => printInFrame(p.printHref!)) : (setPrintTpl(null), setPrinting(true))) },
                    ...(p.printExtras ?? []).map((x) => ({ key: `tpl-${x.code}`, label: x.label, icon: <Print24Regular />, onClick: () => (setPrintTpl(x.code), setPrinting(true)) })),
                    { key: "pdf", label: "PDF", icon: <DocumentPdf24Regular />, onClick: () => window.open(p.printHref!.replace(/^\/print\//, "/api/pdf/"), "_blank") },
                  ]
                : []),
              ...p.actions.filter((a) => a.group === "print").map(fromAction),
            ],
          },
          {
            key: "inquiry",
            label: p.labels.groups.inquiry,
            entries: [
              ...(p.postingPreview && p.id ? [{ key: "posting", label: p.labels.posting.preview, icon: <DocumentSearch24Regular />, onClick: () => setPosting(true) }] : []),
              ...(p.related ?? []).map((r) => ({ key: r.href, label: `${r.label} (${r.count})`, icon: <Open24Regular />, disabled: !r.count, onClick: () => router.push(r.href) })),
              ...p.actions.filter((a) => a.group === "inquiry").map(fromAction),
            ],
          },
          {
            key: "more",
            label: p.labels.groups.more,
            entries: [
              ...(collapsible ? [{ key: "header", label: headerOpen ? p.labels.header.hide : p.labels.header.show, icon: headerOpen ? <ChevronUp20Regular /> : <ChevronDown20Regular />, onClick: () => setHeaderOpen((x) => !x) }] : []),
              ...(p.canDuplicate && p.id ? [{ key: "dup", label: p.labels.actions.duplicate, icon: <Copy24Regular />, disabled: busy, onClick: duplicate }] : []),
              ...p.actions.filter((a) => a.group === "more").map(fromAction),
            ],
          },
          // vývoj (agent): jen kroky, které ve stavu záznamu jdou
          { key: "dev", label: p.labels.groups.dev, entries: p.actions.filter((a) => a.group === "dev" && !a.disabled).map(fromAction) },
        ].filter((t) => t.entries.length);
        if (!tabs.length) return null;
        const current = tabs.find((t) => t.key === paneTab) ?? tabs[0];
        return (
          <div className={s.pane}>
            <TabList size="small" selectedValue={current.key} onTabSelect={(_, d) => choosePaneTab(String(d.value))}>
              {tabs.map((t) => (
                <Tab key={t.key} value={t.key}>
                  {t.label}
                </Tab>
              ))}
            </TabList>
            <div className={s.paneButtons}>
              {current.entries.map((e) =>
                e.node ?? (
                  <Button key={e.key} size="small" appearance="subtle" icon={e.icon} disabled={e.disabled} onClick={e.onClick}>
                    {e.label}
                  </Button>
                ),
              )}
            </div>
          </div>
        );
      })()}

      <PageContent>
        {p.workflow && p.id && <WorkflowBar data={p.workflow.data} labels={p.workflow.labels} objectId={p.objectId} recordId={p.id} lang={p.lang} />}
        {p.notices?.map((n, i) => (
          <MessageBar key={i} intent={n.intent} style={{ marginBottom: 8 }}>
            <MessageBarBody>{n.text}</MessageBarBody>
          </MessageBar>
        ))}
        {message && (
          <MessageBar intent={message.intent}>
            <MessageBarBody>{message.text}</MessageBarBody>
          </MessageBar>
        )}
        <div className={preview ? s.split : s.splitMain}>
        <div className={s.splitMain}>
        {collapsible && !headerOpen ? null : (
        <div className={s.card}>
          {collapsible && (
            <Button size="small" appearance="subtle" icon={<ChevronUp20Regular />} style={{ float: "right" }} onClick={() => setHeaderOpen(false)}>
              {p.labels.header.hide}
            </Button>
          )}
          <RecordForm
            // kompaktní hlavička: všechna pole v jednom bloku, víc sloupců
            // nový doklad s kompaktní hlavičkou: jen první skupina (deník: číslo, datum, název, popis)
            groups={p.compactHeader ? [{ label: "", fields: (p.id ? p.groups : p.groups.slice(0, 1)).flatMap((g) => g.fields) }] : p.groups}
            columns={p.compactHeader ? 4 : undefined}
            rows={p.parameters}
            values={values}
            titles={titles}
            errors={errors}
            readOnly={p.readOnly}
            openLabel={p.labels.drawer.open}
            record={{ objectId: p.objectId, id: p.id, labels: p.labels.drawer.image }}
            // nový doklad s řádky: klik na předběžné číslo uloží hlavičku a otevře řádky
            // jen předběžné číslo z řady (pole jen pro čtení) — ručně psaný kód (skupina položek) zůstane polem
            fieldAction={!p.id && p.titleField && p.lines.length === 0 && p.newLinesHint && allFields.find((f) => f.name === p.titleField)?.readOnly ? { name: p.titleField, hint: p.labels.header.saveOpen, onClick: () => save() } : undefined}
            onChange={(name, value, t, also) => {
              const next = { ...values, [name]: value, ...also };
              dirtyRef.current = true;
              changed.current.add(name);
              pv.touch(name);
              for (const k of Object.keys(also ?? {})) {
                changed.current.add(k);
                pv.touch(k);
              }
              setValues(next);
              if (triggersPreview(allFields.find((f) => f.name === name)?.kind)) pv.run(next, applyPreview);
              if (t !== undefined) setTitles((x) => ({ ...x, [name]: t }));
              setErrors((e) => ({ ...e, [name]: "" }));
              // nový doklad: výběrem v odkazu (odběratel) se hlavička uloží, když je vše povinné vyplněné
              if (p.autoCreate && !p.id && !busy && t !== undefined && value) {
                const fields = p.groups.flatMap((g) => g.fields).filter((f) => !f.readOnly);
                if (fields.every((f) => !f.mandatory || (next[f.name] !== null && next[f.name] !== undefined && next[f.name] !== ""))) save(next);
              }
            }}
          />
        </div>
        )}
        {!p.id && p.autoCreate && p.newLinesHint && <Text style={{ color: tokens.colorNeutralForeground3 }}>{p.newLinesHint}</Text>}
        {p.id &&
          p.lines.map((l) => (
            <Lines
              key={`${l.objectId}:${l.field}:${linesKey}`}
              spec={l}
              parentId={l.parentKey ?? p.id!}
              lang={p.lang}
              labels={p.labels}
              parentActions={p.actions}
              functions={lineFunctions}
            />
          ))}
        </div>
        {preview && <AttachmentPreview objectId={p.objectId} recordId={p.id!} labels={p.labels.attachmentPreview} onClose={() => showPreview(false)} />}
        </div>
      </PageContent>

      {p.printHref && p.printDialog && p.id && (
        <PrintDialog
          open={printing}
          onClose={() => setPrinting(false)}
          src={printSrc!}
          pdfHref={p.printHref.replace(/^\/print\//, "/api/pdf/")}
          email={p.actions.some((a) => a.id === "email" && !a.disabled) ? { objectId: p.objectId, id: p.id } : null}
          labels={p.printDialog}
        />
      )}
      {p.postingPreview && p.id && <PostingPreviewDrawer objectId={p.objectId} id={p.id} open={posting} onClose={() => setPosting(false)} labels={p.labels.posting} lang={p.lang} />}

      {unsaved.dialog(p.labels.drawer.unsaved)}
      {dialog === "markSettle" && p.id && (
        <MarkSettleDialog
          objectId={p.objectId}
          id={p.id}
          open
          lang={p.lang}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            toast(p.labels.actions.saved, "success");
            router.refresh();
          }}
        />
      )}
      {qr && (
        <Dialog open onOpenChange={(_, d) => !d.open && setQr(null)}>
          <DialogSurface style={{ maxWidth: 360 }}>
            <DialogBody>
              <DialogTitle>{qr.title}</DialogTitle>
              <DialogContent style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qr.img} alt={qr.title} width={280} height={280} />
                <Text align="center">{qr.caption}</Text>
              </DialogContent>
              <DialogActions>
                <Button appearance="primary" onClick={() => setQr(null)}>
                  {p.labels.drawer.close}
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
      {dialog === "stationDiag" && p.id && (
        <Dialog open onOpenChange={(_, d) => !d.open && setDialog(null)}>
          <DialogSurface style={{ maxWidth: "min(760px, 96vw)" }}>
            <DialogBody>
              <DialogTitle>{p.actions.find((a) => a.dialog === "stationDiag")?.label}</DialogTitle>
              <DialogContent>
                <StationDiag deviceId={p.id} />
              </DialogContent>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
      <Dialog open={!!typed} onOpenChange={(_, d) => !d.open && setTyped(null)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{typed?.label}</DialogTitle>
            <DialogContent>
              <Text block style={{ marginBottom: 12 }}>
                {typed?.text.replace("{value}", typed.value)}
              </Text>
              <Input autoFocus value={typed?.input ?? ""} onChange={(_, d) => setTyped((x) => (x ? { ...x, input: d.value } : x))} placeholder={typed?.value} />
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setTyped(null)}>{p.labels.actions.cancel ?? "Zpět"}</Button>
              <Button appearance="primary" disabled={!typed || typed.input.trim() !== typed.value || busy} onClick={() => typed && act(typed.id, typed.carry)}>
                {typed?.label}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={!!ask} onOpenChange={(_, d) => !d.open && setAsk(null)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{ask?.label}</DialogTitle>
            <DialogContent>
              {ask?.text ? (
                <Field label={ask.fieldLabel}>
                  <Textarea value={ask.value ?? ""} maxLength={500} resize="vertical" rows={4} onChange={(_, d) => setAsk((x) => (x ? { ...x, value: d.value } : x))} autoFocus />
                </Field>
              ) : (
                <Field label={ask?.fieldLabel} required>
                  <DateInput value={ask?.value ?? null} onChange={(v) => setAsk((x) => (x ? { ...x, value: v } : x))} autoFocus />
                </Field>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setAsk(null)}>{p.labels.actions.cancel}</Button>
              <Button
                appearance="primary"
                disabled={(!ask?.text && !ask?.value) || busy}
                onClick={() => {
                  const a = ask!;
                  setAsk(null);
                  act(a.id, { [a.name]: a.value ?? "" });
                }}
              >
                {ask?.label}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      {p.id && <DeleteDialog open={confirm} objectId={p.objectId} ids={[p.id]} labels={p.labels.actions} onClose={() => setConfirm(false)} onConfirm={() => remove()} />}
    </>
  );
}
