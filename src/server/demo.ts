/**
 * Zkušební organizace z žádosti o demo — strana TESTu (`/api/demo/provision`, klíč `SHANON_DEMO_KEY`).
 *
 * Prezentační stránka na PROD (int.portal účel „Prezentace“) po potvrzení e-mailu zájemce zavolá TEST: ten založí
 * nového tenanta s firmou z ARES (podle IČO), správce = zájemce (bez hesla) a vrátí odkaz na nastavení hesla —
 * pozvánku pošle PROD (TEST nemusí mít systémovou poštu). Tenant nese `demoUntil` (7 dní): kdo do té doby
 * pozvánku nepřijme (nenastaví heslo), toho úklid smaže i s celou organizací. Úklid maže jen tenanty s `demoUntil`.
 */
import "server-only";
import { randomBytes } from "node:crypto";
import { UserError } from "@/core/module";
import { prisma } from "./db";
import { provisionTenant } from "./provision";
import { createCompanyFromRegistry } from "./company-lookup";
import { inviteLinkFor, unusablePasswordHash } from "./user-invite";
import { DEMO_COMPANY, seedDemoCompany } from "./demo-seed";
import { envUrls } from "./system-mail";

/** Dní na přijetí pozvánky, pak se nepoužité demo smaže. */
export const DEMO_DAYS = 7;

/** Agendy zkušební organizace (výchozí nastavení doplní moduly samy). */
export const DEMO_MODULES = ["org", "gab", "gl", "tax", "ar", "ap", "bank", "cash", "inv", "whs", "pos", "prt", "hr", "int", "wf"];

/** TEST přijímá žádosti jen s klíčem a jen jako testovací prostředí (nebo výslovně SHANON_DEMO_HOST=1). */
export function demoHostEnabled(): boolean {
  if (!process.env.SHANON_DEMO_KEY) return false;
  return process.env.SHANON_DEMO_HOST === "1" || envUrls().isTest;
}

export interface DemoInput {
  regNo: string;
  email: string;
  name: string;
}

/**
 * Založit zkušební organizaci; vrací odkaz na nastavení hesla (platí jako pozvánka) a název firmy.
 * S IČO = firma z ARES, bez IČO = ukázková firma s daty (src/server/demo-seed.ts). Zájemce je správce organizace.
 */
export async function provisionDemo(input: DemoInput): Promise<{ link: string; companyName: string; tenantCode: string; until: string }> {
  const regNo = String(input.regNo ?? "").replace(/\s/g, "");
  const email = String(input.email ?? "").trim().toLowerCase();
  const name = String(input.name ?? "").trim().slice(0, 120) || email;
  if (regNo && !/^\d{6,8}$/.test(regNo)) throw new UserError("@INT:DemoBadRegNo");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new UserError("@SYS:InvalidEmail");
  // e-mail je přihlašovací jméno napříč tenanty — existující účet nepřepisovat
  if (await prisma.sysUser.findUnique({ where: { email } })) throw new UserError("@INT:DemoEmailTaken");
  await cleanupDemos().catch((e) => console.error("úklid dem", e));

  const ico = regNo ? regNo.padStart(8, "0") : "";
  const code = `demo-${ico || "vzor"}-${randomBytes(3).toString("hex")}`;
  const until = new Date(Date.now() + DEMO_DAYS * 86_400_000);
  const { tenant, ctx } = await provisionTenant(prisma, {
    code,
    name: ico ? `Demo ${ico}` : DEMO_COMPANY.name,
    adminEmail: email,
    adminPassword: randomBytes(24).toString("base64url"),
    modules: DEMO_MODULES,
    company: ico ? { code: "DEMO", name: `Demo ${ico}`, regNo: ico } : DEMO_COMPANY,
  });
  try {
    // s IČO: firma z ARES (stejné IČO → údaje se doplní do založené firmy, včetně organizace a DPH); bez IČO ukázková
    if (ico) await createCompanyFromRegistry(ctx, ico, prisma);
    else await seedDemoCompany(ctx, prisma);
    const company = await prisma.sysCompany.findFirst({ where: { tenantId: tenant.id }, orderBy: { createdAt: "asc" } });
    const [first, ...rest] = name.split(/\s+/);
    await prisma.sysUser.update({
      where: { id: ctx.userId },
      data: { name, firstName: first ?? "", lastName: rest.join(" "), passwordHash: await unusablePasswordHash() },
    });
    await prisma.sysTenant.update({ where: { id: tenant.id }, data: { demoUntil: until, name: company?.name ?? tenant.name } });
    const link = await inviteLinkFor(tenant.id, ctx.userId, DEMO_DAYS);
    return { link, companyName: company?.name ?? tenant.name, tenantCode: code, until: until.toISOString() };
  } catch (e) {
    // nepovedlo se (IČO v ARES není…) — nedodělaná organizace nezůstane
    await deleteTenant(tenant.id).catch((x) => console.error("smazání nedodělaného dema", x));
    throw e;
  }
}

/** Smazat nepoužitá dema: po termínu a správce si nenastavil heslo. Vrací počet smazaných. */
export async function cleanupDemos(now = new Date()): Promise<number> {
  const due = await prisma.sysTenant.findMany({
    where: { demoUntil: { lt: now }, users: { none: { passwordSetAt: { not: null } } } },
    select: { id: true },
  });
  for (const t of due) await deleteTenant(t.id);
  return due.length;
}

type Q = { $executeRawUnsafe(sql: string, ...v: unknown[]): Promise<number>; $queryRawUnsafe<T>(sql: string, ...v: unknown[]): Promise<T> };

/**
 * Smazat zkušebního tenanta se vším: tabulky s tenant_id (nepovinné odkazy vynulovat, mazat v kolech), pak tenant.
 * Jen tenant s `demoUntil` — ostrou organizaci tahle funkce nesmaže.
 */
export async function deleteTenant(tenantId: string): Promise<void> {
  const t = await prisma.sysTenant.findUnique({ where: { id: tenantId }, select: { demoUntil: true, code: true } });
  if (!t) return;
  if (!t.demoUntil && !t.code.startsWith("demo-")) throw new Error("deleteTenant: není zkušební organizace");
  await prisma.$transaction(
    async (tx) => {
      const q = tx as unknown as Q;
      await q.$queryRawUnsafe("SELECT set_config('app.tenant_id', $1, true)", tenantId);
      const tables = (
        await q.$queryRawUnsafe<{ t: string }[]>(
          `SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id' AND table_name <> 'sys_tenant'`,
        )
      ).map((r) => r.t);
      const set = new Set(tables);
      const fks = await q.$queryRawUnsafe<{ tbl: string; col: string; ref: string; nullable: boolean }[]>(
        `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col, c.confrelid::regclass::text AS ref, NOT a.attnotnull AS nullable
           FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) WHERE c.contype = 'f'`,
      );
      const clean = (x: string) => x.replace(/^"|"$/g, "").replace(/^public\./, "");
      for (const fk of fks) {
        const tb = clean(fk.tbl);
        if (!set.has(tb) || !fk.nullable || fk.col === "tenant_id" || fk.col === "company_id") continue;
        await q.$executeRawUnsafe(`UPDATE "${tb}" SET "${fk.col}" = NULL WHERE tenant_id = $1::uuid AND "${fk.col}" IS NOT NULL`, tenantId);
      }
      let left = tables;
      for (let round = 0; left.length && round < 60; round++) {
        const next: string[] = [];
        for (const tb of left) {
          await q.$executeRawUnsafe("SAVEPOINT del_tenant");
          try {
            await q.$executeRawUnsafe(`DELETE FROM "${tb}" WHERE tenant_id = $1::uuid`, tenantId);
            await q.$executeRawUnsafe("RELEASE SAVEPOINT del_tenant");
          } catch {
            await q.$executeRawUnsafe("ROLLBACK TO SAVEPOINT del_tenant");
            next.push(tb);
          }
        }
        if (next.length === left.length) throw new Error(`deleteTenant: blokováno ${next.slice(0, 5).join(", ")}`);
        left = next;
      }
      await q.$executeRawUnsafe(`DELETE FROM "sys_tenant" WHERE id = $1::uuid`, tenantId);
    },
    { timeout: 180_000, maxWait: 20_000 },
  );
}

/** Úklid na TESTu každou hodinu (jen když TEST přijímá žádosti o demo). */
export function startDemoCleanup(): void {
  if (!demoHostEnabled()) return;
  const run = () => void cleanupDemos().then((n) => n && console.log(`Demo: smazáno ${n} nepoužitých organizací`)).catch((e) => console.error("úklid dem", e));
  setTimeout(run, 60_000);
  setInterval(run, 3_600_000);
}
