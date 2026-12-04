import { describe, expect, it } from "vitest";
import { parseRecipients, withButton } from "@/server/share-mail";
import { documentMailHtml, mailPlainText } from "@/server/mail-templates";

describe("odkaz ke sdílení e-mailem", () => {
  it("adresy oddělené středníkem, čárkou i řádkem, bez duplicit, neplatné zvlášť", () => {
    expect(parseRecipients("Jana@Example.cz; petr@example.cz,\njana@example.cz; Eva <eva@example.cz>; spatne")).toEqual({
      emails: ["jana@example.cz", "petr@example.cz", "eva@example.cz"],
      invalid: ["spatne"],
    });
  });
  it("samostatný odkaz = tlačítko v HTML, v textu „popisek: odkaz“", () => {
    const url = "https://shanon.example/fregata/clenstvi";
    const body = withButton(`Dobrý den,\n\nodkaz:\n\n${url}\n\nDěkujeme ${url}`, url, "Vyplnit formulář");
    expect(body).toContain(`[Vyplnit formulář](${url})`);
    const html = documentMailHtml({ company: "Oddíl", text: body, contacts: [], note: "" });
    expect(html).toMatch(/<a href="https:\/\/shanon\.example\/fregata\/clenstvi" target="_blank" rel="noopener" style="display:inline-block[^>]*>Vyplnit formulář<\/a>/);
    expect(html).toContain(`Děkujeme <a href="${url}"`);
    expect(mailPlainText(body)).toContain(`Vyplnit formulář: ${url}`);
  });
});

describe("rozesílací seznam z adresáře", () => {
  it("e-maily záznamu adresáře: e-mail subjektu a kontakty druhu e-mail, bez duplicit a telefonů", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord } = await import("@/server/data");
    const { subjectEmails } = await import("@/server/share-mail");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-share-${run}`, name: "S", adminEmail: `share-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "ar"], company: { code: "S", name: "Oddíl" } })).ctx;
    const s = await saveRecord(T, "gab.subject", null, { name: "Vedoucí", type: "person", email: "hlavni@oddil.cz" }, undefined, client);
    for (const [kind, value] of [["email", "Jana@Oddil.cz"], ["email", "hlavni@oddil.cz"], ["phone", "777123456"], ["email", "petr@oddil.cz"]])
      await saveRecord(T, "gab.contact", null, { subjectId: s.id, kind, value }, undefined, client);
    const r = await subjectEmails(T, String(s.id));
    expect(r.name).toBe("Vedoucí");
    expect([...r.emails].sort()).toEqual(["hlavni@oddil.cz", "jana@oddil.cz", "petr@oddil.cz"]);
  });
});

describe("hromadná zpráva s rozesílacím seznamem", () => {
  it("každý adresát vlastní zprávu (řádky Adresáti), portál předvyplní adresáty ze seznamu", async () => {
    const { createPrisma } = await import("@/server/db");
    const { provisionTenant } = await import("@/server/provision");
    const { saveRecord, listRecords, getRecord } = await import("@/server/data");
    const { sendMailRecord } = await import("@/server/mail-list");
    const { shareMailDraft } = await import("@/server/share-mail");
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-list-${run}`, name: "L", adminEmail: `list-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "ar", "int"], company: { code: "L", name: "Oddíl" } })).ctx;
    await saveRecord(T, "int.connection", null, { code: "TEST-MAIL", name: "Test", kind: "mail", driver: "mailTest", fromEmail: "oddil@test.local", active: true }, undefined, client);
    // distribuční seznam: e-mail přímo, e-mail doplněný ze záznamu adresáře, odhlášený člen nic nedostane
    const list = await saveRecord(T, "gab.mailingList", null, { name: "Vedoucí" }, undefined, client);
    const petr = await saveRecord(T, "gab.subject", null, { name: "Petr Novák", type: "person", email: "Petr@oddil.cz" }, undefined, client);
    await saveRecord(T, "gab.mailingListMember", null, { listId: list.id, email: "jana@oddil.cz" }, undefined, client);
    const pm = await saveRecord(T, "gab.mailingListMember", null, { listId: list.id, subjectId: petr.id }, undefined, client);
    expect([pm.email, pm.name]).toEqual(["petr@oddil.cz", "Petr Novák"]);
    await saveRecord(T, "gab.mailingListMember", null, { listId: list.id, email: "pryc@oddil.cz", unsubscribed: true }, undefined, client);
    await expect(saveRecord(T, "gab.mailingListMember", null, { listId: list.id }, undefined, client)).rejects.toThrow();

    // kopie se seznamem nejde
    const bad = await saveRecord(T, "int.mail", null, { subject: "Schůzka", body: "Ahoj", listId: list.id, mailCc: "x@oddil.cz" }, undefined, client);
    await expect(sendMailRecord(T, String(bad.id), client)).rejects.toMatchObject({ label: "@INT:MailListCc" });

    const m = await saveRecord(T, "int.mail", null, { subject: "Schůzka", body: "Ahoj", listId: list.id, mailTo: "Jana@oddil.cz; host@jinde.cz" }, undefined, client);
    const r = await sendMailRecord(T, String(m.id), client);
    expect(r?.message).toContain("3");
    const kids = (await listRecords(T, "int.mail", { filter: { parentId: String(m.id) }, pageSize: 50 }, client)).rows;
    expect(kids.map((k) => String(k.mailTo)).sort()).toEqual(["host@jinde.cz", "jana@oddil.cz", "petr@oddil.cz"]);
    expect(kids.every((k) => k.status === "sent")).toBe(true);
    expect((await getRecord(T, "int.mail", String(m.id), client))?.status).toBe("sent");

    // portál: rozesílací seznam = výchozí adresáti odkazu E-mailem
    const portal = await saveRecord(T, "int.portal", null, { name: "Členství", mailListId: list.id }, undefined, client);
    const d = await shareMailDraft(T, "int.portal", String(portal.id), "publicUrl");
    expect(d.to.split("; ").sort()).toEqual(["jana@oddil.cz", "petr@oddil.cz"]);
  });
});

