/** Příspěvek diskuze: odkazy jako tlačítka jen na cesty v aplikaci a http(s), text escapovaný, snímky beze změny. */
import { describe, expect, it } from "vitest";
import { toPostHtml } from "@/lib/image-text";

describe("příspěvek diskuze", () => {
  it("odkaz = tlačítko, javascript ne, HTML escapované, snímek zůstane obrázkem", () => {
    expect(toPostHtml("1. [Otevřít Zkoušku váhy](/int/scale-test)")).toBe('1. <a data-btn href="/int/scale-test">Otevřít Zkoušku váhy</a>');
    expect(toPostHtml("[x](https://example.com/a)")).toContain('target="_blank"');
    expect(toPostHtml("[x](javascript:alert(1))")).not.toContain("<a");
    expect(toPostHtml("<b>[x](/a)</b>")).toBe('&lt;b&gt;<a data-btn href="/a">x</a>&lt;/b&gt;');
    expect(toPostHtml("![snímek](/api/files/0193a1b2-0000-7000-8000-000000000001)")).toContain("data-img");
    expect(toPostHtml("![snímek](/api/files/0193a1b2-0000-7000-8000-000000000001)")).not.toContain("data-btn");
  });
});
