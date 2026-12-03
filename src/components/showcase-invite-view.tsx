"use client";

/** Testování a vývoj → Prezentace a pozvánky: odkaz na prezentační stránku, video a zvací e-mail na jednu nebo víc adres. */
import { useState } from "react";
import { Button, Field, Link, makeStyles, MessageBar, MessageBarBody, Text, Textarea, tokens } from "@fluentui/react-components";
import { Copy24Regular, Open24Regular, Send24Regular } from "@fluentui/react-icons";
import { sendShowcaseInviteAction } from "@/app/actions";
import type { InviteResult } from "@/server/showcase-invite";
import { ActionBar, Crumbs, PageContent, Spacer } from "./page";
import { toast } from "./toast";

const useStyles = makeStyles({
  wrap: { display: "grid", gap: "20px", maxWidth: "760px" },
  card: { border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, padding: "16px", display: "grid", gap: "10px" },
  head: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase400 },
  row: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" },
  url: { wordBreak: "break-all" },
  video: { width: "100%", maxWidth: "560px", borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3 },
  muted: { color: tokens.colorNeutralForeground3 },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  bad: { color: tokens.colorPaletteRedForeground1 },
});

type L = Record<
  | "InviteDesc" | "InvitePage" | "InviteOpen" | "InviteCopy" | "InviteCopied" | "InviteVideo" | "InviteNoVideo" | "InviteNoShowcase"
  | "InviteRecipients" | "InviteRecipientsHelp" | "InviteNote" | "InviteNoteHelp" | "InviteSend" | "InviteSent" | "InviteFailed",
  string
>;

export function ShowcaseInviteView({
  crumbs,
  target,
  labels: l,
}: {
  crumbs: { label: string; href?: string }[];
  target: { company: string; title: string; url: string; video: string | null } | null;
  labels: L;
}) {
  const s = useStyles();
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [results, setResults] = useState<InviteResult[] | null>(null);
  const copy = async () => {
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target.url);
      toast(l.InviteCopied);
    } catch {
      /* schránka nedostupná – odkaz je vidět */
    }
  };
  const send = async () => {
    setBusy(true);
    setError(undefined);
    const r = await sendShowcaseInviteAction(to, note);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setResults(r.data);
    const sent = r.data.filter((x) => x.ok).length;
    toast(l.InviteSent.replace("{n}", String(sent)), sent === r.data.length ? "success" : "warning");
    // neodeslané zůstanou v poli k opakování
    setTo(r.data.filter((x) => !x.ok).map((x) => x.email).join(", "));
  };
  return (
    <>
      <ActionBar>
        <Crumbs items={crumbs} />
        <Spacer />
      </ActionBar>
      <PageContent>
        <div className={s.wrap}>
          <Text className={s.muted}>{l.InviteDesc}</Text>
          {!target ? (
            <MessageBar intent="warning">
              <MessageBarBody>{l.InviteNoShowcase}</MessageBarBody>
            </MessageBar>
          ) : (
            <>
              <div className={s.card}>
                <div className={s.head}>
                  {l.InvitePage} · {target.title}
                </div>
                <Link href={target.url} target="_blank" rel="noopener" className={s.url}>
                  {target.url}
                </Link>
                <div className={s.row}>
                  <Button icon={<Open24Regular />} as="a" href={target.url} target="_blank" rel="noopener">
                    {l.InviteOpen}
                  </Button>
                  <Button icon={<Copy24Regular />} onClick={() => void copy()}>
                    {l.InviteCopy}
                  </Button>
                </div>
              </div>
              <div className={s.card}>
                <div className={s.head}>{l.InviteVideo}</div>
                {target.video ? (
                  <>
                    <video className={s.video} src={target.video} controls preload="metadata" />
                    <Link href={target.video} target="_blank" rel="noopener" className={s.url}>
                      {target.video}
                    </Link>
                  </>
                ) : (
                  <Text className={s.muted}>{l.InviteNoVideo}</Text>
                )}
              </div>
              <div className={s.card}>
                {error && (
                  <MessageBar intent="error">
                    <MessageBarBody>{error}</MessageBarBody>
                  </MessageBar>
                )}
                <Field label={l.InviteRecipients} hint={l.InviteRecipientsHelp} required>
                  <Textarea value={to} onChange={(_, d) => setTo(d.value)} rows={3} resize="vertical" />
                </Field>
                <Field label={l.InviteNote} hint={l.InviteNoteHelp}>
                  <Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={3} resize="vertical" />
                </Field>
                <div className={s.row}>
                  <Button appearance="primary" icon={<Send24Regular />} disabled={busy || !to.trim()} onClick={() => void send()}>
                    {l.InviteSend}
                  </Button>
                </div>
                {results && (
                  <div>
                    {results.map((r) => (
                      <div key={r.email} className={r.ok ? s.ok : s.bad}>
                        {r.ok ? "✓" : "✗"} {r.email}
                        {!r.ok && ` – ${l.InviteFailed}: ${r.error ?? ""}`}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </PageContent>
    </>
  );
}
