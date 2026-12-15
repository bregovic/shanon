"use client";

/** Komunikace záznamu — šuplík s přehledem, které e-maily o něm odešly, komu, kdy a s jakým výsledkem. */
import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  Drawer,
  DrawerBody,
  DrawerHeader,
  DrawerHeaderTitle,
  makeStyles,
  MessageBar,
  MessageBarBody,
  Spinner,
  tokens,
} from "@fluentui/react-components";
import { Dismiss24Regular, Mail24Regular, Send20Regular } from "@fluentui/react-icons";
import { recordMailsAction, resendMailAction } from "@/app/actions";
import type { RecordMail } from "@/server/record-mails";

export interface RecordMailsLabels {
  mails: string;
  noMails: string;
  close: string;
  resend: string;
  sentTo: string;
  /** stav odeslání podle hodnoty (sent, test, failed, notConfigured) */
  status: Record<string, string>;
  /** stav doručení podle hodnoty (pending, delivered, bounced…) */
  delivery: Record<string, string>;
}

/** barva štítku podle hodnoty — stejné dělení jako výčty v Protokolu pošty */
const STATUS_COLOR: Record<string, "success" | "warning" | "danger" | "subtle"> = { sent: "success", test: "warning", failed: "danger", notConfigured: "subtle" };
const DELIVERY_COLOR: Record<string, "informative" | "success" | "warning" | "danger" | "subtle"> = {
  pending: "informative",
  delivered: "success",
  delayed: "warning",
  bounced: "danger",
  complained: "danger",
  unknown: "subtle",
};

const useStyles = makeStyles({
  entry: { padding: "10px 0", borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, display: "flex", gap: "8px", alignItems: "flex-start" },
  grow: { flexGrow: 1, minWidth: 0 },
  head: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" },
  to: { fontWeight: tokens.fontWeightSemibold, wordBreak: "break-all" },
  meta: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  subject: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200, marginTop: "2px" },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200, marginTop: "2px" },
  empty: { color: tokens.colorNeutralForeground3, padding: "24px 0", textAlign: "center" },
});

export function RecordMailsButton({
  objectId,
  recordId,
  recordTitle,
  labels,
}: {
  objectId: string;
  recordId: string | null;
  recordTitle: string;
  labels: RecordMailsLabels;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button appearance="subtle" icon={<Mail24Regular />} disabled={!recordId} title={labels.mails} aria-label={labels.mails} onClick={() => setOpen(true)} />
      <Drawer type="overlay" position="end" size="medium" open={open && !!recordId} onOpenChange={(_, d) => !d.open && setOpen(false)}>
        {open && recordId && <Body key={recordId} objectId={objectId} recordId={recordId} recordTitle={recordTitle} labels={labels} onClose={() => setOpen(false)} />}
      </Drawer>
    </>
  );
}

function Body({
  objectId,
  recordId,
  recordTitle,
  labels,
  onClose,
}: {
  objectId: string;
  recordId: string;
  recordTitle: string;
  labels: RecordMailsLabels;
  onClose: () => void;
}) {
  const s = useStyles();
  const [items, setItems] = useState<RecordMail[] | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();

  // setState až v callbacku slibu, ne přímo v těle efektu (kaskádové překreslení)
  const load = useCallback(
    (alive: () => boolean) =>
      recordMailsAction(objectId, recordId).then((r) => {
        if (!alive()) return;
        if (r.ok) setItems(r.data);
        else setError(r.message);
      }),
    [objectId, recordId],
  );

  useEffect(() => {
    let on = true;
    void load(() => on);
    return () => {
      on = false;
    };
  }, [load]);

  const resend = async (id: string) => {
    setBusy(id);
    setError(undefined);
    const r = await resendMailAction(id);
    if (!r.ok) setError(r.message);
    // znovu načíst: doposlaná zpráva je v protokolu novým řádkem, původní zůstává
    await load(() => true);
    setBusy(undefined);
  };

  return (
    <>
      <DrawerHeader>
        <DrawerHeaderTitle action={<Button appearance="subtle" aria-label={labels.close} icon={<Dismiss24Regular />} onClick={onClose} />}>
          {labels.mails} · {recordTitle}
        </DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody>
        {error && (
          <MessageBar intent="error">
            <MessageBarBody>{error}</MessageBarBody>
          </MessageBar>
        )}
        {!items && !error && <Spinner />}
        {items?.length === 0 && <div className={s.empty}>{labels.noMails}</div>}
        {items?.map((m) => (
          <div key={m.id} className={s.entry}>
            <div className={s.grow}>
              <div className={s.head}>
                <span className={s.to}>{m.to || "—"}</span>
                <Badge appearance="tint" color={STATUS_COLOR[m.status] ?? "subtle"}>
                  {labels.status[m.status] ?? m.status}
                </Badge>
                {m.delivery && (
                  <Badge appearance="tint" color={DELIVERY_COLOR[m.delivery] ?? "subtle"}>
                    {labels.delivery[m.delivery] ?? m.delivery}
                  </Badge>
                )}
                <span className={s.meta}>
                  {m.sentAt ? new Date(m.sentAt).toLocaleString("cs-CZ") : ""}
                  {m.sentBy && ` · ${m.sentBy}`}
                </span>
              </div>
              <div className={s.subject}>{m.subject}</div>
              {/* testovací prostředí: adresát je jen na papíře, zpráva šla přihlášenému uživateli */}
              {m.actualTo && (
                <div className={s.meta}>
                  {labels.sentTo}: {m.actualTo}
                </div>
              )}
              {m.error && <div className={s.error}>{m.error}</div>}
            </div>
            {m.resendId && (
              <Button
                size="small"
                icon={busy === m.resendId ? <Spinner size="tiny" /> : <Send20Regular />}
                disabled={!!busy}
                title={labels.resend}
                onClick={() => void resend(m.resendId!)}
              >
                {labels.resend}
              </Button>
            )}
          </div>
        ))}
      </DrawerBody>
    </>
  );
}
