/**
 * Výdaje akce (jako Settle Up): rozúčtování rovným dílem i podle dnů, výdaj za vybrané, pohledávky účastníkům.
 */
import { describe, expect, it } from "vitest";
import { attendeeDays, participants } from "@/modules/gab/expenses";

describe("výdaje akce – kdo se počítá", () => {
  it("skutečná účast má přednost před odpovědí, bez odpovědí všichni", () => {
    const a = [
      { id: "1", response: "yes", attended: "unknown" },
      { id: "2", response: "no", attended: "unknown" },
      { id: "3", response: "partial", attended: "unknown" },
    ];
    expect(participants(a).map((x) => x.id)).toEqual(["1", "3"]);
    expect(participants([...a.slice(0, 2), { id: "3", response: "partial", attended: "no" }, { id: "4", attended: "yes" }]).map((x) => x.id)).toEqual(["4"]);
    expect(participants([{ id: "1" }, { id: "2" }]).map((x) => x.id)).toEqual(["1", "2"]);
  });

  it("dny účasti: příjezd–odjezd, jinak celá akce", () => {
    const ev = { start: "2027-05-01T08:00:00Z", end: "2027-05-03T16:00:00Z" };
    expect(attendeeDays({}, ev)).toBe(3);
    expect(attendeeDays({ arriveDate: "2027-05-02" }, ev)).toBe(2);
    expect(attendeeDays({ arriveDate: "2027-05-02", leaveDate: "2027-05-02" }, ev)).toBe(1);
  });
});

describe("výdaje akce – databáze", () => {
  it("rozúčtování, výdaj za vybrané, podle dnů a pohledávky", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords, inTenant, runAction } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-exp-${run}`, name: "E", adminEmail: `exp-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "E", name: "Oddíl" } })).ctx;

    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-05-01T00:00:00Z", end: "2027-05-03T21:59:59Z" }, undefined, client);
    expect([ev.splitMode, ev.expensePortal]).toEqual(["equal", "none"]);
    const att: Record<string, string> = {};
    for (const [name, email] of [["Anna Malá", "anna@oddil.cz"], ["Bohouš Velký", "bohous@oddil.cz"], ["Cyril Střední", "cyril@oddil.cz"]])
      att[name[0]] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name, email, response: "yes" }, undefined, client)).id);
    // Anna zaplatila 300 za všechny, Bohouš 100 za sebe a Annu; Cyril nic
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, payerId: att.A, date: "2027-05-01", description: "Nákup", amount: "300" }, undefined, client);
    const b = await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, payerId: att.B, date: "2027-05-02", description: "Zmrzlina", amount: "100", forAll: false }, undefined, client);
    for (const id of [att.A, att.B]) await saveRecord(T, "gab.eventExpenseShare", null, { expenseId: b.id, attendeeId: id }, undefined, client);

    const r = await runAction(T, "gab.event", String(ev.id), "settle", client);
    expect(r?.message).toContain("400");
    const rows = async () =>
      Object.fromEntries((await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows.map((a) => [String(a.name)[0], [Number(a.expPaid), Number(a.expShare), Number(a.expBalance)]]));
    expect(await rows()).toEqual({ A: [300, 150, 150], B: [100, 150, -50], C: [0, 100, -100] });

    // podle dnů: Cyril jen poslední den (1 ze 3 dnů) → z nákupu 300 dostane 300 × 1/7
    await saveRecord(T, "gab.eventAttendee", att.C, { arriveDate: "2027-05-03" }, undefined, client);
    await saveRecord(T, "gab.event", String(ev.id), { splitMode: "days" }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    const d = await rows();
    expect(d.C).toEqual([0, 42.85, -42.85]);
    expect(Number(d.A[1]) + Number(d.B[1]) + Number(d.C[1])).toBeCloseTo(400, 2);

    // pohledávky: odběratelé z adresáře (Založit účastníkům…), koncept faktury na podíl, podruhé se nezakládá
    await runAction(T, "gab.event", String(ev.id), "attendeePartners", client);
    const c1 = await runAction(T, "gab.event", String(ev.id), "claims", client);
    expect(c1?.message).toContain("3");
    const invs = (await listRecords(T, "ar.invoice", { pageSize: 10 }, client)).rows;
    expect(invs).toHaveLength(3);
    const c2 = await runAction(T, "gab.event", String(ev.id), "claims", client);
    expect(c2?.message).toContain("0");
    const lines = await inTenant(T, (s) => s.sys().api().find("ar.invoiceLine", {}, { take: 10 }), client);
    expect(lines.map((l) => Number(l.unitPrice)).sort((x, y) => x - y)).toEqual([42.85, Number(d.B[1]), Number(d.A[1])].sort((x, y) => x - y));
  }, 120_000);
});
