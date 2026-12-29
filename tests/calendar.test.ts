/**
 * Kalendář: opakování (i přes přechod času), .ics tam a zpět, uložení události, import, výskyty a pozvánka.
 */
import { describe, expect, it } from "vitest";
import { buildIcs, occurrences, parseIcs, pragueDay, pragueToUtc } from "@/modules/gab/ics";
import { DEFAULT_HOLIDAYS } from "@/lib/holidays";

const days = (o: { start: Date }[]) => o.map((x) => pragueDay(x.start));

describe("kalendář – opakování podle víkendu a svátku", () => {
  it("víkend: 2. víkend v září (sobota i neděle) drží pořadí víkendu, ne datum", () => {
    // so 12. 9. 2026 = 2. sobota září
    const sat = occurrences({ title: "Drakiáda", allDay: true, start: pragueToUtc(2026, 9, 12).toISOString(), repeat: "yearly", repeatBy: "weekend" }, new Date("2026-01-01"), new Date("2030-01-01"));
    expect(days(sat)).toEqual(["2026-09-12", "2027-09-11", "2028-09-09", "2029-09-08"]);
    // ne 13. 9. 2026 → neděle téhož víkendu
    const sun = occurrences({ title: "x", allDay: true, start: pragueToUtc(2026, 9, 13).toISOString(), repeat: "yearly", repeatBy: "weekend" }, new Date("2026-01-01"), new Date("2028-01-01"));
    expect(days(sun)).toEqual(["2026-09-13", "2027-09-12"]);
    // pátek před posledním víkendem měsíce, měsíčně
    const fri = occurrences({ title: "x", start: pragueToUtc(2026, 1, 30, 17).toISOString(), repeat: "monthly", repeatBy: "weekend" }, new Date("2026-01-01"), new Date("2026-04-01"));
    expect(days(fri)).toEqual(["2026-01-30", "2026-02-27", "2026-03-27"]);
  });

  it("svátek: pátek před Velikonocemi i den po pevném svátku, upravené výskyty vynechá", () => {
    const cz = DEFAULT_HOLIDAYS;
    // čt 2. 4. 2026 = den před Velkým pátkem (3. 4. 2026)
    const easter = occurrences({ title: "Velikonoční výprava", allDay: true, start: pragueToUtc(2026, 4, 2).toISOString(), repeat: "yearly", repeatBy: "holiday" }, new Date("2026-01-01"), new Date("2029-01-01"), cz);
    expect(days(easter)).toEqual(["2026-04-02", "2027-03-25", "2028-04-13"]);
    // 29. 10. = den po 28. říjnu
    const oct = occurrences({ title: "x", allDay: true, start: pragueToUtc(2026, 10, 29).toISOString(), repeat: "yearly", repeatBy: "holiday" }, new Date("2026-01-01"), new Date("2028-01-01"), cz);
    expect(days(oct)).toEqual(["2026-10-29", "2027-10-29"]);
    // bez svátků = stejné datum; vynechaný výskyt
    const plain = occurrences({ title: "x", allDay: true, start: pragueToUtc(2026, 4, 2).toISOString(), repeat: "yearly", repeatBy: "holiday", skip: ["2027-04-02"] }, new Date("2026-01-01"), new Date("2029-01-01"));
    expect(days(plain)).toEqual(["2026-04-02", "2028-04-02"]);
    // .ics: víkend / svátek jako RDATE, vynechaný výskyt u data jako EXDATE
    expect(buildIcs([{ title: "x", allDay: true, start: pragueToUtc(2026, 9, 12).toISOString(), repeat: "yearly", repeatBy: "weekend" }])).toContain("RDATE;VALUE=DATE:20270911,");
    expect(buildIcs([{ title: "x", allDay: true, start: pragueToUtc(2026, 9, 12).toISOString(), repeat: "yearly", skip: ["2027-09-12"] }])).toContain("EXDATE;VALUE=DATE:20270912");
    // upravený první výskyt řady podle víkendu: DTSTART vynechat, další roky zůstanou
    const first = buildIcs([{ title: "x", allDay: true, start: pragueToUtc(2026, 9, 12).toISOString(), repeat: "yearly", repeatBy: "weekend", skip: ["2026-09-12"] }]);
    expect(first).toContain("RDATE;VALUE=DATE:20270911,");
    expect(first).toContain("EXDATE;VALUE=DATE:20260912");
  });
});

describe("kalendář – opakování a .ics", () => {
  it("pražský čas: zimní i letní posun", () => {
    expect(pragueToUtc(2026, 1, 15, 9).toISOString()).toBe("2026-01-15T08:00:00.000Z");
    expect(pragueToUtc(2026, 7, 15, 9).toISOString()).toBe("2026-07-15T07:00:00.000Z");
    expect(pragueDay(new Date("2026-03-31T22:30:00Z"))).toBe("2026-04-01");
  });

  it("týdenní schůzka drží 9:00 i po přechodu na letní čas, do data včetně", () => {
    const e = { title: "Porada", start: pragueToUtc(2026, 3, 16, 9).toISOString(), end: pragueToUtc(2026, 3, 16, 10).toISOString(), repeat: "weekly" as const, repeatUntil: "2026-04-06" };
    const occ = occurrences(e, new Date("2026-01-01"), new Date("2027-01-01"));
    expect(occ.map((o) => o.start.toISOString())).toEqual(["2026-03-16T08:00:00.000Z", "2026-03-23T08:00:00.000Z", "2026-03-30T07:00:00.000Z", "2026-04-06T07:00:00.000Z"]);
    expect(occ[2].end.getTime() - occ[2].start.getTime()).toBe(3_600_000);
  });

  it("měsíční 31. přeskočí kratší měsíce, každé 2 týdny, jednorázová jen v rozmezí", () => {
    const m = occurrences({ title: "Uzávěrka", start: pragueToUtc(2026, 1, 31, 8).toISOString(), repeat: "monthly" }, new Date("2026-01-01"), new Date("2026-06-01"));
    expect(m.map((o) => pragueDay(o.start))).toEqual(["2026-01-31", "2026-03-31", "2026-05-31"]);
    const w2 = occurrences({ title: "x", start: pragueToUtc(2026, 1, 5, 8).toISOString(), repeat: "weekly", repeatEvery: 2 }, new Date("2026-01-01"), new Date("2026-02-15"));
    expect(w2.map((o) => pragueDay(o.start))).toEqual(["2026-01-05", "2026-01-19", "2026-02-02"]);
    expect(occurrences({ title: "x", start: "2026-05-01T08:00:00Z" }, new Date("2026-06-01"), new Date("2026-07-01"))).toEqual([]);
  });

  it(".ics tam a zpět: celodenní, opakování, diakritika a dlouhé řádky", () => {
    const ics = buildIcs(
      [
        { id: "a", title: "Výroční schůze, sál; 2. patro", start: pragueToUtc(2026, 12, 12, 18).toISOString(), end: pragueToUtc(2026, 12, 12, 20).toISOString(), location: "Klubovna", description: "Řádek 1\nŘádek 2 " + "dlouhý text ".repeat(20), repeat: "yearly", repeatUntil: "2030-12-31" },
        { id: "b", title: "Tábor", allDay: true, start: pragueToUtc(2026, 7, 1).toISOString(), end: pragueToUtc(2026, 7, 14, 23, 59, 59).toISOString() },
      ],
      { name: "Oddíl" },
    );
    expect(ics).toContain("DTSTART;VALUE=DATE:20260701");
    expect(ics).toContain("DTEND;VALUE=DATE:20260715");
    expect(ics).toContain("RRULE:FREQ=YEARLY;UNTIL=");
    expect(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    const back = parseIcs(ics);
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({ uid: "a@shanon", title: "Výroční schůze, sál; 2. patro", location: "Klubovna", repeat: "yearly", repeatUntil: "2030-12-31", allDay: false });
    expect(back[0].description).toContain("Řádek 1\nŘádek 2");
    expect(back[0].start).toBe(pragueToUtc(2026, 12, 12, 18).toISOString());
    expect(back[1]).toMatchObject({ allDay: true, start: pragueToUtc(2026, 7, 1).toISOString() });
    expect(pragueDay(new Date(back[1].end!))).toBe("2026-07-14");
  });

  it("import z Google: TZID místní čas, COUNT → do data, zrušené a upravené výskyty vynechá", () => {
    const g = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:g1@google.com",
      "DTSTART;TZID=Europe/Prague:20260105T170000",
      "DTEND;TZID=Europe/Prague:20260105T183000",
      "RRULE:FREQ=WEEKLY;COUNT=3",
      "SUMMARY:Trénink",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:g1@google.com",
      "RECURRENCE-ID;TZID=Europe/Prague:20260112T170000",
      "DTSTART;TZID=Europe/Prague:20260112T180000",
      "SUMMARY:Trénink (posunutý)",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:g2@google.com",
      "STATUS:CANCELLED",
      "DTSTART:20260110T100000Z",
      "SUMMARY:Zrušeno",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const ev = parseIcs(g);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ uid: "g1@google.com", title: "Trénink", repeat: "weekly", repeatUntil: "2026-01-19", start: "2026-01-05T16:00:00.000Z", end: "2026-01-05T17:30:00.000Z" });
  });
});

describe("datum a čas z textu", () => {
  it("český i ISO zápis v pražském čase, s posunem jak je, nesmysl = null", async () => {
    const { parsePragueDateTime } = await import("@/lib/prague");
    expect(parsePragueDateTime("15. 1. 2027 9:00")?.toISOString()).toBe("2027-01-15T08:00:00.000Z");
    expect(parsePragueDateTime("6.7.2027 17:30")?.toISOString()).toBe("2027-07-06T15:30:00.000Z");
    expect(parsePragueDateTime("2027-07-06 17:30")?.toISOString()).toBe("2027-07-06T15:30:00.000Z");
    expect(parsePragueDateTime("2027-07-06")?.toISOString()).toBe("2027-07-05T22:00:00.000Z");
    expect(parsePragueDateTime("2027-07-06T15:30:00.000Z")?.toISOString()).toBe("2027-07-06T15:30:00.000Z");
    expect(parsePragueDateTime("zítra")).toBeNull();
  });
});

describe("kalendář – databáze", () => {
  it("výchozí kalendář, uložení, import .ics, výskyty a pozvánka každému zvlášť", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords, getRecord, inTenant } = await import("@/server/data");
    const { calendarItems, sendEventInvite } = await import("@/server/calendar");
    const { calendarHandlers } = await import("@/modules/gab/calendar");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-cal-${run}`, name: "C", adminEmail: `cal-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "ar", "int"], company: { code: "C", name: "Oddíl" } })).ctx;

    const cals = (await listRecords(T, "gab.calendar", {}, client)).rows;
    expect(cals).toHaveLength(1);
    expect(cals[0]).toMatchObject({ name: "Firemní kalendář", isDefault: true });

    // bez kalendáře = výchozí, UID doplněné, konec před začátkem neprojde
    const start = pragueToUtc(2027, 1, 4, 9).toISOString();
    const ev = await saveRecord(T, "gab.event", null, { title: "Porada vedoucích", start, end: pragueToUtc(2027, 1, 4, 10).toISOString(), repeat: "weekly", repeatUntil: "2027-01-25" }, undefined, client);
    expect(ev.calendarId).toBe(cals[0].id);
    expect(String(ev.uid)).toMatch(/@shanon$/);
    await expect(saveRecord(T, "gab.event", null, { title: "Zpět", start, end: "2027-01-01T00:00:00Z" }, undefined, client)).rejects.toThrow();

    const occ = (await calendarItems(T, new Date("2027-01-01"), new Date("2027-02-01")))!;
    expect(occ.filter((o) => o.id === ev.id).map((o) => pragueDay(new Date(o.start)))).toEqual(["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"]);

    // import .ics: nové založí, stejné UID podruhé aktualizuje
    const ics = buildIcs([{ uid: "imp-1@x", title: "Tábor", allDay: true, start: pragueToUtc(2027, 7, 1).toISOString(), end: pragueToUtc(2027, 7, 10, 23, 59, 59).toISOString() }]);
    const imp = (data: string) =>
      inTenant(T, async (s) => calendarHandlers["gab.calendar"].actions!.importIcs(s.sys().eventCtx("gab.calendar"), cals[0], { name: "x.ics", data: Buffer.from(data) }), client);
    expect((await imp(ics))?.message).toContain("1");
    await imp(ics.replace("SUMMARY:Tábor", "SUMMARY:Letní tábor"));
    const camps = (await listRecords(T, "gab.event", { filter: { uid: "imp-1@x" } }, client)).rows;
    expect(camps).toHaveLength(1);
    expect(camps[0].title).toBe("Letní tábor");

    // import seznamu událostí do kalendáře (Excel / CSV): datum a čas v pražském čase, opakování popiskem
    const { importRecords, parseCsv } = await import("@/server/import");
    const csv = parseCsv("Název;Začátek;Konec;Místo;Opakování;Opakovat do\nSchůzka rodičů;15. 1. 2027 18:00;15. 1. 2027 19:30;Klubovna;;\nTrénink;2027-07-06 17:00;;Hřiště;Týdně;31. 8. 2027\n");
    const rep = await importRecords(T, "gab.event", csv, { dryRun: false, lang: "cs", fixed: { calendarId: cals[0].id } }, client);
    expect(rep.errors).toEqual([]);
    expect(rep.created).toBe(2);
    const meet = (await listRecords(T, "gab.event", { filter: { title: "Schůzka rodičů" } }, client)).rows[0];
    expect(new Date(String(meet.start)).toISOString()).toBe(pragueToUtc(2027, 1, 15, 18).toISOString());
    expect(new Date(String(meet.end)).toISOString()).toBe(pragueToUtc(2027, 1, 15, 19, 30).toISOString());
    const train = (await listRecords(T, "gab.event", { filter: { title: "Trénink" } }, client)).rows[0];
    expect(new Date(String(train.start)).toISOString()).toBe(pragueToUtc(2027, 7, 6, 17).toISOString());
    expect([train.repeat, String(train.repeatUntil).slice(0, 10), train.calendarId]).toEqual(["weekly", "2027-08-31", cals[0].id]);

    // pozvánka: seznam Vedoucí + adresa navíc → každému vlastní e-mail s .ics
    await saveRecord(T, "int.connection", null, { code: "TEST-MAIL", name: "Test", kind: "mail", driver: "mailTest", fromEmail: "oddil@test.local", active: true }, undefined, client);
    const list = await saveRecord(T, "gab.mailingList", null, { name: "Vedoucí" }, undefined, client);
    for (const email of ["jana@oddil.cz", "petr@oddil.cz"]) await saveRecord(T, "gab.mailingListMember", null, { listId: list.id, email }, undefined, client);
    const { listEmails } = await import("@/server/share-mail");
    await expect(listEmails({ ...T, perms: { admin: false, levels: {} } as never }, String(list.id))).rejects.toThrow();
    const off = await saveRecord(T, "gab.mailingList", null, { name: "Starý", active: false }, undefined, client);
    await saveRecord(T, "gab.mailingListMember", null, { listId: off.id, email: "x@oddil.cz" }, undefined, client);
    expect((await listEmails(T, String(off.id))).emails).toEqual([]);
    await saveRecord(T, "gab.event", String(ev.id), { listId: list.id, attendees: "host@jinde.cz" }, undefined, client);
    const r = await sendEventInvite(T, String(ev.id), client);
    expect(r?.message).toContain("3");
    const mails = (await listRecords(T, "int.mail", { filter: { sourceId: String(ev.id) }, pageSize: 50 }, client)).rows;
    const kids = mails.filter((m) => m.parentId);
    expect(kids.map((m) => String(m.mailTo)).sort()).toEqual(["host@jinde.cz", "jana@oddil.cz", "petr@oddil.cz"]);
    expect(kids.every((m) => m.status === "sent")).toBe(true);
    const files = await client.sysDocuRef.count({ where: { objectId: "int.mail", recordId: String(mails.find((m) => !m.parentId)!.id) } });
    expect(files).toBe(1);
    const after = await getRecord(T, "gab.event", String(ev.id), client);
    expect(after?.invitedAt).toBeTruthy();
    expect(Number(after?.sequence)).toBe(0); // samo rozeslání verzi nezvyšuje, jen změna akce

    // účastníci: každý pozvaný s klíčem; v jeho e-mailu tlačítka Účast / Částečná účast / Neúčast a přidání do kalendáře
    const att = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) }, pageSize: 50 }, client)).rows;
    expect(att.map((x) => [x.email, x.response, x.attended]).sort()).toEqual([["host@jinde.cz", "none", "unknown"], ["jana@oddil.cz", "none", "unknown"], ["petr@oddil.cz", "none", "unknown"]]);
    const jana = att.find((x) => x.email === "jana@oddil.cz")!;
    const janaMail = kids.find((m) => m.mailTo === "jana@oddil.cz")!;
    expect(String(janaMail.body)).toContain(`/rsvp/${T.tenantId}/${jana.token}?r=partial`);
    expect(String(janaMail.body)).toContain("calendar.google.com");
    const { documentMailHtml, mailPlainText } = await import("@/server/mail-templates");
    const html = documentMailHtml({ company: "Oddíl", text: String(janaMail.body), contacts: [], note: "" });
    expect(html.match(/<a href="[^"]*\/rsvp\//g)).toHaveLength(4); // 3 odpovědi + .ics
    expect(mailPlainText(String(janaMail.body))).toContain(`Účast: `);
    // odpověď z veřejné stránky; po skončení akce už ne
    const { rsvpAnswer, rsvpInfo, rsvpIcs } = await import("@/server/event-rsvp");
    const info = (await rsvpInfo(T.tenantId, String(jana.token), client))!;
    expect([info.title, info.response, info.closed]).toEqual(["Porada vedoucích", "none", false]);
    const past = await saveRecord(T, "gab.event", null, { title: "Loňská akce", start: "2025-05-01T10:00:00Z" }, undefined, client);
    const pastAtt = await saveRecord(T, "gab.eventAttendee", null, { eventId: past.id, email: "jana@oddil.cz" }, undefined, client);
    expect(await rsvpAnswer(T.tenantId, String(pastAtt.token), { answer: "yes" }, client)).toBe(false);
    expect(await rsvpInfo(T.tenantId, "neplatny-klic-0123456789", client)).toBeNull();
    expect((await rsvpIcs(T.tenantId, String(jana.token), client))!.data).toContain("BEGIN:VEVENT");
    // tábor na tři dny: přílohy události jdou s pozvánkou, odpovědi oznámí kalendář e-mailem
    const { addFile } = await import("@/server/docuref");
    const { pragueDay: pd } = await import("@/modules/gab/ics");
    const d0 = new Date(Date.now() + 7 * 86400_000);
    const days3 = [0, 1, 2].map((i) => pd(new Date(d0.getTime() + i * 86400_000)));
    await saveRecord(T, "gab.calendar", String(cals[0].id), { notifyEmail: "vedouci@oddil.cz" }, undefined, client);
    const camp = await saveRecord(T, "gab.event", null, { title: "Tábor", allDay: true, start: d0.toISOString(), end: new Date(d0.getTime() + 2 * 86400_000).toISOString(), attendees: "jana@oddil.cz; petr@oddil.cz; host@jinde.cz" }, undefined, client);
    expect((await getRecord(T, "gab.event", String(camp.id), client))!.organizer).toBe(T.userId);
    await addFile(T, "gab.event", String(camp.id), { name: "propozice.pdf", type: "application/pdf", data: Buffer.from("%PDF-1.4 propozice") }, client);
    // logo akce (obrázkové pole) do pozvánky jako obrázek v textu, ne jako příloha
    const logoPng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
    await (await import("@/server/docuref")).setImage(T, "gab.event", String(camp.id), "logo", { name: "logo.png", type: "image/png", data: logoPng }, client);
    await sendEventInvite(T, String(camp.id), client);
    const campMail = (await listRecords(T, "int.mail", { filter: { sourceId: String(camp.id) }, pageSize: 50 }, client)).rows.find((m) => !m.parentId)!;
    const campFiles = await client.sysDocuRef.findMany({ where: { objectId: "int.mail", recordId: String(campMail.id) }, select: { name: true } });
    expect(campFiles.map((f) => f.name).sort()).toEqual(["pozvanka.ics", "propozice.pdf"]);
    const logoLine = `![Tábor](http://localhost/rsvp/x/y/img/logo?v=1)`;
    expect(documentMailHtml({ company: "Oddíl", text: `${logoLine}\n\nAhoj`, contacts: [], note: "" })).toContain('<img src="http://localhost/rsvp/x/y/img/logo?v=1" alt="Tábor"');
    expect(mailPlainText(`${logoLine}\n\nAhoj`).trim()).toBe("Ahoj");
    const ca = Object.fromEntries((await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(camp.id) }, pageSize: 50 }, client)).rows.map((x) => [String(x.email), x]));
    expect(Object.values(ca).map((x) => x.inviteStatus)).toEqual(["sent", "sent", "sent"]);
    // podruhé nikomu (všichni mají), dokud se akce nezmění nebo se účastník neoznačí Poslat znovu
    await expect(sendEventInvite(T, String(camp.id), client)).rejects.toMatchObject({ label: "@GAB:EventAllInvited" });

    expect(await rsvpAnswer(T.tenantId, String(ca["jana@oddil.cz"].token), { answer: "yes" }, client)).toBe(true);
    expect(await rsvpAnswer(T.tenantId, String(ca["petr@oddil.cz"].token), { answer: "partial", note: "bez večeře", arrive: days3[1], leave: days3[2] }, client)).toBe(true);
    expect(await rsvpAnswer(T.tenantId, String(ca["petr@oddil.cz"].token), { answer: "partial", arrive: "2020-01-01", leave: days3[2] }, client)).toBe(false);
    expect(await rsvpAnswer(T.tenantId, String(ca["host@jinde.cz"].token), { answer: "partial", arrive: days3[2], leave: days3[0] }, client)).toBe(false);
    expect(await rsvpAnswer(T.tenantId, String(ca["host@jinde.cz"].token), { answer: "maybe" }, client)).toBe(false);
    const petr = (await getRecord(T, "gab.eventAttendee", String(ca["petr@oddil.cz"].id), client))!;
    expect([petr.response, petr.responseNote, String(petr.arriveDate).slice(0, 10), String(petr.leaveDate).slice(0, 10)]).toEqual(["partial", "bez večeře", days3[1], days3[2]]);
    expect((await rsvpInfo(T.tenantId, String(ca["petr@oddil.cz"].token), client))!.days).toEqual(days3);
    const notices = (await listRecords(T, "int.mail", { filter: { mailTo: "vedouci@oddil.cz" }, pageSize: 50 }, client)).rows;
    expect(notices.map((m) => String(m.subject).split(" – ")[1]).sort()).toEqual(["Účast", "Částečná účast (" + [days3[1], days3[2]].map((d) => `${Number(d.slice(8, 10))}. ${Number(d.slice(5, 7))}.`).join("–") + ")"].sort());

    // výdaje přímo na stránce pozvánky: výdaj s účtenkou za všechny, jízda autem za vybrané, smazání vlastního
    const { rsvpExpense, rsvpExpenseDelete } = await import("@/server/event-rsvp");
    const jt = String(ca["jana@oddil.cz"].token);
    const pt = String(ca["petr@oddil.cz"].token);
    expect((await rsvpInfo(T.tenantId, jt, client))!.expenses).toBeNull();
    expect(await rsvpExpense(T.tenantId, jt, { description: "Nákup", amount: "300", forAll: true, attendeeIds: [] }, [], client)).toMatch(/nejde/);
    await saveRecord(T, "gab.event", String(camp.id), { expensePortal: "company", carRate: "5.90", fuelPrice: "44.50" }, undefined, client);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
    expect(await rsvpExpense(T.tenantId, jt, { description: "", amount: "300", forAll: true, attendeeIds: [] }, [], client)).toMatch(/Doplňte/);
    expect(await rsvpExpense(T.tenantId, jt, { description: "Nákup", amount: "300", forAll: true, attendeeIds: [] }, [{ name: "x.exe", type: "", data: Buffer.from("MZ") }], client)).toMatch(/není PDF/);
    expect(await rsvpExpense(T.tenantId, jt, { description: "Nákup jídla", amount: "300,50", forAll: true, attendeeIds: [], date: days3[0] }, [{ name: "a.png", type: "image/png", data: png }, { name: "b.png", type: "image/png", data: png }], client)).toBeNull();
    expect(await rsvpExpense(T.tenantId, pt, { kind: "car", description: "Praha – tábor", amount: "", km: "100", consumption: "7", fuelPrice: "40", forAll: false, attendeeIds: [String(ca["jana@oddil.cz"].id), String(ca["petr@oddil.cz"].id), "cizi"] }, [], client)).toBeNull();
    expect(await rsvpExpense(T.tenantId, pt, { kind: "car", description: "Zpět", amount: "", km: "0", forAll: true, attendeeIds: [] }, [], client)).toMatch(/kilometry/);
    const je = (await rsvpInfo(T.tenantId, jt, client))!.expenses!;
    expect(je.mine.map((x) => [x.description, x.amount, x.date, x.forAll, x.files])).toEqual([["Nákup jídla", "300.50", days3[0], true, 2]]);
    const pe = (await rsvpInfo(T.tenantId, pt, client))!.expenses!;
    // 100 × 5,90 + 100 × 7 / 100 × 40 (skutečná cena paliva) = 590 + 280
    expect(pe.mine.map((x) => [x.ride, Number(x.amount), x.forAll, x.people.sort()])).toEqual([["100 km", 870, false, ["jana@oddil.cz", "petr@oddil.cz"]]]);
    expect(await rsvpExpenseDelete(T.tenantId, pt, je.mine[0].id, client)).toBe(false); // cizí výdaj
    expect(await rsvpExpenseDelete(T.tenantId, jt, je.mine[0].id, client)).toBe(true);
    expect((await rsvpInfo(T.tenantId, jt, client))!.expenses!.mine).toEqual([]);

    // změna akce po rozeslání: vyšší verze, všichni Změna k odeslání, pošle se jim aktualizace; odpovědi zůstanou
    await saveRecord(T, "gab.event", String(camp.id), { location: "Louka u lesa" }, undefined, client);
    expect(Number((await getRecord(T, "gab.event", String(camp.id), client))!.sequence)).toBe(1);
    const changed = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(camp.id) }, pageSize: 50 }, client)).rows;
    expect(changed.map((x) => x.inviteStatus)).toEqual(["changed", "changed", "changed"]);
    await sendEventInvite(T, String(camp.id), client);
    const ca2 = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(camp.id) }, pageSize: 50 }, client)).rows;
    expect(ca2.map((x) => [x.email, x.response, x.inviteStatus]).sort()).toEqual([["host@jinde.cz", "none", "sent"], ["jana@oddil.cz", "yes", "sent"], ["petr@oddil.cz", "partial", "sent"]]);
    // Poslat znovu jen Janě
    const { runAction } = await import("@/server/data");
    await runAction(T, "gab.eventAttendee", String(ca["jana@oddil.cz"].id), "resend", client);
    const before = (await listRecords(T, "int.mail", { filter: { sourceId: String(camp.id) }, pageSize: 100 }, client)).total;
    await sendEventInvite(T, String(camp.id), client);
    expect((await listRecords(T, "int.mail", { filter: { sourceId: String(camp.id) }, pageSize: 100 }, client)).total).toBe(before + 2); // hromadná + Jana

    // opakovaná akce s potvrzováním termínů: dávka založí termín K potvrzení, pozvánky až po potvrzení
    await saveRecord(T, "gab.calendar", String(cals[0].id), { remindDays: 10, confirmRecurring: true }, undefined, client);
    const weekly = await saveRecord(T, "gab.event", null, { title: "Schůzka družiny", start: new Date(Date.now() + 2 * 86400_000).toISOString(), repeat: "weekly", attendees: "jana@oddil.cz" }, undefined, client);
    const { eventReminders } = await import("@/modules/gab/calendar");
    const msg = await inTenant(T, (s) => eventReminders(s.sys().eventCtx("gab.event")), client);
    // do horizontu se podle dnešního data vejdou i termíny jiné řady; počet termínů této řady je níž
    expect(msg).toMatch(/potvrzení: [1-9]/);
    const terms = (await listRecords(T, "gab.event", { filter: { parentId: String(weekly.id) }, pageSize: 50 }, client)).rows;
    expect(terms.map((x) => x.state)).toEqual(["toConfirm", "toConfirm"]);
    await expect(sendEventInvite(T, String(terms[0].id), client)).rejects.toMatchObject({ label: "@GAB:EventConfirmFirst" });
    await runAction(T, "gab.event", String(terms[0].id), "confirm", client);
    await sendEventInvite(T, String(terms[0].id), client);
    // druhý běh: termíny už jsou, nic nového k potvrzení; Tábor má pozvánky odeslané
    expect(await inTenant(T, (s) => eventReminders(s.sys().eventCtx("gab.event")), client)).toMatch(/potvrzení: 0/);

    // skutečná účast podle odpovědí (ručně zadaná zůstane), pak revize: Jana nepřišla
    await saveRecord(T, "gab.eventAttendee", String(ca["host@jinde.cz"].id), { attended: "yes" }, undefined, client);
    await runAction(T, "gab.event", String(camp.id), "presenceFromResponses", client);
    const ca3 = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(camp.id) }, pageSize: 50 }, client)).rows;
    expect(ca3.map((x) => [x.email, x.attended]).sort()).toEqual([["host@jinde.cz", "yes"], ["jana@oddil.cz", "yes"], ["petr@oddil.cz", "partial"]]);

    // svátky z výchozího nastavení, opakování ke svátku, jeden výskyt upravený a jeden zrušený
    const hol = (await listRecords(T, "gab.holiday", { pageSize: 50 }, client)).rows;
    expect(hol.length).toBeGreaterThanOrEqual(13);
    const trip = await saveRecord(T, "gab.event", null, { title: "Velikonoční výprava", allDay: true, start: pragueToUtc(2027, 3, 25).toISOString(), repeat: "yearly", repeatBy: "holiday" }, undefined, client);
    const range = async () => (await calendarItems(T, new Date("2027-01-01"), new Date("2030-01-01")))!.filter((o) => o.title.startsWith("Velikonoční")).map((o) => pragueDay(new Date(o.start)));
    expect(await range()).toEqual(["2027-03-25", "2028-04-13", "2029-03-29"]);
    const editOcc = (date: string) =>
      inTenant(T, async (s) => calendarHandlers["gab.event"].actions!.editOccurrence(s.sys().eventCtx("gab.event"), trip, undefined, { date }), client);
    const moved = await editOcc("2028-04-13");
    expect(await editOcc("2028-04-13")).toEqual(moved);
    await expect(editOcc("2028-04-14")).rejects.toThrow();
    await saveRecord(T, "gab.event", moved!.open!.id, { start: pragueToUtc(2028, 4, 12).toISOString(), end: pragueToUtc(2028, 4, 12, 23, 59).toISOString() }, undefined, client);
    const gone = await editOcc("2029-03-29");
    await saveRecord(T, "gab.event", gone!.open!.id, { cancelled: true }, undefined, client);
    expect(await range()).toEqual(["2027-03-25", "2028-04-12"]);
    const holidays = await (await import("@/server/calendar")).holidayDays(T, "2027-03-01", "2027-03-31");
    expect(holidays).toEqual({ "2027-03-26": "Velký pátek", "2027-03-29": "Velikonoční pondělí" });

    // pozvánka jen ručně přidaným účastníkům (bez seznamu i adres): e-mail z řádku nebo ze subjektu
    const solo = await saveRecord(T, "gab.event", null, { title: "Schůzka rady", start: pragueToUtc(2027, 5, 3, 18).toISOString(), end: pragueToUtc(2027, 5, 3, 19).toISOString() }, undefined, client);
    await expect(sendEventInvite(T, String(solo.id), client)).rejects.toMatchObject({ label: "@GAB:EventNoInvitees" });
    const zuzana = await saveRecord(T, "gab.subject", null, { name: "Zuzana Malá", type: "person", email: "zuzana@oddil.cz", birthDate: "2015-05-04" }, undefined, client);
    await saveRecord(T, "gab.subject", null, { name: "Tomáš Velký", type: "person" }, undefined, client);
    await saveRecord(T, "gab.eventAttendee", null, { eventId: solo.id, subjectId: zuzana.id, name: "Zuzana Malá" }, undefined, client);
    await saveRecord(T, "gab.eventAttendee", null, { eventId: solo.id, name: "Host", email: "host2@jinde.cz" }, undefined, client);
    await sendEventInvite(T, String(solo.id), client);
    const soloAtt = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(solo.id) }, pageSize: 50 }, client)).rows;
    expect(soloAtt.map((a) => [a.email, a.inviteStatus]).sort()).toEqual([["host2@jinde.cz", "sent"], ["zuzana@oddil.cz", "sent"]]);

    // účastníkům dodavatel + odběratel (bez modulu ap jen odběratel), podruhé nic nového
    const { attendeePartners } = await import("@/modules/gab/attendees");
    const p1 = await inTenant(T, (s) => attendeePartners(s.sys().api(), String(solo.id), T.modules), client);
    expect(p1).toMatchObject({ customers: 2, skipped: [] });
    const p2 = await inTenant(T, (s) => attendeePartners(s.sys().api(), String(solo.id), T.modules), client);
    expect(p2).toMatchObject({ vendors: 0, customers: 0, portal: 0 });
    const hostSubj = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(solo.id) }, pageSize: 50 }, client)).rows.find((a) => a.email === "host2@jinde.cz");
    expect(hostSubj?.subjectId).toBeTruthy();

    // narozeniny a svátky z adresáře: jen u kalendáře se zapnutou volbou, svátek podle křestního jména
    const may = async () => (await calendarItems(T, pragueToUtc(2027, 3, 1), pragueToUtc(2027, 6, 1)))!.filter((o) => o.kind);
    expect(await may()).toEqual([]);
    await saveRecord(T, "gab.calendar", String(cals[0].id), { birthdays: true, nameDays: true }, undefined, client);
    const got = (await may()).map((o) => [pragueDay(new Date(o.start)), o.kind, o.title]);
    expect(got).toEqual(
      expect.arrayContaining([
        ["2027-05-04", "birthday", "Narozeniny: Zuzana Malá (12)"],
        ["2027-03-07", "nameDay", "Jmeniny: Tomáš Velký"],
      ]),
    );
  }, 120_000);
});
