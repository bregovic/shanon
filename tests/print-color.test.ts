/** Barevný režim šablony: odstíny šedi zachovají jas, černobíle = černý text a čáry, bez výplní. */
import { describe, expect, it } from "vitest";
import { applyColorMode, type PrintLayout } from "@/core/print";

const layout: PrintLayout = {
  paper: "a4",
  fontSize: 9,
  elements: [
    { id: "band", type: "rect", x: 0, y: 0, w: 210, h: 3, style: { fill: "#1f4e79", color: "#1f4e79" } },
    { id: "muted", type: "text", x: 0, y: 5, w: 50, h: 5, text: "x", style: { color: "#6b7280" } },
    { id: "sep", type: "line", x: 0, y: 9, w: 50, h: 1, style: { color: "#d1d5db" } },
    { id: "plain", type: "text", x: 0, y: 12, w: 50, h: 5, text: "y" },
  ],
};

describe("barevný režim tisku", () => {
  it("barevně beze změny", () => expect(applyColorMode(layout, "color")).toBe(layout));
  it("odstíny šedi", () => {
    const g = applyColorMode(layout, "gray").elements;
    expect(g[0].style).toMatchObject({ fill: "#454545", color: "#454545" });
    expect(g[1].style?.color).toBe("#727272");
  });
  it("černobíle", () => {
    const b = applyColorMode(layout, "black").elements;
    expect(b[0].style?.fill).toBeUndefined();
    expect(b[0].style?.color).toBe("#000000");
    expect(b[1].style?.color).toBe("#000000");
    expect(b[2].style?.color).toBe("#bbbbbb");
    expect(b[3].style).toBeUndefined();
  });
});
