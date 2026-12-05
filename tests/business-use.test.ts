/**
 * Použití majetku pro podnikání (poměrný nárok § 75 ZDPH): karta 30 % od data → řádek faktury převezme nárok,
 * zaúčtování dá uplatněnou DPH na 343 a zbytek do nákladu řádku, daňová transakce nese uplatněnou daň a daň
 * z dokladu, KH B.2 s příznakem poměr, karta majetku má náklad včetně neuplatněné DPH. Osobní karta = bez nároku.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, inTenant, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { computeVat, khXml } from "@/modules/tax/vat-return";
import { shareOf } from "@/modules/tax/document";

const client = createPrisma();
const run = Date.now().toString(36);

describe("použití pro podnikání", () => {
  it("podíl v haléřích", () => {
    expect(shareOf(BigInt(21000), 30)).toBe(BigInt(6300));
    expect(shareOf(BigInt(-21001), 30)).toBe(BigInt(-6300));
    expect(shareOf(BigInt(333), 33.3333)).toBe(BigInt(111));
    expect(shareOf(BigInt(500), 0)).toBe(BigInt(0));
    expect(shareOf(BigInt(500), 100)).toBe(BigInt(500));
  });

  it("garáž 30 % od dokončení, dům bez nároku", async () => {
    const T = (await provisionTenant(client, { code: `t-bu-${run}`, name: "BU", adminEmail: `bu-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "fa"], company: { code: "B", name: "BU s.r.o.", regNo: "12345678", vatId: "CZ12345678" } })).ctx;
    const C: Ctx = { ...T };
    const one = async (obj: string, filter: Record<string, string>) => (await listRecords(C, obj, { filter }, client)).rows[0];
    const id = async (obj: string, code: string) => String((await one(obj, { code })).id);
    const acc = async (num: string) => String((await one("gl.account", { accountNum: num })).id);

    const house = await saveRecord(C, "fa.asset", null, { name: "Dům", kind: "building", regime: "personal" }, undefined, client);
    const garage = await saveRecord(C, "fa.asset", null, { name: "Garáž", kind: "building", regime: "personalTax", parentId: house.id, businessPct: "30", businessFrom: "2026-03-01" }, undefined, client);
    expect([house.businessPct ?? null, Number(garage.businessPct)]).toEqual([null, 30]);

    const subj = await saveRecord(C, "gab.subject", null, { name: "Stavebniny CZ", vatId: "CZ87654321", regNo: "87654321" }, undefined, client);
    const vendor = await saveRecord(C, "ap.vendor", null, { subjectId: subj.id, groupId: (await one("ap.group", {})).id, taxGroupId: await id("tax.taxGroup", "TUZ") }, undefined, client);
    const p21 = await id("tax.taxCode", "P21");
    const cost = await acc("501000");
    const invoice = async (num: string, date: string, asset: unknown) => {
      const inv = await saveRecord(C, "ap.invoice", null, { vendorId: vendor.id, externalNum: num, invoiceDate: date, taxDate: date }, undefined, client);
      const line = await saveRecord(C, "ap.invoiceLine", null, { invoiceId: inv.id, description: "Materiál", qty: "1", unitPrice: "10000", expenseAccountId: cost, taxCodeId: p21, faAssetId: asset }, undefined, client);
      await runAction(C, "ap.invoice", String(inv.id), "post", client);
      return { inv: (await getRecord(C, "ap.invoice", String(inv.id), client))!, line };
    };
    const glOf = async (voucherId: unknown) =>
      Object.fromEntries(
        Object.entries(
          (await listRecords(C, "gl.trans", { filter: { voucherId: String(voucherId) } }, client)).rows.reduce<Record<string, number>>((m, r) => {
            const k = String(r.accountId);
            m[k] = (m[k] ?? 0) + Number(r.amount);
            return m;
          }, {}),
        ).map(([k, v]) => [k, Math.round(v * 100) / 100]),
      );

    // březen: garáž 30 % → 343 = 630, náklad 10 000 + 1 470, závazek 12 100
    const g = await invoice("F-G1", "2026-03-10", garage.id);
    expect(Number(g.line.deductPct)).toBe(30);
    const vatAcc = String((await getRecord(C, "tax.taxCode", p21, client))!.accountId);
    const glG = await glOf(g.inv.voucherId);
    expect(glG[vatAcc]).toBe(630);
    expect(glG[cost]).toBe(11470);
    const [tr] = (await listRecords(C, "tax.trans", { filter: { documentNum: "F-G1" } }, client)).rows;
    expect([Number(tr.base), Number(tr.tax), Number(tr.taxFull), Number(tr.deductPct)]).toEqual([10000, 630, 2100, 30]);

    // únor (před datem „Od“): bez nároku, žádná daňová transakce, celá DPH v nákladu
    const early = await invoice("F-G0", "2026-02-10", garage.id);
    expect(Number(early.line.deductPct)).toBe(0);
    // dům bez podílu: rozhoduje kód DPH — P21 = plný nárok
    const h = await invoice("F-D1", "2026-03-11", house.id);
    expect(h.line.deductPct ?? null).toBeNull();
    expect((await glOf(h.inv.voucherId))[cost]).toBe(10000);
    expect((await listRecords(C, "tax.trans", { filter: { documentNum: "F-D1" } }, client)).rows).toHaveLength(1);
    expect((await listRecords(C, "tax.trans", { filter: { documentNum: "F-G0" } }, client)).rows).toHaveLength(0);

    // karta: náklad = základ + neuplatněná DPH
    const gt = (await listRecords(C, "fa.trans", { filter: { assetId: String(garage.id) } }, client)).rows;
    expect(gt.map((t) => Number(t.amount)).sort((a, b) => a - b)).toEqual([11470, 12100]);

    // přiznání: uplatněná daň; KH B.2: daň z dokladu s příznakem poměr
    const vat = await inTenant(C, (s) => computeVat(s.sys().api(), { year: 2026, month: 3 }), client);
    expect(vat.deduction).toBe(BigInt(63000 + 210000));
    expect(vat.b2).toHaveLength(2);
    expect(vat.b2.find((d) => d.pomer)!.slots[1]).toEqual({ base: BigInt(1000000), tax: BigInt(210000) });
    const xml = khXml(vat, { company: { name: "BU", vatId: "CZ12345678" }, params: { subjectType: "P" } } as never);
    expect(xml).toMatch(/<VetaB2 [^>]*pomer="A"/);
  }, 120_000);
});
