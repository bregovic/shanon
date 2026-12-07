/** Dělený kód DPH: části ceny řádku podle podílů (6 desetinných míst), poslední část = zbytek. */
import { describe, expect, it } from "vitest";
import { fromCents, toCents } from "@/core/money";
import { portion, splitTax } from "@/modules/tax/composite";

const V21 = { id: "v21", code: "V21", rate: "21" };
const MIMO = { id: "mimo", code: "VMIMO", rate: "0" };
const SPLIT = { id: "split", code: "CLEN", rate: "13.2125" };
const parts = (share: number) => [
  { code: V21, share },
  { code: MIMO, share: 100 - share },
];
const show = (r: ReturnType<typeof splitTax>) => r.map((p) => ({ code: p.code.code, net: fromCents(p.net), tax: fromCents(p.tax), gross: fromCents(p.net + p.tax) }));

describe("dělený kód DPH", () => {
  it("měsíční platba 12 000 Kč s DPH: 62,91691 % se zdaní 21 %, zbytek mimo předmět (jako dvě položky v AX)", () => {
    const r = show(splitTax(SPLIT, parts(62.91691), toCents("12000"), true));
    expect(r).toEqual([
      { code: "V21", net: "6239.69", tax: "1310.34", gross: "7550.03" },
      { code: "VMIMO", net: "4449.97", tax: "0.00", gross: "4449.97" },
    ]);
  });

  it("podíl dává stejné haléře jako dosavadní ceny dvou položek (i se slevou)", () => {
    const cases: [string, number, string][] = [
      ["12000", 62.91691, "7550.03"],
      ["10680", 62.91691, "6719.53"],
      ["60000", 60.19975, "36119.85"],
      ["53400", 60.19975, "32146.67"],
      ["45000", 67.82722, "30522.25"],
      ["40050", 67.82722, "27164.80"],
      ["25000", 58.4956, "14623.90"],
      ["22250", 58.4956, "13015.27"],
    ];
    for (const [total, share, taxed] of cases) expect(fromCents(portion(toCents(total), share))).toBe(taxed);
  });

  it("součet částí vždy sedí na cenu řádku a bez DPH se daň počítá ze základu", () => {
    const r = splitTax(SPLIT, parts(33.333333), toCents("100.01"), false);
    expect(fromCents(r[0].net + r[1].net)).toBe("100.01");
    expect(fromCents(r[0].tax)).toBe("7.00");
    expect(r[1].tax).toBe(BigInt(0));
  });

  it("část s vlastním účtem nese účet (výnos mimo předmět na jiný účet)", () => {
    const r = splitTax(SPLIT, [{ code: V21, share: 62.91691 }, { code: MIMO, share: 37.08309, accountId: "acc325" }], toCents("12000"), true);
    expect(r.map((p) => p.accountId ?? null)).toEqual([null, "acc325"]);
  });

  it("kód bez částí = jedna část se sazbou kódu", () => {
    expect(show(splitTax(V21, null, toCents("121"), true))).toEqual([{ code: "V21", net: "100.00", tax: "21.00", gross: "121.00" }]);
  });
});
