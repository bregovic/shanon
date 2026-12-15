/**
 * Moje úkoly napříč firmami (CR-126): osobní přehled nesmí skončit na hranici firmy,
 * ale rozšířit se smí jen na firmy, do kterých uživatel smí (`Ctx.userCompanies`).
 *
 * Lokálně: npm run db:local, pak npx prisma migrate deploy && npx tsx scripts/rls.ts.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { companyModules } from "@/server/modules";
import { enableModulesWithSetup } from "@/server/company-modules";
import { createWorkItem } from "@/modules/wf/work";
import { myTasks } from "@/server/work-items";
import { getT } from "@/server/i18n";

const client = createPrisma();
const run = Date.now().toString(36);

let T: Ctx;
let firmaA: string;
let firmaB: string;

/** Kontext uživatele ve firmě, s volitelným seznamem jeho firem. */
const ctxIn = async (companyId: string, companies?: { id: string; code: string; name: string }[]): Promise<Ctx> => ({
  ...T,
  companyId,
  modules: await companyModules(T.tenantId, companyId, [...T.modules], client),
  ...(companies ? { userCompanies: companies } : {}),
});

beforeAll(async () => {
  const p = await provisionTenant(client, {
    code: `t-wic-${run}`,
    name: "Tenant úkoly",
    adminEmail: `admin-wic-${run}@test.local`,
    adminPassword: "heslo-12345",
    modules: ["gab", "wf"],
    company: { code: "A", name: "Firma A" },
  });
  T = p.ctx;
  firmaA = T.companyId!;
  firmaB = String((await inTenant(T, (s) => s.save("sys.company", null, { code: "B", name: "Firma B" }), client)).id);
  await enableModulesWithSetup(T, firmaB, ["wf"], "cs", client);

  // jeden úkol v každé firmě, oba pro přihlášeného
  for (const [companyId, title] of [
    [firmaA, "Úkol ve firmě A"],
    [firmaB, "Úkol ve firmě B"],
  ] as const) {
    const ctx = await ctxIn(companyId);
    await inTenant(ctx, (s) => createWorkItem(s.api(), { title, assignedTo: T.userId, kind: "task" }), client);
  }
  // založení organizace, druhé firmy a výchozího nastavení modulu se do výchozích 10 s hooku nevejde
}, 60_000);

describe("Moje úkoly napříč firmami", () => {
  it("bez seznamu firem vidí uživatel jen aktuální firmu", async () => {
    const t = await getT("cs", T.tenantId);
    const r = await myTasks(await ctxIn(firmaA), t);
    expect(r?.items.map((i) => i.title)).toEqual(["Úkol ve firmě A"]);
  });

  it("se seznamem firem vidí obě a cizí úkol nese název firmy", async () => {
    const t = await getT("cs", T.tenantId);
    const firmy = [
      { id: firmaA, code: "A", name: "Firma A" },
      { id: firmaB, code: "B", name: "Firma B" },
    ];
    const r = await myTasks(await ctxIn(firmaA, firmy), t);
    expect(r?.items.map((i) => i.title).sort()).toEqual(["Úkol ve firmě A", "Úkol ve firmě B"]);
    // název firmy jen u cizího úkolu — u vlastního by to byl šum
    expect(Object.fromEntries(r!.items.map((i) => [i.title, i.company]))).toEqual({
      "Úkol ve firmě A": null,
      "Úkol ve firmě B": "Firma B",
    });
    expect(r?.total).toBe(2);
  });

  it("rozšíří se jen na vyjmenované firmy, ne na celou organizaci", async () => {
    const t = await getT("cs", T.tenantId);
    // uživatel smí jen do firmy B → úkol z firmy A se nesmí objevit, i když je ve stejné organizaci
    const r = await myTasks(await ctxIn(firmaA, [{ id: firmaB, code: "B", name: "Firma B" }]), t);
    expect(r?.items.map((i) => i.title)).toEqual(["Úkol ve firmě B"]);
  });
});
