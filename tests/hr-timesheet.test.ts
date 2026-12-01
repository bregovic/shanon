/**
 * Pracovní výkazy: zaměstnanec podle uživatele, zaokrouhlení na čtvrthodiny, sazba z činnosti kontraktu,
 * výkaz za měsíc se založí sám, Vyfakturovat (jen fakturovatelné) → koncept faktury, smazání faktury vrátí řádky,
 * import z jiného systému přes mapování z Integrace.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { deleteRecord, getRecord, listRecords, runAction, saveRecord } from "@/server/data";
import { applyImportMap, importRecords } from "@/server/import";
import { provisionTenant } from "@/server/provision";

const client = createPrisma();
const run = Date.now().toString(36);

describe("pracovní výkazy a kontrakty", () => {
  it("výkaz → faktura, import přes mapování", async () => {
    const T = (await provisionTenant(client, { code: `t-hr-${run}`, name: "HR", adminEmail: `hr-${run}@test.local`, adminPassword: "heslo-12345", modules: ["hr", "ar", "inv", "int"], company: { code: "VK", name: "VK" } })).ctx;
    const emp = await saveRecord(T, "hr.employee", null, { personalNum: "JN", firstName: "Jan", lastName: "Novák", userId: T.userId }, undefined, client);
    // druhý zaměstnanec se stejným uživatelem nejde
    await expect(saveRecord(T, "hr.employee", null, { personalNum: "XX", firstName: "X", lastName: "Y", userId: T.userId }, undefined, client)).rejects.toMatchObject({ fields: { userId: "@HR:UserTaken" } });

    const subj = await saveRecord(T, "gab.subject", null, { name: "Seyfor" }, undefined, client);
    const [grp] = (await listRecords(T, "ar.group", {}, client)).rows;
    const cust = await saveRecord(T, "ar.customer", null, { subjectId: subj.id, groupId: grp.id }, undefined, client);
    const c = await saveRecord(T, "hr.contract", null, { name: "Seyfor – podpora", customerId: cust.id }, undefined, client);
    expect([c.contractNum, c.roundingHours]).toEqual(["KON00001", "0.25"]);
    const dev = await saveRecord(T, "hr.activity", null, { contractId: c.id, code: "DEV", name: "Účtování závazků", rate: "1200" }, undefined, client);
    await saveRecord(T, "hr.activity", null, { contractId: c.id, code: "INT", name: "Interní", rate: "900", billable: false }, undefined, client);
    // činnost jen z položky: kód, název a sazba z prodejní ceny (bez DPH)
    const [ig] = (await listRecords(T, "inv.itemGroup", {}, client)).rows;
    const unit = await saveRecord(T, "inv.unit", null, { code: "M2", name: "metr čtvereční", decimals: 2 }, undefined, client);
    const mop = await saveRecord(T, "inv.item", null, { itemNum: "MYTI", name: "Mytí podlah", groupId: ig.id, unitId: unit.id, salesPrice: "450" }, undefined, client);
    const fromItem = await saveRecord(T, "hr.activity", null, { contractId: c.id, itemId: mop.id }, undefined, client);
    expect([fromItem.code, fromItem.name, fromItem.rate, fromItem.unitId]).toEqual(["MYTI", "Mytí podlah", "450.00", unit.id]);
    await expect(saveRecord(T, "hr.activity", null, { contractId: c.id }, undefined, client)).rejects.toMatchObject({ fields: { code: "@SYS:Required" } });

    // výkaz bez zaměstnance = můj
    const ts = await saveRecord(T, "hr.timesheet", null, { period: "2026-11-17" }, undefined, client);
    expect([ts.employeeId, String(ts.period).slice(0, 10)]).toEqual([emp.id, "2026-11-01"]);
    const l1 = await saveRecord(T, "hr.timesheetLine", null, { timesheetId: ts.id, date: "2026-11-03", contractId: c.id, activityId: dev.id, hours: "2.1", description: "3h účtování" }, undefined, client);
    expect([l1.hours, l1.rate, l1.amount, l1.billable, l1.employeeId]).toEqual(["2.25", "1200.00", "2700.00", true, emp.id]);
    const intAct = (await listRecords(T, "hr.activity", { filter: { code: "INT" } }, client)).rows[0];
    await saveRecord(T, "hr.timesheetLine", null, { timesheetId: ts.id, date: "2026-11-04", contractId: c.id, activityId: intAct.id, hours: "1" }, undefined, client);
    // činnost v m²: zadává se množství, částka = množství × sazba, hodiny nepovinné
    await expect(saveRecord(T, "hr.timesheetLine", null, { timesheetId: ts.id, date: "2026-11-05", contractId: c.id, activityId: fromItem.id, hours: "2" }, undefined, client)).rejects.toMatchObject({ fields: { qty: "@HR:QtyRequired" } });
    const lm = await saveRecord(T, "hr.timesheetLine", null, { timesheetId: ts.id, date: "2026-11-05", contractId: c.id, activityId: fromItem.id, qty: "120.5" }, undefined, client);
    expect([lm.qty, lm.unitId, lm.amount, lm.hours]).toEqual(["120.5000", unit.id, "54225.00", "0.00"]);
    expect(l1.qty).toBe("2.2500");
    // řádek bez výkazu (jiný měsíc) → výkaz se založí
    const l3 = await saveRecord(T, "hr.timesheetLine", null, { date: "2026-12-01", contractId: c.id, activityId: dev.id, hours: "3" }, undefined, client);
    expect(l3.timesheetId).not.toBe(ts.id);
    const tsNow = (await getRecord(T, "hr.timesheet", String(ts.id), client))!;
    expect([tsNow.totalHours, tsNow.billableHours]).toEqual(["3.25", "2.25"]);

    // fakturace do 30. 11.: jen fakturovatelný listopad
    await runAction(T, "hr.contract", String(c.id), "invoice", client, undefined, { dateTo: "2026-11-30" });
    const line1 = (await getRecord(T, "hr.timesheetLine", String(l1.id), client))!;
    expect(line1.status).toBe("invoiced");
    const inv = (await getRecord(T, "ar.invoice", String(line1.invoiceId), client))!;
    expect([inv.customerId, inv.amountNet]).toEqual([cust.id, "56925.00"]);
    const invLines = (await listRecords(T, "ar.invoiceLine", { filter: { invoiceId: String(inv.id) } }, client)).rows;
    expect(invLines.find((x) => x.unitId === unit.id)?.qty).toMatch(/^120\.50*$/);
    expect((await getRecord(T, "hr.timesheetLine", String(l3.id), client))!.status).toBe("open");
    // vyfakturovaný řádek je zamčený
    await expect(saveRecord(T, "hr.timesheetLine", String(l1.id), { ...line1, hours: "5" }, undefined, client)).rejects.toMatchObject({ label: "@SYS:Locked" });
    // smazaný koncept faktury: řádky znovu k fakturaci
    await deleteRecord(T, "ar.invoice", String(inv.id), client);
    expect((await getRecord(T, "hr.timesheetLine", String(l1.id), client))!.status).toBe("open");

    // import z Jiry přes mapování
    const map = await saveRecord(T, "int.importMap", null, { code: "JIRA", name: "Jira worklog", objectId: "hr.timesheetLine" }, undefined, client);
    const rules = [
      { kind: "column", source: "Started", field: "date", target: null },
      { kind: "column", source: "Time Spent (h)", field: "hours", target: null },
      { kind: "column", source: "Project", field: "Kontrakt", target: null },
      { kind: "value", source: "SEY", field: "contractId", target: "KON00001" },
      { kind: "column", source: "Worklog Id", field: "externalId", target: null },
      { kind: "fixed", source: null, field: "employeeId", target: "JN" },
      { kind: "fixed", source: null, field: "activityId", target: "DEV" },
    ];
    for (const r of rules) await saveRecord(T, "int.importMapLine", null, { mapId: map.id, ...r }, undefined, client);
    const table = { headers: ["Worklog Id", "Started", "Project", "Time Spent (h)", "Summary"], rows: [["W-1", "2026-11-20", "sey", "1.1", "Uzávěrka"], ["W-2", "2026-11-21", "SEY", "0.5", "Banka"]] };
    const mapped = applyImportMap("hr.timesheetLine", table, rules, "cs");
    const r = await importRecords(T, "hr.timesheetLine", mapped, { dryRun: false, lang: "cs" }, client);
    expect(r.errors).toEqual([]);
    expect(r.created).toBe(2);
    const w1 = (await listRecords(T, "hr.timesheetLine", { filter: { externalId: "W-1" } }, client)).rows[0];
    expect([w1.hours, w1.contractId, w1.activityId, w1.description, w1.timesheetId]).toEqual(["1.25", c.id, dev.id, "Uzávěrka", ts.id]);
    // opakovaný import aktualizuje podle Id ve zdroji
    const again = await importRecords(T, "hr.timesheetLine", mapped, { dryRun: false, lang: "cs" }, client);
    expect([again.created, again.updated]).toEqual([0, 2]);
  }, 180_000);
});
