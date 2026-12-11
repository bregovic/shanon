/**
 * Údržba: sloučit zdvojené subjekty adresáře (jako tlačítko Sloučit, ale s volbou ponechaného záznamu).
 *
 *   npx tsx --conditions=react-server scripts/merge-subjects.ts <tenant> <kód firmy> <ponechat id> <sloučit id> [<sloučit id> …] [--apply]
 *
 * Bez --apply jen vypíše, co by se sloučilo. Odkazy (doklady, účastníci, seznamy) se přepojí na ponechaný subjekt,
 * dodavatel / odběratel obou se sloučí, jiný e-mail zůstane jako kontakt. Vše v jedné transakci.
 */
import "dotenv/config";
import { ADMIN } from "../src/core/security";
import { inTenant, type Ctx } from "../src/server/data";
import { createPrisma, withTenant } from "../src/server/db";
import { companyModules } from "../src/server/modules";
import { mergeRecords } from "../src/server/merge";

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const apply = process.argv.includes("--apply");
  const [tenantCode, companyCode, keep, ...others] = args;
  if (!tenantCode || !companyCode || !keep || !others.length) throw new Error("použití: <tenant> <kód firmy> <ponechat id> <sloučit id> … [--apply]");
  const client = createPrisma();
  const t = await client.sysTenant.findUniqueOrThrow({ where: { code: tenantCode }, include: { modules: true, users: { where: { role: "admin" }, take: 1 } } });
  const c = await withTenant(t.id, (tx) => tx.sysCompany.findFirstOrThrow({ where: { tenantId: t.id, code: companyCode } }), client);
  const modules = await companyModules(t.id, c.id, t.modules.map((m) => m.moduleId), client);
  const ctx: Ctx = { tenantId: t.id, userId: t.users[0].id, companyId: c.id, role: "admin", perms: ADMIN, modules, extensions: new Set(), lang: "cs" };
  await inTenant(
    ctx,
    async (s) => {
      for (const id of [keep, ...others]) {
        const r = await s.get("gab.subject", id);
        if (!r) throw new Error(`subjekt ${id} nenalezen`);
        console.log(`${id === keep ? "PONECHAT" : "sloučit "} ${r.name} · ${r.email ?? "-"} · ${String(r.birthDate ?? "-").slice(0, 10)}`);
      }
      if (!apply) return;
      const kept = await mergeRecords(s, "gab.subject", [keep, ...others], keep);
      console.log(`sloučeno do ${kept.name} (${kept.id})`);
    },
    client,
  );
  if (!apply) console.log("NANEČISTO – pro sloučení přidejte --apply");
  await client.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
