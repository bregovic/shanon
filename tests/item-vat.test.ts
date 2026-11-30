/**
 * DPH v přehledu položek: kódy prodej / nákup a sazba z kombinace Tuzemsko × položka DPH (výjimka na položce,
 * jinak skupina položek); změna skupiny položek nebo kombinace se do položek propíše.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";

const client = createPrisma();
const run = Date.now().toString(36);

describe("DPH v přehledu položek", () => {
  it("kódy a sazba podle skupin, propsání změn", async () => {
    const T = (await provisionTenant(client, { code: `t-iv-${run}`, name: "IV", adminEmail: `iv-${run}@test.local`, adminPassword: "heslo-12345", modules: ["inv"], company: { code: "T", name: "IV s.r.o." } })).ctx;
    const C = { ...T, dims: undefined };
    const one = async (obj: string, filter: Record<string, string>) => (await listRecords(C, obj, { filter }, client)).rows[0];
    const id = async (obj: string, code: string) => String((await one(obj, { code })).id);
    const ig = await one("inv.itemGroup", { code: "ZBOZI" });
    const unitId = (await one("inv.unit", { code: "KS" })).id;
    const a = await saveRecord(C, "inv.item", null, { itemNum: "A1", name: "Hrnek", groupId: ig.id, unitId, salesPrice: "121", priceInclTax: true }, undefined, client);
    expect([a.salesTaxCodeId, a.purchaseTaxCodeId, Number(a.taxRate)]).toEqual([await id("tax.taxCode", "V21"), await id("tax.taxCode", "P21"), 21]);
    const b = await saveRecord(C, "inv.item", null, { itemNum: "B1", name: "Kniha", groupId: ig.id, unitId, salesPrice: "112", priceInclTax: true, itemTaxGroupId: await id("tax.itemTaxGroup", "Z12") }, undefined, client);
    expect([b.salesTaxCodeId, Number(b.taxRate), b.priceNet]).toEqual([await id("tax.taxCode", "V12"), 12, "100.00"]);

    // skupina položek přejde na 12 % → položka bez výjimky dostane 12 %, cena bez DPH se přepočte
    await saveRecord(C, "inv.itemGroup", String(ig.id), { ...ig, itemTaxGroupId: await id("tax.itemTaxGroup", "Z12") }, undefined, client);
    const a2 = (await getRecord(C, "inv.item", String(a.id), client))!;
    expect([a2.salesTaxCodeId, a2.purchaseTaxCodeId, Number(a2.taxRate), a2.priceNet]).toEqual([await id("tax.taxCode", "V12"), await id("tax.taxCode", "P12"), 12, "108.04"]);

    // kombinace Tuzemsko × Z12 na osvobozeno → obě položky
    const row = await one("tax.taxGroupCode", { taxGroupId: await id("tax.taxGroup", "TUZ"), itemTaxGroupId: await id("tax.itemTaxGroup", "Z12") });
    await saveRecord(C, "tax.taxGroupCode", String(row.id), { ...row, salesCodeId: await id("tax.taxCode", "VOSV"), purchaseCodeId: await id("tax.taxCode", "P0") }, undefined, client);
    const b2 = (await getRecord(C, "inv.item", String(b.id), client))!;
    expect([b2.salesTaxCodeId, b2.purchaseTaxCodeId, Number(b2.taxRate), b2.priceNet]).toEqual([await id("tax.taxCode", "VOSV"), await id("tax.taxCode", "P0"), 0, "112.00"]);
  });
});
