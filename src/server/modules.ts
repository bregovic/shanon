/**
 * Zapnuté moduly po firmách (agenda firmy). `sys_company_module` = moduly zapnuté ve firmě,
 * `sys_tenant_module` = souhrn modulů zapnutých aspoň v jedné firmě tenanta (veřejné vstupy ho
 * používají jako rychlé předběžné filtrum). Firma bez vlastního nastavení (starší data) = moduly tenanta.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { dependencyClosure } from "@/core/module";
import { registry } from "@/registry";
import { prisma } from "./db";

/** Moduly + jejich závislosti, jen ty, které v kódu existují. */
export function moduleSet(ids: Iterable<string>): Set<string> {
  // moduly rozšíření se ve firmě neukládají — zapínají se s rozšířením (companyExtensions)
  return new Set([...dependencyClosure(registry, ["sys", ...ids])].filter((m) => registry.modules.has(m) && !registry.modules.get(m)!.extension));
}

/** Smí tenant rozšíření vidět a zapnout? (veřejné, nebo jeho vlastní) */
export const extensionAvailable = (id: string, tenantId: string) => {
  const x = registry.extensions.get(id);
  return !!x && (x.visibility === "public" || x.owner === tenantId);
};

/** Dnešní den (pražský čas) jako datum bez času — pro porovnání s platností od / do. */
const todayDate = () => new Date(`${new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague" }).format(new Date())}T00:00:00.000Z`);

/** Podmínka „rozšíření ve firmě platí“: aktivní a dnešek v platnosti od–do (prázdné = bez omezení). */
export function extensionInForce() {
  const d = todayDate();
  return { active: true, AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: d } }] }, { OR: [{ validTo: null }, { validTo: { gte: d } }] }] };
}

/**
 * Zapnutá rozšíření firmy (Správa systému → Rozšíření) a moduly, které přinášejí. Rozšíření, kterému ve firmě chybí
 * potřebný modul, se nepočítá. Bez firmy žádná.
 */
export async function companyExtensions(tenantId: string, companyId: string | null | undefined, modules: Set<string>, client: PrismaClient = prisma): Promise<{ extensions: Set<string>; modules: Set<string> }> {
  const extensions = new Set<string>();
  const all = new Set(modules);
  if (!companyId) return { extensions, modules: all };
  const rows = await client.sysCompanyExtension.findMany({ where: { tenantId, companyId, ...extensionInForce() }, select: { extensionId: true } });
  for (const { extensionId } of rows) {
    const x = registry.extensions.get(extensionId);
    if (!x || !extensionAvailable(extensionId, tenantId) || !x.dependsOn.every((d) => modules.has(d))) continue;
    extensions.add(extensionId);
    if (x.module) all.add(x.labelPrefix.toLowerCase());
  }
  return { extensions, modules: all };
}

/** Zapnuté moduly firmy (bez firmy / bez vlastního nastavení = moduly tenanta). */
export async function companyModules(tenantId: string, companyId: string | null | undefined, tenantModuleIds: string[], client: PrismaClient = prisma): Promise<Set<string>> {
  if (!companyId) return moduleSet(tenantModuleIds);
  const rows = await client.sysCompanyModule.findMany({ where: { tenantId, companyId }, select: { moduleId: true } });
  return moduleSet(rows.length ? rows.map((r) => r.moduleId) : tenantModuleIds);
}

/** Firmy (z daných), ve kterých je modul zapnutý — modul rozšíření podle zapnutého rozšíření. */
export async function companiesWithModule(tenantId: string, companyIds: string[], moduleId: string, client: PrismaClient = prisma): Promise<string[]> {
  if (!companyIds.length) return [];
  const ext = registry.modules.get(moduleId)?.extension;
  const rows = ext
    ? await client.sysCompanyExtension.findMany({ where: { tenantId, companyId: { in: companyIds }, extensionId: ext, ...extensionInForce() }, select: { companyId: true } })
    : await client.sysCompanyModule.findMany({ where: { tenantId, companyId: { in: companyIds }, moduleId }, select: { companyId: true } });
  return [...new Set(rows.map((r) => r.companyId))];
}

/** Zapnout moduly ve firmě (i se závislostmi); souhrn tenanta se doplní. */
export async function enableCompanyModules(tenantId: string, companyId: string, ids: Iterable<string>, client: PrismaClient = prisma): Promise<void> {
  const all = [...moduleSet(ids)];
  await client.sysCompanyModule.createMany({ data: all.map((moduleId) => ({ tenantId, companyId, moduleId })), skipDuplicates: true });
  await client.sysTenantModule.createMany({ data: all.map((moduleId) => ({ tenantId, moduleId })), skipDuplicates: true });
}

/** Vypnout moduly ve firmě; ze souhrnu tenanta zmizí ty, které už nemá zapnuté žádná firma (jádro zůstává). */
export async function disableCompanyModules(tenantId: string, companyId: string, ids: string[], client: PrismaClient = prisma): Promise<void> {
  await client.sysCompanyModule.deleteMany({ where: { tenantId, companyId, moduleId: { in: ids } } });
  const still = new Set((await client.sysCompanyModule.findMany({ where: { tenantId, moduleId: { in: ids } }, select: { moduleId: true } })).map((r) => r.moduleId));
  const drop = ids.filter((m) => !still.has(m) && !registry.modules.get(m)?.core);
  if (drop.length) await client.sysTenantModule.deleteMany({ where: { tenantId, moduleId: { in: drop } } });
}
