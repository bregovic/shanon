"use client";

/**
 * Finanční dimenze vybraného řádku dokladu pod mřížkou řádků (faktury, objednávky): v mřížce nezabírají
 * sloupce, tady se zadávají stejným editorem jako v deníku. Uloží se při odchodu z panelu; zamčený doklad je jen ukazuje.
 */
import { useEffect, useRef, useState } from "react";
import { Field, makeStyles, Text, tokens } from "@fluentui/react-components";
import { getRecordAction, saveRecordAction } from "@/app/actions";
import { registerDirtyGrid } from "./unsaved-guard";
import { DimsEditor, type LineDims } from "./dims-dialog";

type Values = Record<string, unknown>;

const useStyles = makeStyles({
  box: { marginTop: "12px", padding: "12px 16px 16px", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground1 },
  hint: { color: tokens.colorNeutralForeground3 },
  error: { color: tokens.colorPaletteRedForeground1 },
  values: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 250px), 1fr))", gap: "8px 24px" },
});

export function LineDimsPanel({ objectId, lineId, titleField, dims, readOnly, labels }: { objectId: string; lineId: string | null; titleField: string; dims: LineDims; readOnly: boolean; labels: { title: string; account: string; offset: string; none: string; lineHint: string } }) {
  const s = useStyles();
  const [row, setRow] = useState<Values | null>(null);
  const [error, setError] = useState<string>();
  const version = useRef<number | undefined>(undefined);
  // zadané a ještě neuložené dimenze: uloží se najednou při odchodu z panelu (uložení řádku překreslí doklad)
  const pending = useRef<Values>({});

  useEffect(() => {
    if (!lineId) return;
    let alive = true;
    void getRecordAction(objectId, lineId).then((r) => {
      if (!alive) return;
      setRow(r.ok ? r.data : null);
      setError(r.ok ? undefined : r.message);
      version.current = r.ok ? (r.data?.version as number | undefined) : undefined;
    });
    return () => {
      alive = false;
    };
  }, [objectId, lineId]);

  const change = (patch: Values) => {
    setRow((cur) => (cur ? { ...cur, ...patch } : cur));
    Object.assign(pending.current, patch);
  };
  const flush = async () => {
    const patch = pending.current;
    if (!lineId || !Object.keys(patch).length) return;
    pending.current = {};
    const r = await saveRecordAction(objectId, lineId, Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v || null])), version.current);
    if (!r.ok) {
      // zůstane k opravě
      pending.current = { ...patch, ...pending.current };
      return setError([r.message, ...Object.values(r.errors ?? {})].filter(Boolean).join(" · "));
    }
    setError(undefined);
    version.current = r.data.version as number | undefined;
  };
  // odchod ze stránky s neuloženými dimenzemi se zeptá stejně jako u rozepsaného řádku mřížky
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(() => registerDirtyGrid(`dims:${objectId}:${lineId}`, { dirty: () => Object.keys(pending.current).length > 0, save: () => flushRef.current() }), [objectId, lineId]);

  return (
    <div
      className={s.box}
      onBlur={(e) => {
        const to = e.relatedTarget as HTMLElement | null;
        if (to && (e.currentTarget.contains(to) || to.closest("[role=listbox]"))) return;
        void flush();
      }}
    >
      <Text weight="semibold" block style={{ marginBottom: 8 }}>
        {labels.title}
        {lineId && row?.[titleField] ? ` · ${String(row[titleField])}` : ""}
      </Text>
      {!lineId || !row ? (
        <Text className={s.hint}>{labels.lineHint}</Text>
      ) : readOnly ? (
        <div className={s.values}>
          {dims.defs.map((d) => (
            <Field key={d.slot} label={d.name} size="small">
              <Text>{String(row[`${dims.main}${d.slot}`] || labels.none)}</Text>
            </Field>
          ))}
        </div>
      ) : (
        <DimsEditor dims={dims} values={row} labels={labels} autoFocus={false} onChange={change} onDone={() => void flush()} />
      )}
      {error && (
        <Text block className={s.error} style={{ marginTop: 8 }}>
          {error}
        </Text>
      )}
    </div>
  );
}
