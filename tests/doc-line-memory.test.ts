/** Zalistování dokladu: účet a nárok na odpočet podle minulých faktur dodavatele; IČO nového partnera proti registru. */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, listRecords, runAction, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { registryIssue } from "@/modules/int/documents";
import { lineKey } from "@/modules/int/line-memory";

const client = createPrisma();
const run = Date.now().toString(36);

describe("paměť řádků dodavatele", () => {
  it("popis k porovnání: bez čísel, jednotek a diakritiky", () => {
    expect(lineKey("Natural 95 Ref: 3051182")).toBe(lineKey("NATURAL 95"));
    expect(lineKey("Mytí vozu 1 ks")).toBe("myti vozu");
  });

  it("známý popis: účet i odpočet; neznámý: účet, když je u dodavatele jediný; různé účty → nic", async () => {
    const T = (await provisionTenant(client, { code: `t-lm-${run}`, name: "LM", adminEmail: `lm-${run}@test.local`, adminPassword: "heslo-12345", modules: ["int", "ap"], company: { code: "L", name: "L s.r.o.", regNo: "12345678", vatId: "CZ12345678" } })).ctx;
    const one = async (o: string, filter: Record<string, string> = {}) => (await listRecords(T, o, { filter }, client)).rows[0];
    const account = async (num: string) => String((await one("gl.account", { accountNum: num })).id);
    const [fuel, service] = [await account("501000"), await account("518000")];
    const newVendor = async (name: string, regNo: string) => {
      const subj = await saveRecord(T, "gab.subject", null, { name, regNo }, undefined, client);
      return saveRecord(T, "ap.vendor", null, { subjectId: subj.id, groupId: (await one("ap.group")).id, taxGroupId: (await one("tax.taxGroup", { code: "TUZ" })).id }, undefined, client);
    };
    const pump = await newVendor("Pumpa s.r.o.", "33445566");
    const shop = await newVendor("Obchod s.r.o.", "44556677");
    const itemTaxGroupId = (await one("tax.itemTaxGroup", { code: "S21" })).id;
    const history = async (vendor: { id?: unknown }, num: string, date: string, lines: [string, string, string | null][]) => {
      const i = await saveRecord(T, "ap.invoice", null, { vendorId: vendor.id, externalNum: num, invoiceDate: date, taxDate: date }, undefined, client);
      for (const [description, expenseAccountId, deductPct] of lines) await saveRecord(T, "ap.invoiceLine", null, { invoiceId: i.id, description, qty: "1", unitPrice: "100", itemTaxGroupId, expenseAccountId, deductPct }, undefined, client);
      await runAction(T, "ap.invoice", String(i.id), "post", client);
    };
    const list = async (partnerName: string, regNo: string, num: string, date: string, descriptions: string[]) => {
      const id = await inTenant(T, async (s) => {
        const api = s.sys().api();
        const net = descriptions.length * 200;
        const d = await api.create("int.document", { fileName: `${num}.jpg`, target: "apInvoice", docType: "receipt", partnerName, regNo, docNumber: num, issueDate: date, taxDate: date, amountNet: `${net}.00`, taxAmount: `${net * 0.21}`, amountGross: `${net * 1.21}`, status: "ready" });
        for (const [n, description] of descriptions.entries()) await api.create("int.documentLine", { documentId: d.id, lineNum: n + 1, description, qty: "1", unitPrice: "200", amountNet: "200", taxRate: "21" });
        return String(d.id);
      }, client);
      await runAction(T, "int.document", id, "list", client);
      const doc = await one("int.document", { id });
      const rows = (await listRecords(T, "ap.invoiceLine", { filter: { invoiceId: String(doc.resultId) }, pageSize: 50 }, client)).rows;
      return Object.fromEntries(rows.map((r) => [String(r.description), [r.expenseAccountId, r.deductPct === null || r.deductPct === undefined ? null : Number(r.deductPct)]]));
    };

    // schvalování přijatých faktur tady nehraje roli
    for (const d of (await listRecords(T, "wf.definition", { pageSize: 100 }, client)).rows) await saveRecord(T, "wf.definition", String(d.id), { active: false }, undefined, client);
    await history(pump, "H1", "2026-10-01", [["Natural 95 Ref: 111", fuel, null], ["Káva", fuel, "0"]]);
    await history(shop, "S1", "2026-10-01", [["Káva", fuel, "0"]]);
    await history(shop, "S2", "2026-10-10", [["Káva", service, null]]);

    const a = await list("Pumpa s.r.o.", "33445566", "D1", "2026-11-05", ["NATURAL 95 Ref: 222", "Káva", "Ostřikovač"]);
    expect(a["NATURAL 95 Ref: 222"]).toEqual([fuel, null]);
    expect(a["Káva"]).toEqual([fuel, 0]);
    expect(a["Ostřikovač"]).toEqual([fuel, null]); // jediný účet dodavatele
    // novější faktura má přednost; se dvěma účty se neznámý popis neodhaduje
    const b = await list("Obchod s.r.o.", "44556677", "D2", "2026-11-20", ["Káva", "Stěrače"]);
    expect(b["Káva"]).toEqual([service, null]);
    expect(b["Stěrače"][0]).not.toBe(fuel);
  });

  it("registr: jiná firma a neznámé IČO = výhrada; shoda, známý partner a výpadek nic", async () => {
    const t = (k: string) => k;
    const doc = { target: "apInvoice", partnerName: "Pumpa s.r.o.", regNo: "33445566" };
    expect(await registryIssue(doc, t, async () => ({ name: "Kadeřnictví Eva" }))).toBe("@INT:DocPartnerMismatch");
    expect(await registryIssue(doc, t, async () => null)).toBe("@INT:DocNotInRegistry");
    expect(await registryIssue(doc, t, async () => ({ name: "PUMPA, s.r.o." }))).toBeNull();
    expect(await registryIssue({ ...doc, vendorId: "x" }, t, async () => null)).toBeNull();
    expect(await registryIssue(doc, t, async () => Promise.reject(new Error("výpadek")))).toBeNull();
  });
});
