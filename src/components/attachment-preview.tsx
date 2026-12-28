"use client";

/** Originál dokladu vedle formuláře (`ObjectDef.attachmentPreview`): PDF nebo fotka z příloh, u víc souborů výběr. */
import { useEffect, useState } from "react";
import { Button, makeStyles, Select, Spinner, tokens } from "@fluentui/react-components";
import { Dismiss24Regular, Open24Regular } from "@fluentui/react-icons";
import { docuRefListAction } from "@/app/actions";
import type { DocuRefItem } from "@/server/docuref";

export interface AttachmentPreviewLabels {
  show: string;
  none: string;
  open: string;
  close: string;
}

const useStyles = makeStyles({
  box: {
    display: "flex",
    flexDirection: "column",
    height: "calc(100vh - 136px)",
    minHeight: "420px",
    position: "sticky",
    top: "112px", // pod lištou aplikace a akcí
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    overflow: "hidden",
  },
  head: { display: "flex", alignItems: "center", gap: "4px", padding: "4px 8px", borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  name: { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: tokens.fontSizeBase200 },
  body: { flex: 1, minHeight: 0, overflow: "auto", display: "flex", justifyContent: "center", alignItems: "flex-start" },
  img: { width: "100%", cursor: "zoom-in" },
  zoomed: { width: "auto", maxWidth: "none", cursor: "zoom-out" },
  frame: { border: "none", width: "100%", height: "100%" },
  none: { color: tokens.colorNeutralForeground3, padding: "24px" },
});

const isPdf = (f: DocuRefItem) => f.mime === "application/pdf" || /\.pdf$/i.test(f.name);
const viewable = (f: DocuRefItem) => f.kind === "file" && (isPdf(f) || !!f.mime?.startsWith("image/"));

/** PDF přes blob: odpověď souboru má CSP sandbox, ve kterém prohlížeč PDF v rámu nezobrazí. */
function PdfFrame({ id, name }: { id: string; name: string }) {
  const s = useStyles();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let alive = true;
    let made: string | undefined;
    void fetch(`/api/files/${id}`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => {
        if (!b || !alive) return;
        made = URL.createObjectURL(new Blob([b], { type: "application/pdf" }));
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id]);
  return url ? <iframe className={s.frame} src={`${url}#view=FitH`} title={name} /> : <Spinner size="small" style={{ margin: 24 }} />;
}

export function AttachmentPreview({ objectId, recordId, labels, onClose }: { objectId: string; recordId: string; labels: AttachmentPreviewLabels; onClose: () => void }) {
  const s = useStyles();
  const [files, setFiles] = useState<DocuRefItem[] | null>(null);
  const [chosen, setChosen] = useState<string>();
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let alive = true;
    void docuRefListAction(objectId, recordId).then((r) => alive && setFiles(r.ok ? r.data.filter(viewable) : []));
    return () => {
      alive = false;
    };
  }, [objectId, recordId]);
  const file = files?.find((f) => f.id === chosen) ?? files?.[0];
  return (
    <aside className={s.box} aria-label={labels.show}>
      <div className={s.head}>
        {files && files.length > 1 ? (
          <Select size="small" style={{ flex: 1, minWidth: 0 }} value={file?.id} onChange={(_, d) => (setChosen(d.value), setZoom(false))}>
            {files.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        ) : (
          <span className={s.name}>{file?.name}</span>
        )}
        {file && <Button size="small" appearance="subtle" icon={<Open24Regular />} title={labels.open} aria-label={labels.open} onClick={() => window.open(`/api/files/${file.id}`, "_blank")} />}
        <Button size="small" appearance="subtle" icon={<Dismiss24Regular />} title={labels.close} aria-label={labels.close} onClick={onClose} />
      </div>
      <div className={s.body}>
        {!files ? (
          <Spinner size="small" style={{ margin: 24 }} />
        ) : !file ? (
          <div className={s.none}>{labels.none}</div>
        ) : isPdf(file) ? (
          <PdfFrame key={file.id} id={file.id} name={file.name} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={file.id} className={zoom ? s.zoomed : s.img} src={`/api/files/${file.id}`} alt={file.name} onClick={() => setZoom((z) => !z)} />
        )}
      </div>
    </aside>
  );
}
