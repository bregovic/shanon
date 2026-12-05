/**
 * Spolupráce mimo pracovní poměr: denní sazba s předvyplněnou docházkou (svátek se nepracuje), hodinová sazba
 * jen z ručně zapsaných hodin, uzávěrka a vyúčtování měsíce = koncept přijatého dokladu na dodavatele pracovníka
 * s řádkem za kartu majetku, účtem z podmínek; opakované vyúčtování koncept přepíše.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { deleteRecord, inTenant, listRecords, runAction, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { hoursBetween, planDay, recordAbsence, recordWorkDay } from "@/modules/hr/attendance";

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
    // platí se z výkazů: den práce zapsaný pracovníkem (Portál) = docházka + řádek výkazu s popisem
    const work = (empId: unknown, date: string, hours: number, note: string | null) =>
      inTenant(T, (x) => recordWorkDay(x.sys().api(), String(empId), { date, hours, assetId: null, note }), client);
    await expect(work(petr.emp.id, "2026-03-02", 8, null)).rejects.toMatchObject({ label: "@HR:WorkNoteRequired" });
    await work(petr.emp.id, "2026-03-02", 4, "Zdění"); // půl dne
    await work(petr.emp.id, "2026-03-03", 8, "Zdění");
    await work(petr.emp.id, "2026-03-04", 8, "Bednění");
    await work(petr.emp.id, "2026-03-05", 8, "Omyl"); // pak nepřítomnost → řádek výkazu zmizí
    await work(novy.emp.id, "2026-03-03", 6, "Elektro");
    await work(novy.emp.id, "2026-03-04", 4.5, "Elektro");
    const tl = (await listRecords(T, "hr.timesheetLine", { pageSize: 100 }, client)).rows;
    expect(tl).toHaveLength(6);
    expect(tl.every((l) => l.billable === false && l.attendanceId && !l.contractId)).toBe(true);
    // řádek zapsaný ve Výkazech (bez Portálu) → den v docházce; smazaný řádek smaže i den
    await saveRecord(T, "hr.timesheetLine", null, { date: "2026-03-10", employeeId: novy.emp.id, hours: "2", description: "Revize" }, undefined, client);
    const extra = await saveRecord(T, "hr.timesheetLine", null, { date: "2026-03-11", employeeId: novy.emp.id, hours: "3", description: "Omyl" }, undefined, client);
    const novyDays = async () => (await listRecords(T, "hr.attendance", { filter: { employmentId: String(novy.rel.id) }, pageSize: 100 }, client)).rows.map((r) => String(r.date).slice(0, 10)).sort();
    expect(await novyDays()).toEqual(["2026-03-03", "2026-03-04", "2026-03-10", "2026-03-11"]);
    await deleteRecord(T, "hr.timesheetLine", String(extra.id), client);
    expect(await novyDays()).toEqual(["2026-03-03", "2026-03-04", "2026-03-10"]);
    // ručně potvrzený den bez výkazu se nezaplatí (upozornění)
    const d9 = petrDays.find((d) => String(d.date).startsWith("2026-03-09"))!;
    await inTenant(T, (x) => x.sys().api().update("hr.attendance", String(d9.id), { source: "manual" }), client);
    // nepřítomnost čt–ne 5.–8. 3.: jen 2 pracovní dny, místo práce volno s 0 h
    expect(await inTenant(T, (x) => recordAbsence(x.sys().api(), String(petr.emp.id), { from: "2026-03-05", to: "2026-03-08", note: "Nemoc" }), client)).toBe(2);
    const off = (await listRecords(T, "hr.attendance", { filter: { employmentId: String(petr.rel.id), kind: "unpaid" }, pageSize: 100 }, client)).rows;
    expect(off.map((r) => [String(r.date).slice(0, 10), Number(r.hours), r.note]).sort()).toEqual([["2026-03-05", 0, "Nemoc"], ["2026-03-06", 0, "Nemoc"]]);
    expect((await listRecords(T, "hr.timesheetLine", { pageSize: 100 }, client)).rows).toHaveLength(6);
    await runAction(T, "hr.attendancePeriod", String(per.id), "close", client);
    await runAction(T, "hr.attendancePeriod", String(per.id), "settle", client);
    const msg = await runAction(T, "hr.attendancePeriod", String(per.id), "settle", client);
    expect(msg && msg.message).toMatch(/: 1 dní docházky bez výkazu/);

    const inv = (await listRecords(T, "ap.invoice", {}, client)).rows;
    expect(inv).toHaveLength(2);
    // Petr 2,5 dne z výkazů × 3000 (předvyplněné dny bez výkazu se neplatí), nový 12,5 h × 300
    expect(inv.map((i) => [i.externalNum, Number(i.amountGross)]).sort()).toEqual([["VYK-2026-03-201", 7500], ["VYK-2026-03-202", 3750]]);
    const lines = (await listRecords(T, "ap.invoiceLine", {}, client)).rows;
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.faAssetId === garage.id && l.expenseAccountId === acc491)).toBe(true);
    expect(lines.map((l) => Number(l.qty)).sort((a, b) => a - b)).toEqual([2.5, 12.5]);
  }, 120_000);
});
