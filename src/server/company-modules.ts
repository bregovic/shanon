/**
 * Zapnout moduly ve firmě i s výchozím nastavením (řady, účty, workflow…) — Správa systému → Moduly,
 * údržbové skripty a testy. Firma bez vlastního nastavení (starší data) nejdřív převezme dosavadní moduly.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { dependencyClosure, extensionModule } from "@/core/module";
import type { Lang } from "@/core/labels";
import { registry } from "@/registry";
import { inTenant, type Ctx } from "./data";
import { companyExtensions, companyModules, enableCompanyModules, extensionAvailable, extensionInForce } from "./modules";
import { prisma } from "./db";
import { setupCompany } from "./setup";
import { copyDatTemplates } from "./dat";

/** Vrací nově zapnuté moduly. `ctx.modules` = moduly, které firma má teď. */
export async function enableModulesWithSetup(ctx: Ctx, companyId: string, ids: string[], lang: Lang = "cs", client: PrismaClient = prisma): Promise<string[]> {
  const tenantMods = (await client.sysTenantModule.findMany({ where: { tenantId: ctx.tenantId }, select: { moduleId: true } })).map((m) => m.moduleId);
  const current = await companyModules(ctx.tenantId, companyId, tenantMods, client);
  const added = [...dependencyClosure(registry, ids)].filter((m) => registry.modules.has(m) && !current.has(m));
  await enableCompanyModules(ctx.tenantId, companyId, [...current, ...added], client);
  const enabled = new Set([...current, ...added]);
  if (added.length)
    await inTenant(
      { ...ctx, companyId, modules: enabled },
      async (s) => {
        // parametry modulů ze Společných dat (DAT), výchozí nastavení je pak nepřepisuje
        await copyDatTemplates(s, added);
        return setupCompany(s.sys().api(), new Set(added), lang);
      },
      client,
    );
  return added;
}

/**
 * Zapnout / vypnout rozšíření ve firmě. Zapnutí spustí výchozí nastavení modulu rozšíření (číselné řady, dávky…),
 * které zakládá jen chybějící. Vypnutí data rozšíření nemaže — po opětovném zapnutí se vrátí i s nastavením.
 * Vrací false, když rozšíření tenant nesmí použít nebo firmě chybí potřebné moduly.
 */
/** Řádek rozšíření ve firmě: platnost od–do (prázdné = bez omezení) a Aktivní. */
export interface CompanyExtensionRow {
  companyId: string;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
}

/**
 * Uložit rozšíření ve firmě (Správa systému → Rozšíření, tabulka firem): založí nebo upraví řádek. Firma bez
 * potřebných modulů = "deps", konec před začátkem = "period". Platí-li rozšíření dnes, doplní se výchozí nastavení
 * jeho modulu (číselné řady, tiskové šablony…).
 */
export async function saveCompanyExtension(ctx: Ctx, extensionId: string, row: CompanyExtensionRow, lang: Lang = "cs", client: PrismaClient = prisma): Promise<"ok" | "unknown" | "deps" | "period"> {
  const x = registry.extensions.get(extensionId);
  if (!x || !extensionAvailable(extensionId, ctx.tenantId)) return "unknown";
  const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00.000Z`) : null);
  const validFrom = day(row.validFrom);
  const validTo = day(row.validTo);
  if (validFrom && validTo && validTo < validFrom) return "period";
  const tenantId = ctx.tenantId;
  const companyId = row.companyId;
  const tenantMods = (await client.sysTenantModule.findMany({ where: { tenantId }, select: { moduleId: true } })).map((m) => m.moduleId);
  const current = await companyModules(tenantId, companyId, tenantMods, client);
  if (!x.dependsOn.every((d) => current.has(d))) return "deps";
  await client.sysCompanyExtension.upsert({
    where: { companyId_extensionId: { companyId, extensionId } },
    create: { tenantId, companyId, extensionId, validFrom, validTo, active: row.active },
    update: { validFrom, validTo, active: row.active },
  });
  const inForce = await client.sysCompanyExtension.count({ where: { tenantId, companyId, extensionId, ...extensionInForce() } });
  const own = extensionModule(x);
  if (inForce && own && (own.setup || own.numberSeqs?.length || own.jobs?.length || own.printables?.length)) {
    const { modules, extensions } = await companyExtensions(tenantId, companyId, current, client);
    await inTenant({ ...ctx, companyId, modules, extensions }, (s) => setupCompany(s.sys().api(), new Set([own.id]), lang), client);
  }
  return "ok";
}

export async function setCompanyExtension(ctx: Ctx, companyId: string, extensionId: string, enable: boolean, lang: Lang = "cs", client: PrismaClient = prisma): Promise<boolean> {
  const x = registry.extensions.get(extensionId);
  if (!x || !extensionAvailable(extensionId, ctx.tenantId)) return false;
  const tenantId = ctx.tenantId;
  if (!enable) {
    await client.sysCompanyExtension.deleteMany({ where: { tenantId, companyId, extensionId } });
    return true;
  }
  const tenantMods = (await client.sysTenantModule.findMany({ where: { tenantId }, select: { moduleId: true } })).map((m) => m.moduleId);
  const current = await companyModules(tenantId, companyId, tenantMods, client);
  if (!x.dependsOn.every((d) => current.has(d))) return false;
  await client.sysCompanyExtension.upsert({ where: { companyId_extensionId: { companyId, extensionId } }, create: { tenantId, companyId, extensionId }, update: { active: true, validFrom: null, validTo: null } });
  const own = extensionModule(x);
  if (own && (own.setup || own.numberSeqs?.length || own.jobs?.length || own.printables?.length)) {
    const { modules, extensions } = await companyExtensions(tenantId, companyId, current, client);
    await inTenant({ ...ctx, companyId, modules, extensions }, (s) => setupCompany(s.sys().api(), new Set([own.id]), lang), client);
  }
  return true;
}
