"use client";

/** Obecná stránka reportu: parametry nahoře, výsledek v tabulce, Celkem, export do Excelu. */
import { useMemo, useState } from "react";
import {
  Button,
  Checkbox,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  Select,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Text,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { ArrowDownload24Regular, Play24Regular } from "@fluentui/react-icons";
import { runReportAction } from "@/app/actions";
import { ActionBar, Crumbs, PageContent, Spacer } from "./page";

type Row = Record<string, unknown>;
interface Col {
  name: string;
  label: string;
  kind: "string" | "amount";
  total?: boolean;
}

const useStyles = makeStyles({
  params: { display: "flex", flexWrap: "wrap", gap: "12px 16px", alignItems: "flex-end", marginBottom: "16px" },
  card: { backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, overflow: "auto" },
  num: { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" },
  neg: { color: tokens.colorPaletteRedForeground1 },
  section: { fontWeight: tokens.fontWeightSemibold, backgroundColor: tokens.colorNeutralBackground2 },
  total: { fontWeight: tokens.fontWeightBold, borderTop: `2px solid ${tokens.colorNeutralStroke1}` },
  desc: { color: tokens.colorNeutralForeground3, display: "block", marginBottom: "12px" },
  // mobil: tabulka se posouvá do strany, text sloupců se nezalamuje po znacích
  table: { minWidth: "640px" },
  text: { minWidth: "120px" },
  nowrap: { whiteSpace: "nowrap" },
  // na úzké obrazovce jen ikona (popisek zůstane v title)
  btnLabel: { "@media (max-width: 600px)": { display: "none" } },
});

export function ReportView(p: {
  module: string;
  report: string;
  crumbs: { label: string; href?: string }[];
  description: string;
  params: { name: string; kind: "date" | "bool" | "dimension" | "ref" | "text"; label: string; options?: { value: string; label: string }[] }[];
  /** soubory ke stažení (CSV pro cizí systém) */
  files?: { id: string; label: string }[];
  initial: { params: Row; columns: Col[]; rows: Row[] };
  lang: string;
  labels: { run: string; export: string; total: string; empty: string };
}) {
  const st = useStyles();
  const [values, setValues] = useState<Row>(p.initial.params);
  const [res, setRes] = useState(p.initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const nf = useMemo(() => new Intl.NumberFormat(p.lang === "en" ? "en-GB" : "cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), [p.lang]);

  const run = async () => {
    setBusy(true);
    setError(undefined);
    const r = await runReportAction(p.module, p.report, values);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setRes(r.data);
  };
  const query = new URLSearchParams(Object.entries(values).filter(([, v]) => v !== null && v !== "" && v !== undefined).map(([k, v]) => [k, String(v)]));
  // součty v haléřích (bez chyb zaokrouhlení a „−0,00“)
  const totals = Object.fromEntries(
    res.columns.filter((c) => c.total).map((c) => [c.name, res.rows.filter((r) => !r._level).reduce((a, r) => a + Math.round(Number(r[c.name] ?? 0) * 100), 0) / 100 || 0]),
  );
  const df = useMemo(() => new Intl.DateTimeFormat(p.lang === "en" ? "en-GB" : "cs-CZ"), [p.lang]);
  // částky formátované, prázdné bez „0,00“; datum (RRRR-MM-DD) v místním tvaru
  const cell = (c: Col, v: unknown) =>
    c.kind === "amount"
      ? v === null || v === undefined || v === ""
        ? ""
        : nf.format(Number(v))
      : typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
        ? df.format(new Date(`${v}T00:00:00`))
        : String(v ?? "");

  return (
    <>
      <ActionBar>
        <Crumbs items={p.crumbs} />
        <Spacer />
        <Button icon={<ArrowDownload24Regular />} title={p.labels.export} onClick={() => (window.location.href = `/api/report/${p.module}/${p.report}?${query}`)}>
          <span className={st.btnLabel}>{p.labels.export}</span>
        </Button>
        {(p.files ?? []).map((f) => (
          <Button key={f.id} icon={<ArrowDownload24Regular />} title={f.label} onClick={() => (window.location.href = `/api/report/${p.module}/${p.report}/${f.id}?${query}`)}>
            <span className={st.btnLabel}>{f.label}</span>
          </Button>
        ))}
      </ActionBar>
      <PageContent>
        {p.description && <Text className={st.desc}>{p.description}</Text>}
        <div className={st.params}>
          {p.params.map((x) =>
            x.kind === "ref" ? (
              <Field key={x.name} label={x.label}>
                <Select value={String(values[x.name] ?? x.options?.[0]?.value ?? "")} onChange={(_, d) => setValues((v) => ({ ...v, [x.name]: d.value }))}>
                  {(x.options ?? []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : x.kind === "bool" ? (
              <Checkbox key={x.name} label={x.label} checked={!!values[x.name]} onChange={(_, d) => setValues((v) => ({ ...v, [x.name]: !!d.checked }))} />
            ) : (
              <Field key={x.name} label={x.label}>
                <Input
                  type={x.kind === "date" ? "date" : "text"}
                  value={String(values[x.name] ?? "")}
                  style={{ width: x.kind === "date" ? 160 : 130 }}
                  onChange={(_, d) => setValues((v) => ({ ...v, [x.name]: d.value }))}
                  onKeyDown={(e) => e.key === "Enter" && run()}
                />
              </Field>
            ),
          )}
          <Button appearance="primary" icon={busy ? <Spinner size="tiny" /> : <Play24Regular />} disabled={busy} onClick={run}>
            {p.labels.run}
          </Button>
        </div>
        {error && (
          <MessageBar intent="error">
            <MessageBarBody>{error}</MessageBarBody>
          </MessageBar>
        )}
        <div className={st.card}>
          <Table size="small" className={st.table}>
            <TableHeader>
              <TableRow>
                {res.columns.map((c) => (
                  <TableHeaderCell key={c.name} style={c.kind === "amount" ? { textAlign: "right" } : undefined}>
                    <b style={{ width: "100%", textAlign: c.kind === "amount" ? "right" : "left" }}>{c.label}</b>
                  </TableHeaderCell>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {!res.rows.length && (
                <TableRow>
                  <TableCell colSpan={res.columns.length}>{p.labels.empty}</TableCell>
                </TableRow>
              )}
              {res.rows.map((r, i) => (
                <TableRow key={i} className={r._level ? st.section : undefined}>
                  {res.columns.map((c) => (
                    <TableCell key={c.name} className={c.kind === "amount" ? `${st.num} ${Number(r[c.name]) < 0 ? st.neg : ""}` : String(r[c.name] ?? "").length <= 14 ? st.nowrap : st.text}>
                      {cell(c, r[c.name])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
              {Object.keys(totals).length > 0 && res.rows.length > 0 && (
                <TableRow className={st.total}>
                  {res.columns.map((c, i) => (
                    <TableCell key={c.name} className={c.kind === "amount" ? st.num : undefined}>
                      {c.total ? nf.format(totals[c.name]) : i === 0 ? p.labels.total : ""}
                    </TableCell>
                  ))}
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </PageContent>
    </>
  );
}
