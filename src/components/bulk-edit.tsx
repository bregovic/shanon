"use client";

/** Hromadná změna vybraných řádků (`ObjectDef.bulkEdit`): změní se jen pole, která uživatel ve formuláři vyplní. */
import { useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MessageBar, MessageBarBody, Text } from "@fluentui/react-components";
import { MultiselectLtr24Regular } from "@fluentui/react-icons";
import { bulkEditAction } from "@/app/actions";
import type { FieldMeta } from "@/lib/meta";
import { RecordForm, type Values } from "./record-form";
import { toast } from "./toast";

export interface BulkEditLabels {
  button: string;
  title: string;
  hint: string;
  apply: string;
  cancel: string;
  open: string;
}

export function BulkEditButton({ objectId, ids, fields, labels, onSaved }: { objectId: string; ids: string[]; fields: FieldMeta[]; labels: BulkEditLabels; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Values>({});
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const show = () => {
    setValues({});
    setTitles({});
    setErrors([]);
    setOpen(true);
  };
  const filled = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined && v !== ""));
  const apply = async () => {
    setBusy(true);
    const r = await bulkEditAction(objectId, ids, filled);
    setBusy(false);
    if (!r.ok) return setErrors([r.message]);
    onSaved();
    if (r.data.errors.length) return setErrors(r.data.errors);
    setOpen(false);
    toast(r.data.message, "success");
  };
  return (
    <>
      <Button icon={<MultiselectLtr24Regular />} disabled={!ids.length} onClick={show}>
        {labels.button}
      </Button>
      <Dialog open={open} onOpenChange={(_, d) => !d.open && !busy && setOpen(false)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{labels.title.replace("{n}", String(ids.length))}</DialogTitle>
            <DialogContent>
              {errors.length > 0 && (
                <MessageBar intent="error" style={{ marginBottom: 8 }}>
                  <MessageBarBody>{[...new Set(errors)].join(" · ")}</MessageBarBody>
                </MessageBar>
              )}
              <Text>{labels.hint}</Text>
              <RecordForm
                groups={[{ label: "", fields }]}
                values={values}
                titles={titles}
                errors={{}}
                readOnly={false}
                columns={1}
                openLabel={labels.open}
                onChange={(name, value, title) => {
                  setValues((v) => ({ ...v, [name]: value }));
                  if (title !== undefined) setTitles((x) => ({ ...x, [name]: title }));
                }}
              />
            </DialogContent>
            <DialogActions>
              <Button disabled={busy} onClick={() => setOpen(false)}>
                {labels.cancel}
              </Button>
              <Button appearance="primary" disabled={busy || !Object.keys(filled).length} onClick={() => void apply()}>
                {labels.apply}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
