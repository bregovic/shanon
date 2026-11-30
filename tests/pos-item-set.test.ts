/** Sada položek pokladny: položky v pořadí, položka jen jednou v sadě, sada přiřazená pokladně. */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";

const client = createPrisma();
const run = Date.now().toString(36);

describe("sada položek pokladny", () => {
  it("položky, pořadí, jedinečnost, pokladna", async () => {
    const T = (await provisionTenant(client, { code: `t-is-${run}`, name: "IS", adminEmail: `is-${run}@test.local`, adminPassword: "heslo-12345", modules: ["pos"], company: { code: "T", name: "IS s.r.o." } })).ctx;
    const C = { ...T, dims: undefined };
    const one = async (obj: string, filter: Record<string, string> = {}) => (await listRecords(C, obj, { filter }, client)).rows[0];
    const groupId = (await one("inv.itemGroup", { code: "ZBOZI" })).id;
    const unitId = (await one("inv.unit", { code: "KG" })).id;
    const a = await saveRecord(C, "inv.item", null, { itemNum: "M1", name: "Krkovice", groupId, unitId, salesPrice: "199", priceInclTax: true }, undefined, client);
    const b = await saveRecord(C, "inv.item", null, { itemNum: "S1", name: "Eidam", groupId, unitId, salesPrice: "159", priceInclTax: true }, undefined, client);
    const set = await saveRecord(C, "pos.itemSet", null, { code: "VAHA1", name: "Maso" }, undefined, client);
    await saveRecord(C, "pos.itemSetLine", null, { itemSetId: set.id, itemId: b.id, sortOrder: 20 }, undefined, client);
    await saveRecord(C, "pos.itemSetLine", null, { itemSetId: set.id, itemId: a.id, sortOrder: 10 }, undefined, client);
    await expect(saveRecord(C, "pos.itemSetLine", null, { itemSetId: set.id, itemId: a.id }, undefined, client)).rejects.toThrow();
    const lines = (await listRecords(C, "pos.itemSetLine", { filter: { itemSetId: String(set.id) }, sort: "sortOrder", dir: "asc" }, client)).rows;
    expect(lines.map((l) => l.itemId)).toEqual([a.id, b.id]);
    const reg = await one("pos.register");
    if (reg) {
      const r = await saveRecord(C, "pos.register", String(reg.id), { ...reg, itemSetId: set.id }, undefined, client);
      expect(r.itemSetId).toBe(set.id);
    }
  });
});
