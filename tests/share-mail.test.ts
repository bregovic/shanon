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
    expect(html).toMatch(/<a href="https:\/\/shanon\.example\/fregata\/clenstvi" style="display:inline-block[^>]*>Vyplnit formulář<\/a>/);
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
