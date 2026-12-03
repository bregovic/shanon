/**
 * Krátké odkazy portálů: zkratka organizace z názvu bez právní formy, adresa portálu z jeho názvu.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { suggestSlug } from "@/lib/reserved-paths";

const client = createPrisma();
const run = Date.now().toString(36);

describe("krátké odkazy portálů", () => {
  it("návrh zkratky z názvu", () => {
    expect(suggestSlug("Monstergym s.r.o.")).toBe("monstergym");
    expect(suggestSlug("Monstergym s.r.o.", 2)).toBe("monstergym-2");
    expect(suggestSlug("Pionýr, z. s. - 104. pionýrská skupina Fregata")).toBe("pionyr-104-pionyrska-skupina-fregata");
    expect(suggestSlug("Členství Monster Gym")).toBe("clenstvi-monster-gym");
    expect(suggestSlug("API")).toBe("api-1");
    expect(suggestSlug("x".repeat(30) + " " + "y".repeat(30)).length).toBeLessThanOrEqual(40);
  });

  it("portál bez adresy a organizace bez zkratky dostanou krátký odkaz", async () => {
    const T = (await provisionTenant(client, { code: `t-slug-${run}`, name: "Slug", adminEmail: `slug-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "int", "org"], company: { code: "G", name: "Gym" } })).ctx;
    const [ent] = (await listRecords(T, "org.entity", { pageSize: 1 }, client)).rows;
    await saveRecord(T, "org.entity", String(ent.id), { legalName: `Gym${run} s.r.o.`, publicSlug: null }, undefined, client);
    const p = await saveRecord(T, "int.portal", null, { name: "Členství", slug: null, purpose: "documents", active: true }, undefined, client);
    expect(p.slug).toBe("clenstvi");
    const [after] = (await listRecords(T, "int.portal", { pageSize: 5 }, client)).rows;
    expect(after.publicUrl).toBe(`/gym${run}/clenstvi`);
    // druhý portál stejného názvu: další adresa
    const p2 = await saveRecord(T, "int.portal", null, { name: "Členství", slug: null, purpose: "documents", active: true }, undefined, client);
    expect(p2.slug).toBe("clenstvi-2");
  });
});
