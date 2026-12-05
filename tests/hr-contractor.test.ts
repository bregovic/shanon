/**
 * Spolupráce mimo pracovní poměr: denní sazba s předvyplněnou docházkou (svátek se nepracuje), hodinová sazba
 * jen z ručně zapsaných hodin, uzávěrka a vyúčtování měsíce = koncept přijatého dokladu na dodavatele pracovníka
 * s řádkem za kartu majetku, účtem z podmínek; opakované vyúčtování koncept přepíše.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, listRecords, runAction, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { hoursBetween, planDay, recordAbsence } from "@/modules/hr/attendance";

const client = createPrisma();
const run = Date.now().toString(36);

describe("spolupráce se sazbou", () => {
  it("plán spolupráce jen s předvyplněním, svátek volno", () => {
    const emp = { kind: "contractor", startDate: "2026-01-01" };
    const t = { validFrom: "2026-01-01", weeklyHours: 40, workDays: "12345", dayStart: "07:00", breakMinutes: 30, assetId: "A" };
    expect(planDay(emp, [t], "2026-03-02", new Map())).toBeNull();
    expect(planDay(emp, [{ ...t, planned: true }], "2026-03-02", new Map())).toMatchObject({ kind: "work", hours: 8, assetId: "A" });
    expect(planDay(emp, [{ ...t, planned: true }], "2026-03-02", new Map([["2026-03-02", "Svátek"]]))).toBeNull();
  });

  it("hodiny z příchodu a odchodu", () => {
    expect(hoursBetween("07:00", "15:30")).toBe(8.5);
    expect(hoursBetween("07:00", "15:30", 30)).toBe(8);
    expect(hoursBetween("07:00", "10:00", 30)).toBe(3);
    expect(hoursBetween("15:00", "07:00")).toBeNull();
    expect(hoursBetween("7", "15:00")).toBeNull();
  });

  it("denní a hodinová sazba → vyúčtování měsíce", async () => {
    const { ctx: T } = await provisionTenant(client, { code: `t-hrc-${run}`, name: "Hrc", adminEmail: `hrc-${run}@test.local`, adminPassword: "heslo-12345", modules: ["hr", "ap", "fa", "gab"], company: { code: "C", name: "C" } });
    const one = async (obj: string, filter: Record<string, string>) => (await listRecords(T, obj, { filter }, client)).rows[0];
    const garage = await saveRecord(T, "fa.asset", null, { name: "Garáž", kind: "building", regime: "personal" }, undefined, client);
    const acc491 = String((await one("gl.account", { accountNum: "491000" })).id);
    const worker = async (num: string, first: string, unit: string, rate: string, planned: boolean) => {
      const emp = await saveRecord(T, "hr.employee", null, { personalNum: num, firstName: first, lastName: "Test", portalAccess: false }, undefined, client);
      await runAction(T, "hr.employee", String(emp.id), "createVendor", client);
      const rel = await saveRecord(T, "hr.employment", null, { employeeId: emp.id, kind: "contractor", startDate: "2026-03-01" }, undefined, client);
      const [terms] = (await listRecords(T, "hr.employmentTerms", { filter: { employmentId: String(rel.id) } }, client)).rows;
      await saveRecord(T, "hr.employmentTerms", String(terms.id), { ...terms, planned, payRate: rate, rateUnit: unit, assetId: garage.id, accountId: acc491 }, terms.version as number, client);
      return { emp, rel };
    };
    const petr = await worker("201", "Petr", "day", "3000", true);
    const novy = await worker("202", "Nový", "hour", "300", false);
    // březen 2026: 22 pracovních dnů, žádný svátek; Petr si jeden den zapíše jen půl dne
    const per = await saveRecord(T, "hr.attendancePeriod", null, { period: "2026-03" }, undefined, client);
    await runAction(T, "hr.attendancePeriod", String(per.id), "close", client).catch(() => undefined);
    await runAction(T, "hr.attendancePeriod", String(per.id), "reopen", client);
    const petrDays = (await listRecords(T, "hr.attendance", { filter: { employmentId: String(petr.rel.id) }, pageSize: 1000 }, client)).rows.filter((d) => String(d.date).startsWith("2026-03"));
    expect(petrDays.length).toBe(22);
    const half = petrDays.find((d) => String(d.date).startsWith("2026-03-02"))!;
    await saveRecord(T, "hr.attendance", String(half.id), { ...half, hours: "4" }, half.version as number, client);
    for (const [d, h] of [["2026-03-03", "6"], ["2026-03-04", "4.5"]])
      await saveRecord(T, "hr.attendance", null, { employmentId: novy.rel.id, employeeId: novy.emp.id, date: d, kind: "work", hours: h }, undefined, client);
    // nepřítomnost čt–ne 5.–8. 3.: jen 2 pracovní dny, místo práce neplacené volno s 0 h
    expect(await inTenant(T, (x) => recordAbsence(x.sys().api(), String(petr.emp.id), { from: "2026-03-05", to: "2026-03-08", note: "Nemoc" }), client)).toBe(2);
    const off = (await listRecords(T, "hr.attendance", { filter: { employmentId: String(petr.rel.id), kind: "unpaid" }, pageSize: 100 }, client)).rows;
    expect(off.map((r) => [String(r.date).slice(0, 10), Number(r.hours), r.note]).sort()).toEqual([["2026-03-05", 0, "Nemoc"], ["2026-03-06", 0, "Nemoc"]]);
    await runAction(T, "hr.attendancePeriod", String(per.id), "close", client);
    await runAction(T, "hr.attendancePeriod", String(per.id), "settle", client);
    await runAction(T, "hr.attendancePeriod", String(per.id), "settle", client);

    const inv = (await listRecords(T, "ap.invoice", {}, client)).rows;
    expect(inv).toHaveLength(2);
    // Petr 19,5 dne × 3000 (2 dny nepřítomnost), nový 10,5 h × 300
    expect(inv.map((i) => [i.externalNum, Number(i.amountGross)]).sort()).toEqual([["VYK-2026-03-201", 58500], ["VYK-2026-03-202", 3150]]);
    const lines = (await listRecords(T, "ap.invoiceLine", {}, client)).rows;
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.faAssetId === garage.id && l.expenseAccountId === acc491)).toBe(true);
    expect(lines.map((l) => Number(l.qty)).sort((a, b) => a - b)).toEqual([10.5, 19.5]);
  }, 120_000);
});
