/**
 * Zaměstnanci: pracovněprávní vztah s verzemi podmínek, automatická docházka ze smlouvy a svátků, žádosti
 * (dovolená, lékař část dne, sick day s limitem, storno), nová verze podmínek přegeneruje plán, DPP bez plánu,
 * uzávěrka měsíce.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, listRecords, runAction, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { addDays, DEFAULT_HOLIDAYS, holidaysInYear } from "@/lib/holidays";
import { planDay, shiftEnd, weekday } from "@/modules/hr/attendance";

const client = createPrisma();
const run = Date.now().toString(36);

/** První den příštího měsíce a pondělí v něm (týden bez svátku). */
function dates() {
  const now = new Date();
  const m = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  const hol = holidaysInYear(DEFAULT_HOLIDAYS.map((h) => ({ ...h, month: h.month ?? null, day: h.day ?? null, easterOffset: h.easterOffset ?? null, fromYear: h.fromYear ?? null, toYear: h.toYear ?? null })), "CZ", Number(m.slice(0, 4)));
  let mon = addDays(m, 7);
  while (weekday(mon) !== 1 || [0, 1, 2, 3, 4].some((i) => hol.has(addDays(mon, i)))) mon = addDays(mon, 1);
  return { m, mon, day: (i: number) => addDays(mon, i) };
}

describe("docházka a žádosti", () => {
  it("výpočet plánu dne", () => {
    const emp = { kind: "full", startDate: "2026-01-01" };
    const terms = [{ validFrom: "2026-01-01", weeklyHours: 40, workDays: "12345", dayStart: "08:00", breakMinutes: 30 }];
    expect(planDay(emp, terms, "2026-03-02", new Map())).toEqual({ kind: "work", hours: 8, start: "08:00", end: "16:30", assetId: null });
    expect(planDay(emp, terms, "2026-03-07", new Map())).toBeNull();
    expect(planDay(emp, terms, "2026-03-02", new Map([["2026-03-02", "Svátek"]]))).toMatchObject({ kind: "holiday", hours: 8 });
    expect(planDay({ ...emp, kind: "dpp" }, terms, "2026-03-02", new Map())).toBeNull();
    expect(shiftEnd("07:30", 7.5, 30)).toBe("15:30");
  });

  it("smlouva → plán, žádosti, změna podmínek, uzávěrka", async () => {
    const { m, mon, day } = dates();
    const { ctx: T } = await provisionTenant(client, { code: `t-hra-${run}`, name: "Hr", adminEmail: `hra-${run}@test.local`, adminPassword: "heslo-12345", modules: ["hr", "wf", "gab"], company: { code: "H", name: "H" } });
    const [p] = (await listRecords(T, "hr.parameters", {}, client)).rows;
    if (p) await saveRecord(T, "hr.parameters", String(p.id), { ...p, sickDays: 3 }, undefined, client);
    else await saveRecord(T, "hr.parameters", null, { code: "HR", sickDays: 3 }, undefined, client);
    const emp = await saveRecord(T, "hr.employee", null, { personalNum: "100", firstName: "Jana", lastName: "Testová" }, undefined, client);
    const e = await saveRecord(T, "hr.employment", null, { employeeId: emp.id, kind: "full", startDate: m, manager: T.userId }, undefined, client);
    expect(String(e.employmentNum)).toMatch(/^PPV/);
    const rows = async (from: string, to = from) =>
      (await listRecords(T, "hr.attendance", { filter: { employmentId: String(e.id) }, pageSize: 500 }, client)).rows
        .filter((r) => String(r.date).slice(0, 10) >= from && String(r.date).slice(0, 10) <= to)
        .map((r) => [String(r.date).slice(0, 10), r.kind, Number(r.hours)])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));

    // plán ze smlouvy: pracovní dny 8 h 8:00–16:30, víkend nic
    expect(await rows(day(0), day(6))).toEqual([0, 1, 2, 3, 4].map((i) => [day(i), "work", 8]));
    const mo = (await listRecords(T, "hr.attendance", { filter: { employmentId: String(e.id) }, pageSize: 500 }, client)).rows.find((r) => String(r.date).slice(0, 10) === day(0))!;
    expect([mo.start, mo.end, mo.source]).toEqual(["08:00", "16:30", "plan"]);
    let job = (await getRecord(T, "hr.employment", String(e.id), client))!;
    expect(Number(job.vacationEntitled)).toBeGreaterThan(0);

    // dovolená Po–Út → úkol nadřízenému, schválení přepíše plán
    const vac = await saveRecord(T, "hr.request", null, { employeeId: emp.id, kind: "vacation", dateFrom: day(0), dateTo: day(1), note: "Hory" }, undefined, client);
    expect([vac.employmentId, vac.approver, vac.status]).toEqual([e.id, T.userId, "submitted"]);
    const task = (await listRecords(T, "wf.workItem", { filter: { refId: String(vac.id) } }, client)).rows;
    expect(task.map((x) => [x.status, x.assignedTo])).toEqual([["open", T.userId]]);
    await runAction(T, "hr.request", String(vac.id), "approve", client);
    expect((await getRecord(T, "hr.request", String(vac.id), client))!.totalHours).toBe("16.00");
    expect(await rows(day(0), day(1))).toEqual([[day(0), "vacation", 8], [day(1), "vacation", 8]]);
    job = (await getRecord(T, "hr.employment", String(e.id), client))!;
    expect(Number(job.vacationUsed)).toBe(16);

    // překryv nejde; lékař část dne = 2 h lékař + 6 h práce
    await expect(saveRecord(T, "hr.request", null, { employeeId: emp.id, kind: "doctor", dateFrom: day(1), hours: 2 }, undefined, client)).rejects.toBeTruthy();
    const doc = await saveRecord(T, "hr.request", null, { employeeId: emp.id, kind: "doctor", dateFrom: day(2), hours: 2 }, undefined, client);
    await runAction(T, "hr.request", String(doc.id), "approve", client);
    expect(await rows(day(2))).toEqual([[day(2), "doctor", 2], [day(2), "work", 6]]);

    // kalendář: zdroj Docházka a nepřítomnosti (schválené žádosti)
    const { calendarItems, calendarSources } = await import("@/server/calendar");
    expect((await calendarSources(T)).map((c) => c.id)).toContain("attendance");
    const cal = (await calendarItems(T, new Date(`${day(0)}T00:00:00Z`), new Date(`${day(6)}T00:00:00Z`)))!.filter((c) => c.calendarId === "attendance");
    expect(cal.map((c) => [c.title, c.href])).toEqual([
      ["Jana Testová – Dovolená", `/hr/request/${vac.id}`],
      ["Jana Testová – Lékař", `/hr/request/${doc.id}`],
    ]);

    // sick day: limit 3 dny za rok
    const sd = await saveRecord(T, "hr.request", null, { employeeId: emp.id, kind: "sickDay", dateFrom: day(3) }, undefined, client);
    await runAction(T, "hr.request", String(sd.id), "approve", client);
    expect((await getRecord(T, "hr.employment", String(e.id), client))!.sickDaysUsed).toBe(1);
    await expect(saveRecord(T, "hr.request", null, { employeeId: emp.id, kind: "sickDay", dateFrom: day(7), dateTo: day(9) }, undefined, client)).rejects.toBeTruthy();

    // storno schválené dovolené před čerpáním → zpět plán
    await runAction(T, "hr.request", String(vac.id), "cancel", client);
    expect(await rows(day(0), day(1))).toEqual([[day(0), "work", 8], [day(1), "work", 8]]);
    expect(Number((await getRecord(T, "hr.employment", String(e.id), client))!.vacationUsed)).toBe(0);

    // nová verze podmínek od dalšího pondělí: 30 h Po–Čt → 7,5 h, pátek volno (žádosti zůstanou)
    await saveRecord(T, "hr.employmentTerms", null, { employmentId: e.id, validFrom: day(7), weeklyHours: 30, workDays: "4321", dayStart: "07:00", breakMinutes: 30 }, undefined, client);
    expect(await rows(day(7), day(11))).toEqual([0, 1, 2, 3].map((i) => [day(7 + i), "work", 7.5]));
    expect(await rows(day(2))).toEqual([[day(2), "doctor", 2], [day(2), "work", 6]]);

    // DPP: žádný plán
    const dpp = await saveRecord(T, "hr.employment", null, { employeeId: emp.id, kind: "dpp", startDate: m }, undefined, client);
    expect((await listRecords(T, "hr.attendance", { filter: { employmentId: String(dpp.id) } }, client)).total).toBe(0);

    // uzávěrka: nevyřízená žádost brání, po zamítnutí se měsíc uzavře a docházku už měnit nejde
    const pend = await saveRecord(T, "hr.request", null, { employeeId: emp.id, employmentId: e.id, kind: "homeOffice", dateFrom: day(8) }, undefined, client);
    const per = await saveRecord(T, "hr.attendancePeriod", null, { period: day(8).slice(0, 7) }, undefined, client);
    if (day(8).slice(0, 7) === day(2).slice(0, 7)) {
      await expect(runAction(T, "hr.attendancePeriod", String(per.id), "close", client)).rejects.toMatchObject({ label: "@HR:PendingInPeriod" });
    }
    await runAction(T, "hr.request", String(pend.id), "reject", client);
    await runAction(T, "hr.attendancePeriod", String(per.id), "close", client);
    expect((await getRecord(T, "hr.attendancePeriod", String(per.id), client))!.status).toBe("closed");
    await expect(saveRecord(T, "hr.attendance", null, { employmentId: e.id, date: day(8), kind: "overtime", hours: 1 }, undefined, client)).rejects.toMatchObject({ label: "@HR:PeriodClosed" });
  }, 240_000);
});
