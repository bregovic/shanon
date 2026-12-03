/**
 * Vrstva rozšíření: zapnutí po firmách (jiná firma ho nemá), dostupnost soukromých rozšíření,
 * modul rozšíření (vlastní objekty) a kontrola tlačítek na objektech jádra.
 */
import { describe, expect, it } from "vitest";
import { buildRegistry, defineExtension, extensionModule } from "@/core/module";
import { createPrisma } from "@/server/db";
import { inTenant, objectActions } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { setCompanyExtension } from "@/server/company-modules";
import { companyExtensions, companyModules, extensionAvailable, moduleSet } from "@/server/modules";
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
  });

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
