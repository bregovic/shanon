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

describe("výdaje akce – částka z faktury a uzavření po vyúčtování", () => {
  it("rozděluje se částka zpracované faktury; po pohledávkách výdaje ze stránky pozvánky nejdou", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, inTenant, runAction, getRecord } = await import("@/server/data");
    const { rsvpExpense, rsvpInfo } = await import("@/server/event-rsvp");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-exs-${run}`, name: "E", adminEmail: `exs-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "E", name: "Oddíl" } })).ctx;
    const start = new Date(Date.now() - 3 * 86400_000);
    const ev = await saveRecord(T, "gab.event", null, { title: "Víkend", allDay: true, start: start.toISOString(), end: new Date(start.getTime() + 86400_000).toISOString(), expensePortal: "company" }, undefined, client);
    const a = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: "Anna Malá", email: "anna@oddil.cz", response: "yes" }, undefined, client);
    await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: "Bohouš Velký", email: "bohous@oddil.cz", response: "yes" }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "attendeePartners", client);
    const one = async (obj: string, f: Record<string, unknown>) => (await inTenant(T, (s) => s.sys().api().find(obj, f, { take: 1 }), client))[0];
    const subj = (await getRecord(T, "gab.eventAttendee", String(a.id), client))!.subjectId;
    const vendor = (await one("ap.vendor", { subjectId: subj }))!;
    // Anna napsala 300, zpracovaná účtenka (přijatá faktura) má 312 → dělí se 312
    const inv = await saveRecord(T, "ap.invoice", null, { vendorId: vendor.id, externalNum: "U-1" }, undefined, client);
    await saveRecord(T, "ap.invoiceLine", null, { invoiceId: inv.id, description: "Nákup", qty: "1", unitPrice: "312", taxCodeId: (await one("tax.taxCode", { code: "P0" }))?.id ?? null }, undefined, client);
    const doc = await inTenant(T, (s) => s.sys().api().create("int.document", { fileName: "u.pdf", eventId: ev.id, resultObject: "ap.invoice", resultId: inv.id, status: "listed" }), client);
    const x = await inTenant(T, (s) => s.sys().api().create("gab.eventExpense", { eventId: ev.id, payerId: a.id, date: start.toISOString().slice(0, 10), description: "Nákup", amount: "300", documentId: doc.id }), client);
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    expect(Number((await getRecord(T, "gab.eventExpense", String(x.id), client))!.amount)).toBe(312);
    expect(Number((await getRecord(T, "gab.eventAttendee", String(a.id), client))!.expPaid)).toBe(312);

    // akce skončila před 2 dny: výdaj ze stránky pozvánky jde (účtenky chodí později)
    const token = String((await getRecord(T, "gab.eventAttendee", String(a.id), client))!.token);
    expect(await rsvpExpense(T.tenantId, token, { description: "Benzín", amount: "50", forAll: true, attendeeIds: [] }, [], client)).toBeNull();
    // po vystavení pohledávek už ne (podíly by nesouhlasily s fakturami)
    await runAction(T, "gab.event", String(ev.id), "claims", client);
    expect(await rsvpExpense(T.tenantId, token, { description: "Pozdě", amount: "50", forAll: true, attendeeIds: [] }, [], client)).toMatch(/vyúčtovaná/);
    const info = (await rsvpInfo(T.tenantId, token, client))!;
    expect(info.expenses!.closedReason).toMatch(/vyúčtovaná/);
    expect(info.expenses!.mine.every((m) => !m.removable)).toBe(true);
  }, 120_000);
});

describe("výdaje akce – jízda autem (cestovní náhrada)", () => {
  it("výpočet: km × sazba + km × spotřeba / 100 × cena paliva", async () => {
    const { travelCents } = await import("@/modules/gab/travel");
    // 123 km × 5,90 = 725,70; 123 × 6,5 / 100 = 7,995 l × 36,40 = 291,02 → 1016,72
    expect(travelCents("123", "5.90", "6.5", "36.40")).toBe(BigInt(101672));
    expect(travelCents("100", "5.90", null, null)).toBe(BigInt(59000));
  });

  it("jízda řidiče: částka ze sazeb akce, faktura k proplacení, dělí se mezi všechny", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords, inTenant, runAction, deleteRecord } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-car-${run}`, name: "C", adminEmail: `car-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "C", name: "Oddíl" } })).ctx;
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-05-01T00:00:00Z", end: "2027-05-03T21:59:59Z" }, undefined, client);
    // výpočet jízdného nové akce z Parametrů adresáře (výchozí Podle zákona)
    expect(ev.travelMode).toBe("law");
    const par = (await listRecords(T, "gab.parameters", { pageSize: 5 }, client)).rows;
    expect(par.length).toBe(1);
    await saveRecord(T, "gab.parameters", String(par[0].id), { travelMode: "friends", wearRate: "1.20", fuelPrice: "42" }, undefined, client);
    const ev2 = await saveRecord(T, "gab.event", null, { title: "Chata", allDay: true, start: "2027-06-01T00:00:00Z", end: "2027-06-02T21:59:59Z" }, undefined, client);
    expect([ev2.travelMode, Number(ev2.wearRate), Number(ev2.fuelPrice)]).toEqual(["friends", 1.2, 42]);
    const att: Record<string, string> = {};
    for (const [name, email] of [["Anna Malá", "anna@oddil.cz"], ["Bohouš Velký", "bohous@oddil.cz"]])
      att[name[0]] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name, email, response: "yes" }, undefined, client)).id);
    const ride = { eventId: ev.id, kind: "car", payerId: att.A, date: "2027-05-01", description: "Praha – Bechyně", km: "100", consumption: "6" };
    // bez sazby na akci nejde
    await expect(saveRecord(T, "gab.eventExpense", null, ride, undefined, client)).rejects.toThrow();
    await saveRecord(T, "gab.event", String(ev.id), { carRate: "5.90", fuelPrice: "36.40" }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "attendeePartners", client);
    const x = await saveRecord(T, "gab.eventExpense", null, ride, undefined, client);
    // 100 × 5,90 + 6 l × 36,40 = 590 + 218,40
    expect(Number(x.amount)).toBe(808.4);
    expect(x.apInvoiceId).toBeTruthy();
    const inv = await inTenant(T, (s) => s.sys().api().get("ap.invoice", String(x.apInvoiceId)), client);
    expect([inv?.status, Number(inv?.amountGross), inv?.paymentState]).toEqual(["draft", 808.4, "employee"]);
    // změna km přepočte částku i řádek konceptu
    const y = await saveRecord(T, "gab.eventExpense", String(x.id), { km: "50" }, undefined, client);
    expect(Number(y.amount)).toBe(404.2);
    expect(Number((await inTenant(T, (s) => s.sys().api().get("ap.invoice", String(x.apInvoiceId)), client))?.amountGross)).toBe(404.2);
    // mezi přáteli: skutečné palivo + opotřebení 1,50 Kč/km; změna na akci přepočte nezaúčtovanou jízdu
    // 50 × 1,50 + 3 l × 40 = 75 + 120
    await saveRecord(T, "gab.event", String(ev.id), { travelMode: "friends", wearRate: "1.50", fuelPrice: "40" }, undefined, client);
    expect(Number((await inTenant(T, (s) => s.sys().api().get("gab.eventExpense", String(x.id)), client))?.amount)).toBe(195);
    expect(Number((await inTenant(T, (s) => s.sys().api().get("ap.invoice", String(x.apInvoiceId)), client))?.amountGross)).toBe(195);
    await saveRecord(T, "gab.event", String(ev.id), { travelMode: "law", fuelPrice: "36.40" }, undefined, client);
    expect(Number((await inTenant(T, (s) => s.sys().api().get("gab.eventExpense", String(x.id)), client))?.amount)).toBe(404.2);
    // rozúčtování: dělí se mezi oba
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    const rows = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows;
    expect(rows.reduce((s, a) => s + Number(a.expShare), 0)).toBeCloseTo(404.2, 2);
    expect(rows.every((a) => Math.abs(Number(a.expShare) - 202.1) < 0.2)).toBe(true);
    // smazání jízdy smaže i koncept faktury
    await deleteRecord(T, "gab.eventExpense", String(x.id), client);
    expect(await inTenant(T, (s) => s.sys().api().get("ap.invoice", String(x.apInvoiceId)), client)).toBeNull();
  });
});

describe("výdaje akce – dělení u výdaje a účast", () => {
  it("hromadně Byl doplní příjezd a odjezd; nákup na den dělí přítomní, jízdenka rovným dílem", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords, runAction } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-spl-${run}`, name: "S", adminEmail: `spl-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "S", name: "Oddíl" } })).ctx;
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-04-30T22:00:00Z", end: "2027-05-03T21:59:59Z" }, undefined, client);
    const att: Record<string, string> = {};
    for (const [name, email] of [["Anna", "a@o.cz"], ["Bohouš", "b@o.cz"], ["Cyril", "c@o.cz"]])
      att[name[0]] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name, email }, undefined, client)).id);
    for (const id of Object.values(att)) await runAction(T, "gab.eventAttendee", id, "markAttended", client);
    const list = async () => Object.fromEntries((await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows.map((a) => [String(a.name)[0], a]));
    const a1 = await list();
    // pražské datum začátku a konce akce
    expect([a1.A.attended, String(a1.A.arriveDate).slice(0, 10), String(a1.A.leaveDate).slice(0, 10)]).toEqual(["yes", "2027-05-01", "2027-05-03"]);
    // Cyril přijel až poslední den
    await saveRecord(T, "gab.eventAttendee", att.C, { arriveDate: "2027-05-03" }, undefined, client);
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, payerId: att.A, date: "2027-05-01", description: "Nákup na sobotu", amount: "300", splitMode: "date" }, undefined, client);
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, payerId: att.B, date: "2027-05-01", description: "Vlak", amount: "600", splitMode: "equal" }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    const a2 = await list();
    // nákup 300 jen Anna a Bohouš (150 + 150), vlak 600 třem (200)
    expect([Number(a2.A.expShare), Number(a2.B.expShare), Number(a2.C.expShare)]).toEqual([350, 350, 200]);
  });
});

describe("výdaje akce – Za koho zaškrtávacím seznamem", () => {
  it("nabídka jen účastníci akce, uložení založí a smaže řádky a zruší Za všechny", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, getRecord } = await import("@/server/data");
    const { pickOptions, pickSave } = await import("@/server/line-pick");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-pick-${run}`, name: "P", adminEmail: `pick-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "P", name: "Oddíl" } })).ctx;
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-05-01T00:00:00Z", end: "2027-05-02T21:59:59Z" }, undefined, client);
    const other = await saveRecord(T, "gab.event", null, { title: "Jiná", allDay: true, start: "2027-06-01T00:00:00Z", end: "2027-06-01T21:59:59Z" }, undefined, client);
    const ids: string[] = [];
    for (const n of ["Anna", "Bohouš", "Cyril"]) ids.push(String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n }, undefined, client)).id));
    await saveRecord(T, "gab.eventAttendee", null, { eventId: other.id, name: "Anna" }, undefined, client);
    const x = await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-01", description: "Pizza", amount: "300" }, undefined, client);
    const o1 = await pickOptions(T, "gab.eventExpense", String(x.id), "gab.eventExpenseShare");
    expect(o1.map((o) => o.title)).toEqual(["Anna", "Bohouš", "Cyril"]);
    expect(await pickSave(T, "gab.eventExpense", String(x.id), "gab.eventExpenseShare", [ids[0], ids[1]])).toEqual({ added: 2, removed: 0 });
    expect((await getRecord(T, "gab.eventExpense", String(x.id), client))?.forAll).toBe(false);
    expect(await pickSave(T, "gab.eventExpense", String(x.id), "gab.eventExpenseShare", [ids[1], ids[2]])).toEqual({ added: 1, removed: 1 });
    const o2 = await pickOptions(T, "gab.eventExpense", String(x.id), "gab.eventExpenseShare");
    expect(o2.filter((o) => o.checked).map((o) => o.title)).toEqual(["Bohouš", "Cyril"]);
    // Neúčast: v nabídce jen dokud je u výdaje vybraný (jde odškrtnout), pak už ne
    for (const [i, attended] of [[0, "yes"], [1, "yes"], [2, "no"]] as const) await saveRecord(T, "gab.eventAttendee", ids[i], { attended }, undefined, client);
    expect((await pickOptions(T, "gab.eventExpense", String(x.id), "gab.eventExpenseShare")).map((o) => o.title)).toEqual(["Anna", "Bohouš", "Cyril"]);
    await pickSave(T, "gab.eventExpense", String(x.id), "gab.eventExpenseShare", [ids[1]]);
    expect((await pickOptions(T, "gab.eventExpense", String(x.id), "gab.eventExpenseShare")).map((o) => o.title)).toEqual(["Anna", "Bohouš"]);
  });
});

describe("výdaje akce – koeficient nákladů", () => {
  it("jídlo podle koeficientů (student 0,75), jízdenky Všichni stejně", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-cw-${run}`, name: "K", adminEmail: `cw-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "K", name: "Oddíl" } })).ctx;
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-05-01T00:00:00Z", end: "2027-05-02T21:59:59Z" }, undefined, client);
    const id: Record<string, string> = {};
    for (const [n, w] of [["Anna", "1"], ["Bohouš", "1"], ["Martin", "0.75"]]) id[n] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, response: "yes", costWeight: w }, undefined, client)).id);
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-01", description: "Jídlo", amount: "275", payerId: id.Anna }, undefined, client);
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-01", description: "Vlak", amount: "300", payerId: id.Anna, equalShare: true }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    const rows = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows;
    const share = Object.fromEntries(rows.map((r) => [String(r.name), Number(r.expShare)]));
    // jídlo 275 : 1 + 1 + 0,75 → 100 / 100 / 75; vlak 300 → 100 každý
    expect(share).toEqual({ Anna: 200, Bohouš: 200, Martin: 175 });
    // změna koeficientu rozúčtuje sama (bez Rozúčtovat): jídlo 275 / 3 → 92 + 92 + 91, vlak 100 každý
    await saveRecord(T, "gab.eventAttendee", id.Martin, { costWeight: "1" }, undefined, client);
    const again = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows;
    expect(again.reduce((s, r) => s + Number(r.expShare), 0)).toBe(575);
    expect(Number(again.find((r) => r.name === "Martin")?.expShare)).toBeGreaterThan(190);
    // nový výdaj taky
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-02", description: "Pití", amount: "30", payerId: id.Bohouš }, undefined, client);
    const third = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows;
    expect(third.reduce((s, r) => s + Number(r.expShare), 0)).toBe(605);
    expect(Number(third.find((r) => r.name === "Bohouš")?.expPaid)).toBe(30);
  });
});

describe("výdaje akce – vyúčtování deníkem", () => {
  it("čistý rozdíl po účastnících proti 395 s VS, jízda bez faktury, QR na doplatek, po vyúčtování podíly drží", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, inTenant } = await import("@/server/data");
    const { settlementReport } = await import("@/modules/gab/settle-journal");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-sj-${run}`, name: "S", adminEmail: `sj-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int", "bank"], company: { code: "S", name: "Oddíl" } })).ctx;
    const par = (await listRecords(T, "gab.parameters", { pageSize: 5 }, client)).rows[0];
    await saveRecord(T, "gab.parameters", String(par.id), { settleType: "journal" }, undefined, client);
    const acc221 = (await listRecords(T, "gl.account", { filter: { accountNum: "221000" }, pageSize: 1 }, client)).rows[0];
    await saveRecord(T, "bank.account", null, { code: "UCET", name: "Účet oddílu", accountNum: "19-2000145399/0800", isDefault: true, glAccountId: acc221.id }, undefined, client);
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-05-01T00:00:00Z", end: "2027-05-02T21:59:59Z", carRate: "5", fuelPrice: "40" }, undefined, client);
    expect(ev.settleType).toBe("journal");
    const id: Record<string, string> = {};
    for (const [n, w] of [["Anna", "1"], ["Bohouš", "1"], ["Martin", "0.75"]]) id[n] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, email: `${n.normalize("NFD").replace(/[^a-zA-Z]/g, "").toLowerCase()}-${run}@test.local`, response: "yes", costWeight: w }, undefined, client)).id);
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-01", description: "Jídlo", amount: "275", payerId: id.Anna }, undefined, client);
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-01", description: "Vlak", amount: "300", payerId: id.Anna, equalShare: true }, undefined, client);
    // jízda u Deníku: bez faktury řidiči; 10 km × 5 = 50, rovnou rozpočítáno
    const ride = await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, kind: "car", date: "2027-05-01", description: "Nádraží", km: "10", payerId: id.Bohouš }, undefined, client);
    expect([Number(ride.amount), ride.apInvoiceId ?? null]).toEqual([50, null]);
    const r = await runAction(T, "gab.event", String(ev.id), "settleJournal", client);
    const { getRecord } = await import("@/server/data");
    const evAfter = (await getRecord(T, "gab.event", String(ev.id), client))!;
    expect(evAfter.settledAt).toBeTruthy();
    const lines = (await listRecords(T, "gl.journalLine", { filter: { journalId: String(evAfter.settleJournalId) }, pageSize: 20 }, client)).rows;
    // jídlo 275 → 100/100/75, vlak 100 každý, jízda 50 : 1/1/0,75 → 18/18/14 (zaokrouhlení na koruny)
    const att = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows;
    const bal = Object.fromEntries(att.map((a) => [String(a.name), Number(a.expBalance)]));
    expect(bal.Anna + bal.Bohouš + bal.Martin).toBe(0);
    expect(bal.Anna).toBeGreaterThan(0);
    expect(lines.length).toBe(3);
    expect(lines.every((l) => /^9\d{9}$/.test(String(l.vs)) && !!l.offsetAccountId)).toBe(true);
    expect(lines.find((l) => l.accountType === "vendor")?.credit).toBeTruthy();
    expect(lines.filter((l) => l.accountType === "customer").length).toBe(2);
    expect(r).toBeTruthy();
    // po vyúčtování: změna se sama nepřepočítá
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-02", description: "Pití", amount: "30", payerId: id.Bohouš }, undefined, client);
    const same = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows;
    expect(Number(same.find((a) => a.name === "Martin")?.expBalance)).toBe(bal.Martin);
    // vyúčtování Martina: doplatek s QR (účet, částka, VS)
    const m = same.find((a) => a.name === "Martin")!;
    const rep = await inTenant(T, (s) => settlementReport(s.sys().api(), evAfter, m, "CZK"), client);
    expect(rep.qr).toContain(`AM:${(-bal.Martin).toFixed(2)}`);
    expect(rep.qr).toContain(`X-VS:${m.settleVs}`);
    // znovu Vyúčtovat (deník nezaúčtovaný): sestaví se znovu i s novým výdajem
    await runAction(T, "gab.event", String(ev.id), "settleJournal", client);
    const lines2 = (await listRecords(T, "gl.journalLine", { filter: { journalId: String(evAfter.settleJournalId) }, pageSize: 20 }, client)).rows;
    expect(lines2.length).toBe(3);
    // zaúčtovat: položky salda s VS
    await runAction(T, "gl.journal", String(evAfter.settleJournalId), "post", client);
    const tr = (await listRecords(T, "ar.trans", { pageSize: 10 }, client)).rows;
    expect(tr.some((x) => x.vs === m.settleVs)).toBe(true);
    await expect(runAction(T, "gab.event", String(ev.id), "settleJournal", client)).rejects.toThrow();
    // Poslat vyúčtování: každému zvlášť – doplatek s QR a VS, vrácení, výdaje akce, odkaz na stránku pozvánky
    const { sendEventSettlement } = await import("@/server/event-settlement");
    await saveRecord(T, "int.connection", null, { code: "TEST-MAIL", name: "Test", kind: "mail", driver: "mailTest", fromEmail: "oddil@test.local", active: true }, undefined, client);
    await sendEventSettlement(T, String(ev.id), client);
    const kids = (await listRecords(T, "int.mail", { filter: { sourceId: String(ev.id) }, pageSize: 50 }, client)).rows.filter((x) => x.parentId);
    const mm = String(kids.find((x) => String(x.mailTo).startsWith("martin"))?.body);
    expect(mm).toContain("Doplatíte");
    expect(mm).toContain(String(m.settleVs));
    // QR je obrázek vložený v těle zprávy (`cid:`) a jeho data jsou uložená u zprávy — zpráva tak platí i po přepočtu
    const cid = /!\[QR\]\(cid:(qr[0-9a-f]+)\)/.exec(mm)?.[1];
    expect(cid).toBeTruthy();
    const mailM = kids.find((x) => String(x.mailTo).startsWith("martin"))!;
    const inline = (mailM.ext as { inline?: { cid: string; mime: string; data: string }[] })?.inline ?? [];
    expect(inline.map((i) => i.cid)).toContain(cid);
    expect(inline[0].mime).toBe("image/png");
    expect(Buffer.from(inline[0].data, "base64").subarray(1, 4).toString()).toBe("PNG");
    expect(mm).toContain("Vlak");
    expect(String(kids.find((x) => String(x.mailTo).startsWith("anna"))?.body)).toContain("Dostanete zpět");
    const { rsvpImage, rsvpInfo } = await import("@/server/event-rsvp");
    expect((await rsvpImage(T.tenantId, String(m.token), "qr", client))?.mime).toBe("image/png");
    const anna = same.find((a) => a.name === "Anna")!;
    expect(await rsvpImage(T.tenantId, String(anna.token), "qr", client)).toBeNull();
    const mNow = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows.find((a) => a.name === "Martin")!;
    expect((await rsvpInfo(T.tenantId, String(m.token), client))?.expenses?.settlement?.balance).toBe(Number(mNow.expBalance).toFixed(2));
    expect((await getRecord(T, "gab.event", String(ev.id), client))?.settlementSentAt).toBeTruthy();
  });
});

describe("výdaje akce – plátce a faktura za jízdu", () => {
  it("plátce z jiné akce se přemapuje na tutéž osobu této akce, faktura řidiči má číslo dokladu", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-pe-${run}`, name: "P", adminEmail: `pe-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap"], company: { code: "P", name: "Oddíl" } })).ctx;
    const subj = await saveRecord(T, "gab.subject", null, { name: "Tomáš Řidič", subjectType: "person" }, undefined, client);
    await saveRecord(T, "ap.vendor", null, { subjectId: subj.id }, undefined, client);
    const ev1 = await saveRecord(T, "gab.event", null, { title: "Stará", allDay: true, start: "2027-04-01T00:00:00Z", carRate: "5" }, undefined, client);
    const ev2 = await saveRecord(T, "gab.event", null, { title: "Nová", allDay: true, start: "2027-05-01T00:00:00Z", carRate: "5" }, undefined, client);
    const old = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev1.id, subjectId: subj.id, name: "Tomáš Řidič", response: "yes" }, undefined, client);
    const now = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev2.id, subjectId: subj.id, name: "Tomáš Řidič", response: "yes" }, undefined, client);
    const x = await saveRecord(T, "gab.eventExpense", null, { eventId: ev2.id, date: "2027-05-01", description: "Nákup", amount: "100", payerId: old.id }, undefined, client);
    expect(x.payerId).toBe(now.id);
    const ride = await saveRecord(T, "gab.eventExpense", null, { eventId: ev2.id, kind: "car", date: "2027-05-01", description: "Tam", km: "10", payerId: now.id }, undefined, client);
    const inv = (await listRecords(T, "ap.invoice", { filter: { id: String(ride.apInvoiceId) }, pageSize: 1 }, client)).rows[0];
    expect(String(inv.externalNum)).toMatch(/^JZD270501\d{4}$/);
  });
});

describe("výdaje akce – dimenze ve vyúčtování deníkem", () => {
  it("přesun dimenze na jinou pozici přestěhuje hodnoty, deník vyúčtování nese partnera i akci", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, getRecord } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-dj-${run}`, name: "D", adminEmail: `dj-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap"], company: { code: "D", name: "Oddíl" } })).ctx;
    const rows = async (o: string, filter: Record<string, string> = {}) => (await listRecords(T, o, { filter, pageSize: 200 }, client)).rows;
    // výchozí nastavení zabírá pozice 1–3: Partner na 5 → 4, Akce na 6
    expect((await rows("gl.dimension")).some((d) => Number(d.position) >= 4)).toBe(false);
    for (const d of await rows("gl.dimension", { source: "subject" })) await saveRecord(T, "gl.dimension", String(d.id), { active: false }, d.version as number, client);
    const par = await saveRecord(T, "gl.dimension", null, { code: "PRT", name: "Partner", position: 5, source: "subject", active: true }, undefined, client);
    const akce = await saveRecord(T, "gl.dimension", null, { code: "AKC", name: "Akce", position: 6, source: "custom", active: true }, undefined, client);
    await saveRecord(T, "gl.dimensionValue", null, { dimensionId: akce.id, code: "PABA", name: "PaintBall" }, undefined, client);
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-05-01T00:00:00Z", settleType: "journal", dim6: "PABA" }, undefined, client);
    const id: Record<string, string> = {};
    for (const n of ["Anna", "Bohus"]) {
      const s = await saveRecord(T, "gab.subject", null, { name: n, subjectType: "person" }, undefined, client);
      id[n] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, subjectId: s.id, name: n, response: "yes" }, undefined, client)).id);
    }
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-01", description: "Jídlo", amount: "200", payerId: id.Anna }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settleJournal", client);
    const custs = await rows("ar.customer");
    expect(custs.every((c) => c.dim5 && !c.dim4)).toBe(true);
    // Partner z pozice 5 na 4: karty i řádky deníku se přestěhují
    const p = (await getRecord(T, "gl.dimension", String(par.id), client))!;
    await saveRecord(T, "gl.dimension", String(par.id), { position: 4 }, p.version as number, client);
    expect((await rows("ar.customer")).every((c) => c.dim4 && !c.dim5)).toBe(true);
    const e2 = (await getRecord(T, "gab.event", String(ev.id), client))!;
    const lines = await rows("gl.journalLine", { journalId: String(e2.settleJournalId) });
    expect(lines.length).toBe(2);
    expect(lines.every((l) => l.dim4 && !l.dim5 && l.dim6 === "PABA" && l.offsetDim6 === "PABA")).toBe(true);
    expect((await getRecord(T, "gl.journal", String(e2.settleJournalId), client))?.dim6).toBe("PABA");
    // druhá dimenze na obsazenou pozici neprojde
    const a = (await getRecord(T, "gl.dimension", String(akce.id), client))!;
    await expect(saveRecord(T, "gl.dimension", String(akce.id), { position: 4 }, a.version as number, client)).rejects.toThrow();
  });
});

describe("mazání záznamů s vazbami", () => {
  it("konečný záznam jde smazat (nepovinné odkazy se vynulují), kmenová data drží povinný i dokladový odkaz", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, deleteRecord, getRecord, listRecords } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-del-${run}`, name: "M", adminEmail: `del-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "M", name: "Oddíl" } })).ctx;
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-05-01T00:00:00Z", settleType: "journal" }, undefined, client);
    const id: Record<string, string> = {};
    for (const n of ["Anna", "Bohus"]) {
      const s = await saveRecord(T, "gab.subject", null, { name: n, subjectType: "person" }, undefined, client);
      id[n] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, subjectId: s.id, name: n, response: "yes" }, undefined, client)).id);
    }
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-01", description: "Jídlo", amount: "200", payerId: id.Anna }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settleJournal", client);
    const jId = String((await getRecord(T, "gab.event", String(ev.id), client))!.settleJournalId);
    // deník vyúčtování (koncept) jde smazat, akce ztratí odkaz
    await deleteRecord(T, "gl.journal", jId, client);
    expect((await getRecord(T, "gab.event", String(ev.id), client))?.settleJournalId ?? null).toBeNull();
    // smazání deníku akci zase otevře; Zrušit vyúčtování smaže nezaúčtovaný deník, zaúčtovaný ne
    expect((await getRecord(T, "gab.event", String(ev.id), client))?.settledAt ?? null).toBeNull();
    await runAction(T, "gab.event", String(ev.id), "settleJournal", client);
    const j2 = String((await getRecord(T, "gab.event", String(ev.id), client))!.settleJournalId);
    await runAction(T, "gab.event", String(ev.id), "reopenSettlement", client);
    const open = await getRecord(T, "gab.event", String(ev.id), client);
    expect([open?.settledAt ?? null, open?.settleJournalId ?? null]).toEqual([null, null]);
    expect(await getRecord(T, "gl.journal", j2, client)).toBeNull();
    await expect(runAction(T, "gab.event", String(ev.id), "reopenSettlement", client)).rejects.toMatchObject({ label: "@GAB:ReopenNotSettled" });
    await runAction(T, "gab.event", String(ev.id), "settleJournal", client);
    const j3 = String((await getRecord(T, "gab.event", String(ev.id), client))!.settleJournalId);
    await runAction(T, "gl.journal", j3, "post", client);
    await expect(runAction(T, "gab.event", String(ev.id), "reopenSettlement", client)).rejects.toMatchObject({ label: "@GAB:ReopenPosted" });
    // akce s dokladem, který na ni odkazuje: smaže se, doklad zůstane bez akce
    const doc = await saveRecord(T, "int.document", null, { fileName: "uctenka.pdf", eventId: ev.id }, undefined, client);
    await deleteRecord(T, "gab.event", String(ev.id), client);
    expect((await getRecord(T, "int.document", String(doc.id), client))?.eventId ?? null).toBeNull();
    // odběratel s fakturou (povinný odkaz): nejde, hláška jmenuje fakturu
    const [cust] = (await listRecords(T, "ar.customer", { pageSize: 1 }, client)).rows;
    await saveRecord(T, "ar.invoice", null, { customerId: cust.id, invoiceDate: "2027-05-02" }, undefined, client);
    await expect(deleteRecord(T, "ar.customer", String(cust.id), client)).rejects.toMatchObject({ label: "@SYS:InUseBy" });
  });
});

describe("výdaje akce – položky účtenky", () => {
  it("načíst položky z vytěžené účtenky, osobní a zálohy jen za plátce, vybraní zvlášť, smazání rozdělení vrátí", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, getRecord, deleteRecord } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-it-${run}`, name: "I", adminEmail: `it-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "int"], company: { code: "I", name: "Oddíl" } })).ctx;
    const rows = async (o: string, filter: Record<string, string>) => (await listRecords(T, o, { filter, pageSize: 200 }, client)).rows;
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2027-05-01T00:00:00Z", settleType: "journal" }, undefined, client);
    const id: Record<string, string> = {};
    for (const n of ["Anna", "Bohus", "Cyril"]) id[n] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, response: "yes" }, undefined, client)).id);
    // vytěžená účtenka: jídlo 2× (100 + 21 %, 50 + 12 %), osobní kosmetika 80 + 21 %, přepravka a lahve (záloha, 0 %)
    const doc = await saveRecord(T, "int.document", null, { fileName: "uctenka.pdf", eventId: ev.id }, undefined, client);
    const lines = [["Rohlíky", "100", "21"], ["Sýr", "50", "12"], ["Šampon", "80", "21"], ["Přepravka pivo", "100", "0"], ["Láhev pivo 0,5l", "60", "0"]];
    for (const [i, [d, n, r]] of lines.entries()) await saveRecord(T, "int.documentLine", null, { documentId: doc.id, lineNum: i + 1, description: d, amountNet: n, taxRate: r }, undefined, client);
    // 121 + 56 + 96,80 + 100 + 60 = 433,80
    const exp = await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-05-01", description: "Nákup", amount: "433.80", payerId: id.Anna }, undefined, client);
    await client.$executeRawUnsafe(`UPDATE gab_event_expense SET document_id = $1::uuid WHERE id = $2::uuid`, String(doc.id), String(exp.id));
    await runAction(T, "gab.eventExpense", String(exp.id), "loadItems", client);
    const items = await rows("gab.eventExpenseItem", { expenseId: String(exp.id) });
    expect(items.map((x) => [x.description, Number(x.amount), x.split])).toEqual([
      ["Rohlíky", 121, "all"],
      ["Sýr", 56, "all"],
      ["Šampon", 96.8, "all"],
      ["Přepravka pivo", 100, "deposit"],
      ["Láhev pivo 0,5l", 60, "deposit"],
    ]);
    await saveRecord(T, "gab.eventExpenseItem", String(items[2].id), { split: "payer" }, items[2].version as number, client);
    await saveRecord(T, "gab.eventExpenseItem", String(items[1].id), { split: "selected" }, items[1].version as number, client);
    // položka zná akci výdaje (výběr Za koho jen z účastníků); záloha za lahev jen za Cyrila, ne za plátce
    expect(items.every((x) => x.eventId === ev.id)).toBe(true);
    await saveRecord(T, "gab.eventExpenseItem", String(items[4].id), { attendeeId: id.Cyril }, items[4].version as number, client);
    await runAction(T, "gab.eventExpense", String(exp.id), "splitItems", client);
    const all = await rows("gab.eventExpense", { eventId: String(ev.id) });
    const by = (s: string) => all.find((x) => String(x.description).endsWith(s))!;
    expect(Number(by("Nákup").amount)).toBe(121);
    expect([Number(by("osobní").amount), Number(by("zálohy na obaly").amount), Number(by("vybraní").amount), Number(by("Cyril").amount)]).toEqual([96.8, 100, 56, 60]);
    expect((await rows("gab.eventExpenseShare", { expenseId: String(by("Cyril").id) })).map((x) => x.attendeeId)).toEqual([id.Cyril]);
    expect(by("osobní").parentId).toBe(exp.id);
    // Za koho u vybraných: Bohus a Cyril
    for (const n of ["Bohus", "Cyril"]) await saveRecord(T, "gab.eventExpenseShare", null, { expenseId: by("vybraní").id, attendeeId: id[n] }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    const att = await rows("gab.eventAttendee", { eventId: String(ev.id) });
    const share = Object.fromEntries(att.map((a) => [a.name, Number(a.expShare)]));
    // 121 / 3 = 40,33; Anna + 96,80 + 160; Bohus a Cyril + 28 (zaokrouhlení podílů na koruny)
    expect(share.Anna + share.Bohus + share.Cyril).toBeCloseTo(433.8, 2);
    expect(share.Anna).toBeGreaterThanOrEqual(236);
    expect(share.Cyril).toBeGreaterThanOrEqual(128);
    expect(share.Bohus).toBeGreaterThanOrEqual(68);
    // smazání odděleného výdaje vrátí částku i položky
    await deleteRecord(T, "gab.eventExpense", String(by("osobní").id), client);
    const back = (await getRecord(T, "gab.eventExpense", String(exp.id), client))!;
    expect(Number(back.amount)).toBe(217.8);
    expect((await rows("gab.eventExpenseItem", { expenseId: String(exp.id) })).length).toBe(2);
  });
});

describe("výdaje akce – účtenka u vyúčtování deníkem", () => {
  it("účtenka z pozvánky se jen vytěží: doklad Jen vytěžit, bez zalistování a workflow, položky se načtou", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, inTenant } = await import("@/server/data");
    const { rsvpExpense } = await import("@/server/event-rsvp");
    const { checkDocument } = await import("@/modules/int/documents");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-jx-${run}`, name: "J", adminEmail: `jx-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int", "wf"], company: { code: "J", name: "Oddíl" } })).ctx;
    const rows = async (o: string, filter: Record<string, string>) => (await listRecords(T, o, { filter, pageSize: 200 }, client)).rows;
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: "2099-05-01T00:00:00Z", settleType: "journal", expensePortal: "company" }, undefined, client);
    const s = await saveRecord(T, "gab.subject", null, { name: "Anna", subjectType: "person" }, undefined, client);
    await saveRecord(T, "ap.vendor", null, { subjectId: s.id }, undefined, client);
    const a = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, subjectId: s.id, name: "Anna", email: `anna-${run}@test.local`, response: "yes" }, undefined, client);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
    expect(await rsvpExpense(T.tenantId, String(a.token), { description: "Nákup", amount: "120", forAll: true, attendeeIds: [] }, [{ name: "u.png", type: "image/png", data: png }], client)).toBeNull();
    const [exp] = await rows("gab.eventExpense", { eventId: String(ev.id) });
    expect(exp.documentId).toBeTruthy();
    const [doc] = await rows("int.document", { id: String(exp.documentId) });
    expect([doc.target, doc.payerVendorId ?? null]).toEqual(["none", null]);
    // vytěžení (tady ručně: řádky + kontrola) → Připraveno bez workflow a bez zalistování
    await saveRecord(T, "int.documentLine", null, { documentId: doc.id, lineNum: 1, description: "Rohlíky", amountNet: "100", taxRate: "0" }, undefined, client);
    const checked = await inTenant(T, (x) => checkDocument(x.sys().api(), doc, (k) => k), client);
    expect(checked.status).toBe("ready");
    await expect(runAction(T, "int.document", String(doc.id), "list", client)).rejects.toThrow();
    expect((await rows("ap.invoice", {})).length).toBe(0);
    await runAction(T, "gab.eventExpense", String(exp.id), "loadItems", client);
    expect((await rows("gab.eventExpenseItem", { expenseId: String(exp.id) })).map((x) => x.description)).toEqual(["Rohlíky"]);
  });
});

describe("výdaje akce – deník po plátcích", () => {
  it("zastoupené děti jdou do jednoho řádku rodiče, sdílejí symbol a platí se jednou", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, getRecord, inTenant } = await import("@/server/data");
    const { settlementReport } = await import("@/modules/gab/settle-journal");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-dj-${run}`, name: "D", adminEmail: `dj-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int", "bank"], company: { code: "D", name: "Oddíl" } })).ctx;
    const acc221 = (await listRecords(T, "gl.account", { filter: { accountNum: "221000" }, pageSize: 1 }, client)).rows[0];
    await saveRecord(T, "bank.account", null, { code: "UCET", name: "Účet oddílu", accountNum: "19-2000145399/0800", isDefault: true, glAccountId: acc221.id }, undefined, client);
    const rodic = await saveRecord(T, "gab.subject", null, { name: "Jana Malá", type: "person", email: `jana-${run}@test.local` }, undefined, client);
    const ev = await saveRecord(T, "gab.event", null, { title: "Tábor", allDay: true, start: "2027-07-01T00:00:00Z", end: "2027-07-02T21:59:59Z", settleType: "journal" }, undefined, client);
    const id: Record<string, string> = {};
    for (const n of ["Ema", "Filip"]) id[n] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, contactId: rodic.id, response: "yes" }, undefined, client)).id);
    id.Petr = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: "Petr Vedoucí", email: `petr-${run}@test.local`, response: "yes" }, undefined, client)).id);
    // Petr zaplatil 900 za všechny tři → každý podíl 300, Petr +600, děti po −300
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-07-01", description: "Jídlo", amount: "900", payerId: id.Petr }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settleJournal", client);

    const evAfter = (await getRecord(T, "gab.event", String(ev.id), client))!;
    const lines = (await listRecords(T, "gl.journalLine", { filter: { journalId: String(evAfter.settleJournalId) }, pageSize: 20 }, client)).rows;
    // dva řádky: rodič doplácí 600 za obě děti, Petr dostane 600 zpět (ne tři řádky po dětech)
    expect(lines.length).toBe(2);
    const cust = lines.find((l) => l.accountType === "customer")!;
    expect(Number(cust.debit)).toBe(600);
    expect(String(cust.text)).toContain("Jana Malá");
    expect(String(cust.text)).toContain("Ema");
    expect(Number(lines.find((l) => l.accountType === "vendor")!.credit)).toBe(600);
    // obě děti mají stejný variabilní symbol = jedna platba za rodinu
    const att = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows;
    const vs = Object.fromEntries(att.map((a) => [String(a.name), String(a.settleVs ?? "")]));
    expect(vs.Ema).toMatch(/^9\d{9}$/);
    expect(vs.Filip).toBe(vs.Ema);
    expect(vs.Petr).not.toBe(vs.Ema);
    expect(String(cust.vs)).toBe(vs.Ema);
    // vyúčtování dítěte: QR na celou rodinu (600), ne jen na jeho podíl
    const ema = att.find((a) => a.name === "Ema")!;
    const rep = await inTenant(T, (s) => settlementReport(s.sys().api(), evAfter, ema, "CZK"), client);
    expect(rep.group?.names.sort()).toEqual(["Ema", "Filip"]);
    expect(Number(rep.group?.balance)).toBe(-600);
    expect(rep.qr).toBeNull();
    expect(rep.group?.qr).toContain("AM:600.00");
    expect(rep.group?.qr).toContain(`X-VS:${vs.Ema}`);
  });

  it("vzájemné platby jdou mezi plátci: rodina pošle jednu platbu, rodič neplatí svým dětem", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, getRecord, inTenant } = await import("@/server/data");
    const { settlementReport } = await import("@/modules/gab/settle-journal");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-mt-${run}`, name: "V", adminEmail: `mt-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "V", name: "Oddíl" } })).ctx;
    const rodic = await saveRecord(T, "gab.subject", null, { name: "Jana Malá", type: "person", email: `jana-mt-${run}@test.local` }, undefined, client);
    await saveRecord(T, "gab.bankAccount", null, { subjectId: rodic.id, accountNum: "123456789/0800", isDefault: true }, undefined, client);
    // Deník + Vzájemně: účastníci si posílají peníze přímo, přes účet organizace nic nejde
    const ev = await saveRecord(T, "gab.event", null, { title: "Výlet", allDay: true, start: "2027-09-01T00:00:00Z", end: "2027-09-02T21:59:59Z", settleType: "journal", settlePayment: "mutual" }, undefined, client);
    const id: Record<string, string> = {};
    for (const n of ["Ema", "Filip"]) id[n] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, contactId: rodic.id, response: "yes" }, undefined, client)).id);
    id.Petr = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: "Petr Vedoucí", email: `petr-mt-${run}@test.local`, response: "yes" }, undefined, client)).id);
    // rodič zaplatil 1200 za všechny tři (podíl 400), Petr nic → Petr dluží 400, rodina má +400
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-09-01", description: "Vstupné", amount: "1200", payerId: id.Ema }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "settleJournal", client);

    // jediný převod: Petr → rodina (ne tři převody po dětech a ne platba rodiče vlastním dětem)
    const tr = (await listRecords(T, "gab.eventTransfer", { filter: { eventId: String(ev.id) }, pageSize: 20 }, client)).rows;
    expect(tr.length).toBe(1);
    expect(Number(tr[0].amount)).toBe(400);
    expect(String(tr[0].fromId)).toBe(id.Petr);
    expect([id.Ema, id.Filip]).toContain(String(tr[0].toId));

    const evAfter = (await getRecord(T, "gab.event", String(ev.id), client))!;
    const att = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 10 }, client)).rows;
    const rep = async (name: string) => inTenant(T, (s) => settlementReport(s.sys().api(), evAfter, att.find((a) => a.name === name)!, "CZK"), client);
    // Petr posílá jednou, a to rodiči (jméno plátce), na jeho účet
    const petr = await rep("Petr Vedoucí");
    expect(petr.transfers.length).toBe(1);
    expect(petr.transfers[0]).toMatchObject({ pay: true, name: "Jana Malá", amount: "400.00", account: "123456789/0800" });
    // obě děti vidí tentýž převod skupiny (peníze přijdou rodiči) a součet za rodinu
    const ema = await rep("Ema");
    const filip = await rep("Filip");
    expect(ema.transfers.map((x) => x.id)).toEqual(filip.transfers.map((x) => x.id));
    expect(ema.transfers[0]).toMatchObject({ pay: false, name: "Petr Vedoucí", amount: "400.00" });
    expect(Number(ema.group?.balance)).toBe(400);
    expect(ema.group?.payer).toBe("Jana Malá");
    // potvrzený převod se zúčtuje proti saldu rodiče, ne dítěte
    await runAction(T, "gab.eventTransfer", String(tr[0].id), "confirmPaid", client);
    const line = (await listRecords(T, "gl.journalLine", { pageSize: 50 }, client)).rows.find((l) => l.accountType === "vendor" && Number(l.debit) === 400)!;
    expect(String(line.text)).toContain("Jana Malá");
    const vend = (await listRecords(T, "ap.vendor", { filter: { subjectId: String(rodic.id) }, pageSize: 2 }, client)).rows;
    expect(String(line.vendorId)).toBe(String(vend[0].id));
  });
});

describe("výdaje akce – vyúčtování jen s vlastními výdaji", () => {
  it("v přehledu účastníka jsou jen výdaje, kde má podíl nebo je zaplatil, s jeho podílem", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, getRecord, inTenant } = await import("@/server/data");
    const { pickSave } = await import("@/server/line-pick");
    const { settlementReport } = await import("@/modules/gab/settle-journal");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-mine-${run}`, name: "M", adminEmail: `mine-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "M", name: "Oddíl" } })).ctx;
    const ev = await saveRecord(T, "gab.event", null, { title: "Hory", allDay: true, start: "2027-02-01T00:00:00Z", end: "2027-02-03T21:59:59Z", settleType: "journal" }, undefined, client);
    const ids: Record<string, string> = {};
    for (const n of ["Anna", "Bohouš", "Cyril"]) ids[n] = String((await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, attended: "yes" }, undefined, client)).id);
    // výdaj za všechny, výdaj jen pro Bohouše a Cyrila (platí Anna) a výdaj, který Anna zaplatila jen pro Cyrila
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-02-01", description: "Chata", amount: "3000", payerId: ids["Anna"] }, undefined, client);
    const vlek = await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-02-02", description: "Vlek", amount: "600", payerId: ids["Anna"] }, undefined, client);
    await pickSave(T, "gab.eventExpense", String(vlek.id), "gab.eventExpenseShare", [ids["Bohouš"], ids["Cyril"]]);
    await runAction(T, "gab.event", String(ev.id), "settle", client);

    const evAfter = (await getRecord(T, "gab.event", String(ev.id), client))!;
    const zprava = async (jmeno: string) => {
      const a = (await getRecord(T, "gab.eventAttendee", ids[jmeno], client))!;
      return inTenant(T, (s) => settlementReport(s.sys().api(), evAfter, a, "CZK"), client);
    };
    // Anna na vlek podíl nemá, ale zaplatila ho — ve svém přehledu ho vidí, bez podílu
    const anna = await zprava("Anna");
    expect(anna.expenses.map((x) => x.description)).toEqual(["Chata", "Vlek"]);
    expect(anna.expenses.find((x) => x.description === "Vlek")).toMatchObject({ mine: null, paidByMe: true });
    expect(Number(anna.expenses.find((x) => x.description === "Chata")!.mine)).toBe(1000);
    // Bohouš vidí obojí se svým podílem, celkové výdaje akce zůstávají pro kontext
    const bohous = await zprava("Bohouš");
    expect(bohous.expenses.map((x) => [x.description, Number(x.mine), x.paidByMe])).toEqual([["Chata", 1000, false], ["Vlek", 300, false]]);
    expect(Number(bohous.total)).toBe(3600);
  });
});

describe("výdaje akce – vzájemné platby", () => {
  it("nejmenší počet převodů", async () => {
    const { minTransfers } = await import("@/modules/gab/settle-transfers");
    const c = (n: number) => BigInt(n * 100);
    const p = minTransfers([
      { id: "A", cents: c(300) },
      { id: "B", cents: c(-100) },
      { id: "C", cents: c(-150) },
      { id: "D", cents: c(-50) },
    ]);
    expect(p.map((x) => `${x.from}>${x.to}:${Number(x.cents) / 100}`).sort()).toEqual(["B>A:100", "C>A:150", "D>A:50"]);
    expect(minTransfers([{ id: "A", cents: c(0) }])).toEqual([]);
    // 7 dlužníků, 3 věřitelé: 9 převodů, nikdo neplatí víc než dvakrát, žádné drobné částky, součty sedí
    const bal: [string, number][] = [["D", -1383], ["M", -1142], ["X", 3962], ["S", -1523], ["V", -1014], ["H", -1082.72], ["O", -1714], ["P", -310.75], ["T", 3882.2], ["K", 325.27]];
    const q = minTransfers(bal.map(([id, v]) => ({ id, cents: BigInt(Math.round(v * 100)) })));
    const per = new Map<string, number>();
    for (const x of q) per.set(x.from, (per.get(x.from) ?? 0) + 1);
    expect(q.length).toBe(9);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(2);
    expect(Math.min(...q.map((x) => Number(x.cents)))).toBeGreaterThan(10000);
    for (const [id, v] of bal) {
      const net = q.reduce((s, x) => s + (x.to === id ? Number(x.cents) : 0) - (x.from === id ? Number(x.cents) : 0), 0);
      expect(net).toBe(Math.round(v * 100));
    }
    // stejná částka = přímá platba
    expect(minTransfers([{ id: "A", cents: c(100) }, { id: "B", cents: c(250) }, { id: "C", cents: c(-250) }, { id: "D", cents: c(-100) }]).map((x) => `${x.from}>${x.to}`).sort()).toEqual(["C>B", "D>A"]);
  });

  it("deník přes 378 / 379, převody, účet a potvrzení na stránce pozvánky → zápočet v deníku plateb", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, getRecord, inTenant } = await import("@/server/data");
    const { settlementReport } = await import("@/modules/gab/settle-journal");
    const { rsvpSettle } = await import("@/server/event-rsvp");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-mu-${run}`, name: "M", adminEmail: `mu-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int", "bank"], company: { code: "M", name: "Parta" } })).ctx;
    const par0 = (await listRecords(T, "gab.parameters", { pageSize: 5 }, client)).rows[0];
    await saveRecord(T, "gab.parameters", String(par0.id), { settleType: "journal", settlePayment: "mutual" }, undefined, client);
    const ev = await saveRecord(T, "gab.event", null, { title: "Chata", allDay: true, start: "2027-06-01T00:00:00Z", expensePortal: "company" }, undefined, client);
    expect(ev.settlePayment).toBe("mutual");
    const a: Record<string, Record<string, unknown>> = {};
    for (const n of ["Anna", "Bara", "Cyril"]) a[n] = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, email: `${n.toLowerCase()}-${run}@test.local`, response: "yes" }, undefined, client);
    await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-06-01", description: "Nákup", amount: "900", payerId: a.Anna.id }, undefined, client);
    // účet jde zadat už před vyúčtováním (stránka pozvánky ho ukáže), potvrzení platby ne
    expect(await rsvpSettle(T.tenantId, String(a.Cyril.token), { op: "account", account: "2000145399/0800" }, client)).toBeNull();
    expect(await rsvpSettle(T.tenantId, String(a.Cyril.token), { op: "paid", id: String(ev.id) }, client)).toMatch(/vzájemně/);
    const { rsvpInfo } = await import("@/server/event-rsvp");
    expect((await rsvpInfo(T.tenantId, String(a.Cyril.token), client))?.expenses?.account).toEqual({ mine: "2000145399/0800" });
    await runAction(T, "gab.event", String(ev.id), "settleJournal", client);
    // účty 378 / 379 doplní vyúčtování do parametrů
    const par = (await listRecords(T, "gab.parameters", { pageSize: 5 }, client)).rows[0];
    const acc = async (id: unknown) => String((await getRecord(T, "gl.account", String(id), client))?.accountNum);
    expect([await acc(par.settleReceivableId), await acc(par.settlePayableId)]).toEqual(["378000", "379000"]);
    const evA = (await getRecord(T, "gab.event", String(ev.id), client))!;
    const lines = (await listRecords(T, "gl.journalLine", { filter: { journalId: String(evA.settleJournalId) }, pageSize: 20 }, client)).rows;
    expect(lines.filter((l) => l.accountType === "customer").every((l) => l.partnerAccountId === par.settleReceivableId)).toBe(true);
    expect(lines.find((l) => l.accountType === "vendor")?.partnerAccountId).toBe(par.settlePayableId);
    // Anna +600, Bára a Cyril −300 → dva převody Anně
    const tr = (await listRecords(T, "gab.eventTransfer", { filter: { eventId: String(ev.id) }, pageSize: 20 }, client)).rows;
    expect(tr.map((x) => [x.fromId === a.Bara.id || x.fromId === a.Cyril.id, x.toId === a.Anna.id, Number(x.amount)])).toEqual([
      [true, true, 300],
      [true, true, 300],
    ]);
    // Anna zadá účet → Bára vidí QR na Annin účet
    expect(await rsvpSettle(T.tenantId, String(a.Anna.token), { op: "account", account: "abc" }, client)).toMatch(/číslo účtu/);
    expect(await rsvpSettle(T.tenantId, String(a.Anna.token), { op: "account", account: "19-2000145399/0800" }, client)).toBeNull();
    const bara = (await getRecord(T, "gab.eventAttendee", String(a.Bara.id), client))!;
    const rep = await inTenant(T, (s) => settlementReport(s.sys().api(), evA, bara, "CZK"), client);
    expect([rep.mutual, rep.qr, rep.transfers.length, rep.transfers[0].pay, rep.transfers[0].account]).toEqual([true, null, 1, true, "19-2000145399/0800"]);
    expect(rep.transfers[0].qr).toContain("AM:300.00");
    // Bára potvrdí; cizí převod potvrdit nesmí
    const mine = tr.find((x) => x.fromId === a.Bara.id)!;
    const other = tr.find((x) => x.fromId === a.Cyril.id)!;
    expect(await rsvpSettle(T.tenantId, String(a.Bara.token), { op: "paid", id: String(other.id) }, client)).toMatch(/nenalezena/);
    expect(await rsvpSettle(T.tenantId, String(a.Bara.token), { op: "paid", id: String(mine.id) }, client)).toBeNull();
    const done = (await getRecord(T, "gab.eventTransfer", String(mine.id), client))!;
    expect(done.paidAt).toBeTruthy();
    expect(String(done.confirmedBy)).toContain("Bara");
    const evB = (await getRecord(T, "gab.event", String(ev.id), client))!;
    const jl = (await listRecords(T, "gl.journalLine", { filter: { journalId: String(evB.mutualJournalId) }, pageSize: 20 }, client)).rows;
    expect(jl.map((l) => [l.accountType, Number(l.debit ?? 0), Number(l.credit ?? 0)]).sort()).toEqual([
      ["customer", 0, 300],
      ["vendor", 300, 0],
    ]);
    // zaúčtovat vyúčtování a zápočet: saldo Báry vyrovnané, Anně zbývá 300 od Cyrila; 395 nulový
    await runAction(T, "gl.journal", String(evA.settleJournalId), "post", client);
    await runAction(T, "gl.journal", String(evB.mutualJournalId), "post", client);
    const open = (await listRecords(T, "ar.trans", { pageSize: 20 }, client)).rows.filter((x) => !x.closed && x.kind === "invoice");
    expect(open.length).toBe(1);
    // organizátor potvrdí Cyrilův převod → nový deník plateb (předchozí je zaúčtovaný)
    await runAction(T, "gab.eventTransfer", String(other.id), "confirmPaid", client);
    const evC = (await getRecord(T, "gab.event", String(ev.id), client))!;
    expect(evC.mutualJournalId).not.toBe(evB.mutualJournalId);
    await runAction(T, "gl.journal", String(evC.mutualJournalId), "post", client);
    expect((await listRecords(T, "ar.trans", { pageSize: 20 }, client)).rows.filter((x) => !x.closed && x.kind === "invoice").length).toBe(0);
    expect((await listRecords(T, "ap.trans", { pageSize: 20 }, client)).rows.filter((x) => !x.closed && x.kind === "invoice").length).toBe(0);
    // potvrzené převody zůstávají
    expect((await listRecords(T, "gab.eventTransfer", { filter: { eventId: String(ev.id) }, pageSize: 20 }, client)).rows.filter((x) => x.paidAt).length).toBe(2);
  });
});

describe("výdaje akce – nákupní seznam", () => {
  it("párování textu žádanky s položkou účtenky", async () => {
    const { matchScore } = await import("@/modules/gab/shopping");
    expect(matchScore("Rohlíky", "ROHLIK TUK.")).toBe(1);
    expect(matchScore("pivo Plzeň", "PLZEN 12 0,5L")).toBe(1);
    expect(matchScore("Sýr", "ROHLIK")).toBe(0);
  });

  it("žádanky ze stránky pozvánky → seznam podle obchodu, účtenka k seznamu, spárování, osobní položka za žadatele, objednávka", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, getRecord } = await import("@/server/data");
    const { rsvpShopping, rsvpExpense, rsvpInfo } = await import("@/server/event-rsvp");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-ns-${run}`, name: "N", adminEmail: `ns-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "N", name: "Parta" } })).ctx;
    const rows = async (o: string, filter: Record<string, string>) => (await listRecords(T, o, { filter, pageSize: 200 }, client)).rows;
    const ev = await saveRecord(T, "gab.event", null, { title: "Chata", allDay: true, start: "2099-06-01T00:00:00Z", settleType: "journal", expensePortal: "company", shoppingList: true }, undefined, client);
    const a: Record<string, Record<string, unknown>> = {};
    for (const n of ["Anna", "Bara"]) a[n] = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, email: `${n.toLowerCase()}-${run}@test.local`, response: "yes" }, undefined, client);
    const A = String(a.Anna.token);
    const B = String(a.Bara.token);
    expect(await rsvpShopping(T.tenantId, B, { op: "add", description: "Rohlíky", qty: "10", unit: "ks", shopName: "Tesco" }, client)).toBeNull();
    const [tesco] = await rows("gab.eventShop", { eventId: String(ev.id) });
    expect(tesco.name).toBe("Tesco");
    expect(await rsvpShopping(T.tenantId, B, { op: "add", description: "Pivo Plzeň", qty: "2", shopId: String(tesco.id), personal: true }, client)).toBeNull();
    expect(await rsvpShopping(T.tenantId, A, { op: "add", description: "Sýr", shopName: "tesco" }, client)).toBeNull();
    expect(await rsvpShopping(T.tenantId, A, { op: "add", description: "", shopId: String(tesco.id) }, client)).toMatch(/co koupit/);
    expect((await rows("gab.eventShop", { eventId: String(ev.id) })).length).toBe(1);
    const reqs = await rows("gab.eventRequest", { eventId: String(ev.id) });
    const rohl = reqs.find((r) => r.description === "Rohlíky")!;
    const pivo = reqs.find((r) => r.description === "Pivo Plzeň")!;
    // +1 jen ke společné; cizí smazat nejde
    expect(await rsvpShopping(T.tenantId, A, { op: "plus", id: String(rohl.id) }, client)).toBeNull();
    expect(await rsvpShopping(T.tenantId, A, { op: "plus", id: String(pivo.id) }, client)).toMatch(/nejde/);
    expect(await rsvpShopping(T.tenantId, A, { op: "remove", id: String(rohl.id) }, client)).toMatch(/nejde/);
    // Anna nakupuje; Bára se už přihlásit nemůže
    expect(await rsvpShopping(T.tenantId, A, { op: "buyer", shopId: String(tesco.id) }, client)).toBeNull();
    expect(await rsvpShopping(T.tenantId, B, { op: "buyer", shopId: String(tesco.id) }, client)).toMatch(/někdo jiný/);
    const info = await rsvpInfo(T.tenantId, B, client);
    expect(info?.expenses?.shopping?.shops[0]).toMatchObject({ name: "Tesco", buyer: "Anna", mine: false });
    expect(info?.expenses?.shopping?.requests.find((r) => r.description === "Rohlíky")?.qty).toBe("11");
    // účtenka k seznamu (u Deníku jen vytěžit): seznam nakoupený, výdaj navázaný
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
    expect(await rsvpExpense(T.tenantId, A, { description: "Nákup Tesco", amount: "250", forAll: true, attendeeIds: [], shopId: String(tesco.id) }, [{ name: "u.png", type: "image/png", data: png }], client)).toBeNull();
    const shop = (await getRecord(T, "gab.eventShop", String(tesco.id), client))!;
    expect([shop.status, !!shop.expenseId]).toEqual(["bought", true]);
    const exp = (await getRecord(T, "gab.eventExpense", String(shop.expenseId), client))!;
    // vytěžení (ručně): rohlíky, pivo, chleba
    for (const [i, d, n] of [[1, "ROHLIK TUK.", "100"], [2, "PLZEN 12 0,5L", "60"], [3, "CHLEB KMIN", "50"]] as const)
      await saveRecord(T, "int.documentLine", null, { documentId: exp.documentId, lineNum: i, description: d, amountNet: n, taxRate: "0" }, undefined, client);
    await runAction(T, "gab.eventExpense", String(exp.id), "loadItems", client);
    await runAction(T, "gab.eventShop", String(tesco.id), "matchReceipt", client);
    const items = await rows("gab.eventExpenseItem", { expenseId: String(exp.id) });
    expect(items.find((x) => x.description === "PLZEN 12 0,5L")).toMatchObject({ split: "requester", attendeeId: a.Bara.id });
    expect(items.find((x) => x.description === "ROHLIK TUK.")).toMatchObject({ split: "all", requestId: rohl.id });
    const after = await rows("gab.eventRequest", { eventId: String(ev.id) });
    expect(Object.fromEntries(after.map((r) => [r.description, r.status]))).toEqual({ Rohlíky: "bought", "Pivo Plzeň": "bought", Sýr: "missing" });
    // Rozdělit podle položek: pivo jen Báře
    await runAction(T, "gab.eventExpense", String(exp.id), "splitItems", client);
    const parts = await rows("gab.eventExpense", { parentId: String(exp.id) });
    expect(parts.map((x) => [x.description, Number(x.amount)])).toEqual([["Nákup Tesco – Bara", 60]]);
    expect((await rows("gab.eventExpenseShare", { expenseId: String(parts[0].id) })).map((x) => x.attendeeId)).toEqual([a.Bara.id]);
    expect(Number((await getRecord(T, "gab.eventExpense", String(exp.id), client))!.amount)).toBe(190);
    // objednávka u skutečného dodavatele
    const subj = await saveRecord(T, "gab.subject", null, { name: "Řeznictví", subjectType: "company" }, undefined, client);
    const vend = await saveRecord(T, "ap.vendor", null, { subjectId: subj.id }, undefined, client);
    const rez = await saveRecord(T, "gab.eventShop", null, { eventId: ev.id, name: "Řeznictví", vendorId: vend.id }, undefined, client);
    await saveRecord(T, "gab.eventRequest", null, { eventId: ev.id, shopId: rez.id, description: "Krkovice", qty: "2", unit: "kg" }, undefined, client);
    await runAction(T, "gab.eventShop", String(rez.id), "createOrder", client);
    const rez2 = (await getRecord(T, "gab.eventShop", String(rez.id), client))!;
    expect((await rows("ap.orderLine", { orderId: String(rez2.orderId) })).map((x) => [x.description, Number(x.qty)])).toEqual([["Krkovice (kg)", 2]]);
  });
  it("za koho se kupuje jmenovitě: ceny bez účtenky i rozdělení jen mezi vybrané", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords, getRecord } = await import("@/server/data");
    const { rsvpShopping, rsvpInfo } = await import("@/server/event-rsvp");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-nz-${run}`, name: "N", adminEmail: `nz-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "N", name: "Parta" } })).ctx;
    const rows = async (o: string, filter: Record<string, string>) => (await listRecords(T, o, { filter, pageSize: 200 }, client)).rows;
    const ev = await saveRecord(T, "gab.event", null, { title: "Chata", allDay: true, start: "2099-06-01T00:00:00Z", settleType: "journal", expensePortal: "company", shoppingList: true }, undefined, client);
    const a: Record<string, Record<string, unknown>> = {};
    for (const n of ["Anna", "Bara", "Cyril"]) a[n] = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: n, email: `${n.toLowerCase()}-${run}@test.local`, response: "yes" }, undefined, client);
    const A = String(a.Anna.token);
    const B = String(a.Bara.token);
    // Bára zapíše pivo jmenovitě za sebe a Cyrila, rohlíky za všechny
    expect(await rsvpShopping(T.tenantId, B, { op: "add", description: "Pivo", qty: "6", shopName: "Tesco", forIds: [String(a.Bara.id), String(a.Cyril.id)] }, client)).toBeNull();
    const [tesco] = await rows("gab.eventShop", { eventId: String(ev.id) });
    expect(await rsvpShopping(T.tenantId, B, { op: "add", description: "Rohlíky", qty: "10", shopId: String(tesco.id) }, client)).toBeNull();
    const reqs = await rows("gab.eventRequest", { eventId: String(ev.id) });
    const pivo = reqs.find((r) => r.description === "Pivo")!;
    const rohl = reqs.find((r) => r.description === "Rohlíky")!;
    expect((await rsvpInfo(T.tenantId, B, client))!.expenses!.shopping!.requests.find((r) => r.description === "Pivo")!.forIds.sort()).toEqual([String(a.Bara.id), String(a.Cyril.id)].sort());

    // Za koho opraví žadatel; cizí člověk ne
    expect(await rsvpShopping(T.tenantId, B, { op: "for", id: String(pivo.id), forIds: [String(a.Cyril.id)] }, client)).toBeNull();
    expect((await rows("gab.eventRequestShare", { requestId: String(pivo.id) })).map((x) => x.attendeeId)).toEqual([String(a.Cyril.id)]);
    expect(await rsvpShopping(T.tenantId, A, { op: "for", id: String(rohl.id), forIds: [String(a.Anna.id)] }, client)).toMatch(/žadatel/);

    // Anna nakupuje a místo účtenky zapíše ceny
    expect(await rsvpShopping(T.tenantId, A, { op: "buyer", shopId: String(tesco.id) }, client)).toBeNull();
    expect(await rsvpShopping(T.tenantId, B, { op: "prices", shopId: String(tesco.id), prices: [{ id: String(pivo.id), price: "180" }] }, client)).toMatch(/nakupuje/);
    expect(await rsvpShopping(T.tenantId, A, { op: "prices", shopId: String(tesco.id), prices: [{ id: String(pivo.id), price: "180" }, { id: String(rohl.id), price: "40" }] }, client)).toBeNull();
    const shop = (await getRecord(T, "gab.eventShop", String(tesco.id), client))!;
    expect([shop.status, !!shop.expenseId]).toEqual(["bought", true]);
    const exp = (await getRecord(T, "gab.eventExpense", String(shop.expenseId), client))!;
    expect([Number(exp.amount), exp.payerId]).toEqual([220, a.Anna.id]);
    const items = await rows("gab.eventExpenseItem", { expenseId: String(exp.id) });
    expect(items.find((x) => x.description === "Pivo")).toMatchObject({ split: "selected" });
    expect(items.find((x) => x.description === "Rohlíky")).toMatchObject({ split: "all" });
    expect((await rows("gab.eventRequest", { eventId: String(ev.id) })).every((r) => r.status === "bought")).toBe(true);

    // Rozdělit podle položek: pivo jen Cyrilovi, zbytek zůstává za všechny
    await runAction(T, "gab.eventExpense", String(exp.id), "splitItems", client);
    const parts = await rows("gab.eventExpense", { parentId: String(exp.id) });
    expect(parts.map((x) => [x.description, Number(x.amount)])).toEqual([["Nákup – Tesco – Cyril", 180]]);
    expect((await rows("gab.eventExpenseShare", { expenseId: String(parts[0].id) })).map((x) => x.attendeeId)).toEqual([String(a.Cyril.id)]);
    expect(Number((await getRecord(T, "gab.eventExpense", String(exp.id), client))!.amount)).toBe(40);
  });

  it("Rozdělit podle položek si položky z účtenky načte samo", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, runAction, listRecords } = await import("@/server/data");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-si-${run}`, name: "S", adminEmail: `si-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "int"], company: { code: "S", name: "Oddíl" } })).ctx;
    const rows = async (o: string, filter: Record<string, string>) => (await listRecords(T, o, { filter, pageSize: 200 }, client)).rows;
    const ev = await saveRecord(T, "gab.event", null, { title: "Výlet", allDay: true, start: "2027-06-01T00:00:00Z", settleType: "journal" }, undefined, client);
    const anna = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: "Anna", response: "yes" }, undefined, client);
    const doc = await saveRecord(T, "int.document", null, { fileName: "u.pdf", eventId: ev.id }, undefined, client);
    for (const [i, [d, n, r]] of [["Chléb", "100", "12"], ["Přepravka", "50", "0"]].entries())
      await saveRecord(T, "int.documentLine", null, { documentId: doc.id, lineNum: i + 1, description: d, amountNet: n, taxRate: r }, undefined, client);
    const exp = await saveRecord(T, "gab.eventExpense", null, { eventId: ev.id, date: "2027-06-01", description: "Nákup", amount: "162", payerId: anna.id }, undefined, client);
    await client.$executeRawUnsafe(`UPDATE gab_event_expense SET document_id = $1::uuid WHERE id = $2::uuid`, String(doc.id), String(exp.id));

    // bez jediné položky: dřív skončilo chybou „není co dělit“, teď se položky načtou a zálohu na obal rozdělí
    await runAction(T, "gab.eventExpense", String(exp.id), "splitItems", client);
    expect((await rows("gab.eventExpenseItem", { expenseId: String(exp.id) })).map((x) => x.description)).toEqual(["Chléb"]);
    const parts = await rows("gab.eventExpense", { parentId: String(exp.id) });
    expect(parts.map((x) => [x.description, Number(x.amount)])).toEqual([["Nákup – zálohy na obaly", 50]]);
  });
});
