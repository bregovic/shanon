/**
 * Rozšíření FGT: hodnost (číselník) a oddíl na adresáři v `ext`, přechod Vydra → Bobr v 18 letech,
 * pole rozšíření v importu a šabloně; soukromé — cizí organizace ho nezapne.
 */
import { describe, expect, it } from "vitest";

describe("rozšíření FGT – hodnost a oddíl", () => {
  it("číselník, ext pole s titulkem, 18 let = Bobr, import a šablona", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, getRecord, listRecords, inTenant, getObject } = await import("@/server/data");
    const { setCompanyExtension } = await import("@/server/company-modules");
    const { importRecords, parseCsv, importTemplate, withExtFields } = await import("@/server/import");
    const { hiddenFields } = await import("@/server/ui");
    const fgt = (await import("@/extensions/fgt")).default;
    const { promoteAdults, adultBornBy } = await import("@/extensions/fgt");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-fgt-${run}`, name: "F", adminEmail: `fgt-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab"], company: { code: "F", name: "Oddíl" } })).ctx;

    // soukromé rozšíření: jiná organizace než vlastník ho zapnout nemůže
    expect(await setCompanyExtension(T, T.companyId!, "fgt", true, "cs", client)).toBe(false);

    const X = { ...T, extensions: new Set(["fgt"]), modules: new Set([...T.modules, "xfgt"]) };
    await inTenant(X, (s) => fgt.module!.setup!(s.sys().api()), client);
    const ranks = (await listRecords(X, "xfgt.rank", {}, client)).rows;
    expect(ranks.map((r) => r.code).slice(0, 2)).toEqual(["NOVACEK", "PLAVCIK"]);
    expect(ranks).toHaveLength(7);
    const plavcik = ranks.find((r) => r.code === "PLAVCIK")!;

    expect(adultBornBy("2026-12-04")).toBe("2008-12-04");
    const adult = await saveRecord(X, "gab.subject", null, { name: "Petr Malý", type: "person", birthDate: "2000-01-01", xfgtTroop: "vydra", xfgtRankId: plavcik.id }, undefined, client);
    expect(adult.ext).toMatchObject({ xfgtTroop: "bobr", xfgtRankId: plavcik.id });
    const got = await getRecord(X, "gab.subject", String(adult.id), client);
    expect((got?._titles as Record<string, string>).xfgtRankId).toContain("PLAVCIK");
    await expect(saveRecord(X, "gab.subject", null, { name: "Cizí", type: "person", xfgtRankId: "00000000-0000-7000-8000-000000000000" }, undefined, client)).rejects.toThrow();

    // dítě zůstane Vydrou, po 18. narozeninách ho denní úloha přesune
    const kid = await saveRecord(X, "gab.subject", null, { name: "Ema Malá", type: "person", birthDate: "2015-03-10", xfgtTroop: "vydra" }, undefined, client);
    expect((kid.ext as Record<string, unknown>).xfgtTroop).toBe("vydra");
    expect(await inTenant(X, (s) => promoteAdults(s.sys().api(), "2033-03-09"), client)).toBe(0);
    expect(await inTenant(X, (s) => promoteAdults(s.sys().api(), "2033-03-10"), client)).toBe(1);
    expect(((await getRecord(X, "gab.subject", String(kid.id), client))?.ext as Record<string, unknown>).xfgtTroop).toBe("bobr");

    // import: datum narození, hodnost názvem, oddíl popiskem
    const rep = await importRecords(X, "gab.subject", parseCsv("Název;Typ;Datum narození;Hodnost;Oddíl;Registrace\nEva Nová;Osoba;1. 2. 2012;Nováček;Vydra;2024, 2022 2024\n"), { dryRun: false, lang: "cs" }, client);
    expect(rep.errors).toEqual([]);
    const eva = (await listRecords(X, "gab.subject", { filter: { name: "Eva Nová" } }, client)).rows[0];
    expect(String(eva.birthDate).slice(0, 10)).toBe("2012-02-01");
    expect(eva.ext).toMatchObject({ xfgtRegistrations: "2022, 2024", xfgtTroop: "vydra", xfgtRankId: ranks.find((r) => r.code === "NOVACEK")!.id });

    // šablona s daty: sloupce rozšíření s hodnotami v tvaru pro import
    const def = getObject("gab.subject");
    const csv = await inTenant(X, async (s) => {
      const rows = (await s.list("gab.subject", { page: 1, pageSize: 50, sort: "name", dir: "asc", lang: "cs" })).rows;
      return importTemplate(withExtFields(X, def), "cs", hiddenFields(X, def), rows);
    }, client);
    const [head, ...lines] = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(head.split(";")).toEqual(expect.arrayContaining(["Datum narození", "Hodnost", "Oddíl"]));
    const evaLine = lines.find((l) => l.startsWith("Eva Nová"))!;
    expect(evaLine).toContain("1.2.2012");
    expect(evaLine).toContain("NOVACEK");
    expect(evaLine).toContain("Vydra");
  });
});
