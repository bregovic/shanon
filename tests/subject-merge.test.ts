/**
 * Sloučení subjektů adresáře: zdvojená osoba z importu — stejné adresy a kontakty se nezdvojí, chybějící údaje
 * se doplní, odkazy (distribuční seznam) se přepojí, druhý záznam zmizí.
 */
import { describe, expect, it } from "vitest";

describe("adresář – sloučit duplicity", () => {
  it("dvakrát naimportovaná osoba", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords, inTenant } = await import("@/server/data");
    const { mergeRecords } = await import("@/server/merge");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-mg-${run}`, name: "M", adminEmail: `mg-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab"], company: { code: "M", name: "Oddíl" } })).ctx;
    const a = await saveRecord(T, "gab.subject", null, { name: "Jan Testovací", type: "person", notes: "z importu 1" }, undefined, client);
    const b = await saveRecord(T, "gab.subject", null, { name: "Jan Testovací", type: "person", birthDate: "1990-05-01", notes: "z importu 2" }, undefined, client);
    for (const s of [a, b]) {
      await saveRecord(T, "gab.address", null, { subjectId: s.id, kind: "registered", street: s === a ? "Lipová 12" : "Lipova  12", city: "Písek", zipCode: "397 01" }, undefined, client);
      await saveRecord(T, "gab.contact", null, { subjectId: s.id, kind: "mobile", value: s === a ? "+420 777 111 222" : "777111222" }, undefined, client);
      await saveRecord(T, "gab.contact", null, { subjectId: s.id, kind: "email", value: s === a ? "jan@test.cz" : "JAN@test.cz" }, undefined, client);
    }
    await saveRecord(T, "gab.contact", null, { subjectId: b.id, kind: "email", value: "jan.druhy@test.cz" }, undefined, client);
    await saveRecord(T, "gab.address", null, { subjectId: b.id, kind: "registered", street: "Jiná 1", city: "Praha 4", zipCode: "140 00" }, undefined, client);
    const list = await saveRecord(T, "gab.mailingList", null, { name: "Rodiče" }, undefined, client);
    await saveRecord(T, "gab.mailingListMember", null, { listId: list.id, subjectId: b.id }, undefined, client);

    const kept = await inTenant(T, (s) => mergeRecords(s, "gab.subject", [String(a.id), String(b.id)]), client);
    const subjects = (await listRecords(T, "gab.subject", { filter: { name: "Jan Testovací" } }, client)).rows;
    expect(subjects).toHaveLength(1);
    expect(String(kept.birthDate).slice(0, 10)).toBe("1990-05-01");
    expect(String(kept.notes)).toContain("z importu 2");
    const addr = (await listRecords(T, "gab.address", { filter: { subjectId: String(kept.id) } }, client)).rows;
    expect(addr.map((x) => x.street).sort()).toEqual(["Jiná 1", "Lipová 12"]);
    const cont = (await listRecords(T, "gab.contact", { filter: { subjectId: String(kept.id) } }, client)).rows;
    expect(cont.map((x) => String(x.value).toLowerCase()).sort()).toEqual(["+420 777 111 222", "jan.druhy@test.cz", "jan@test.cz"]);
    const mem = (await listRecords(T, "gab.mailingListMember", { filter: { listId: String(list.id) } }, client)).rows;
    expect(mem.map((m) => m.subjectId)).toEqual([kept.id]);
  });
});
