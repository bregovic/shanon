import { describe, expect, it } from "vitest";

/**
 * Výchozí finanční dimenze na subjektu adresáře se dědí na nově založeného
 * dodavatele, odběratele i zaměstnance. Dimenze „z adresáře“ (source subject)
 * doplní číslo partnera jako dřív, vlastní dimenze (středisko) hodnotu ze subjektu.
 */
describe("výchozí dimenze adresáře", () => {
  it("středisko ze subjektu zdědí dodavatel, odběratel i zaměstnanec; ručně zadané se nepřepíše", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords, getRecord } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (
      await provisionTenant(client, {
        code: `t-dim-${run}`,
        name: "D",
        adminEmail: `dim-${run}@test.local`,
        adminPassword: "heslo-12345",
        modules: ["gab", "gl", "ar", "ap", "hr"],
        company: { code: "D", name: "Firma" },
      })
    ).ctx;
    const rows = async (o: string, filter: Record<string, string> = {}) => (await listRecords(T, o, { filter, pageSize: 200 }, client)).rows;

    // výchozí nastavení: Středisko (vlastní) na pozici 1, Partner (z adresáře) na pozici 3
    const [stred] = await rows("gl.dimension", { code: "STR" });
    const [par] = await rows("gl.dimension", { source: "subject" });
    expect([Number(stred!.position), Number(par!.position)]).toEqual([1, 3]);
    await saveRecord(T, "gl.dimensionValue", null, { dimensionId: stred!.id, code: "PRAHA", name: "Praha" }, undefined, client);
    await saveRecord(T, "gl.dimensionValue", null, { dimensionId: stred!.id, code: "BRNO", name: "Brno" }, undefined, client);

    // subjekt s výchozím střediskem — jeho hodnota dimenze z adresáře vznikne sama
    const s = await saveRecord(T, "gab.subject", null, { name: "Novák s.r.o.", subjectType: "organization", dim1: "PRAHA" }, undefined, client);
    const [pv] = await rows("gl.dimensionValue", { dimensionId: String(par!.id) });
    expect(pv?.subjectId).toBe(String(s.id));

    // karty založené k subjektu: středisko ze subjektu, partner z hodnoty dimenze
    const cust = await saveRecord(T, "ar.customer", null, { subjectId: s.id, name: "Novák s.r.o." }, undefined, client);
    const vend = await saveRecord(T, "ap.vendor", null, { subjectId: s.id, name: "Novák s.r.o." }, undefined, client);
    const emp = await saveRecord(T, "hr.employee", null, { subjectId: s.id, firstName: "Jan", lastName: "Novák" }, undefined, client);
    for (const r of [cust, vend, emp]) {
      expect(r.dim1).toBe("PRAHA");
      expect(r.dim3).toBe(String(pv!.code));
    }

    // ručně zadané středisko na kartě má přednost před subjektem
    const emp2 = await saveRecord(T, "hr.employee", null, { subjectId: s.id, firstName: "Eva", lastName: "Dvořáková", dim1: "BRNO" }, undefined, client);
    expect(emp2.dim1).toBe("BRNO");

    // pozdější změna v adresáři už hotové karty nepřepisuje (je to výchozí hodnota, ne pravidlo)
    const s2 = (await getRecord(T, "gab.subject", String(s.id), client))!;
    await saveRecord(T, "gab.subject", String(s.id), { dim1: "BRNO" }, s2.version as number, client);
    expect((await getRecord(T, "ar.customer", String(cust.id), client))?.dim1).toBe("PRAHA");

    // subjekt bez výchozí dimenze: karta ji nedostane, partner ano
    const t = await saveRecord(T, "gab.subject", null, { name: "Bez střediska", subjectType: "organization" }, undefined, client);
    const c2 = await saveRecord(T, "ar.customer", null, { subjectId: t.id, name: "Bez střediska" }, undefined, client);
    expect(c2.dim1 ?? null).toBe(null);
    expect(c2.dim3).toBeTruthy();
  });
});
