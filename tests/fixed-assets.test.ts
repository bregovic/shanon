/**
 * Majetek: firemní karta z přijaté faktury (042/321), zařazení (022/042), účetní a daňové odpisy hromadným během,
 * storno běhu, vyřazení; osobní – daňově jen daňová kniha bez účtování; osobní jen evidence nákladů; strom sčítá.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, inTenant, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { assetRegister, bookCompare } from "@/modules/fa/reports";
import { provisionTenant } from "@/server/provision";
import { linearAmount, taxAmount } from "@/modules/fa/depreciation";

const client = createPrisma();
const run = Date.now().toString(36);

async function setup(code: string) {
  const T = (await provisionTenant(client, { code: `t-fa-${code}-${run}`, name: "Fa", adminEmail: `fa-${code}-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "fa"], company: { code: "F", name: "F" } })).ctx;
  const grp = (await listRecords(T, "ap.group", {}, client)).rows[0];
  const s = await saveRecord(T, "gab.subject", null, { name: "Dodavatel strojů" }, undefined, client);
  const vendor = await saveRecord(T, "ap.vendor", null, { subjectId: s.id, groupId: grp.id }, undefined, client);
  const types = Object.fromEntries((await listRecords(T, "fa.assetType", {}, client)).rows.map((t) => [t.code, t]));
  const books = Object.fromEntries((await listRecords(T, "fa.bookDef", {}, client)).rows.map((b) => [b.code, b]));
  const acc = Object.fromEntries((await listRecords(T, "gl.account", { filters: { accountNum: "022000, 042000, 082000, 551000, 321000" } }, client)).rows.map((a) => [a.accountNum, a.id]));
  return { T, vendor, types, books, acc };
}

async function invoice(T: Ctx, vendorId: unknown, num: string, date: string, lines: Record<string, unknown>[]) {
  const inv = await saveRecord(T, "ap.invoice", null, { vendorId, invoiceDate: date, externalNum: num }, undefined, client);
  const saved = [];
  for (const l of lines) saved.push(await saveRecord(T, "ap.invoiceLine", null, { invoiceId: inv.id, qty: "1", ...l }, undefined, client));
  await runAction(T, "ap.invoice", String(inv.id), "post", client);
  return { inv: (await getRecord(T, "ap.invoice", String(inv.id), client))!, lines: saved };
}

const sumOn = async (T: Ctx, voucherId: unknown, accountId: unknown) =>
  (await listRecords(T, "gl.trans", { filter: { voucherId: String(voucherId) } }, client)).rows.filter((r) => r.accountId === accountId).reduce((s, r) => s + Number(r.amount), 0);

describe("majetek", () => {
  it("výpočet: lineární měsíčně, rovnoměrně a zrychleně podle skupiny", () => {
    const g2 = { straightFirst: 11, straightNext: 22.25, straightIncreased: 20, accFirst: 5, accNext: 6, accIncreased: 5 };
    // 120 000 na 60 měsíců od ledna: za 3 měsíce 6 000
    expect(linearAmount({ cost: "120000", accumulated: "0", lifeMonths: 60 }, "2026-01-01", "2026-03-31")).toEqual({ amount: BigInt(600000), months: 3 });
    // dorovnání: už odepsáno 2 000 za leden → do března zbývá 4 000
    expect(linearAmount({ cost: "120000", accumulated: "2000", lifeMonths: 60, depreciatedTo: "2026-01-31" }, "2026-01-01", "2026-03-31")).toEqual({ amount: BigInt(400000), months: 2 });
    // rovnoměrně 1. rok 11 %, 2. rok 22,25 % (zaokrouhleno na koruny nahoru)
    expect(taxAmount({ cost: "100001", accumulated: "0", yearsDone: 0 }, g2, "straight")).toBe(BigInt(1100100));
    expect(taxAmount({ cost: "100000", accumulated: "11000", yearsDone: 1 }, g2, "straight")).toBe(BigInt(2225000));
    // zrychleně: 1. rok 100 000 / 5 = 20 000; 2. rok 2 × 80 000 / (6 − 1) = 32 000
    expect(taxAmount({ cost: "100000", accumulated: "0", yearsDone: 0 }, g2, "accelerated")).toBe(BigInt(2000000));
    expect(taxAmount({ cost: "100000", accumulated: "20000", yearsDone: 1 }, g2, "accelerated")).toBe(BigInt(3200000));
    // nikdy víc než zůstatková cena
    expect(taxAmount({ cost: "100000", accumulated: "99000", yearsDone: 4 }, g2, "straight")).toBe(BigInt(100000));
  });

  it("firemní stroj: faktura 042, zařazení 022, odpisy účetní i daňové, storno a vyřazení", async () => {
    const { T, vendor, types, books, acc } = await setup("co");
    const site = await saveRecord(T, "fa.asset", null, { name: "Dílna", kind: "group", regime: "company" }, undefined, client);
    const a = await saveRecord(T, "fa.asset", null, { name: "Soustruh", typeId: types.STROJ.id, parentId: site.id, regime: "company" }, undefined, client);
    expect([a.kind, a.status, String(a.assetNum).startsWith("MAJ")]).toEqual(["movable", "acquiring", true]);
    const own = (await listRecords(T, "fa.book", { filter: { assetId: String(a.id) } }, client)).rows;
    expect(own.map((b) => [b.method, b.lifeMonths]).sort()).toEqual([["linear", 120], ["straight", null]]);

    // řádek faktury s kartou → účet pořízení 042; seskupení faktura nebere
    const { inv, lines } = await invoice(T, vendor.id, "F-1", "2026-01-10", [
      { description: "Soustruh", unitPrice: "120000", faAssetId: a.id },
      { description: "Montáž", unitPrice: "12000", faAssetId: a.id },
    ]);
    expect(lines.map((l) => [l.expenseAccountId, l.faUse])).toEqual([[acc["042000"], "acquisition"], [acc["042000"], "acquisition"]]);
    await expect(saveRecord(T, "ap.invoiceLine", null, { invoiceId: inv.id, description: "x", qty: "1", unitPrice: "1", faAssetId: site.id }, undefined, client)).rejects.toBeTruthy();
    expect(await sumOn(T, inv.voucherId, acc["042000"])).toBe(132000);
    let card = (await getRecord(T, "fa.asset", String(a.id), client))!;
    expect([card.cost, card.netValue, card.taxNetValue]).toEqual(["132000.00", "132000.00", "132000.00"]);
    expect((await getRecord(T, "fa.asset", String(site.id), client))!.cost).toBe("132000.00");

    // zařazení: 022 / 042
    await runAction(T, "fa.asset", String(a.id), "placeInService", client, undefined, { date: "2026-01-20" });
    card = (await getRecord(T, "fa.asset", String(a.id), client))!;
    expect([card.status, String(card.inServiceDate).slice(0, 10)]).toEqual(["inUse", "2026-01-20"]);
    const [place] = (await listRecords(T, "fa.trans", { filter: { assetId: String(a.id), type: "placeInService" } }, client)).rows;
    expect(await sumOn(T, place.voucherId, acc["022000"])).toBe(132000);
    expect(await sumOn(T, place.voucherId, acc["042000"])).toBe(-132000);

    // účetní odpisy do března (od února): 2 měsíce × 1 100 = 2 200, 551 / 082
    const r1 = await saveRecord(T, "fa.depreciationRun", null, { bookDefId: books.UCETNI.id, dateTo: "2026-03-15" }, undefined, client);
    expect(String(r1.dateTo).slice(0, 10)).toBe("2026-03-31");
    await runAction(T, "fa.depreciationRun", String(r1.id), "compute", client);
    let r = (await getRecord(T, "fa.depreciationRun", String(r1.id), client))!;
    expect([r.count, r.total]).toEqual([1, "2200.00"]);
    await runAction(T, "fa.depreciationRun", String(r1.id), "post", client);
    r = (await getRecord(T, "fa.depreciationRun", String(r1.id), client))!;
    expect(await sumOn(T, r.voucherId, acc["551000"])).toBe(2200);
    expect(await sumOn(T, r.voucherId, acc["082000"])).toBe(-2200);
    card = (await getRecord(T, "fa.asset", String(a.id), client))!;
    expect([card.accumulated, card.netValue]).toEqual(["2200.00", "129800.00"]);
    // stejné období znovu nejde
    const dup = await saveRecord(T, "fa.depreciationRun", null, { bookDefId: books.UCETNI.id, dateTo: "2026-02-28" }, undefined, client);
    await expect(runAction(T, "fa.depreciationRun", String(dup.id), "compute", client)).rejects.toMatchObject({ label: "@FA:ErrRunPosted" });

    // daňové odpisy za rok: skupina 3 rovnoměrně 5,5 % = 7 260, neúčtují se
    const r2 = await saveRecord(T, "fa.depreciationRun", null, { bookDefId: books.DANOVA.id, dateTo: "2026-06-30" }, undefined, client);
    expect(String(r2.dateTo).slice(0, 10)).toBe("2026-12-31");
    await runAction(T, "fa.depreciationRun", String(r2.id), "compute", client);
    await runAction(T, "fa.depreciationRun", String(r2.id), "post", client);
    r = (await getRecord(T, "fa.depreciationRun", String(r2.id), client))!;
    expect([r.total, r.voucherId]).toEqual(["7260.00", null]);
    card = (await getRecord(T, "fa.asset", String(a.id), client))!;
    expect(card.taxNetValue).toBe("124740.00");

    // storno účetního běhu: oprávky zpět, opačný doklad
    await runAction(T, "fa.depreciationRun", String(r1.id), "cancel", client);
    card = (await getRecord(T, "fa.asset", String(a.id), client))!;
    expect(card.accumulated).toBe("0.00");
    await runAction(T, "fa.depreciationRun", String(r1.id), "post", client);

    // vyřazení (likvidace): 082 MD oprávky, 551 MD zůstatek, 022 D cena
    await runAction(T, "fa.asset", String(a.id), "dispose", client, undefined, { date: "2026-04-15" });
    card = (await getRecord(T, "fa.asset", String(a.id), client))!;
    expect([card.status, card.netValue]).toEqual(["disposed", "0.00"]);
    const [disp] = (await listRecords(T, "fa.trans", { filter: { assetId: String(a.id), type: "disposal", bookDefId: String(books.UCETNI.id) } }, client)).rows;
    expect(await sumOn(T, disp.voucherId, acc["022000"])).toBe(-132000);
    expect(await sumOn(T, disp.voucherId, acc["082000"])).toBe(2200);
    expect(await sumOn(T, disp.voucherId, acc["551000"])).toBe(129800);

    // sestavy
    const report = (def: typeof assetRegister, p: Record<string, unknown>) => inTenant(T, (s) => def.run(s.sys().api(), p, { companyId: T.companyId, t: (x) => String(x) }), client);
    const reg = await report(assetRegister, { bookDefId: books.UCETNI.id, dateTo: "2026-03-31" });
    expect(reg.rows.find((x) => String(x.assetNum).trim() === a.assetNum)?.net).toBe("129800.00");
    // ke dni po vyřazení bez hodnoty; porovnání knih: daňová ZC vs účetní
    expect((await report(assetRegister, { bookDefId: books.UCETNI.id, dateTo: "2026-04-30" })).rows.find((x) => String(x.assetNum).trim() === a.assetNum)?.net).toBeNull();
    const cmp = await report(bookCompare, { dateTo: "2026-03-31" });
    expect(cmp.rows.find((x) => x.assetNum === a.assetNum)).toMatchObject({ depAcc: "2200.00", netAcc: "129800.00" });
  }, 180_000);

  it("osobní – daňově jen daňová kniha bez účtování, osobní jen náklady", async () => {
    const { T, vendor, types, books, acc } = await setup("pe");
    const car = await saveRecord(T, "fa.asset", null, { name: "Auto (paušál)", typeId: types.AUTO.id, regime: "personalTax" }, undefined, client);
    const flat = await saveRecord(T, "fa.asset", null, { name: "Chata", kind: "building", regime: "personal" }, undefined, client);
    expect((await listRecords(T, "fa.book", { filter: { assetId: String(car.id) } }, client)).rows.map((b) => b.bookDefId)).toEqual([books.DANOVA.id]);
    expect((await listRecords(T, "fa.book", { filter: { assetId: String(flat.id) } }, client)).total).toBe(0);
    const { lines } = await invoice(T, vendor.id, "F-2", "2026-02-01", [
      { description: "Auto", unitPrice: "500000", faAssetId: car.id },
      { description: "Oprava střechy", unitPrice: "30000", faAssetId: flat.id, faUse: "cost" },
    ]);
    // účet řádku se nemění (osobní majetek se neúčtuje na 042)
    expect(lines.every((l) => l.expenseAccountId !== acc["042000"])).toBe(true);
    await runAction(T, "fa.asset", String(car.id), "placeInService", client, undefined, { date: "2026-02-01" });
    const c = (await getRecord(T, "fa.asset", String(car.id), client))!;
    expect(Number(c.cost)).toBeGreaterThanOrEqual(500000);
    const [place] = (await listRecords(T, "fa.trans", { filter: { assetId: String(car.id), type: "placeInService" } }, client)).rows;
    expect(place.voucherId).toBeNull();
    const f = (await getRecord(T, "fa.asset", String(flat.id), client))!;
    expect(Number(f.costsTotal)).toBeGreaterThanOrEqual(30000);
    expect(f.cost).toBe("0.00");
  }, 180_000);
});
