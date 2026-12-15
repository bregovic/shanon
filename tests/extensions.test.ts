/**
 * Vrstva rozšíření: zapnutí po firmách (jiná firma ho nemá), dostupnost soukromých rozšíření,
 * modul rozšíření (vlastní objekty) a kontrola tlačítek na objektech jádra.
 */
import { describe, expect, it } from "vitest";
import { buildRegistry, defineExtension, extensionModule } from "@/core/module";
import { createPrisma } from "@/server/db";
import { inTenant, objectActions } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { saveCompanyExtension, setCompanyExtension } from "@/server/company-modules";
import { companiesWithModule, companyExtensions, companyModules, extensionAvailable, moduleSet } from "@/server/modules";
import { registry } from "@/registry";

const client = createPrisma();
const run = Date.now().toString(36);

describe("rozšíření", () => {
  it("zapnutí jen ve vybrané firmě, vypnutí a dostupnost", async () => {
    const T = (await provisionTenant(client, { code: `t-ext-${run}`, name: "EXT", adminEmail: `ext-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab"], company: { code: "A", name: "Firma A" } })).ctx;
    const b = String((await inTenant(T, (s) => s.save("sys.company", null, { code: "B", name: "Firma B" }), client)).id);
    const a = T.companyId!;
    const mods = (c: string) => companyModules(T.tenantId, c, ["gab"], client);

    expect(await setCompanyExtension(T, a, "subject-rating", true, "cs", client)).toBe(true);
    expect((await companyExtensions(T.tenantId, a, await mods(a), client)).extensions.has("subject-rating")).toBe(true);
    expect((await companyExtensions(T.tenantId, b, await mods(b), client)).extensions.size).toBe(0);
    // bez potřebného modulu se rozšíření nepočítá
    expect((await companyExtensions(T.tenantId, a, new Set(["sys"]), client)).extensions.size).toBe(0);
    // opakované zapnutí nevadí, vypnutí ho z firmy odebere
    expect(await setCompanyExtension(T, a, "subject-rating", true, "cs", client)).toBe(true);
    await setCompanyExtension(T, a, "subject-rating", false, "cs", client);
    expect((await companyExtensions(T.tenantId, a, await mods(a), client)).extensions.size).toBe(0);
    // neznámé rozšíření nejde zapnout
    expect(await setCompanyExtension(T, a, "neexistuje", true, "cs", client)).toBe(false);
    expect(extensionAvailable("subject-rating", T.tenantId)).toBe(true);
    // stránka vypnutého modulu nabídne firmy, kde zapnutý je
    expect((await companiesWithModule(T.tenantId, [a, b], "gab", client)).sort()).toEqual([a, b].sort());
    expect(await companiesWithModule(T.tenantId, [], "gab", client)).toEqual([]);

    // tabulka firem: platnost od–do a Aktivní (řádek zůstává, rozšíření se nepočítá)
    const has = async () => (await companyExtensions(T.tenantId, a, await mods(a), client)).extensions.has("subject-rating");
    const row = (validFrom: string | null, validTo: string | null, active = true) => saveCompanyExtension(T, "subject-rating", { companyId: a, validFrom, validTo, active }, "cs", client);
    expect(await row(null, null)).toBe("ok");
    expect(await has()).toBe(true);
    expect(await row("2020-01-01", "2020-12-31")).toBe("ok");
    expect(await has()).toBe(false);
    expect(await row("2099-01-01", null)).toBe("ok");
    expect(await has()).toBe(false);
    expect(await row("2020-01-01", null, false)).toBe("ok");
    expect(await has()).toBe(false);
    expect(await row("2020-01-01", null)).toBe("ok");
    expect(await has()).toBe(true);
    expect(await row("2021-01-01", "2020-01-01")).toBe("period");
    expect(await client.sysCompanyExtension.count({ where: { companyId: a, extensionId: "subject-rating" } })).toBe(1);
    expect(await saveCompanyExtension(T, "neexistuje", { companyId: a, validFrom: null, validTo: null, active: true }, "cs", client)).toBe("unknown");
  });

  it("modul rozšíření patří k modulům firmy (REST API na ně dosáhne)", async () => {
    const T = (await provisionTenant(client, { code: `t-xmod-${run}`, name: "XMOD", adminEmail: `xmod-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "bank", "ar", "prt"], company: { code: "A", name: "Firma A" } })).ctx;
    const a = T.companyId!;
    const base = () => companyModules(T.tenantId, a, ["gab", "gl", "bank", "ar", "prt"], client);
    expect(await setCompanyExtension(T, a, "dary", true, "cs", client)).toBe(true);

    // modul rozšíření se mezi moduly firmy objeví až přes companyExtensions — kdo si ho nedoplní
    // (dřív REST API), tomu `assertAccess` objekty rozšíření odmítne, i když je má v rozsahu
    const { modules, extensions } = await companyExtensions(T.tenantId, a, await base(), client);
    expect(extensions.has("dary")).toBe(true);
    expect(modules.has("xdar")).toBe(true);
    expect((await base()).has("xdar")).toBe(false);
  }, 60_000);

  it("modul rozšíření, tlačítka na objektech jádra, soukromé rozšíření", () => {
    const x = defineExtension({
      id: "test-dary",
      label: "@XTDARY:Name",
      description: "@XTDARY:Desc",
      visibility: "private",
      owner: "tenant-x",
      dependsOn: ["gl"],
      labelPrefix: "XTDARY",
      labels: { cs: {}, en: {} },
      actions: { "gl.journal": [{ id: "xtDary", label: "@XTDARY:Run" }] },
      module: { icon: "Apps", dependsOn: ["gl"], objects: [], menu: [] },
    });
    const m = extensionModule(x)!;
    expect([m.id, m.extension, m.label]).toEqual(["xtdary", "test-dary", "@XTDARY:Name"]);
    const core = [...registry.modules.values()].filter((mm) => !mm.extension);
    const reg = buildRegistry([...core, m], [x]);
    expect(reg.modules.get("xtdary")?.extension).toBe("test-dary");
    // tlačítko na neznámém objektu = chyba při registraci
    expect(() => buildRegistry(core, [{ ...x, actions: { "gl.nic": [] } }])).toThrow(/neznámý objekt gl.nic/);
    // modul rozšíření se mezi moduly firmy neukládá
    expect(moduleSet(["gab"]).has("xtdary")).toBe(false);
    // tlačítka jádra beze změny, když rozšíření není zapnuté
    expect(objectActions({ extensions: new Set() }, "gl.journal")).toBe(registry.objects.get("gl.journal")!.actions);
    expect(extensionAvailable("test-dary", "tenant-y")).toBe(false);
  });
});
