"use client";
/**
 * Výběr modulů a agend v dialogu (`FieldDef.objectPicker`, rozsah klíče API): hodnota = id oddělená čárkou.
 * Zaškrtnutý modul = celý modul (jeho agendy se neukládají zvlášť), jinak vybrané agendy.
 */
import { useMemo, useState } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  tokens,
} from "@fluentui/react-components";
import { ChevronDown16Regular, ChevronRight16Regular, Search20Regular } from "@fluentui/react-icons";
import type { FieldMeta } from "@/lib/meta";

type Picker = NonNullable<FieldMeta["objectPicker"]>;

export const parseIds = (v: unknown) =>
  String(v ?? "")
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** čitelný souhrn výběru: názvy modulů a agend */
export function pickerSummary(p: Picker, ids: string[]): string {
  const names: string[] = [];
  for (const id of ids) {
    const m = p.modules.find((x) => x.id === id);
    if (m) names.push(`${m.label} (${p.texts.whole})`);
    else {
      const o = p.modules.flatMap((x) => x.objects).find((x) => x.id === id);
      names.push(o ? o.label : id);
    }
  }
  return names.join(", ");
}

export function ObjectPickerField({
  f,
  value,
  error,
  disabled,
  onChange,
}: {
  f: FieldMeta;
  value: unknown;
  error?: string;
  disabled: boolean;
  onChange: (name: string, value: unknown) => void;
}) {
  const p = f.objectPicker!;
  const ids = parseIds(value);
  const [open, setOpen] = useState(false);
  return (
    <Field label={f.label} required={f.mandatory && !disabled} validationMessage={error} hint={f.help}>
      {/* dlouhý výčet (hodně modulů) se zalomí pod sebe, ať tlačítko nezalézá do textu */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Input readOnly value={ids.length ? pickerSummary(p, ids) : p.texts.none} style={{ flex: "1 1 240px", minWidth: 0, backgroundColor: tokens.colorNeutralBackgroundDisabled }} onClick={() => !disabled && setOpen(true)} />
        {!disabled && (
          <Button style={{ whiteSpace: "nowrap" }} onClick={() => setOpen(true)}>
            {p.texts.choose}
          </Button>
        )}
      </div>
      {open && (
        <PickerDialog
          p={p}
          initial={ids}
          onClose={() => setOpen(false)}
          onApply={(next) => {
            setOpen(false);
            onChange(f.name, next.join(", "));
          }}
        />
      )}
    </Field>
  );
}

function PickerDialog({ p, initial, onClose, onApply }: { p: Picker; initial: string[]; onClose: () => void; onApply: (ids: string[]) => void }) {
  const [sel, setSel] = useState(() => new Set(initial));
  const [q, setQ] = useState("");
  const [expanded, setExpanded] = useState(() => new Set(p.modules.filter((m) => m.objects.some((o) => initial.includes(o.id))).map((m) => m.id)));
  const needle = q.trim().toLocaleLowerCase("cs");
  const shown = useMemo(
    () =>
      p.modules
        .map((m) => {
          if (!needle || m.label.toLocaleLowerCase("cs").includes(needle) || m.id.includes(needle)) return { m, objects: m.objects };
          const objects = m.objects.filter((o) => o.label.toLocaleLowerCase("cs").includes(needle) || o.id.toLowerCase().includes(needle));
          return objects.length ? { m, objects } : null;
        })
        .filter((x): x is NonNullable<typeof x> => !!x),
    [p.modules, needle],
  );
  const toggle = (id: string, on: boolean, clear: string[] = []) =>
    setSel((s) => {
      const n = new Set(s);
      for (const c of clear) n.delete(c);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  // pořadí výsledku jako v nabídce: moduly, pak agendy
  const result = () => {
    const out: string[] = [];
    for (const m of p.modules) {
      if (sel.has(m.id)) out.push(m.id);
      else for (const o of m.objects) if (sel.has(o.id)) out.push(o.id);
    }
    return out;
  };
  const count = result().length;
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 560 }}>
        <DialogBody>
          <DialogTitle>{p.texts.title}</DialogTitle>
          <DialogContent>
            <Input autoFocus contentBefore={<Search20Regular />} placeholder={p.texts.search} value={q} onChange={(_, d) => setQ(d.value)} style={{ width: "100%", marginBottom: 8 }} />
            <div style={{ maxHeight: "55vh", overflowY: "auto", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, padding: "4px 8px" }}>
              {shown.map(({ m, objects }) => {
                const whole = sel.has(m.id);
                const some = !whole && m.objects.some((o) => sel.has(o.id));
                const isOpen = !!needle || expanded.has(m.id);
                return (
                  <div key={m.id}>
                    <div style={{ display: "flex", alignItems: "center" }}>
                      <Button
                        appearance="transparent"
                        size="small"
                        icon={isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                        onClick={() => setExpanded((s) => (s.has(m.id) ? new Set([...s].filter((x) => x !== m.id)) : new Set([...s, m.id])))}
                      />
                      <Checkbox
                        checked={whole ? true : some ? "mixed" : false}
                        label={
                          <span>
                            <b>{m.label}</b> <span style={{ color: tokens.colorNeutralForeground3 }}>{whole ? `· ${p.texts.whole}` : ""}</span>
                          </span>
                        }
                        // celý modul nahradí jednotlivé agendy
                        onChange={(_, d) => toggle(m.id, d.checked === true || (d.checked === "mixed"), m.objects.map((o) => o.id))}
                      />
                    </div>
                    {isOpen && (
                      <div style={{ paddingLeft: 40 }}>
                        {objects.map((o) => (
                          <Checkbox
                            key={o.id}
                            style={{ display: "flex" }}
                            checked={whole || sel.has(o.id)}
                            disabled={whole}
                            label={o.label}
                            onChange={(_, d) => toggle(o.id, d.checked === true)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div style={{ marginTop: 8, color: tokens.colorNeutralForeground3 }}>{p.texts.selected.replace("{count}", String(count))}</div>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{p.texts.cancel}</Button>
            <Button appearance="primary" onClick={() => onApply(result())}>
              {p.texts.apply}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
