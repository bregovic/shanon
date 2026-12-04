/**
 * Import adresáře se sloupci Dodavatel / Odběratel založí karty partnerů; příznak sedí s existujícími kartami.
 */
import { describe, expect, it } from "vitest";

describe("adresář – dodavatel a odběratel z importu", () => {
  it("zaškrtnutí v importu založí karty, akce a smazání příznak srovnají", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords, getRecord, deleteRecord, runAction } = await import("@/server/data");
    const { importRecords, parseCsv } = await import("@/server/import");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-sp-${run}`, name: "S", adminEmail: `sp-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "tax", "ar", "ap"], company: { code: "S", name: "Firma" } })).ctx;

    const table = parseCsv("Název;Typ;Dodavatel;Odběratel\nAlfa s.r.o.;Organizace;ano;\nBeta s.r.o.;Organizace;ano;ano\nGama;Organizace;;\n");
    const check = await importRecords(T, "gab.subject", table, { dryRun: true, lang: "cs" }, client);
    expect(check.errors).toEqual([]);
    expect(check.columns.map((c) => c.status)).toEqual(["mapped", "mapped", "mapped", "mapped"]);
    const done = await importRecords(T, "gab.subject", table, { dryRun: false, lang: "cs" }, client);
    expect([done.created, done.applied]).toEqual([3, true]);

    const subj = Object.fromEntries((await listRecords(T, "gab.subject", { pageSize: 50 }, client)).rows.map((r) => [String(r.name), r]));
    const vendors = (await listRecords(T, "ap.vendor", { pageSize: 50 }, client)).rows.map((r) => String(r.subjectId));
    const customers = (await listRecords(T, "ar.customer", { pageSize: 50 }, client)).rows.map((r) => String(r.subjectId));
    expect(vendors.sort()).toEqual([subj["Alfa s.r.o."].id, subj["Beta s.r.o."].id].map(String).sort());
    expect(customers).toEqual([String(subj["Beta s.r.o."].id)]);

    // opakované uložení se zaškrtnutím kartu nezdvojí
    await saveRecord(T, "gab.subject", String(subj["Alfa s.r.o."].id), { isVendor: true, notes: "x" }, undefined, client);
    expect((await listRecords(T, "ap.vendor", {}, client)).total).toBe(2);

    // odběratel založený akcí → příznak; smazaná karta → příznak zmizí
    await runAction(T, "gab.subject", String(subj.Gama.id), "createCustomer", client);
    expect((await getRecord(T, "gab.subject", String(subj.Gama.id), client))?.isCustomer).toBe(true);
    const gamaCust = (await listRecords(T, "ar.customer", { filter: { subjectId: String(subj.Gama.id) } }, client)).rows[0];
    await deleteRecord(T, "ar.customer", String(gamaCust.id), client);
    expect((await getRecord(T, "gab.subject", String(subj.Gama.id), client))?.isCustomer).toBe(false);

    // zrušení zaškrtnutí kartu nesmaže
    await saveRecord(T, "gab.subject", String(subj["Alfa s.r.o."].id), { isVendor: false }, undefined, client);
    expect((await listRecords(T, "ap.vendor", {}, client)).total).toBe(2);
  });
});
