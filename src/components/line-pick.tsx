"use client";

/** Tlačítko Vybrat… nad řádky (`lines[].pick`): dialog se zaškrtávacím seznamem, uložení založí / smaže řádky. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MessageBar, MessageBarBody, Spinner } from "@fluentui/react-components";
import { CheckboxChecked24Regular } from "@fluentui/react-icons";
import { linePickAction, linePickSaveAction } from "@/app/actions";
import type { PickOption } from "@/server/line-pick";

export interface LinePickSpec {
  parentObject: string;
  label: string;
  title: string;
  all: string;
  none: string;
  save: string;
  cancel: string;
}

export function LinePickButton({ spec, lineObject, parentId, onSaved, disabled, icon }: { spec: LinePickSpec; lineObject: string; parentId: string; onSaved?: () => void; disabled?: boolean; icon?: React.ReactElement }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<PickOption[] | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setOpen(true);
    setOpts(null);
    setError(undefined);
    const r = await linePickAction(spec.parentObject, parentId, lineObject);
    if (r.ok) setOpts(r.data);
    else setError(r.message);
  };
  const set = (ids: string[] | null, checked: boolean) => setOpts((o) => o && o.map((x) => (!ids || ids.includes(x.id) ? { ...x, checked } : x)));
  const save = async () => {
    if (!opts) return;
    setBusy(true);
    const r = await linePickSaveAction(spec.parentObject, parentId, lineObject, opts.filter((x) => x.checked).map((x) => x.id));
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setOpen(false);
    onSaved?.();
    router.refresh();
  };
  return (
    <>
      <Button icon={icon ?? <CheckboxChecked24Regular />} disabled={disabled} onClick={start}>
        {spec.label}
      </Button>
      <Dialog open={open} onOpenChange={(_, d) => setOpen(d.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{spec.title}</DialogTitle>
            <DialogContent>
              {error && (
                <MessageBar intent="error">
                  <MessageBarBody>{error}</MessageBarBody>
                </MessageBar>
              )}
              {!opts && !error && <Spinner size="small" />}
              {opts && (
                <>
                  <div style={{ display: "flex", gap: 8, marginBottom: 4 }}>
                    <Button size="small" appearance="subtle" onClick={() => set(null, true)}>
                      {spec.all}
                    </Button>
                    <Button size="small" appearance="subtle" onClick={() => set(null, false)}>
                      {spec.none}
                    </Button>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", maxHeight: "50vh", overflowY: "auto" }}>
                    {opts.map((o) => (
                      <Checkbox key={o.id} label={o.title} checked={o.checked} onChange={(_, d) => set([o.id], !!d.checked)} />
                    ))}
                  </div>
                </>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setOpen(false)}>{spec.cancel}</Button>
              <Button appearance="primary" disabled={!opts || busy} onClick={save}>
                {spec.save}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
