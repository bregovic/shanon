"use client";

/** Správa systému → Platforma: všechny organizace a jejich uživatelé; přepnutí do organizace (jen správce platformy). */
import { Badge, Button, makeStyles, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text, tokens } from "@fluentui/react-components";
import { ActionBar, Crumbs, PageContent, Spacer } from "./page";

export interface PlatformTenant {
  id: string;
  code: string;
  name: string;
  createdAt: string;
  demoUntil: string | null;
  companies: { code: string; name: string }[];
  users: { id: string; name: string; email: string; role: string; active: boolean; invited: boolean; lastSeen: string | null }[];
  own: boolean;
}

const useStyles = makeStyles({
  muted: { color: tokens.colorNeutralForeground3 },
  org: { marginTop: "20px", paddingTop: "12px", borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  head: { display: "flex", gap: "12px", alignItems: "baseline", flexWrap: "wrap" },
  name: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase400 },
  here: { backgroundColor: tokens.colorNeutralBackground3, padding: "8px 12px", borderRadius: "6px", marginBottom: "12px" },
});

export function PlatformView({
  crumbs,
  tenants,
  actingFor,
  switchAction,
  labels,
}: {
  crumbs: { label: string; href?: string }[];
  tenants: PlatformTenant[];
  actingFor: string | null;
  switchAction: (form: FormData) => Promise<void>;
  labels: Record<"hint" | "acting" | "back" | "switchTo" | "own" | "demo" | "created" | "companies" | "user" | "email" | "role" | "state" | "lastLogin" | "invited" | "inactive" | "admin" | "noUsers", string>;
}) {
  const s = useStyles();
  const day = (x: string | null) => (x ? new Date(x).toLocaleDateString("cs-CZ") : "–");
  return (
    <>
      <ActionBar>
        <Crumbs items={crumbs} />
        <Spacer />
      </ActionBar>
      <PageContent>
        {actingFor && (
          <div className={s.here}>
            <Text block>{labels.acting}</Text>
            <form action={switchAction}>
              <input type="hidden" name="tenantId" value="home" />
              <Button type="submit" appearance="primary" style={{ marginTop: 8 }}>
                {labels.back}
              </Button>
            </form>
          </div>
        )}
        <Text block className={s.muted}>
          {labels.hint}
        </Text>
        {tenants.map((t) => (
          <div key={t.id} className={s.org}>
            <div className={s.head}>
              <Text className={s.name}>{t.name}</Text>
              <Text className={s.muted}>{t.code}</Text>
              {t.own && <Badge appearance="tint">{labels.own}</Badge>}
              {t.demoUntil && (
                <Badge appearance="tint" color="warning">
                  {labels.demo} {day(t.demoUntil)}
                </Badge>
              )}
              <Text className={s.muted}>
                {labels.created} {day(t.createdAt)}
              </Text>
              <Spacer />
              {!t.own && (
                <form action={switchAction}>
                  <input type="hidden" name="tenantId" value={t.id} />
                  <Button type="submit">{labels.switchTo}</Button>
                </form>
              )}
            </div>
            <Text block className={s.muted} style={{ margin: "4px 0 8px" }}>
              {labels.companies}: {t.companies.map((c) => `${c.code} · ${c.name}`).join(", ") || "–"}
            </Text>
            {t.users.length === 0 ? (
              <Text className={s.muted}>{labels.noUsers}</Text>
            ) : (
              <Table size="small">
                <TableHeader>
                  <TableRow>
                    <TableHeaderCell>{labels.user}</TableHeaderCell>
                    <TableHeaderCell>{labels.email}</TableHeaderCell>
                    <TableHeaderCell>{labels.role}</TableHeaderCell>
                    <TableHeaderCell>{labels.state}</TableHeaderCell>
                    <TableHeaderCell>{labels.lastLogin}</TableHeaderCell>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {t.users.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>{u.name}</TableCell>
                      <TableCell>{u.email}</TableCell>
                      <TableCell>{u.role === "admin" ? labels.admin : u.role}</TableCell>
                      <TableCell>{!u.active ? labels.inactive : u.invited ? labels.invited : "✓"}</TableCell>
                      <TableCell className={s.muted}>{day(u.lastSeen)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        ))}
      </PageContent>
    </>
  );
}
