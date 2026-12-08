"use client";

/**
 * Nahlásit nesrovnalost na dokladu (veřejná stránka z e-mailu): údaje dokladu, komu a kdy přišel, komentář a e-mail
 * pro odpověď. Nic se neodesílá samo — až tlačítkem (kontroly pošty odkazy otevírají).
 */
import { useState } from "react";
import { Button, Field, Input, MessageBar, MessageBarBody, makeStyles, Spinner, Text, Textarea, tokens } from "@fluentui/react-components";
import { CheckmarkCircle24Filled } from "@fluentui/react-icons";
import type { FeedbackPage } from "@/server/doc-feedback";

const useStyles = makeStyles({
  page: { minHeight: "100vh", backgroundColor: tokens.colorNeutralBackground3, padding: "48px 16px", "@media (max-width: 600px)": { padding: "16px 10px" }, display: "flex", justifyContent: "center", alignItems: "flex-start" },
  card: {
    width: "100%",
    maxWidth: "560px",
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: "16px",
    boxShadow: tokens.shadow28,
    padding: "28px 28px 22px",
    display: "flex",
    flexDirection: "column",
    gap: "18px",
    "@media (max-width: 600px)": { padding: "20px 16px" },
  },
  company: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, letterSpacing: "0.05em", textTransform: "uppercase" },
  title: { fontSize: "24px", lineHeight: "30px", fontWeight: tokens.fontWeightSemibold, marginTop: "-10px" },
  facts: { display: "grid", gridTemplateColumns: "auto 1fr", columnGap: "14px", rowGap: "4px", padding: "12px 14px", borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground3 },
  muted: { color: tokens.colorNeutralForeground3 },
  done: { display: "flex", alignItems: "center", gap: "12px", padding: "16px", borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground3 },
  earlier: { display: "flex", flexDirection: "column", gap: "6px", borderTop: `1px solid ${tokens.colorNeutralStroke2}`, paddingTop: "12px" },
  pre: { whiteSpace: "pre-wrap" },
});

type Labels = Record<"title" | "intro" | "sentTo" | "comment" | "replyEmail" | "submit" | "expired" | "earlier", string>;

export function DocFeedbackForm({ action, info, labels }: { action: string; info: FeedbackPage; labels: Labels }) {
  const s = useStyles();
  const [comment, setComment] = useState("");
  const [replyEmail, setReplyEmail] = useState(info.replyEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const send = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const res = await fetch(action, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comment, replyEmail }) });
      const r = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (r.ok) setDone(r.message ?? "");
      else setError(r.error ?? `HTTP ${res.status}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.page}>
      <div className={s.card}>
        <Text className={s.company}>{info.company}</Text>
        <Text as="h1" className={s.title}>
          {labels.title}
        </Text>
        <div className={s.facts}>
          {info.rows.map((r) => (
            <div key={r.label} style={{ display: "contents" }}>
              <Text className={s.muted}>{r.label}</Text>
              <Text weight="semibold">{r.value}</Text>
            </div>
          ))}
        </div>
        <Text className={s.muted}>{labels.sentTo}</Text>
        {info.state === "expired" ? (
          <MessageBar intent="warning">
            <MessageBarBody>{labels.expired}</MessageBarBody>
          </MessageBar>
        ) : done !== undefined ? (
          <div className={s.done}>
            <CheckmarkCircle24Filled primaryFill={tokens.colorPaletteGreenForeground1} />
            <Text>{done}</Text>
          </div>
        ) : (
          <>
            <Text>{labels.intro}</Text>
            <Field label={labels.comment} required>
              <Textarea value={comment} onChange={(_, d) => setComment(d.value)} rows={5} maxLength={4000} resize="vertical" />
            </Field>
            <Field label={labels.replyEmail} required>
              <Input type="email" value={replyEmail} onChange={(_, d) => setReplyEmail(d.value)} />
            </Field>
            {error && (
              <MessageBar intent="error">
                <MessageBarBody>{error}</MessageBarBody>
              </MessageBar>
            )}
            <div>
              <Button appearance="primary" disabled={busy || !comment.trim()} onClick={() => void send()} icon={busy ? <Spinner size="tiny" /> : undefined}>
                {labels.submit}
              </Button>
            </div>
          </>
        )}
        {info.earlier.length > 0 && (
          <div className={s.earlier}>
            <Text weight="semibold">{labels.earlier}</Text>
            {info.earlier.map((e, i) => (
              <Text key={i} className={s.pre}>
                <span className={s.muted}>{e.at}: </span>
                {e.comment}
              </Text>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
