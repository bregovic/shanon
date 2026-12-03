/** Zvací e-mail na prezentaci: rozpoznání adres (víc najednou, „Jméno <adresa>“, duplicity, neplatné) a obsah e-mailu. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/system-mail", async (orig) => ({
  ...(await orig<typeof import("@/server/system-mail")>()),
  publicUrl: () => "https://prod.example",
}));

import { parseRecipients } from "@/server/showcase-invite";
import { showcaseInviteMail } from "@/server/mail-templates";
import { getT } from "@/server/i18n";

describe("zvací e-mail na prezentaci", () => {
  it("rozpozná jednu i víc adres", () => {
    expect(parseRecipients("jana@firma.cz")).toEqual({ emails: ["jana@firma.cz"], invalid: [] });
    const r = parseRecipients("Jana@Firma.cz, petr@firma.cz;\nJana Nová <jana@firma.cz>\n\nmarie@obchod.com  neplatna@ x@y");
    expect(r.emails).toEqual(["jana@firma.cz", "petr@firma.cz", "marie@obchod.com"]);
    expect(r.invalid).toEqual(["neplatna@", "x@y"]);
    expect(parseRecipients("  ").emails).toEqual([]);
  });

  it("e-mail má tlačítko na prezentaci, video, přednosti, vzkaz a odesílatele", async () => {
    const t = await getT("cs");
    const m = showcaseInviteMail(t, {
      title: "Účetnictví, které vás nezdrží",
      intro: "",
      features: ["Faktura s QR platbou", "Pokladna <offline>"],
      url: "https://prod.example/shanon-erp/demo",
      video: "https://cdn.example/v.mp4",
      cta: "Chci vyzkoušet zdarma",
      note: "Ahoj Jano,\n\npodívej se.",
      inviter: "Václav",
    });
    expect(m.subject).toBe("Pozvánka: Účetnictví, které vás nezdrží");
    expect(m.html).toContain('href="https://prod.example/shanon-erp/demo"');
    expect(m.html).toContain("Chci vyzkoušet zdarma");
    expect(m.html).toContain('href="https://cdn.example/v.mp4"');
    expect(m.html).toContain("✓ Pokladna &lt;offline&gt;");
    expect(m.html).toContain("Ahoj Jano,");
    expect(m.html).toContain("Pozvánku posílá Václav.");
    expect(m.text).toContain("- Faktura s QR platbou");
    expect(m.text).toContain("Chci vyzkoušet zdarma: https://prod.example/shanon-erp/demo");
  });
});
