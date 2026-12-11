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

    // podle dnů: Cyril jen poslední den (1 ze 3 dnů) → z nákupu 300 dostane 300 × 1/7 = 42,86 → 43 Kč
    await saveRecord(T, "gab.eventAttendee", att.C, { arriveDate: "2027-05-03" }, undefined, client);
    await saveRecord(T, "gab.event", String(ev.id), { splitMode: "days" }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    const d = await rows();
    // podíly na celé koruny (CZK), součet přesně 400
    expect(d.C).toEqual([0, 43, -43]);
    expect(d.A.concat(d.B).every((x) => Number.isInteger(x))).toBe(true);
    expect(Number(d.A[1]) + Number(d.B[1]) + Number(d.C[1])).toBe(400);

    // pohledávky: odběratelé z adresáře (Založit účastníkům…), koncept faktury na podíl, podruhé se nezakládá
    await runAction(T, "gab.event", String(ev.id), "attendeePartners", client);
    const c1 = await runAction(T, "gab.event", String(ev.id), "claims", client);
    expect(c1?.message).toContain("3");
    const invs = (await listRecords(T, "ar.invoice", { pageSize: 10 }, client)).rows;
    expect(invs).toHaveLength(3);
    const c2 = await runAction(T, "gab.event", String(ev.id), "claims", client);
    expect(c2?.message).toContain("0");
    const lines = await inTenant(T, (s) => s.sys().api().find("ar.invoiceLine", {}, { take: 10 }), client);
    expect(lines.map((l) => Number(l.unitPrice)).sort((x, y) => x - y)).toEqual([43, Number(d.B[1]), Number(d.A[1])].sort((x, y) => x - y));

    // zápočet jako Settle Up: bez zaúčtovaných dokladů není co započíst
    expect((await runAction(T, "gab.event", String(ev.id), "offset", client))?.message).toContain("Není co");
    // pohledávky zaúčtovat (řádek bez účtu → výnosový účet), výdaje = zaúčtované přijaté faktury z dokladů akce
    const one = async (obj: string, f: Record<string, unknown>) => (await inTenant(T, (s) => s.sys().api().find(obj, f, { take: 1 }), client))[0];
    const p0 = (await one("tax.taxCode", { code: "P0" }))?.id ?? null;
    for (const l of lines) await saveRecord(T, "ar.invoiceLine", String(l.id), { revenueAccountId: (await one("gl.account", { accountNum: "602000" }))?.id ?? (await one("gl.account", {}))!.id, taxCodeId: p0 }, undefined, client);
    for (const inv of invs) await runAction(T, "ar.invoice", String(inv.id), "post", client);
    // partneři účastníka přes jeho subjekt
    const subjOf = async (name: string) => (await inTenant(T, (s) => s.sys().api().find("gab.eventAttendee", { eventId: ev.id, name }, { take: 1 }), client))[0].subjectId;
    const vendorOf = async (name: string) => (await one("ap.vendor", { subjectId: await subjOf(name) }))!;
    const today = new Date().toISOString().slice(0, 10);
    const expense = async (who: string, amount: string) => {
      const v = await vendorOf(who);
      const inv = await saveRecord(T, "ap.invoice", null, { vendorId: v.id, externalNum: `E-${who[0]}-${amount}`, invoiceDate: today, taxDate: today, dueDate: today }, undefined, client);
      await saveRecord(T, "ap.invoiceLine", null, { invoiceId: inv.id, description: "Výdaj", qty: "1", unitPrice: amount, expenseAccountId: (await one("gl.account", { accountNum: "518000" }))!.id, taxCodeId: p0 }, undefined, client);
      await runAction(T, "ap.invoice", String(inv.id), "post", client);
      await inTenant(T, (s) => s.sys().api().create("int.document", { fileName: "x.pdf", eventId: ev.id, resultObject: "ap.invoice", resultId: inv.id, status: "listed" }), client);
      return v;
    };
    // schválení přijatých faktur (výchozí workflow) mimo test
    for (const w of (await listRecords(T, "wf.definition", { pageSize: 20 }, client)).rows) await saveRecord(T, "wf.definition", String(w.id), { active: false }, undefined, client);
    const vA = await expense("Anna Malá", "300");
    const vB = await expense("Bohouš Velký", "100");
    const o = await runAction(T, "gab.event", String(ev.id), "offset", client);
    expect(o?.message).toContain("2");
    const evNow = await inTenant(T, (s) => s.sys().api().get("gab.event", String(ev.id)), client);
    // nezaúčtovaný zápočet se nezakládá znovu
    await expect(runAction(T, "gab.event", String(ev.id), "offset", client)).rejects.toMatchObject({ label: "@GAB:OffsetPending" });
    // navržený zápočet jde smazat a navrhnout znovu
    const { deleteRecord } = await import("@/server/data");
    await deleteRecord(T, "gl.journal", String(evNow!.offsetJournalId), client);
    await runAction(T, "gab.event", String(ev.id), "offset", client);
    const evNew = await inTenant(T, (s) => s.sys().api().get("gab.event", String(ev.id)), client);
    expect(evNew!.offsetJournalId).not.toBe(evNow!.offsetJournalId);
    await runAction(T, "gl.journal", String(evNew!.offsetJournalId), "post", client);
    // saldo: zbyde jen rozdíl — Anna dostane zpět (závazek), Bohouš doplatí, Cyril celý podíl (pohledávky)
    const open = async (obj: string, f: Record<string, unknown>) =>
      (await inTenant(T, (s) => s.sys().api().find(obj, { ...f, kind: "invoice" }, { take: 50 }), client)).reduce((sum, x) => sum + Math.abs(Number(x.amountCur ?? x.amount)) - Math.abs(Number(x.paidAmount ?? 0)), 0);
    const cust = async (name: string) => (await one("ar.customer", { subjectId: await subjOf(name) }))!.id;
    expect(await open("ap.trans", { vendorId: vA.id })).toBeCloseTo(300 - Math.round(Number(d.A[1])), 2); // faktura v Kč zaokrouhlená na celé koruny
    expect(await open("ar.trans", { customerId: await cust("Anna Malá") })).toBeCloseTo(0, 2);
    expect(await open("ap.trans", { vendorId: vB.id })).toBeCloseTo(0, 2);
    expect(await open("ar.trans", { customerId: await cust("Bohouš Velký") })).toBeCloseTo(Math.round(Number(d.B[1])) - 100, 2);
    expect(await open("ar.trans", { customerId: await cust("Cyril Střední") })).toBeCloseTo(43, 2);
    // po zaúčtování další zápočet: už není co
    expect((await runAction(T, "gab.event", String(ev.id), "offset", client))?.message).toContain("Není co");
  }, 180_000);
});
