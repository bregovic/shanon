/** Duplicita dokladu ke zpracování: stejný soubor, jinak zapsané číslo, stejná částka a den, neurčený dodavatel. */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, inTenant, listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { checkDocument } from "@/modules/int/documents";
import { numKey } from "@/modules/int/duplicates";

const client = createPrisma();
const run = Date.now().toString(36);

describe("duplicita dokladu", () => {
  it("číslo k porovnání: bez pomlček, mezer a úvodních nul", () => {
    expect(numKey("2026-1109-00663")).toBe(numKey("2026110900663"));
    expect(numKey("0001 645/134")).toBe("1645134");
    expect(numKey(null)).toBe("");
  });

  it("pozná jiný zápis čísla, chybějící číslo, stejný soubor i neurčeného dodavatele; různé doklady pustí", async () => {
    const T = (await provisionTenant(client, { code: `t-dd-${run}`, name: "DD", adminEmail: `dd-${run}@test.local`, adminPassword: "heslo-12345", modules: ["int", "ap"], company: { code: "D", name: "D s.r.o." } })).ctx;
    const [group] = (await listRecords(T, "ap.group", {}, client)).rows;
    const [noTax] = (await listRecords(T, "tax.taxCode", { filter: { code: "P0" } }, client)).rows;
    const vendor = async (name: string, regNo: string | null) => {
      const s = await saveRecord(T, "gab.subject", null, { name, regNo }, undefined, client);
      return saveRecord(T, "ap.vendor", null, { subjectId: s.id, groupId: group.id }, undefined, client);
    };
    const pump = await vendor("Pumpa s.r.o.", "33445566");
    const other = await vendor("Jiná s.r.o.", "44556677");
    const nobody = await vendor("Neuvedený dodavatel", null);
    const invoice = async (vendorId: unknown, externalNum: string, date: string, price: string) => {
      const i = await saveRecord(T, "ap.invoice", null, { vendorId, externalNum, invoiceDate: date, taxDate: date }, undefined, client);
      await saveRecord(T, "ap.invoiceLine", null, { invoiceId: i.id, description: "Nafta", qty: "1", unitPrice: price, taxCodeId: noTax.id }, undefined, client);
      expect((await getRecord(T, "ap.invoice", String(i.id), client))!.amountGross).toBe(price);
    };
    await invoice(pump.id, "2026110900663", "2026-11-09", "2525.30");
    await invoice(nobody.id, "DMS-EV7YQQEI", "2026-11-18", "1852.99");
    await invoice(other.id, "77", "2026-11-20", "2000.00");

    const check = async (values: Record<string, unknown>) =>
      inTenant(T, async (s) => {
        const api = s.sys().api();
        const d = await api.create("int.document", { fileName: "x.jpg", target: "apInvoice", docType: "receipt", partnerName: "Pumpa s.r.o.", regNo: "33445566", issueDate: "2026-11-09", taxDate: "2026-11-09", amountGross: "2525.30", ...values });
        // vytěžený sken (ne ISDOC): číslo se mohlo přečíst špatně
        const c = await checkDocument(api, values.scan === false ? d : { ...d, connectionId: "sken" }, (k) => k);
        await api.update("int.document", String(d.id), { status: "rejected" });
        return [c.status, c.message ?? null];
      }, client);

    const similar = ["attention", "@INT:DocDupSimilar"];
    expect(await check({ docNumber: "2026110900663" })).toEqual(["attention", "@INT:DocDuplicate"]);
    expect(await check({ docNumber: "2026-1109-00663" })).toEqual(similar);
    expect(await check({ docNumber: "2026110900668" })).toEqual(similar); // překlep vytěžení, stejný den a částka
    expect(await check({ docNumber: "555", amountGross: "2525.00" })).toEqual(similar); // zaokrouhlená účtenka
    expect((await check({ docNumber: null }))[1]).toBe("@INT:DocDupSimilar · @INT:DocNoNumber");
    expect(await check({ docNumber: "234012", issueDate: "2026-11-18", taxDate: "2026-11-18", amountGross: "1852.99" })).toEqual(similar); // převzatý doklad bez dodavatele

    // jiný den, jiná částka, jiný (určený) dodavatel → není duplicita
    expect(await check({ docNumber: "556", issueDate: "2026-11-10", taxDate: "2026-11-10" })).toEqual(["ready", null]);
    expect(await check({ docNumber: "557", amountGross: "900.00" })).toEqual(["ready", null]);
    expect(await check({ docNumber: "558", issueDate: "2026-11-20", taxDate: "2026-11-20", amountGross: "2000.00" })).toEqual(["ready", null]);
    // ISDOC má číslo přesné: dva nákupy za stejnou částku v jeden den projdou
    expect(await check({ docNumber: "559", scan: false })).toEqual(["ready", null]);

    // dva doklady ve frontě: výhradu dostane jen pozdější; stejný soubor i bez údajů
    const [a, b, c] = await inTenant(T, async (s) => {
      const api = s.sys().api();
      const base = { fileName: "f.jpg", target: "apInvoice", docType: "receipt", partnerName: "Pumpa s.r.o.", regNo: "33445566", issueDate: "2026-11-25", taxDate: "2026-11-25", amountGross: "300.00" };
      const x = await api.create("int.document", { ...base, docNumber: "A-1", fileHash: "h1" });
      const y = await api.create("int.document", { ...base, docNumber: "A1" });
      const z = await api.create("int.document", { ...base, docNumber: "Z", issueDate: "2026-11-26", taxDate: "2026-11-26", amountGross: "1.00", fileHash: "h1" });
      const out = [];
      for (const d of [x, y, z]) out.push((await checkDocument(api, d, (k) => k)).message ?? null);
      return out;
    }, client);
    expect([a, b, c]).toEqual([null, "@INT:DocDupSimilar", "@INT:DocDupFile"]);
  });
});
