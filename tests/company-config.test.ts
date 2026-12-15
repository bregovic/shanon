/**
 * Konfigurace firmy: balíček nastavení z jedné firmy se nasadí do druhé (prázdné) a nasazení
 * se odmítne tam, kde už firma účtuje. Balíček je ve tvaru obecného importu, odkazy se nesou
 * kódem cíle — v nové firmě tedy ukazují na její vlastní záznamy.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { companyModules } from "@/server/modules";
import { enableModulesWithSetup } from "@/server/company-modules";
import { applyConfig, buildConfig, configObjects, hasTransactions } from "@/server/company-config";
import "@/registry";

const client = createPrisma();
const run = Date.now().toString(36);
const MODS = ["gl", "bank", "ar", "ap", "gab", "inv", "tax", "prt"];

describe("konfigurace firmy", () => {
  it("balíček nastavení z firmy se nasadí do prázdné firmy, do účtující ne", async () => {
    const P = (
      await provisionTenant(client, {
        code: `t-cfg-${run}`,
        name: "CFG",
        adminEmail: `cfg-${run}@test.local`,
        adminPassword: "heslo-12345",
        modules: MODS,
        company: { code: "A", name: "Vzorová firma" },
      })
    ).ctx;
    const ctxOf = async (companyId: string): Promise<Ctx> => ({ ...P, companyId, modules: await companyModules(P.tenantId, companyId, MODS, client) });
    const A = await ctxOf(P.companyId!);
    // systémové čtení: přihlášený správce nemá roli v druhé firmě, test ale potřebuje vidět obě
    const rowsOf = async (ctx: Ctx, o: string, filter: Record<string, unknown> = {}) =>
      inTenant(ctx, (sx) => sx.sys().list(o, { filter: filter as Record<string, string>, pageSize: 500, maxPageSize: 500 }), client).then((r) => r.rows);

    // ve vzorové firmě si nastavení upravíme: účet, dimenze s hodnotou, název deníku
    await saveRecord(A, "gl.account", null, { accountNum: "911100", name: "Fond nadačních příspěvků", type: "equity" }, undefined, client);
    const [str] = await rowsOf(A, "gl.dimension", { code: "STR" });
    await saveRecord(A, "gl.dimensionValue", null, { dimensionId: str.id, code: "PRAHA", name: "Praha" }, undefined, client);
    const accounts = (await rowsOf(A, "gl.account")).length;
    expect(accounts).toBeGreaterThan(10);

    // balíček: jen nastavení (bez kmenových dat)
    const pkg = await buildConfig(A, {}, "cs", client);
    expect(pkg.company).toBe("A");
    expect(pkg.tables.find((t) => t.object === "gl.account")!.rows.length).toBe(accounts);
    // kmenová data v balíčku nastavení nejsou
    expect(pkg.tables.some((t) => t.object === "gab.subject")).toBe(false);
    // ani zapamatované hodnoty a vrácená čísla
    expect(pkg.tables.some((t) => t.object === "sys.lastValue" || t.object === "sys.numberSeqFree")).toBe(false);
    // stav číslování se nepřenáší
    const seq = pkg.tables.find((t) => t.object === "sys.numberSeq")!;
    expect(seq.head).not.toContain("Další číslo");

    // druhá firma: stejný postup jako na produkci — založit, zapnout moduly (proběhne výchozí
    // nastavení) a teprve pak nasadit balíček
    const bId = String((await inTenant(P, (s) => s.save("sys.company", null, { code: "B", name: "Nová firma" }), client)).id);
    await enableModulesWithSetup(P, bId, MODS, "cs", client);
    const B = await ctxOf(bId);
    const before = (await rowsOf(B, "gl.account")).length;
    const r = await applyConfig(B, pkg, { dryRun: false, lang: "cs" }, client);
    expect(r.errors).toEqual([]);
    expect((await rowsOf(B, "gl.account")).length).toBeGreaterThanOrEqual(accounts);
    expect((await rowsOf(B, "gl.account", { accountNum: "911100" }))[0]?.name).toBe("Fond nadačních příspěvků");
    expect(before).toBeLessThan(accounts);

    // hodnota dimenze se napojila na dimenzi nové firmy (odkaz kódem, ne id)
    const [strB] = await rowsOf(B, "gl.dimension", { code: "STR" });
    const [praha] = await rowsOf(B, "gl.dimensionValue", { code: "PRAHA" });
    expect(praha?.dimensionId).toBe(strB.id);
    expect(strB.id).not.toBe(str.id);

    // nasazení je opakovatelné: nic se nezdvojí. Záznamy s jedinečným klíčem se upraví, tabulky
    // bez klíče (řádky účtovacích profilů) se nahradí — ty se tedy počítají jako znovu založené.
    const counts = async () => ({
      accounts: (await rowsOf(B, "gl.account")).length,
      profileLines: (await rowsOf(B, "ar.postingProfileLine")).length,
      values: (await rowsOf(B, "gl.dimensionValue")).length,
      entities: (await rowsOf(B, "org.entity")).length,
    });
    const before2 = await counts();
    const again = await applyConfig(B, pkg, { dryRun: false, lang: "cs" }, client);
    expect(again.errors).toEqual([]);
    expect(await counts()).toEqual(before2);
    expect(before2.profileLines).toBeGreaterThan(0);

    // firma bez transakcí nasazení dovolí, firma s dokladem ne
    expect(await hasTransactions(B, client)).toBeNull();
    const [name] = await rowsOf(B, "gl.journalName");
    await saveRecord(B, "gl.journal", null, { journalNameId: name.id, description: "Pokus" }, undefined, client);
    expect(await hasTransactions(B, client)).toBe("gl.journal");
  }, 300_000);

  it("seznam agend balíčku jde podle druhů dat a respektuje rozsah", async () => {
    const P = (
      await provisionTenant(client, {
        code: `t-cfo-${run}`,
        name: "CFO",
        adminEmail: `cfo-${run}@test.local`,
        adminPassword: "heslo-12345",
        modules: ["gl", "gab", "ar", "int"],
        company: { code: "S", name: "S" },
      })
    ).ctx;
    const ids = (scope: { master?: boolean; connections?: boolean }) => configObjects(P, scope).map((d) => d.id);
    const base = ids({});
    expect(base).toContain("gl.account");
    expect(base).toContain("gl.dimension");
    expect(base).not.toContain("gab.subject"); // kmenová data
    expect(base).not.toContain("gl.journal"); // transakce
    expect(base).not.toContain("int.connection"); // napojení jen na vyžádání
    expect(base).not.toContain("int.device"); // patří počítači
    expect(ids({ master: true })).toContain("gab.subject");
    expect(ids({ connections: true })).toContain("int.connection");
    // dimenze před svými hodnotami, účty před systémovými účty
    expect(base.indexOf("gl.dimension")).toBeLessThan(base.indexOf("gl.dimensionValue"));
    expect(base.indexOf("gl.account")).toBeLessThan(base.indexOf("gl.systemAccount"));
    // adresář (gab) je dřív než odběratelé (ar), kteří na něj odkazují
    expect(ids({ master: true }).indexOf("gab.subject")).toBeLessThan(ids({ master: true }).indexOf("ar.customer"));
  }, 120_000);
});
