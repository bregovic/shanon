/**
 * Zalistování přijatého dokladu u neplátce DPH: řádky v cenách s DPH, celkem = celkem dokladu;
 * vytěžení s vynechanými řádky se pozná podle rozdílu součtu proti základu.
 */
import { describe, expect, it } from "vitest";
import { grossPrices } from "@/modules/int/documents";
import { linesGap, type OcrResult } from "@/modules/int/ocr";

describe("ceny s DPH pro neplátce", () => {
  it("jízdenka: základ × sazba, rozdíl zaokrouhlení dorovná řádek na celkem dokladu", () => {
    const doc = { amountNet: "1424.11", taxAmount: "171.89", amountGross: "1596.00" };
    expect(grossPrices([{ qty: "1", unitPrice: "1424.11", taxRate: "12", amountNet: "1424.11" }], doc)).toEqual(["1596.00"]);
  });

  it("víc kusů: cena za jednotku s DPH, sazba 0 beze změny", () => {
    const doc = { amountNet: "378.21", taxAmount: "41.79", amountGross: "320.00" };
    const p = grossPrices(
      [
        { qty: "4", unitPrice: "44.55", taxRate: "12", amountNet: "178.21" },
        { qty: "2", unitPrice: "100.00", taxRate: "0", amountNet: "200.00" },
      ],
      doc,
    );
    expect(p).toEqual(["49.90", "100.00"]);
  });

  it("chybějící řádek se nedorovnává", () => {
    const doc = { amountNet: "3419.53", taxAmount: "498.67", amountGross: "3918.20" };
    expect(grossPrices([{ qty: "1", unitPrice: "1000.00", taxRate: "12", amountNet: "1000.00" }], doc)).toEqual(["1120.00"]);
  });
});

describe("kontrola řádků vytěžení", () => {
  const r = (lines: { amountNet: number }[], amountNet: number) => ({ amountNet, lines: lines.map((l) => ({ description: "x", qty: 1, unit: null, unitPrice: l.amountNet, taxRate: 12, amountNet: l.amountNet })) }) as unknown as OcrResult;
  it("sedí do 1 Kč", () => expect(linesGap(r([{ amountNet: 100 }, { amountNet: 50.4 }], 151))).toBeNull());
  it("vynechané položky", () => expect(linesGap(r([{ amountNet: 2232.24 }], 3419.53))).toBeCloseTo(1187.29, 2));
});
