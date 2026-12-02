"use client";

/** Správa systému → Využití: přihlášení, transakce a aktivní čas uživatelů za období (jen superuživatel). */
import { useRouter } from "next/navigation";
import { Button, Field, makeStyles, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text, tokens } from "@fluentui/react-components";
import { DateInput } from "./date-input";
import { ActionBar, Crumbs, PageContent, Spacer } from "./page";

export interface UsageViewRow {
  userId: string;
  name: string;
  email: string;
  active: boolean;
  logins: number;
  transactions: number;
  activeMinutes: number;
  days: number;
  lastSeenAt: string | null;
}

const useStyles = makeStyles({
  filters: { display: "flex", gap: "12px", alignItems: "flex-end", flexWrap: "wrap", marginBottom: "16px" },
  num: { textAlign: "right", fontVariantNumeric: "tabular-nums" },
  muted: { color: tokens.colorNeutralForeground3 },
  total: { fontWeight: tokens.fontWeightSemibold, borderTop: `2px solid ${tokens.colorNeutralStroke1}` },
});

const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;

export function UsageView({
  crumbs,
  from,
  to,
  presets,
  rows,
  lang,
  labels,
}: {
  crumbs: { label: string; href?: string }[];
  from: string;
  to: string;
  presets: { label: string; from: string; to: string }[];
  rows: UsageViewRow[];
  lang: string;
  labels: { hint: string; from: string; to: string; user: string; logins: string; transactions: string; time: string; days: string; lastSeen: string; total: string; inactive: string };
}) {
  const s = useStyles();
  const router = useRouter();
  const go = (f: string, t: string) => router.push(`/system/usage?from=${f}&to=${t}`);
  const locale = lang === "cs" ? "cs-CZ" : "en-GB";
  const sum = (k: "logins" | "transactions" | "activeMinutes") => rows.reduce((a, r) => a + r[k], 0);
  return (
    <>
      <ActionBar>
        <Crumbs items={crumbs} />
        <Spacer />
      </ActionBar>
      <PageContent>
        <Text block className={s.muted} style={{ marginBottom: 12 }}>
          {labels.hint}
        </Text>
        <div className={s.filters}>
          <Field label={labels.from}>
            <DateInput value={from} onChange={(v) => v && go(v, to)} lang={lang} />
          </Field>
          <Field label={labels.to}>
            <DateInput value={to} onChange={(v) => v && go(from, v)} lang={lang} />
          </Field>
          {presets.map((p) => (
            <Button key={p.label} appearance={p.from === from && p.to === to ? "primary" : "secondary"} onClick={() => go(p.from, p.to)}>
              {p.label}
            </Button>
          ))}
        </div>
        <Table size="small" style={{ maxWidth: 1000 }}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell>{labels.user}</TableHeaderCell>
              <TableHeaderCell className={s.num}>{labels.logins}</TableHeaderCell>
              <TableHeaderCell className={s.num}>{labels.transactions}</TableHeaderCell>
              <TableHeaderCell className={s.num}>{labels.time}</TableHeaderCell>
              <TableHeaderCell className={s.num}>{labels.days}</TableHeaderCell>
              <TableHeaderCell>{labels.lastSeen}</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.userId}>
                <TableCell>
                  {r.name} <span className={s.muted}>{r.email}</span>
                  {!r.active && <span className={s.muted}> · {labels.inactive}</span>}
                </TableCell>
                <TableCell className={s.num}>{r.logins}</TableCell>
                <TableCell className={s.num}>{r.transactions}</TableCell>
                <TableCell className={s.num}>{hm(r.activeMinutes)}</TableCell>
                <TableCell className={s.num}>{r.days}</TableCell>
                <TableCell>{r.lastSeenAt ? new Date(r.lastSeenAt).toLocaleString(locale, { timeZone: "Europe/Prague" }) : "—"}</TableCell>
              </TableRow>
            ))}
            <TableRow className={s.total}>
              <TableCell>{labels.total}</TableCell>
              <TableCell className={s.num}>{sum("logins")}</TableCell>
              <TableCell className={s.num}>{sum("transactions")}</TableCell>
              <TableCell className={s.num}>{hm(sum("activeMinutes"))}</TableCell>
              <TableCell />
              <TableCell />
            </TableRow>
          </TableBody>
        </Table>
      </PageContent>
    </>
  );
}
