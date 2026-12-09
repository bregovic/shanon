/**
 * Tisk uzávěrky směny: ESC/POS na roli pokladny a výchozí šablona (skryté řádky v toku nezaberou místo),
 * nastavení zobrazení pokladny (dlaždice / seznam, velikost).
 */
import { describe, expect, it } from "vitest";
import { flowGroups } from "@/core/print";
import { shiftEscPos } from "@/lib/escpos";
import { register } from "@/modules/pos";
import { shiftPrintable, type ShiftReport } from "@/modules/prt/printables";

const report = (over: Partial<ShiftReport["doc"]> = {}): ShiftReport =>
  ({
    company: { name: "Firma s.r.o.", regNo: "12345678", vatId: "CZ12345678" },
    doc: {
      number: "SM0007",
      register: "K1 · Kasa 1",
      openDate: "2026-12-09",
      printed: "9. 12. 2026 18:00:00",
      closed: "1",
      open: "",
      vatPayer: "1",
      receiptCount: "3",
      gross: "300.00",
      net: "260.00",
      tax: "40.00",
      cash: "200.00",
      card: "100.00",
      qr: "0.00",
      rounding: "0.00",
      openingCash: "1000.00",
      expectedCash: "1200.00",
      drawerOpens: "",
      ...over,
    },
    lines: [],
    vat: [{ rate: "21", base: "190.08", tax: "39.92", gross: "230.00" }],
  }) as unknown as ShiftReport;

const L = new Proxy({}, { get: (_t, k) => String(k) }) as Record<string, string>;
const ascii = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const shown = (r: ShiftReport) => flowGroups(shiftPrintable.defaultLayout(), r as unknown as Record<string, unknown>).flatMap((g) => g.columns.flatMap((c) => c.items.map((i) => i.el.id)));

describe("tisk uzávěrky směny", () => {
  it("ESC/POS: uzávěrka s DPH a hotovostí, průběžný stav jiným nadpisem", () => {
    const z = ascii(shiftEscPos(report(), L, String, { width: 48, codePage: "ascii", locale: "cs-CZ" }));
    expect(z).toContain("ShiftSummary");
    expect(z).toContain("SM0007");
    expect(z).toContain("VatRecap");
    expect(z).toContain("1200.00");
    expect(z).not.toContain("QrPayment");
    const x = ascii(shiftEscPos(report({ closed: "", open: "1", openingCash: "", expectedCash: "" }), L, String, { width: 32, codePage: "ascii", locale: "cs-CZ" }));
    expect(x).toContain("ShiftState");
    expect(x).not.toContain("ExpectedCash");
  });

  it("šablona: na roli, nadpis podle stavu, prázdné řádky skryté", () => {
    expect(shiftPrintable.defaultPaper).toBe("receipt80");
    const z = shown(report());
    expect(z).toContain("titleZ");
    expect(z).not.toContain("titleX");
    expect(z).not.toContain("qrL");
    expect(z).toContain("expV");
    const x = shown(report({ closed: "", open: "1", qr: "50.00", openingCash: "", vatPayer: "" }));
    expect(x).toContain("titleX");
    expect(x).toContain("qrV");
    expect(x).not.toContain("expV");
    expect(x).not.toContain("vat");
  });

  it("pokladna: výchozí zobrazení dlaždice, střední velikost", () => {
    expect(register.fields.itemView.default).toBe("tiles");
    expect(register.fields.buttonSize.default).toBe("medium");
    expect(register.form?.flatMap((g) => g.fields)).toEqual(expect.arrayContaining(["itemView", "buttonSize", "printShiftClose"]));
  });
});
