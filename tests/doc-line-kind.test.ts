/**
 * Vytěžený doklad: zahraniční registrační číslo a cena za kus na víc desetinných míst nezablokují uložení;
 * řádky podle druhu (materiál / služba) dostanou při zalistování položku z Parametrů integrace (účet ze skupiny položek).
 */
import { afterAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, inTenant, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { applyExtraction, docLineValues, sameCompany } from "@/modules/int/documents";
import type { OcrResult } from "@/modules/int/ocr";

const client = createPrisma();
const run = Date.now().toString(36);
afterAll(() => client.$disconnect());

const party = (name: string, regNo: string | null, vatId: string | null) => ({ name, regNo, vatId, street: null, city: null, zip: null, country: null, bankAccount: null, iban: null });

async function extracted(T: Ctx, r: OcrResult) {
  const d = await saveRecord(T, "int.document", null, { fileName: "faktura.pdf" }, undefined, client);
  await inTenant(T, async (s) => {
    const api = s.sys().api();
    const company = await api.get("sys.company", T.companyId!);
    await applyExtraction(api, (await api.get("int.document", String(d.id)))!, r, company, s.sys().eventCtx("int.document").t);
  }, client);
  return (await getRecord(T, "int.document", String(d.id), client))!;
}

describe("vytěžené řádky: meze polí a druh řádku", () => {
  it("cena za kus, která nedá částku na haléře → 1 × částka, množství do popisu", () => {
    expect(docLineValues({ description: "Pásky, balení 10 ks", qty: 10, unit: "ks", unitPrice: 13.884, taxRate: 21, amountNet: 138.84 })).toEqual({ description: "Pásky, balení 10 ks (10 × 13.884)", qty: 1, unitPrice: 138.84, amountNet: "138.84" });
    expect(docLineValues({ description: "Kabel", qty: 2, unit: "ks", unitPrice: 50.5, taxRate: 21, amountNet: 101 })).toEqual({ description: "Kabel", qty: 2, unitPrice: 50.5, amountNet: "101.00" });
    expect(docLineValues({ description: null, qty: null, unit: null, unitPrice: null, taxRate: null, amountNet: 99.999 })).toEqual({ description: "—", qty: 1, unitPrice: 100, amountNet: "100.00" });
  });

  it("název z registru proti dokladu: právní forma, diakritika a obecná slova nerozhodují", () => {
    expect(sameCompany("HORNBACH Baumarkt CS spol. s r.o.", "HORNBACH BAUMARKT CS spol. s r. o.")).toBe(true);
    expect(sameCompany("Auto Kopačka s.r.o.", "AUTO KOPAČKA")).toBe(true);
    expect(sameCompany("DE257375233", "Thomann GmbH")).toBe(true); // VIES bez názvu
    expect(sameCompany("VIENNA INTERNATIONAL a.s.", "Firma Neexistuje s.r.o.")).toBe(false);
    expect(sameCompany("Kaufland Česká republika v.o.s.", "Lidl Česká republika v.o.s.")).toBe(false);
  });

  it("zahraniční dodavatel se uloží; materiál → položka materiálu (501), služba → položka služeb", async () => {
    const T = (await provisionTenant(client, { code: `t-dlk-${run}`, name: "DLK", adminEmail: `dlk-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "inv", "int"], company: { code: "D", name: "Druhy řádků" } })).ctx;
    const acc = async (num: string) => String((await listRecords(T, "gl.account", { filter: { accountNum: num } }, client)).rows[0].id);
    const groups = (await listRecords(T, "inv.itemGroup", {}, client)).rows;
    const svcGroup = groups.find((g) => g.code === "SLUZBY") ?? groups[0];
    const unit = (await listRecords(T, "inv.unit", {}, client)).rows[0];
    const mat = await saveRecord(T, "inv.itemGroup", null, { code: "MATERIAL", name: "Materiál", costAccountId: await acc("501000"), itemTaxGroupId: svcGroup.itemTaxGroupId }, undefined, client);
    const goods = await saveRecord(T, "inv.item", null, { itemNum: "MAT", name: "Spotřeba materiálu", itemType: "service", groupId: mat.id, unitId: unit.id }, undefined, client);
    const svc = await saveRecord(T, "inv.item", null, { itemNum: "SLUZBA", name: "Služby", itemType: "service", groupId: svcGroup.id, unitId: unit.id }, undefined, client);
    const par = (await listRecords(T, "int.parameters", {}, client)).rows[0];
    await saveRecord(T, "int.parameters", String(par.id), { ...par, goodsItemId: goods.id, serviceItemId: svc.id }, undefined, client);
    const subj = await saveRecord(T, "gab.subject", null, { name: "Musikhaus Test GmbH", vatId: "DE812364591" }, undefined, client);
    await saveRecord(T, "ap.vendor", null, { subjectId: subj.id, groupId: (await listRecords(T, "ap.group", {}, client)).rows[0].id }, undefined, client);

    const d = await extracted(T, {
      docType: "invoice", confidence: "high", uncertainFields: [],
      issuer: party("Musikhaus Test GmbH", "HRB 2367", "DE 812 364 591"), recipient: party("Druhy řádků", null, null),
      docNumber: "87386610", orderNumber: null, issueDate: "2026-11-20", taxDate: "2026-11-20", dueDate: "2026-12-04", vs: null, currency: "CZK",
      amountNet: 337.84, taxAmount: 60.45, amountGross: 398.29, reverseCharge: false,
      lines: [
        { description: "Kabelové pásky, balení 10 ks", qty: 10, unit: "pack of 10", unitPrice: 13.884, taxRate: 21, amountNet: 138.84, kind: "goods" },
        { description: "International Shipping Rate", qty: 1, unit: null, unitPrice: 149, taxRate: 21, amountNet: 149, kind: "service" },
        { description: "Recyklační poplatek", qty: 1, unit: null, unitPrice: 50, taxRate: 0, amountNet: 50, kind: "goods" },
      ],
      note: null,
    });
    expect([d.status, d.regNo, d.vatId]).toEqual(["ready", null, "DE812364591"]);
    const lines = (await listRecords(T, "int.documentLine", { filter: { documentId: String(d.id) }, sort: "lineNum", dir: "asc" }, client)).rows;
    expect(lines.map((l) => [l.qty, l.unitPrice, l.lineKind])).toEqual([["1.0000", "138.84", "goods"], ["1.0000", "149.00", "service"], ["1.0000", "50.00", "goods"]]);

    await runAction(T, "int.document", String(d.id), "list", client);
    const listed = (await getRecord(T, "int.document", String(d.id), client))!;
    const il = (await listRecords(T, "ap.invoiceLine", { filter: { invoiceId: String(listed.resultId) }, sort: "amountNet", dir: "asc" }, client)).rows;
    // položka nemění DPH z dokladu (řádek s 0 % zůstane bez daně)
    expect((await getRecord(T, "ap.invoice", String(listed.resultId), client))!.amountGross).toBe("398.29");
    expect(il.map((l) => [l.description, l.itemId, l.expenseAccountId])).toEqual([
      ["Recyklační poplatek", goods.id, await acc("501000")],
      ["Kabelové pásky, balení 10 ks (10 × 13.884)", goods.id, await acc("501000")],
      ["International Shipping Rate", svc.id, svcGroup.costAccountId],
    ]);
  });

  it("Založit partnera: bez IČO / DIČ z údajů dokladu i s adresou, s upozorněním; podruhé už existuje", async () => {
    const T = (await provisionTenant(client, { code: `t-dlp-${run}`, name: "DLP", adminEmail: `dlp-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "int"], company: { code: "D", name: "Partneři" } })).ctx;
    const d = await extracted(T, {
      docType: "invoice", confidence: "high", uncertainFields: [],
      issuer: { ...party("Pekárna U Mlýna", null, null), street: "Mlýnská 5", city: "Tábor", zip: "39001" }, recipient: party("Partneři", null, null),
      docNumber: "2026-77", orderNumber: null, issueDate: "2026-11-20", taxDate: "2026-11-20", dueDate: "2026-12-04", vs: null, currency: "CZK",
      amountNet: 100, taxAmount: 0, amountGross: 100, reverseCharge: false, lines: [{ description: "Chléb", qty: 1, unit: null, unitPrice: 100, taxRate: 0, amountNet: 100 }], note: null,
    });
    expect(d.status).toBe("attention");
    const W = { ...T, warnings: [] as string[] };
    await runAction(W, "int.document", String(d.id), "createPartner", client);
    expect(W.warnings.join()).toContain("Pekárna U Mlýna: v registru nenalezen");
    const after = (await getRecord(T, "int.document", String(d.id), client))!;
    expect(after.vendorId).toBeTruthy();
    const subj = (await listRecords(T, "gab.subject", { filter: { name: "Pekárna U Mlýna" } }, client)).rows[0];
    expect((await listRecords(T, "gab.address", { filter: { subjectId: String(subj.id) } }, client)).rows.map((a) => a.city)).toEqual(["Tábor"]);
    await expect(runAction(T, "int.document", String(d.id), "createPartner", client)).rejects.toThrow();
  });

  it("dodavatel z EU: skupina DPH EU, materiál bez DPH na dokladu → samovyměření podle položky (PEUZ21)", async () => {
    const T = (await provisionTenant(client, { code: `t-deu-${run}`, name: "DEU", adminEmail: `deu-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "inv", "int"], company: { code: "E", name: "Nákup z EU" } })).ctx;
    const one = async (obj: string, filter: Record<string, string>) => (await listRecords(T, obj, { filter }, client)).rows[0];
    const z21 = await one("tax.itemTaxGroup", { code: "Z21" });
    const unit = (await listRecords(T, "inv.unit", {}, client)).rows[0];
    const mat = await saveRecord(T, "inv.itemGroup", null, { code: "MATERIAL", name: "Materiál", costAccountId: (await one("gl.account", { accountNum: "501000" })).id, itemTaxGroupId: z21.id }, undefined, client);
    const goods = await saveRecord(T, "inv.item", null, { itemNum: "MAT", name: "Spotřeba materiálu", itemType: "service", groupId: mat.id, unitId: unit.id }, undefined, client);
    const par = (await listRecords(T, "int.parameters", {}, client)).rows[0];
    await saveRecord(T, "int.parameters", String(par.id), { ...par, goodsItemId: goods.id }, undefined, client);
    // partner z adresáře s německým DIČ → skupina DPH EU
    const subj = await saveRecord(T, "gab.subject", null, { name: "Musikhaus EU GmbH", vatId: "DE811111111", country: "DE", isVendor: true }, undefined, client);
    const vendor = await one("ap.vendor", { subjectId: String(subj.id) });
    expect(vendor.taxGroupId).toBe((await one("tax.taxGroup", { code: "EU" })).id);
    const d = await extracted(T, {
      docType: "invoice", confidence: "high", uncertainFields: [],
      issuer: party("Musikhaus EU GmbH", null, "DE811111111"), recipient: party("Nákup z EU", null, null),
      docNumber: "EU-1", orderNumber: null, issueDate: "2026-11-20", taxDate: "2026-11-20", dueDate: "2026-12-04", vs: null, currency: "CZK",
      amountNet: 1000, taxAmount: 0, amountGross: 1000, reverseCharge: false,
      lines: [{ description: "Kabel XLR", qty: 1, unit: null, unitPrice: 1000, taxRate: 0, amountNet: 1000, kind: "goods" }], note: null,
    });
    expect(d.status).toBe("ready");
    await runAction(T, "int.document", String(d.id), "list", client);
    const inv = (await getRecord(T, "ap.invoice", String((await getRecord(T, "int.document", String(d.id), client))!.resultId), client))!;
    const [line] = (await listRecords(T, "ap.invoiceLine", { filter: { invoiceId: String(inv.id) } }, client)).rows;
    expect([line.itemTaxGroupId, line.taxCodeId, inv.amountGross]).toEqual([z21.id, (await one("tax.taxCode", { code: "PEUZ21" })).id, "1000.00"]);
  });
});
