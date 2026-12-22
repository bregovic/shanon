/**
 * Správa platformy: přehled všech organizací (tenantů) a jejich uživatelů a přepnutí do cizí organizace.
 *
 * Komu to patří: jen **správci platformy** — e-maily v `SHANON_PLATFORM_ADMINS` (oddělené čárkou). Záměrně
 * z prostředí, ne z databáze: právo nejde získat uvnitř aplikace, ani kdyby někdo získal správcovský účet
 * organizace. Bez proměnné funkce neexistuje (na produkci se nezapíná sama).
 *
 * Jak přepnutí funguje: session zůstane, přibude jen cookie s id **servisního uživatele** cílové organizace
 * (`Podpora Shanonu`, role správce, heslo nepoužitelné — přihlásit se jím nejde). Kontext se pak staví pro
 * něj, takže zápisy, audit i oddělení dat (RLS) sedí a v historii záznamů je vidět, kdo zasahoval: jméno
 * servisního uživatele se při přepnutí přepíše na jméno správce platformy.
 */
import "server-only";
import { cookies } from "next/headers";
import { prisma } from "./db";
import type { PrismaClient } from "@/generated/prisma/client";
import { unusablePasswordHash } from "./user-invite";

const COOKIE = "shanon_act";
/** e-mail servisního uživatele: v doméně, která nemůže přijímat poštu */
const serviceEmail = (tenantId: string) => `podpora.${tenantId}@shanon.invalid`;

/** E-maily správců platformy (`SHANON_PLATFORM_ADMINS`). */
function platformAdmins(): Set<string> {
  return new Set(
    (process.env.SHANON_PLATFORM_ADMINS ?? "")
      .split(/[,;\s]+/)
      .map((x) => x.trim().toLowerCase())
      .filter((x) => x.includes("@")),
  );
}

/** Je to správce platformy (vidí všechny organizace a smí se do nich přepnout)? */
export function isPlatformAdmin(email: string | null | undefined): boolean {
  return !!email && platformAdmins().has(email.trim().toLowerCase());
}

/** Id uživatele, za kterého se právě pracuje (přepnutá organizace), nebo null. Ověřuje se až v `getSession`. */
export async function actingUserId(): Promise<string | null> {
  return (await cookies()).get(COOKIE)?.value || null;
}

export interface TenantRow {
  id: string;
  code: string;
  name: string;
  createdAt: string;
  /** zkušební organizace z žádosti o demo: do kdy platí (pak ji úklid smaže, pokud nepřijali pozvánku) */
  demoUntil: string | null;
  companies: { code: string; name: string }[];
  users: { id: string; name: string; email: string; role: string; active: boolean; invited: boolean; lastSeen: string | null }[];
  /** servisní uživatel = tato organizace je vlastní (nepřepíná se do ní) */
  own: boolean;
}

/** Přehled organizací platformy s firmami a uživateli (bez servisních uživatelů podpory). */
export async function tenantOverview(ownTenantId: string, client: PrismaClient = prisma): Promise<TenantRow[]> {
  const ts = await client.sysTenant.findMany({
    orderBy: { createdAt: "asc" },
    include: {
      users: { orderBy: { name: "asc" }, select: { id: true, name: true, email: true, role: true, active: true, invitedAt: true, passwordSetAt: true } },
    },
  });
  const companies = await client.sysCompany.findMany({ where: { virtual: false }, orderBy: { code: "asc" }, select: { tenantId: true, code: true, name: true } });
  // naposledy viděn = skutečná práce v aplikaci (sys_usage_day), ne platnost přihlášení
  const seen = await client.sysUsageDay.groupBy({ by: ["userId"], _max: { lastSeenAt: true } });
  const seenOf = new Map(seen.map((x) => [String(x.userId), x._max.lastSeenAt?.toISOString() ?? null]));
  return ts.map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    createdAt: t.createdAt.toISOString(),
    demoUntil: t.demoUntil?.toISOString() ?? null,
    companies: companies.filter((c) => c.tenantId === t.id).map((c) => ({ code: c.code, name: c.name })),
    users: t.users
      .filter((u) => !u.email.endsWith("@shanon.invalid"))
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        active: u.active,
        invited: !u.passwordSetAt && !!u.invitedAt,
        lastSeen: seenOf.get(u.id) ?? null,
      })),
    own: t.id === ownTenantId,
  }));
}

/**
 * Přepnout se do organizace: zajistí v ní servisního uživatele a uloží ho do cookie. Vrací false, když
 * organizace není, nebo je to vlastní organizace správce (tam se přepínat nemá čím).
 */
export async function switchToTenant(tenantId: string, adminEmail: string, adminName: string, ownTenantId: string): Promise<boolean> {
  const id = await serviceUserFor(tenantId, adminEmail, adminName, ownTenantId);
  if (!id) return false;
  (await cookies()).set(COOKIE, id, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
  return true;
}

/**
 * Servisní uživatel organizace pro správce platformy (založí ho, nebo vrátí stávajícího s novým jménem).
 * Vrací null, když právo chybí, organizace není, nebo je to vlastní organizace správce.
 */
export async function serviceUserFor(tenantId: string, adminEmail: string, adminName: string, ownTenantId: string, client: PrismaClient = prisma): Promise<string | null> {
  if (!isPlatformAdmin(adminEmail) || tenantId === ownTenantId) return null;
  const t = await client.sysTenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!t) return null;
  const email = serviceEmail(tenantId);
  // jméno se přepíše na správce platformy, ať je v historii záznamů vidět, kdo zasahoval
  const name = `Podpora Shanonu (${adminName || adminEmail})`.slice(0, 120);
  const existing = await client.sysUser.findUnique({ where: { email }, select: { id: true } });
  const user = existing
    ? await client.sysUser.update({ where: { id: existing.id }, data: { name, active: true, role: "admin" }, select: { id: true } })
    : await client.sysUser.create({
        data: { tenantId, email, name, firstName: "Podpora", lastName: "Shanonu", passwordHash: await unusablePasswordHash(), role: "admin", active: true, lang: "cs" },
        select: { id: true },
      });
  return user.id;
}

/** Zpět do vlastní organizace. */
export async function switchBack(): Promise<void> {
  (await cookies()).delete(COOKIE);
}
