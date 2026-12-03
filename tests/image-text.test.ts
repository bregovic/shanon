/** Text se snímky obrazovky: odkazy v textu (i se šířkou) ⇄ části pro editor. */
import { describe, expect, it } from "vitest";
import { imageTextString, parseImageText } from "@/lib/image-text";

const ID = "01a23b86-5e99-722e-8b6e-73f272defbcd";
describe("snímky v textu", () => {
  it("rozloží text na text a obrázky se šířkou a složí ho zpět", () => {
    const text = `Chyba:\n![snímek](/api/files/${ID})\na tady ![snímek|320](/api/files/${ID.toUpperCase()}) konec`;
    const parts = parseImageText(text);
    expect(parts).toEqual([
      { kind: "text", text: "Chyba:\n" },
      { kind: "img", id: ID, width: null },
      { kind: "text", text: "\na tady " },
      { kind: "img", id: ID, width: 320 },
      { kind: "text", text: " konec" },
    ]);
    expect(imageTextString(parts)).toBe(text.replace(ID.toUpperCase(), ID));
    expect(parseImageText("")).toEqual([]);
    expect(parseImageText("bez obrázku ![x](http://jinde)")).toEqual([{ kind: "text", text: "bez obrázku ![x](http://jinde)" }]);
  });
});
