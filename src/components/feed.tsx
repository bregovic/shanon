"use client";
/**
 * Diskuze jako proud příspěvků (`lines[].feed`, jako v DevOps): příspěvky od nejstaršího, systémové záznamy
 * (předání vývoji, změna stavu) úsporně; nový příspěvek ve velkém poli se snímky. Snímky nového příspěvku patří
 * záznamu, pod kterým se diskutuje (`pasteImageAction` s `line`). „Odeslat a …“ po uložení spustí akci záznamu.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, MessageBar, MessageBarBody, Spinner, Text, makeStyles, tokens } from "@fluentui/react-components";
import { ImageTextEditor } from "./image-text-editor";
import { toPostHtml } from "@/lib/image-text";
import { pasteImageAction, runRecordAction, saveRecordAction } from "@/app/actions";

type Row = Record<string, unknown>;

export interface FeedSpec {
  text: string;
  author: string;
  at: string;
  event?: string;
  parentObject: string;
  send?: { action: string; label: string };
  labels: { send: string; placeholder: string; empty: string; imageTip: string };
}

const useStyles = makeStyles({
  wrap: {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: "20px 24px",
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold },
  post: {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: "10px 14px",
    backgroundColor: tokens.colorNeutralBackground2,
  },
  head: { display: "flex", gap: "8px", alignItems: "baseline", marginBottom: "6px" },
  author: { fontWeight: tokens.fontWeightSemibold },
  time: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  body: {
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    lineHeight: tokens.lineHeightBase300,
    "& [data-img]": { display: "inline-block", maxWidth: "100%", margin: "4px 0", cursor: "zoom-in", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
    "& [data-img] img": { display: "block", width: "100%", height: "auto" },
    // odkaz v příspěvku = tlačítko (kroky testování: kde co vyzkoušet)
    "& a[data-btn]": {
      display: "inline-block",
      margin: "2px 0",
      padding: "4px 12px",
      borderRadius: tokens.borderRadiusMedium,
      border: `1px solid ${tokens.colorBrandStroke1}`,
      color: tokens.colorBrandForeground1,
      backgroundColor: tokens.colorNeutralBackground1,
      textDecoration: "none",
      fontWeight: tokens.fontWeightSemibold,
    },
  },
  event: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, paddingLeft: "14px", borderLeft: `3px solid ${tokens.colorNeutralStroke2}` },
  actions: { display: "flex", gap: "8px", justifyContent: "flex-end", alignItems: "center" },
});

const when = (v: unknown, lang: string) => {
  if (!v) return "";
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString(lang === "cs" ? "cs-CZ" : "en-GB", { dateStyle: "short", timeStyle: "short" });
};

export function Feed({
  spec,
  lineObject,
  lineField,
  label,
  parentId,
  rows,
  editable,
  lang,
  sendEnabled,
}: {
  spec: FeedSpec;
  lineObject: string;
  lineField: string;
  label: string;
  parentId: string;
  rows: Row[];
  editable: boolean;
  lang: string;
  sendEnabled: boolean;
}) {
  const s = useStyles();
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const upload = async (files: File[]): Promise<string[] | null> => {
    setError(undefined);
    const ids: string[] = [];
    for (const file of files) {
      const fd = new FormData();
      fd.set("objectId", spec.parentObject);
      fd.set("id", parentId);
      fd.set("field", spec.text);
      fd.set("line", lineObject);
      fd.set("file", file);
      const r = await pasteImageAction(fd);
      if (!r.ok) {
        setError(r.message);
        break;
      }
      ids.push(r.data);
    }
    return ids;
  };

  const post = async (andRun: boolean) => {
    if (!text.trim()) return;
    setBusy(true);
    setError(undefined);
    const r = await saveRecordAction(lineObject, null, { [lineField]: parentId, [spec.text]: text });
    if (!r.ok) {
      setBusy(false);
      setError(r.message);
      return;
    }
    setText("");
    if (andRun && spec.send) {
      const a = await runRecordAction(spec.parentObject, parentId, spec.send.action);
      if (!a.ok) setError(a.message);
    }
    setBusy(false);
    router.refresh();
  };

  return (
    <section className={s.wrap}>
      <Text className={s.title}>{label}</Text>
      {!rows.length && <Text style={{ color: tokens.colorNeutralForeground3 }}>{spec.labels.empty}</Text>}
      {rows.map((r) =>
        spec.event && r[spec.event] ? (
          <div key={String(r.id)} className={s.event}>
            {when(r[spec.at], lang)} · {String(r[spec.author] ?? "")} · {String(r[spec.text] ?? "")}
          </div>
        ) : (
          <article key={String(r.id)} className={s.post}>
            <div className={s.head}>
              <span className={s.author}>{String(r[spec.author] ?? "")}</span>
              <span className={s.time}>{when(r[spec.at], lang)}</span>
            </div>
            <div
              className={s.body}
              // text je escapovaný (toPostHtml), obrázky jen z /api/files, odkazy jen /… a http(s)
              dangerouslySetInnerHTML={{ __html: toPostHtml(String(r[spec.text] ?? "")) }}
              onClick={(e) => {
                const img = (e.target as HTMLElement).closest<HTMLElement>("[data-img]");
                if (img) window.open(`/api/files/${img.dataset.img}`, "_blank", "noopener");
              }}
            />
          </article>
        ),
      )}
      {editable && (
        <>
          <ImageTextEditor value={text} readOnly={busy} onChange={setText} onImages={upload} imageTitle={spec.labels.imageTip} />
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            {spec.labels.placeholder}
          </Text>
          {error && (
            <MessageBar intent="error">
              <MessageBarBody>{error}</MessageBarBody>
            </MessageBar>
          )}
          <div className={s.actions}>
            {busy && <Spinner size="tiny" />}
            <Button disabled={busy || !text.trim()} onClick={() => void post(false)}>
              {spec.labels.send}
            </Button>
            {spec.send && (
              <Button appearance="primary" disabled={busy || !text.trim() || !sendEnabled} onClick={() => void post(true)}>
                {spec.send.label}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
