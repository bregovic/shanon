"use client";

/**
 * Rychlé zadání (`ObjectDef.quickEntry`): malý dialog jen s vybranými poli. Enter = další pole, na posledním uloží;
 * po uložení zůstanou pole `keep` (datum, činnost) a kurzor skočí na první další pole. Vedle přehled záznamů
 * téhož dne a vlastníka (`owner` doplní náhled — zaměstnanec přihlášeného) se součtem.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  MessageBar,
  MessageBarBody,
  Text,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { listAction, saveRecordAction } from "@/app/actions";
import { displayValue, type FieldMeta } from "@/lib/meta";
import { RecordForm, type Values } from "./record-form";
import { toast } from "./toast";
import { triggersPreview, usePreview } from "./use-preview";
import { useShortcuts } from "./shortcuts";

export interface QuickEntryLabels {
  saveNext: string;
  close: string;
  day: string;
  empty: string;
  hint: string;
  total: string;
}

export interface QuickEntryDef {
  label: string;
  fields: FieldMeta[];
  keep: string[];
  day?: string;
  owner?: string;
  sum?: FieldMeta;
  show: FieldMeta[];
}

const useStyles = makeStyles({
  surface: { maxWidth: "860px", width: "100%" },
  body: {
    display: "grid",
    gridTemplateColumns: "minmax(260px, 1fr) minmax(240px, 1fr)",
    gap: "24px",
    "@media (max-width: 640px)": { gridTemplateColumns: "1fr" },
  },
  day: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingLeft: "16px",
    "@media (max-width: 640px)": { borderLeft: "none", paddingLeft: 0 },
  },
  row: {
    display: "flex",
    gap: "8px",
    padding: "4px 0",
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    fontSize: tokens.fontSizeBase200,
  },
  text: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  num: {
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  total: {
    display: "flex",
    justifyContent: "space-between",
    paddingTop: "6px",
    fontWeight: tokens.fontWeightSemibold,
  },
});

type Props = {
  objectId: string;
  def: QuickEntryDef;
  defaults: Values;
  open: boolean;
  lang: string;
  openLabel: string;
  labels: QuickEntryLabels;
  onClose: () => void;
  onSaved: () => void;
};

export function QuickEntryDialog(p: Props) {
  const s = useStyles();
  return (
    <Dialog open={p.open} onOpenChange={(_, d) => !d.open && p.onClose()}>
      <DialogSurface className={s.surface}>
        {p.open && <QuickForm {...p} />}
      </DialogSurface>
    </Dialog>
  );
}

/** obsah dialogu — při každém otevření nově (čistý formulář) */
function QuickForm({
  objectId,
  def,
  defaults,
  open,
  lang,
  openLabel,
  labels,
  onClose,
  onSaved,
}: Props) {
  const s = useStyles();
  // pole, která náhled doplní a dialog je potřebuje (vlastník, podmínky zobrazení)
  const extra = useMemo(
    () =>
      [def.owner, ...def.fields.map((f) => f.visibleWhen?.field)].filter(
        (x): x is string => !!x,
      ),
    [def],
  );
  const previewFields = useMemo(
    () => [...new Set([...def.fields.map((f) => f.name), ...extra])],
    [def, extra],
  );
  const pv = usePreview(objectId, null, { fields: previewFields });
  const [values, setValues] = useState<Values>(defaults);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState<{ key: string | null; rows: Values[] }>({
    key: null,
    rows: [],
  });
  const formRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef({ values, saving });
  useEffect(() => {
    stateRef.current = { values, saving };
  });

  const apply = useCallback((vals: Values, t: Record<string, string>) => {
    setValues((v) => ({ ...v, ...vals }));
    setTitles((x) => ({ ...x, ...t }));
  }, []);

  const focusFirst = useCallback(
    (skip: string[]) => {
      setTimeout(() => {
        const f = def.fields.find((x) => !skip.includes(x.name) && !x.readOnly);
        formRef.current
          ?.querySelector<HTMLElement>(
            `[data-field="${f?.name}"] input, [data-field="${f?.name}"] textarea`,
          )
          ?.focus();
      }, 50);
    },
    [def.fields],
  );

  // otevření: náhled doplní poslední hodnoty (činnost) a vlastníka
  useEffect(() => {
    pv.run(defaults, apply, 0);
    focusFirst([...def.keep, ...(def.day ? [def.day] : [])]);
    // jen při otevření
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // přehled dne: záznamy téhož dne a vlastníka
  const day = def.day ? (values[def.day] as string | null) : null;
  const owner = def.owner ? (values[def.owner] as string | null) : null;
  const [reload, setReload] = useState(0);
  const dayKey =
    def.day && day && (!def.owner || owner) ? `${day}|${owner ?? ""}` : null;
  const rows = loaded.key === dayKey ? loaded.rows : [];
  useEffect(() => {
    if (!dayKey || !def.day) return;
    let alive = true;
    void listAction(objectId, {
      filters: { [def.day]: String(day) },
      filter: def.owner ? { [def.owner]: String(owner) } : undefined,
      pageSize: 200,
    }).then((r) => {
      if (alive && r.ok) setLoaded({ key: dayKey, rows: r.data.rows });
    });
    return () => {
      alive = false;
    };
  }, [objectId, def.day, def.owner, day, owner, dayKey, reload]);

  const save = async () => {
    const cur = stateRef.current;
    if (cur.saving) return;
    setSaving(true);
    const input: Values = {};
    for (const f of def.fields)
      if (!f.readOnly) input[f.name] = cur.values[f.name] ?? null;
    const res = await saveRecordAction(objectId, null, pv.strip(input));
    setSaving(false);
    if (!res.ok) {
      const shownNames = new Set(def.fields.map((f) => f.name));
      const hidden = Object.entries(res.errors ?? {})
        .filter(([k, v]) => v && !shownNames.has(k))
        .map(([, v]) => v);
      setErrors(res.errors ?? {});
      setMessage(
        [res.message, ...hidden].filter(Boolean).join(" ") || undefined,
      );
      return;
    }
    const warns = (res.data as { _warnings?: string[] })._warnings;
    if (warns?.length) toast(warns.join(" · "), "warning");
    // další záznam: ponechat keep (datum, činnost), zbytek vyčistit
    const next: Values = { ...defaults };
    const nextTitles: Record<string, string> = {};
    for (const k of def.keep) {
      next[k] = cur.values[k] ?? null;
      if (titles[k]) nextTitles[k] = titles[k];
    }
    if (def.owner)
      next[def.owner] = res.data[def.owner] ?? cur.values[def.owner] ?? null;
    setValues(next);
    setTitles(nextTitles);
    setErrors({});
    setMessage(undefined);
    pv.run(next, apply, 0);
    setReload((n) => n + 1);
    onSaved();
    focusFirst(def.keep);
  };

  useShortcuts({ save: () => void save() }, open);

  // Enter = další pole, na posledním viditelném uložit (rozbalený výběr si Enter nechá)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey)
      return;
    const t = e.target as HTMLElement;
    if (
      t.getAttribute("role") === "combobox" &&
      t.getAttribute("aria-expanded") === "true"
    )
      return;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement))
      return;
    e.preventDefault();
    const inputs = [
      ...(formRef.current?.querySelectorAll<HTMLElement>(
        "[data-field] input:not([disabled]), [data-field] textarea:not([disabled])",
      ) ?? []),
    ];
    const i = inputs.indexOf(t);
    // DateInput převádí zkratku v onKeyDown — uložit až po vykreslení
    if (i >= 0 && i < inputs.length - 1) inputs[i + 1].focus();
    else setTimeout(() => void save(), 0);
  };

  const total = def.sum
    ? rows.reduce((a, r) => a + Number(r[def.sum!.name] ?? 0), 0)
    : 0;
  const fmt = (n: number) =>
    n.toLocaleString(lang === "cs" ? "cs-CZ" : "en-GB", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  return (
    <DialogBody>
      <DialogTitle>{def.label}</DialogTitle>
      <DialogContent>
        {message && (
          <MessageBar intent="error" style={{ marginBottom: 12 }}>
            <MessageBarBody>{message}</MessageBarBody>
          </MessageBar>
        )}
        <div className={s.body}>
          <div ref={formRef} onKeyDown={onKeyDown}>
            <RecordForm
              groups={[{ label: "", fields: def.fields }]}
              values={values}
              titles={titles}
              errors={errors}
              readOnly={false}
              columns={1}
              openLabel={openLabel}
              onChange={(name, value, t, also) => {
                pv.touch(name);
                for (const k of Object.keys(also ?? {})) pv.touch(k);
                // pole omezená tímto polem (činnost podle kontraktu) vyčistit — náhled nabídne naposledy použitou, pokud sedí
                const dependents = def.fields.filter((f) => f.lookupFilter && Object.values(f.lookupFilter).includes(name) && values[f.name] && value !== values[name]).map((f) => f.name);
                const cleared = Object.fromEntries(dependents.map((n) => [n, null]));
                setValues((v) => ({ ...v, [name]: value, ...cleared, ...also }));
                setTitles((x) => ({ ...x, ...(t !== undefined ? { [name]: t } : {}), ...Object.fromEntries(dependents.map((n) => [n, ""])) }));
                setErrors((x) => ({ ...x, [name]: "" }));
                if (triggersPreview(def.fields.find((f) => f.name === name)?.kind)) pv.run({ ...values, [name]: value, ...cleared, ...also }, apply);
              }}
            />
            <Text
              size={200}
              style={{
                display: "block",
                marginTop: 12,
                color: tokens.colorNeutralForeground3,
              }}
            >
              {labels.hint}
            </Text>
          </div>
          {def.day && (
            <div className={s.day}>
              <Text weight="semibold">
                {labels.day}
                {day
                  ? ` ${new Date(`${day}T00:00:00Z`).toLocaleDateString(lang === "cs" ? "cs-CZ" : "en-GB", { timeZone: "UTC" })}`
                  : ""}
              </Text>
              {rows.length === 0 && (
                <Text
                  size={200}
                  style={{ color: tokens.colorNeutralForeground3 }}
                >
                  {labels.empty}
                </Text>
              )}
              {rows.map((r) => (
                <div key={String(r.id)} className={s.row}>
                  {def.show.map((f) => (
                    <span
                      key={f.name}
                      className={
                        f.kind === "decimal" || f.kind === "int"
                          ? s.num
                          : s.text
                      }
                    >
                      {displayValue(f, r, lang)}
                    </span>
                  ))}
                </div>
              ))}
              {def.sum && rows.length > 0 && (
                <div className={s.total}>
                  <span>{labels.total}</span>
                  <span className={s.num}>{fmt(total)}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{labels.close}</Button>
        <Button
          appearance="primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {labels.saveNext}
        </Button>
      </DialogActions>
    </DialogBody>
  );
}
