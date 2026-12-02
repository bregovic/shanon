/**
 * Využití aplikace (Správa systému → Využití, jen superuživatel): přihlášení a aktivní čas za uživatele a den
 * (`sys_usage_day`), transakce = záznamy historie změn (`sys_audit`) — nic navíc se při ukládání nezapisuje.
 *
 * Aktivní čas: prohlížeč pošle signál po 2 minutách, jen když uživatel mezitím klikal / psal (`UsageHeartbeat`);
 * server přičte 2 minuty nejvýš jednou za 100 s (víc oken = nezapočítá se dvakrát). Nečinnost se nepočítá.
 */
import "server-only";
import { prisma } from "./db";

export const PING_MINUTES = 2;

/** Dnešní den v pražském čase (RRRR-MM-DD). */
export const pragueDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(d);

/** Přihlášení: +1 za uživatele a den. */
export async function recordLogin(userId: string, tenantId: string): Promise<void> {
  const day = pragueDay();
  await prisma.$executeRaw`
    INSERT INTO "sys_usage_day" ("id", "tenant_id", "user_id", "day", "logins", "last_seen_at")
    VALUES (gen_random_uuid(), ${tenantId}::uuid, ${userId}::uuid, ${day}::date, 1, now())
    ON CONFLICT ("user_id", "day") DO UPDATE SET "logins" = "sys_usage_day"."logins" + 1, "last_seen_at" = now()`;
}

/** Signál aktivity: +2 min, ne častěji než jednou za 100 s (víc oken / záložek). */
export async function recordActivity(userId: string, tenantId: string): Promise<void> {
  const day = pragueDay();
  await prisma.$executeRaw`
    INSERT INTO "sys_usage_day" ("id", "tenant_id", "user_id", "day", "active_minutes", "last_seen_at")
    VALUES (gen_random_uuid(), ${tenantId}::uuid, ${userId}::uuid, ${day}::date, ${PING_MINUTES}, now())
    ON CONFLICT ("user_id", "day") DO UPDATE
      SET "active_minutes" = "sys_usage_day"."active_minutes" + ${PING_MINUTES}, "last_seen_at" = now()
      WHERE "sys_usage_day"."last_seen_at" IS NULL OR "sys_usage_day"."last_seen_at" < now() - interval '100 seconds'`;
}

export interface UsageRow {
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

/** Přehled za období [from, to] (pražské dny): agregace v DB, jeden dotaz na tabulku. */
export async function usageReport(tenantId: string, from: string, to: string): Promise<UsageRow[]> {
  const [users, usage, audit] = await Promise.all([
    prisma.sysUser.findMany({ where: { tenantId }, select: { id: true, name: true, email: true, active: true }, orderBy: { name: "asc" } }),
    prisma.$queryRaw<{ user_id: string; logins: bigint; minutes: bigint; days: bigint; last_seen: Date | null }[]>`
      SELECT "user_id", sum("logins") AS logins, sum("active_minutes") AS minutes,
             count(*) FILTER (WHERE "logins" > 0 OR "active_minutes" > 0) AS days, max("last_seen_at") AS last_seen
      FROM "sys_usage_day"
      WHERE "tenant_id" = ${tenantId}::uuid AND "day" BETWEEN ${from}::date AND ${to}::date
      GROUP BY "user_id"`,
    // historie změn ukládá čas v UTC — hranice období v pražském čase
    prisma.$queryRaw<{ user_id: string | null; n: bigint }[]>`
      SELECT "user_id", count(*) AS n FROM "sys_audit"
      WHERE "tenant_id" = ${tenantId}::uuid
        AND "created_at" >= ((${from}::date)::timestamp AT TIME ZONE 'Europe/Prague') AT TIME ZONE 'UTC'
        AND "created_at" < ((${to}::date + 1)::timestamp AT TIME ZONE 'Europe/Prague') AT TIME ZONE 'UTC'
      GROUP BY "user_id"`,
  ]);
  const u = new Map(usage.map((r) => [r.user_id, r]));
  const a = new Map(audit.map((r) => [r.user_id ?? "", Number(r.n)]));
  return users
    .map((x) => {
      const r = u.get(x.id);
      return {
        userId: x.id,
        name: x.name,
        email: x.email,
        active: x.active,
        logins: Number(r?.logins ?? 0),
        transactions: a.get(x.id) ?? 0,
        activeMinutes: Number(r?.minutes ?? 0),
        days: Number(r?.days ?? 0),
        lastSeenAt: r?.last_seen ? r.last_seen.toISOString() : null,
      };
    })
    .sort((p, q) => q.activeMinutes - p.activeMinutes || q.transactions - p.transactions || p.name.localeCompare(q.name, "cs"));
}
