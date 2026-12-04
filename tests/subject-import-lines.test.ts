/**
 * Import / export adresáře se svázanými záznamy: adresy, kontakty, účty a zaměstnanec (subjekt s víc údaji = víc řádků).
 */
import { describe, expect, it } from "vitest";

describe("adresář – import a export s adresami, kontakty, účty a zaměstnancem", () => {
  it("víc řádků jednoho subjektu se spojí, export a zpětný import nic nezdvojí", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { listRecords, inTenant, getObject } = await import("@/server/data");
    const { importRecords, parseCsv, importLineColumns, loadImportLines, importTemplate } = await import("@/server/import");
    const { hiddenFields } = await import("@/server/ui");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-sl-${run}`, name: "L", adminEmail: `sl-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "tax", "ar", "ap", "hr"], company: { code: "L", name: "Firma" } })).ctx;
    const def = getObject("gab.subject");
    const cols = importLineColumns(T, def, "cs", "write");
    const h = (object: string, name: string) => cols.find((c) => c.object === object && c.name === name)!.header;

    const head = ["Název", "Typ", "IČO", "Odběratel", h("gab.address", "kind"), h("gab.address", "street"), h("gab.address", "city"), h("gab.address", "zipCode"), h("gab.contact", "kind"), h("gab.contact", "value"), h("gab.bankAccount", "accountNum"), h("hr.employee", "personalNum")];
    const csv = [
      head.join(";"),
      "Alfa s.r.o.;Organizace;12345678;ano;Sídlo;Hlavní 1;Praha;11000;E-mail;info@alfa.cz;19-2000145399/0800;",
      "Alfa s.r.o.;Organizace;12345678;ano;Doručovací;Skladová 5;Brno;60200;Mobil;+420 777 111 222;;",
      "Alfa s.r.o.;Organizace;12345678;ano;;;;;Web;https://alfa.cz;;",
      "Jan Novák;Osoba;;;Sídlo;Polní 3;Kolín;28002;Telefon;+420 321 000 111;;Z001",
    ].join("\n");
    const check = await importRecords(T, "gab.subject", parseCsv(csv), { dryRun: true, lang: "cs" }, client);
    expect(check.errors).toEqual([]);
    expect(check.columns.filter((c) => c.status !== "mapped")).toEqual([]);
    const done = await importRecords(T, "gab.subject", parseCsv(csv), { dryRun: false, lang: "cs" }, client);
    expect(done.errors).toEqual([]);
    expect(done.created).toBe(2);

    const subj = Object.fromEntries((await listRecords(T, "gab.subject", { pageSize: 50 }, client)).rows.map((r) => [String(r.name), r]));
    const alfa = String(subj["Alfa s.r.o."].id);
    const jan = String(subj["Jan Novák"].id);
    const addr = (await listRecords(T, "gab.address", { pageSize: 50 }, client)).rows;
    expect(addr.filter((a) => a.subjectId === alfa).map((a) => `${a.kind} ${a.city}`).sort()).toEqual(["delivery Brno", "registered Praha"]);
    const contacts = (await listRecords(T, "gab.contact", { filter: { subjectId: alfa }, pageSize: 50 }, client)).rows;
    expect(contacts.map((c) => c.kind).sort()).toEqual(["email", "mobile", "web"]);
    expect((await listRecords(T, "gab.bankAccount", { filter: { subjectId: alfa } }, client)).total).toBe(1);
    expect((await listRecords(T, "ar.customer", { filter: { subjectId: alfa } }, client)).total).toBe(1);
    const emp = (await listRecords(T, "hr.employee", {}, client)).rows;
    expect(emp).toHaveLength(1);
    expect(emp[0]).toMatchObject({ personalNum: "Z001", firstName: "Jan", lastName: "Novák", subjectId: jan });

    // export s daty (šablona) → víc řádků u Alfy → zpětný import nic nezdvojí (subjekt podle IČO / řádků, svázané podle shody)
    const out = await inTenant(T, async (s) => {
      const rows = (await s.list("gab.subject", { page: 1, pageSize: 100, sort: "name", dir: "asc", lang: "cs" })).rows;
      const data = await loadImportLines(s, def, cols, rows);
      return importTemplate(def, "cs", hiddenFields(T, def), rows, { cols, data });
    }, client);
    const lines = out.replace(/^﻿/, "").trim().split(/\r\n/);
    expect(lines.filter((l) => l.startsWith("Alfa s.r.o."))).toHaveLength(3);
    const again = await importRecords(T, "gab.subject", parseCsv(out.replace(/^﻿/, "")), { dryRun: false, lang: "cs" }, client);
    expect(again.errors).toEqual([]);
    expect([again.created, again.updated]).toEqual([0, 2]); // Alfa podle IČO, Jan bez IČO podle jména (jednoznačně, bez rozporu)
    expect((await listRecords(T, "gab.address", { filter: { subjectId: alfa } }, client)).total).toBe(2);
    expect((await listRecords(T, "gab.contact", { filter: { subjectId: alfa } }, client)).total).toBe(3);
    expect((await listRecords(T, "gab.bankAccount", { filter: { subjectId: alfa } }, client)).total).toBe(1);
    expect((await listRecords(T, "hr.employee", {}, client)).total).toBe(1);

    // chyba ve svázaném záznamu = chyba u jeho sloupce, nic se neuloží
    const bad = await importRecords(T, "gab.subject", parseCsv([head.join(";"), "Gama;Organizace;;;;;;;Neznámý;x;;"].join("\n")), { dryRun: true, lang: "cs" }, client);
    expect(bad.errors.map((e) => e.column)).toEqual(expect.arrayContaining([h("gab.contact", "kind")]));
    const noCity = await importRecords(T, "gab.subject", parseCsv([head.join(";"), "Gama;Organizace;;;Sídlo;Ulice;;;;;;"].join("\n")), { dryRun: true, lang: "cs" }, client);
    expect(noCity.errors.map((e) => e.column)).toEqual([h("gab.address", "city")]);
  });
});
