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

  it("pohledávky: kontaktní osobě bez karty odběratele ji akce založí", async () => {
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
    // rodič bez karty odběratele ji dostane (fakturovat jinak nejde), nic se nepřeskočí
    expect(res.skipped).toEqual([]);
    expect(res.created).toBe(2);
    const karty = await rows("ar.customer", {});
    expect(karty.some((c) => String(c.subjectId) === String(rodic.id))).toBe(true);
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
    // rodič sám účastníkem není: tlačítka vlastní účasti v e-mailu nejsou, zaškrtává se na stránce
    expect(body).not.toContain("?r=yes)");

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

  it("účastník bez e-mailu má odkaz na pozvánku k ručnímu poslání", async () => {
    const ev = await save("gab.event", { title: "Beseda", allDay: true, start: "2027-09-01T00:00:00Z" });
    const bez = await save("gab.eventAttendee", { eventId: ev.id, name: "Bez pošty" });
    expect(String(bez.rsvpLink)).toBe(`/rsvp/${T.tenantId}/${String(bez.token)}`);
    // odkaz vede na stránku pozvánky toho účastníka
    const { rsvpInfo } = await import("@/server/event-rsvp");
    expect((await rsvpInfo(T.tenantId, String(bez.token), client))?.name).toBe("Bez pošty");
  });

  it("Odesláno bez času odeslání (z importu) rozesílání nepřeskočí", async () => {
    const ev = await save("gab.event", { title: "Výprava", allDay: true, start: "2027-10-01T00:00:00Z" });
    // stav z importu: Pozvánka = Odesláno, ale žádný čas odeslání → nic neodešlo
    await save("gab.eventAttendee", { eventId: ev.id, name: "Karel Nedoručený", email: "karel@test.local", inviteStatus: "sent" });
    const { inviteAttendees } = await import("@/modules/gab/attendees");
    const tokens = await inTenant(T, async (s) => inviteAttendees(s.sys().api(), String(ev.id), [{ email: "karel@test.local", name: "Karel Nedoručený" }]), client);
    expect([...tokens.keys()]).toEqual(["karel@test.local"]);
    // s časem odeslání se už znovu neposílá
    const att = (await rows("gab.eventAttendee", { eventId: String(ev.id) }))[0];
    // čas odeslání vyplňuje systém (pole jen pro čtení), tady ho dosadíme přímo
    await inTenant(T, async (s) => void (await s.sys().api().update("gab.eventAttendee", String(att.id), { invitedAt: new Date().toISOString() })), client);
    const znovu = await inTenant(T, async (s) => inviteAttendees(s.sys().api(), String(ev.id), [{ email: "karel@test.local", name: "Karel Nedoručený" }]), client);
    expect([...znovu.keys()]).toEqual([]);
  });

  it("zmocněnec je sám účastníkem: jedna zpráva s jeho účastí i jmény zastoupených", async () => {
    const otec = await save("gab.subject", { name: "Tomáš Statný", type: "person", email: "tomas@test.local" });
    const ev = await save("gab.event", { title: "Hory", allDay: true, start: "2027-03-01T00:00:00Z" });
    // syn dědí otcovu adresu (zastupuje ho), otec je účastníkem sám za sebe
    const syn = await save("gab.eventAttendee", { eventId: ev.id, name: "František Statný", contactId: otec.id });
    await save("gab.eventAttendee", { eventId: ev.id, name: "Tomáš Statný", subjectId: otec.id, email: "tomas@test.local" });
    expect(String(syn.email)).toBe("tomas@test.local");

    const { sendEventInvite } = await import("@/server/calendar");
    await sendEventInvite(T, String(ev.id), client);
    const mails = (await rows("int.mail", { sourceId: String(ev.id) })).filter((m) => m.parentId);
    expect(mails.map((m) => String(m.mailTo))).toEqual(["tomas@test.local"]);
    const body = String(mails[0].body);
    // vlastní účast (tlačítka Účast / Neúčast) i syn v seznamu, komu ještě odpovídá
    expect(body).toContain("?r=yes)");
    expect(body).toContain("• František Statný");
    // odkaz vede na jeho vlastní stránku, ne na synovu
    const otecAtt = (await rows("gab.eventAttendee", { eventId: String(ev.id) })).find((a) => a.name === "Tomáš Statný")!;
    expect(body).toContain(String(otecAtt.token));
  });

  it("Účast za sebe i za zastoupené vyplní příjezd a odjezd podle akce", async () => {
    const rodic = await save("gab.subject", { name: "Olga Dlouhá", type: "person", email: "olga@test.local" });
    const ev = await save("gab.event", { title: "Víkend", allDay: true, start: "2027-05-07T00:00:00Z", end: "2027-05-09T00:00:00Z" });
    const ja = await save("gab.eventAttendee", { eventId: ev.id, name: "Olga Dlouhá", subjectId: rodic.id, email: "olga@test.local" });
    const dite = await save("gab.eventAttendee", { eventId: ev.id, name: "Pavla Dlouhá", contactId: rodic.id });
    const { rsvpAnswer } = await import("@/server/event-rsvp");
    expect(await rsvpAnswer(T.tenantId, String(ja.token), { answer: "yes" }, client)).toBe(true);
    expect(await rsvpAnswer(T.tenantId, String(dite.token), { answer: "yes" }, client)).toBe(true);
    const att = await rows("gab.eventAttendee", { eventId: String(ev.id) });
    for (const a of att) {
      expect(a.response).toBe("yes");
      expect(String(a.arriveDate).slice(0, 10)).toBe("2027-05-07");
      expect(String(a.leaveDate).slice(0, 10)).toBe("2027-05-09");
    }
    // Neúčast rozsah zase uklidí
    expect(await rsvpAnswer(T.tenantId, String(dite.token), { answer: "no" }, client)).toBe(true);
    const po = (await rows("gab.eventAttendee", { eventId: String(ev.id) })).find((a) => a.name === "Pavla Dlouhá")!;
    expect(po.arriveDate ?? null).toBeNull();
  });

  it("dílčí úprava účastníka nepřegeneruje klíč odpovědi", async () => {
    const ev = await save("gab.event", { title: "Klíč", allDay: true, start: "2027-04-01T00:00:00Z" });
    const a = await save("gab.eventAttendee", { eventId: ev.id, name: "Klára Klíčová", email: "klara@test.local" });
    const token = String(a.token);
    expect(token).toBeTruthy();
    await inTenant(T, async (s) => void (await s.sys().api().update("gab.eventAttendee", String(a.id), { inviteStatus: "sent", invitedAt: new Date().toISOString() })), client);
    const po = (await rows("gab.eventAttendee", { eventId: String(ev.id) }))[0];
    expect(String(po.token)).toBe(token);
    expect(String(po.rsvpLink)).toContain(token);
  });

  it("kopie akce nese účastníky, ale bez stavu pozvánky a odpovědí", async () => {
    const ev = await save("gab.event", { title: "Sraz 2027", allDay: true, start: "2027-02-01T00:00:00Z" });
    await save("gab.eventAttendee", { eventId: ev.id, name: "Eva Stálá", email: "eva@test.local", inviteStatus: "sent", response: "yes", attended: "yes" });
    const { duplicateRecord } = await import("@/server/duplicate");
    const dup = await duplicateRecord(T, "gab.eventAttendee", String((await rows("gab.eventAttendee", { eventId: String(ev.id) }))[0].id), client);
    const values = dup && "values" in dup ? dup.values : {};
    expect(values.name).toBe("Eva Stálá");
    expect(values.inviteStatus ?? null).toBeNull();
    expect(values.response ?? null).toBeNull();
    expect(values.attended ?? null).toBeNull();
    expect(values.token ?? null).toBeNull();
  });

  it("Mé údaje: kontakty ke čtení, účty si účastník spravuje sám", async () => {
    const subj = await save("gab.subject", { name: "Hana Účtová", type: "person", email: "hana.u@test.local" });
    await save("gab.contact", { subjectId: subj.id, kind: "phone", value: "+420777123456" });
    const ev = await save("gab.event", { title: "Schůze", allDay: true, start: "2027-06-01T00:00:00Z", settleType: "journal", settlePayment: "mutual" });
    const a = await save("gab.eventAttendee", { eventId: ev.id, name: "Hana Účtová", subjectId: subj.id, email: "hana.u@test.local" });
    const { rsvpInfo, rsvpProfile } = await import("@/server/event-rsvp");
    const info = (await rsvpInfo(T.tenantId, String(a.token), client))!;
    expect(info.profile).toMatchObject({ name: "Hana Účtová", email: "hana.u@test.local", phone: "+420777123456", accounts: [] });

    // přidání účtu z pozvánky a druhý účet; vybraný dostane příznak pro vrácení peněz
    expect(await rsvpProfile(T.tenantId, String(a.token), { op: "account", account: "123456789/0100" }, client)).toBeNull();
    expect(await rsvpProfile(T.tenantId, String(a.token), { op: "account", account: "987654321/0800" }, client)).toBeNull();
    const dva = (await rsvpInfo(T.tenantId, String(a.token), client))!.profile.accounts;
    expect(dva.map((x) => x.label).sort()).toEqual(["123456789/0100", "987654321/0800"]);
    expect(dva.filter((x) => x.isDefault).map((x) => x.label)).toEqual(["987654321/0800"]);
    const prvni = dva.find((x) => x.label === "123456789/0100")!;
    expect(await rsvpProfile(T.tenantId, String(a.token), { op: "default", id: prvni.id }, client)).toBeNull();
    expect((await rsvpInfo(T.tenantId, String(a.token), client))!.profile.accounts.filter((x) => x.isDefault).map((x) => x.label)).toEqual(["123456789/0100"]);
    // nesmysl se nepřijme
    expect(await rsvpProfile(T.tenantId, String(a.token), { op: "account", account: "neplatny" }, client)).toBeTruthy();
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

  it("způsob komunikace bez e-mailu: pozvánka ani zástupci nejde, ostatním ano", async () => {
    const ch = async (code: string) => String((await rows("gab.commChannel", { code }))[0].id);
    const wa = await ch("WHATSAPP");
    const mailCh = await ch("EMAIL");
    const { sendEventInvite } = await import("@/server/calendar");
    const person = (name: string, email: string, commChannelId: string | null = null) => save("gab.subject", { name, type: "person", email, commChannelId });
    const ev = await save("gab.event", { title: "Sjezd", allDay: true, start: "2028-02-01T00:00:00Z" });
    const add = (d: Record<string, unknown>) => save("gab.eventAttendee", { eventId: ev.id, ...d });
    const waSubj = await person("Wanda Whats", "wanda@test.local", wa);
    const waParent = await person("Rodič Whats", "rodicwa@test.local", wa);
    const mailParent = await person("Rodič Mail", "rodicmail@test.local", mailCh);
    const waKid = await save("gab.subject", { name: "Dítě Whats", type: "person", commChannelId: wa });
    const empty = await person("Prázdný Způsob", "prazdny@test.local");
    // společná adresa: jeden e-maily nechce, druhá ano
    const he = await person("Manžel Whats", "spolu@test.local", wa);
    const she = await save("gab.subject", { name: "Manželka Mail", type: "person" });
    await add({ subjectId: waSubj.id });
    await add({ name: "Potomek Whats", contactId: waParent.id });
    await add({ subjectId: waKid.id, contactId: mailParent.id });
    await add({ subjectId: empty.id });
    await add({ subjectId: he.id });
    await add({ subjectId: she.id, email: "spolu@test.local" });

    const r = await sendEventInvite(T, String(ev.id), client);
    const mails = (await rows("int.mail", { sourceId: String(ev.id) })).filter((m) => m.parentId);
    expect(mails.map((m) => String(m.mailTo)).sort()).toEqual(["prazdny@test.local", "rodicmail@test.local", "spolu@test.local"]);
    for (const n of ["Wanda Whats", "Potomek Whats", "Manžel Whats"]) expect(r?.message).toContain(n);
    for (const n of ["Dítě Whats", "Prázdný", "Manželka"]) expect(r?.message).not.toContain(n);

    const att = await rows("gab.eventAttendee", { eventId: String(ev.id) });
    const status = Object.fromEntries(att.map((a) => [String(a.name), a.inviteStatus]));
    expect(status).toEqual({ "Wanda Whats": "none", "Potomek Whats": "none", "Manžel Whats": "none", "Dítě Whats": "sent", "Prázdný Způsob": "sent", "Manželka Mail": "sent" });
    const herToken = String(att.find((a) => a.name === "Manželka Mail")!.token);
    expect(String(mails.find((m) => m.mailTo === "spolu@test.local")!.body)).toContain(herToken);

    // zbývají jen ti bez e-mailu → hláška s jejich jmény; odkaz ke zkopírování mají
    await expect(sendEventInvite(T, String(ev.id), client)).rejects.toMatchObject({ label: "@GAB:CommInviteOnly" });
    expect(String(att.find((a) => a.name === "Wanda Whats")!.rsvpLink)).toContain("/rsvp/");
  });

  it("způsob komunikace bez e-mailu: vyúčtování jen ostatním", async () => {
    const wa = String((await rows("gab.commChannel", { code: "WHATSAPP" }))[0].id);
    const a = await save("gab.subject", { name: "Viktor Whats", type: "person", email: "viktor@test.local", commChannelId: wa });
    const b = await save("gab.subject", { name: "Monika Mail", type: "person", email: "monika@test.local" });
    const ev = await save("gab.event", { title: "Voda", allDay: true, start: "2028-03-01T00:00:00Z", settleType: "invoice" });
    const pa = await save("gab.eventAttendee", { eventId: ev.id, subjectId: a.id, response: "yes" });
    const pb = await save("gab.eventAttendee", { eventId: ev.id, subjectId: b.id, response: "yes" });
    await save("gab.eventExpense", { eventId: ev.id, payerId: pb.id, date: "2028-03-01", description: "Lodě", amount: "200" });
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    await inTenant(T, (s) => s.sys().api().update("gab.event", String(ev.id), { settledAt: "2028-03-02T00:00:00Z" }), client);
    const { sendAttendeeSettlement, sendEventSettlement } = await import("@/server/event-settlement");
    const r = await sendEventSettlement(T, String(ev.id), client);
    expect(r?.message).toContain("Viktor Whats");
    const mails = (await rows("int.mail", { sourceId: String(ev.id) })).filter((m) => m.parentId);
    expect(mails.map((m) => String(m.mailTo))).toEqual(["monika@test.local"]);
    await expect(sendAttendeeSettlement(T, String(pa.id), client)).rejects.toMatchObject({ label: "@GAB:CommSettleOnly" });
  });
});
