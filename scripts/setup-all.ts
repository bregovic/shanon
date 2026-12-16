/**
 * Doplní výchozí nastavení (src/server/setup.ts) ve všech firmách všech tenantů.
 *
 * **Spouští se jen na vyžádání** (`npm run db:setup`), ne při nasazení: firma si nastavení upravuje
 * a mazání je její rozhodnutí — doplňování při každém nasazení vracelo smazané záznamy zpátky
 * (rozhodnutí uživatele 16. 12. 2026). Nová firma a zapnutí modulu dostanou nastavení samy,
 * tudy se doplňuje jen to, co přibylo existujícím tenantům.
 */
import "dotenv/config";
import { dependencyClosure } from "../src/core/module";
import { ADMIN } from "../src/core/security";
import { registry } from "../src/registry";
import { inTenant, type Ctx } from "../src/server/data";
import { createPrisma, withTenant } from "../src/server/db";
import { setupCompany } from "../src/server/setup";
import { companyModules } from "../src/server/modules";

async function main() {
  const client = createPrisma();
  // volitelně jen jeden tenant: tsx scripts/setup-all.ts <kód>
  const only = process.argv[2];
  const tenants = await client.sysTenant.findMany({ where: only ? { code: only } : {}, include: { modules: true, users: { where: { role: "admin" }, take: 1 } } });
  for (const t of tenants) {
    const modules = dependencyClosure(registry, ["sys", ...t.modules.map((m) => m.moduleId)]);
    // nosné firmy virtuálních společností nedostávají výchozí nastavení (jen sdílená data);
    // co v nich vzniklo dřív, se vypne (dávky, napojení)
    await withTenant(t.id, async (tx) => {
      const virt = (await tx.sysCompany.findMany({ where: { tenantId: t.id, virtual: true }, select: { id: true } })).map((c) => c.id);
      if (!virt.length) return;
      await tx.sysBatchJob.updateMany({ where: { tenantId: t.id, companyId: { in: virt }, active: true }, data: { active: false } });
      await tx.intConnection.updateMany({ where: { tenantId: t.id, companyId: { in: virt }, active: true }, data: { active: false } });
    }, client);
    const companies = await withTenant(t.id, (tx) => tx.sysCompany.findMany({ where: { tenantId: t.id, virtual: false }, select: { id: true, code: true } }), client);
    for (const c of companies) {
      // moduly po firmách: firma bez vlastního nastavení dostane dosavadní moduly tenanta (nic se nezmění)
      if (!(await client.sysCompanyModule.count({ where: { tenantId: t.id, companyId: c.id } })))
        await client.sysCompanyModule.createMany({ data: [...modules].map((moduleId) => ({ tenantId: t.id, companyId: c.id, moduleId })), skipDuplicates: true });
      const own = await companyModules(t.id, c.id, t.modules.map((m) => m.moduleId), client);
      const ctx: Ctx = { tenantId: t.id, userId: t.users[0]?.id ?? t.id, companyId: c.id, role: "admin", perms: ADMIN, modules: own, extensions: new Set() };
      const created = await inTenant(ctx, (s) => setupCompany(s.sys().api(), own), client);
      const n = Object.values(created).reduce((a, b) => a + b, 0);
      if (n) console.log(`${t.code}/${c.code}: doplněno ${JSON.stringify(created)}`);
    }
  }
  console.log("Výchozí nastavení: hotovo");
  await client.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
