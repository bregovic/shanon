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
      modules: ["gab", "gl", "ar", "prt", "int"],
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

  it("e-mail: kontaktní osoba ho doplní, vlastní zadání i smazání zůstane", async () => {
    const rodic = await save("gab.subject", { name: "Olga Dvořáková", type: "person", email: "olga@test.local" });
    const ev = await save("gab.event", { title: "Schůzka", allDay: true, start: "2027-10-01T00:00:00Z" });
    // výběr kontaktní osoby = adresa, kam pozvánka půjde
    const dite = await save("gab.eventAttendee", { eventId: ev.id, name: "Mája Dvořáková", contactId: rodic.id });
    expect(dite.email).toBe("olga@test.local");

    // vlastní adresa účastníka má přednost a zůstane
    const upr = await saveRecord(T, "gab.eventAttendee", String(dite.id), { ...dite, email: "maja@test.local" }, undefined, client);
    expect(upr.email).toBe("maja@test.local");

    // smazaný e-mail se nevrací (dítě bez vlastní adresy: pozvánka jde přes kontaktní osobu)
    const bez = await saveRecord(T, "gab.eventAttendee", String(dite.id), { ...upr, email: null }, undefined, client);
    expect(bez.email ?? null).toBeNull();
    expect(bez.name).toBe("Mája Dvořáková");

    // subjekt s vlastní adresou: smazání taky vydrží
    const host = await save("gab.subject", { name: "Zdeněk Host", type: "person", email: "zdenek@test.local" });
    const u = await save("gab.eventAttendee", { eventId: ev.id, name: "Zdeněk Host", subjectId: host.id });
    expect(u.email).toBe("zdenek@test.local");
    const u2 = await saveRecord(T, "gab.eventAttendee", String(u.id), { ...u, email: null }, undefined, client);
    expect(u2.email ?? null).toBeNull();
  });

  it("pozvánka zástupci: jeden e-mail se jmény, účast se zadává na stránce", async () => {
    const rodic = await save("gab.subject", { name: "Hana Veselá", type: "person", email: "hana@test.local" });
    const ev = await save("gab.event", { title: "Besídka", allDay: true, start: "2027-12-01T00:00:00Z" });
    const deti = [];
    for (const n of ["Ivan Veselý", "Jitka Veselá"]) deti.push(await save("gab.eventAttendee", { eventId: ev.id, name: n, contactId: rodic.id }));

    await save("int.connection", { code: "TEST-MAIL", name: "Test", kind: "mail", driver: "mailTest", fromEmail: "oddil@test.local", active: true });
    const { sendEventInvite } = await import("@/server/calendar");
    await sendEventInvite(T, String(ev.id), client);
    // jedna zpráva rodiči (sám účastníkem není), v ní obě jména a tlačítko na zadání účasti
    const mails = (await rows("int.mail", { sourceId: String(ev.id) })).filter((m) => m.parentId);
    expect(mails.map((m) => String(m.mailTo))).toEqual(["hana@test.local"]);
    const body = String(mails[0].body);
    expect(body).toContain("• Ivan Veselý");
    expect(body).toContain("• Jitka Veselá");
    expect(body).toContain("Zadat účast");
    // odkazy na odpověď za jednotlivce v e-mailu nejsou, zaškrtává se na stránce
    expect(body).not.toContain("?r=yes](");

    // obě děti mají Odesláno (pozvánka na ně byla ve zprávě rodiče), rodič účastníkem není
    const att = await rows("gab.eventAttendee", { eventId: String(ev.id) });
    expect(att.map((a) => String(a.name)).sort()).toEqual(["Ivan Veselý", "Jitka Veselá"]);
    expect(att.every((a) => a.inviteStatus === "sent" && a.invitedAt)).toBe(true);
    // druhé odeslání už nemá komu: všichni pozvánku mají
    await expect(sendEventInvite(T, String(ev.id), client)).rejects.toThrow();

    // stránka pozvánky: druhý ze sourozenců je v seznamu „Odpovídáte i za“ i se svým klíčem
    const { rsvpInfo, rsvpAnswer } = await import("@/server/event-rsvp");
    const info = (await rsvpInfo(T.tenantId, String(deti[0].token), client))!;
    expect(info.family.map((f) => f.name)).toEqual(["Jitka Veselá"]);
    expect(await rsvpAnswer(T.tenantId, info.family[0].token, { answer: "yes" }, client)).toBe(true);
    expect((await rows("gab.eventAttendee", { eventId: String(ev.id) })).find((a) => a.name === "Jitka Veselá")?.response).toBe("yes");
  });

  it("jméno bez diakritiky se napáruje na subjekt s diakritikou (nezaloží duplicitu)", async () => {
    const ev = await save("gab.event", { title: "Sraz", allDay: true, start: "2027-08-01T00:00:00Z" });
    const subj = await save("gab.subject", { name: "Tomáš Král", type: "person" });
    const ucastnik = await save("gab.eventAttendee", { eventId: ev.id, name: "Tomas Kral" });
    expect(String(ucastnik.subjectId)).toBe(String(subj.id));
    // druhý subjekt nevznikl
    expect((await rows("gab.subject", { name: "Tomas Kral" })).length).toBe(0);
    // dvě shody bez diakritiky: nehádá se, subjekt zůstane prázdný
    await save("gab.subject", { name: "Pavel Nový", type: "person" });
    await save("gab.subject", { name: "Pável Nový", type: "person" });
    const sporny = await save("gab.eventAttendee", { eventId: ev.id, name: "Pavel Novy" });
    expect(sporny.subjectId ?? null).toBeNull();
  });

  it("import: kontaktní osoba založená o řádek výš se napáruje", async () => {
    const ev = await save("gab.event", { title: "Sölden", allDay: true, start: "2027-01-10T00:00:00Z" });
    const { importRecords, parseCsv } = await import("@/server/import");
    const csv = ["Událost;Název;Kontaktní osoba", "Sölden;Veronika Ježková;", "Sölden;Matylda Ježková;Veronika Ježková"].join("\n");
    const done = await importRecords(T, "gab.eventAttendee", parseCsv(csv), { dryRun: false, lang: "cs" }, client);
    expect(done.errors).toEqual([]);
    expect(done.created).toBe(2);
    const att = await rows("gab.eventAttendee", { eventId: String(ev.id) });
    const matylda = att.find((a) => a.name === "Matylda Ježková")!;
    const veronika = att.find((a) => a.name === "Veronika Ježková")!;
    expect(String(matylda.contactId)).toBe(String(veronika.subjectId));
  });

  it("smazání akce řekne, kolik účastníků s ní zmizí", async () => {
    const ev = await save("gab.event", { title: "Výlet", allDay: true, start: "2027-11-01T00:00:00Z" });
    for (const n of ["Alice", "Bob"]) await save("gab.eventAttendee", { eventId: ev.id, name: n });
    const { deleteCheck } = await import("@/server/delete-check");
    const [row] = await deleteCheck(T, "gab.event", [String(ev.id)], client);
    expect(row.ok).toBe(true);
    expect(row.title).toBe("Výlet");
    expect(row.withLines?.find((x) => x.label === "@GAB:Attendees")?.count).toBe(2);
  });
});
