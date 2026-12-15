/**
 * Kontaktní osoba účastníka (rodič dítěte): dostává za něj poštu a platí jeho podíl.
 * Hlídá se hlavně to, co by bolelo nejvíc — že se fakturuje jí, a to jednou za všechny,
 * koho zastupuje, a že každý zastoupený má na faktuře vlastní řádek.
 *
 * Lokálně: npm run db:local, pak npx prisma migrate deploy && npx tsx scripts/rls.ts.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { representativesOf } from "@/modules/gab/attendees";

const client = createPrisma();
const run = Date.now().toString(36);

let T: Ctx;

const rows = async (o: string, filter: Record<string, string>) => (await listRecords(T, o, { filter, pageSize: 200 }, client)).rows;
const save = (o: string, d: Record<string, unknown>) => saveRecord(T, o, null, d, undefined, client);

beforeAll(async () => {
  T = (
    await provisionTenant(client, {
      code: `t-cp-${run}`,
      name: "CP",
      adminEmail: `cp-${run}@test.local`,
      adminPassword: "heslo-12345",
      modules: ["gab", "gl", "ar", "prt"],
      company: { code: "C", name: "Oddíl" },
    })
  ).ctx;
  // založení organizace a výchozího nastavení modulů se do výchozích 10 s hooku nevejde
}, 60_000);

describe("kontaktní osoba účastníka", () => {
  it("zástupce: kontaktní osoba místo účastníka, jinak účastník sám", async () => {
    const rodic = await save("gab.subject", { name: "Jana Malá", type: "person", email: "jana@test.local" });
    const ev = await save("gab.event", { title: "Tábor", allDay: true, start: "2027-07-01T00:00:00Z" });
    // dítě bez vlastního e-mailu zastupuje rodič; dospělý se zastupuje sám
    const dite = await save("gab.eventAttendee", { eventId: ev.id, name: "Tonička Malá", contactId: rodic.id });
    const dospely = await save("gab.eventAttendee", { eventId: ev.id, name: "Petr Velký", email: "petr@test.local" });

    const rep = await inTenant(T, (s) => representativesOf(s.api(), [dite, dospely]), client);
    expect(rep.get(String(dite.id))).toMatchObject({ subjectId: String(rodic.id), email: "jana@test.local", name: "Jana Malá", byContact: true });
    expect(rep.get(String(dospely.id))).toMatchObject({ email: "petr@test.local", byContact: false });
  });

  it("pohledávky: rodič dostane jednu fakturu za obě děti, každé má vlastní řádek", async () => {
    const rodic = await save("gab.subject", { name: "Karel Nový", type: "person", email: "karel@test.local" });
    await save("ar.customer", { subjectId: rodic.id });
    const vedouci = await save("gab.subject", { name: "Vedoucí Oddílu", type: "person", email: "vedouci@test.local" });
    await save("ar.customer", { subjectId: vedouci.id });
    const ev = await save("gab.event", { title: "Výprava", allDay: true, start: "2027-08-01T00:00:00Z", settleType: "invoice" });

    const deti: Record<string, string> = {};
    for (const n of ["Ema Nová", "Filip Nový"]) deti[n] = String((await save("gab.eventAttendee", { eventId: ev.id, name: n, contactId: rodic.id, response: "yes" })).id);
    const v = await save("gab.eventAttendee", { eventId: ev.id, name: "Vedoucí Oddílu", email: "vedouci@test.local", subjectId: vedouci.id, response: "yes" });
    // vedoucí zaplatil 300 za všechny tři → každý má podíl 100
    await save("gab.eventExpense", { eventId: ev.id, payerId: v.id, date: "2027-08-01", description: "Jídlo", amount: "300" });
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    expect((await rows("gab.eventAttendee", { eventId: String(ev.id) })).map((a) => Number(a.expShare)).sort()).toEqual([100, 100, 100]);

    const r = await runAction(T, "gab.event", String(ev.id), "claims", client);
    expect(r?.message).toBeTruthy();

    // rodič má jednu fakturu se dvěma řádky (za každé dítě jeden), vedoucí svoji vlastní
    const att = await rows("gab.eventAttendee", { eventId: String(ev.id) });
    const invOf = (id: string) => String(att.find((a) => String(a.id) === id)!.claimInvoiceId ?? "");
    expect(invOf(deti["Ema Nová"])).toBe(invOf(deti["Filip Nový"]));
    expect(invOf(String(v.id))).not.toBe(invOf(deti["Ema Nová"]));

    const lines = await rows("ar.invoiceLine", { invoiceId: invOf(deti["Ema Nová"]) });
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => String(l.description)).sort()).toEqual(["Výprava – podíl na výdajích za Ema Nová", "Výprava – podíl na výdajích za Filip Nový"]);
    // zastoupený účastník svou fakturu nedostane — platí ji rodič
    const invoices = await rows("ar.invoice", {});
    expect(invoices).toHaveLength(2);
  });

  it("pohledávky: bez odběratele u kontaktní osoby se přeskočí celá skupina", async () => {
    const rodic = await save("gab.subject", { name: "Bez Odběratele", type: "person", email: "bez@test.local" });
    const platce = await save("gab.subject", { name: "Platící Vedoucí", type: "person", email: "platce@test.local" });
    await save("ar.customer", { subjectId: platce.id });
    const ev = await save("gab.event", { title: "Akce", allDay: true, start: "2027-09-01T00:00:00Z", settleType: "invoice" });
    await save("gab.eventAttendee", { eventId: ev.id, name: "Dítě Bez", contactId: rodic.id, response: "yes" });
    const p = await save("gab.eventAttendee", { eventId: ev.id, name: "Platící Vedoucí", subjectId: platce.id, email: "platce@test.local", response: "yes" });
    await save("gab.eventExpense", { eventId: ev.id, payerId: p.id, date: "2027-09-01", description: "Vstupné", amount: "200" });
    await runAction(T, "gab.event", String(ev.id), "settle", client);

    const { eventClaims } = await import("@/modules/gab/expenses");
    const res = await inTenant(T, (s) => eventClaims(s.api(), String(ev.id), (r, p2) => (p2?.name ? `${p2.title} – ${p2.name}` : String(p2?.title ?? r))), client);
    // dítě bez odběratele u rodiče se přeskočí jménem dítěte, vedoucí fakturu dostane
    expect(res.skipped).toEqual(["Dítě Bez"]);
    expect(res.created).toBe(1);
  });
});
