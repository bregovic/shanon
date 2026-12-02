/**
 * Přenesená daňová povinnost u načtených dokladů: příznak z vytěžení / ISDOC, zalistování se skupinou DPH PDP
 * (kódy PPDP z kombinace skupin, ne ruční), celkem konceptu = celkem dokladu, podezřelá sazba bez DPH ke kontrole,
 * kód předmětu plnění KH z řádku faktury.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, inTenant, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { applyExtraction } from "@/modules/int/documents";
import type { OcrResult } from "@/modules/int/ocr";
import { parseIsdoc } from "@/modules/prt/isdoc";

const client = createPrisma();
const run = Date.now().toString(36);

const party = (name: string, regNo: string | null, vatId: string | null) => ({ name, regNo, vatId, street: null, city: null, zip: null, country: "CZ", bankAccount: null, iban: null });
const pdpInvoice = (over: Partial<OcrResult> = {}): OcrResult => ({
  docType: "invoice",
  confidence: "high",
  uncertainFields: [],
  issuer: party("Vrata Test s.r.o.", "11223344", "CZ11223344"),
  recipient: party("PDP Test", null, null),
  docNumber: `V-${Math.random().toString(36).slice(2, 8)}`,
  orderNumber: null,
  issueDate: "2026-11-20",
  taxDate: "2026-11-20",
  dueDate: "2026-12-04",
  vs: "26271",
  currency: "CZK",
  amountNet: 37028,
  taxAmount: 0,
  amountGross: 37028,
  reverseCharge: true,
  lines: [
    { description: "Dodávka a montáž garážových vrat", qty: 1, unit: null, unitPrice: 0, taxRate: 21, amountNet: 0 },
    { description: "Dle objednávky", qty: 1, unit: null, unitPrice: 37027.74, taxRate: 21, amountNet: 37027.74 },
    { description: "Zaokrouhlení", qty: 1, unit: null, unitPrice: 0.26, taxRate: 0, amountNet: 0.26 },
  ],
  note: null,
  ...over,
});

async function extracted(T: Ctx, r: OcrResult) {
  const d = await saveRecord(T, "int.document", null, { fileName: "faktura.pdf" }, undefined, client);
  await inTenant(T, async (s) => {
    const api = s.sys().api();
    const company = await api.get("sys.company", T.companyId!);
    await applyExtraction(api, (await api.get("int.document", String(d.id)))!, r, company, s.sys().eventCtx("int.document").t);
  }, client);
  return (await getRecord(T, "int.document", String(d.id), client))!;
}

describe("přenesená daňová povinnost u načtených dokladů", () => {
  it("PDP: skupina PDP, kódy PPDP21 / P0, celkem bez daně, kontrola součtu, kód předmětu plnění do KH", async () => {
    const T = (await provisionTenant(client, { code: `t-pdp-${run}`, name: "PDP", adminEmail: `pdp-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "int"], company: { code: "P", name: "PDP Test" } })).ctx;
    const C = { ...T, dims: undefined };
    const one = async (obj: string, filter: Record<string, string>) => (await listRecords(C, obj, { filter }, client)).rows[0];
    const id = async (obj: string, code: string) => String((await one(obj, { code })).id);
    const subj = await saveRecord(C, "gab.subject", null, { name: "Vrata Test s.r.o.", regNo: "11223344", vatId: "CZ11223344" }, undefined, client);
    await saveRecord(C, "ap.vendor", null, { subjectId: subj.id, groupId: (await one("ap.group", {})).id }, undefined, client);

    // vytěžení poznalo PDP → připraveno s poznámkou
    const d = await extracted(T, pdpInvoice());
    expect([d.reverseCharge, d.status]).toEqual([true, "ready"]);
    expect(String(d.message)).toContain("Přenesená");
    await runAction(T, "int.document", String(d.id), "list", client);
    const listed = (await getRecord(T, "int.document", String(d.id), client))!;
    const inv = (await getRecord(C, "ap.invoice", String(listed.resultId), client))!;
    expect(inv.taxGroupId).toBe(await id("tax.taxGroup", "PDP"));
    expect([inv.amountNet, inv.taxAmount, inv.amountGross]).toEqual(["37028.00", "0.00", "37028.00"]);
    const lines = (await listRecords(C, "ap.invoiceLine", { filter: { invoiceId: String(inv.id) }, sort: "amountNet", dir: "asc" }, client)).rows;
    const P = await id("tax.taxCode", "PPDP21");
    expect(lines.map((l) => l.taxCodeId)).toEqual([P, await id("tax.taxCode", "P0"), P]);
    // kód ze skupin, ne ruční: změna skupiny na hlavičce kódy přepočte
    expect(lines.every((l) => l.itemTaxGroupId)).toBe(true);
    expect(listed.message).not.toContain("liší");

    // jiný předmět plnění na řádku (šrot = 5) → do daňových transakcí (KH B.1)
    const big = lines.find((l) => l.amountNet === "37027.74")!;
    await saveRecord(C, "ap.invoiceLine", String(big.id), { ...big, khItemCode: "5" }, undefined, client);
    // výchozí schválení přijatých faktur (WF-PRIJATE) tu nezkoušíme — zrušit běh
    for (const w of (await listRecords(T, "wf.instance", { filter: { refId: String(inv.id) } }, client)).rows) await runAction(T, "wf.instance", String(w.id), "cancel", client);
    await runAction(C, "ap.invoice", String(inv.id), "post", client);
    const posted = (await getRecord(C, "ap.invoice", String(inv.id), client))!;
    const tt = (await listRecords(C, "tax.trans", { filter: { voucherId: String(posted.voucherId) }, pageSize: 20 }, client)).rows;
    expect(tt.filter((r) => r.tax !== "0.00").map((r) => [r.direction, r.reportLine, r.khSection, r.khItemCode, r.base, r.tax]).sort()).toEqual([
      ["input", "43", "-", "5", "37027.74", "7775.83"],
      ["output", "10", "B1", "5", "37027.74", "7775.83"],
    ]);

    // sazba 21 % a DPH 0 bez příznaku → ke kontrole s otázkou; po zaškrtnutí připraveno
    const s = await extracted(T, pdpInvoice({ reverseCharge: false }));
    expect(s.status).toBe("attention");
    expect(String(s.message)).toContain("přenesenou");
    await saveRecord(T, "int.document", String(s.id), { reverseCharge: true }, undefined, client);
    await runAction(T, "int.document", String(s.id), "check", client);
    expect((await getRecord(T, "int.document", String(s.id), client))!.status).toBe("ready");

    // běžný doklad bez PDP: kódy podle skupiny partnera (TUZ → P21), celkem s daní
    const n = await extracted(T, pdpInvoice({ reverseCharge: false, taxAmount: 7776, amountGross: 44804, lines: [{ description: "Vrata", qty: 1, unit: null, unitPrice: 37028, taxRate: 21, amountNet: 37028 }] }));
    expect(n.status).toBe("ready");
    await runAction(T, "int.document", String(n.id), "list", client);
    const ninv = (await getRecord(C, "ap.invoice", String((await getRecord(T, "int.document", String(n.id), client))!.resultId), client))!;
    expect([ninv.taxGroupId, ninv.amountGross]).toEqual([await id("tax.taxGroup", "TUZ"), "44803.88"]);
  });

  it("ISDOC: LocalReverseCharge na řádku = PDP s kódem předmětu plnění", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="http://isdoc.cz/namespace/2013" version="6.0.1"><DocumentType>1</DocumentType><ID>FV-1</ID><IssueDate>2026-11-20</IssueDate><LocalCurrencyCode>CZK</LocalCurrencyCode>
<InvoiceLines><InvoiceLine><InvoicedQuantity unitCode="t">2</InvoicedQuantity><LineExtensionAmount>1000</LineExtensionAmount><UnitPrice>500</UnitPrice><ClassifiedTaxCategory><Percent>21</Percent><VATCalculationMethod>0</VATCalculationMethod><LocalReverseCharge><LocalReverseChargeCode>5</LocalReverseChargeCode></LocalReverseCharge></ClassifiedTaxCategory><Item><Description>Šrot</Description></Item></InvoiceLine></InvoiceLines>
<TaxTotal><TaxAmount>0</TaxAmount></TaxTotal><LegalMonetaryTotal><TaxExclusiveAmount>1000</TaxExclusiveAmount><TaxInclusiveAmount>1000</TaxInclusiveAmount></LegalMonetaryTotal></Invoice>`;
    const r = parseIsdoc(xml);
    expect(r.reverseCharge).toBe(true);
    expect(r.lines[0].khItemCode).toBe("5");
  });
});
