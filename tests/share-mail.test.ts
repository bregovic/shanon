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
