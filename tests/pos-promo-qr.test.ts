/**
 * QR odkaz pokladny na konci účtenky (e-shop, portál): nastavení na pokladně, tiskne se jen když se
 * neplatilo QR platbou — ESC/POS, data šablony i výchozí rozvržení (role, A6).
 */
import { describe, expect, it } from "vitest";
import { flowGroups } from "@/core/print";
import { receiptEscPos } from "@/lib/escpos";
import { receiptData } from "@/lib/receipt-data";
import { receiptPromo, type ReceiptPrint } from "@/modules/pos/sale";
import { receiptLayoutA6, receiptLayoutV6, receiptPrintable } from "@/modules/prt/printables";

const URL_ = "https://shanon.example/obchod";
const reg = { promoQrUrl: URL_, promoQrText: "Nakupujte i na e-shopu" };
const receipt = (payment: string): ReceiptPrint => ({
  receiptNum: "UCT1",
  issuedAt: "2026-12-01T10:00:00Z",
  register: "Kasa",
  company: { name: "Firma", regNo: null, vatId: null, address: null },
  lines: [{ description: "Chléb", qty: "1", unit: "ks", unitPrice: "40", amount: "40", rate: "12" }],
  vat: [{ rate: "12", base: "35.71", tax: "4.29" }],
  gross: "40",
  rounding: "0",
  paid: "40",
  payment,
  cashGiven: null,
  change: null,
  footer: null,
  eet: null,
  promo: receiptPromo(reg, payment),
});
const ascii = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const esc = (r: ReceiptPrint) => ascii(receiptEscPos(r, new Proxy({}, { get: (_t, k) => String(k) }) as Record<string, string>, String, { width: 48, codePage: "cp852", drawer: false, locale: "cs-CZ" } as Parameters<typeof receiptEscPos>[3]));

describe("QR odkaz na účtence", () => {
  it("jen s vyplněnou adresou a ne u QR platby", () => {
    expect(receiptPromo({}, "cash")).toBeNull();
    expect(receiptPromo(reg, "qr")).toBeNull();
    expect(receiptPromo(reg, "card")).toEqual({ url: URL_, text: "Nakupujte i na e-shopu" });
  });

  it("ESC/POS: QR s adresou u hotovosti, u QR platby ne", () => {
    expect(esc(receipt("cash"))).toContain(URL_);
    expect(esc({ ...receipt("qr"), promo: { url: URL_, text: null } })).not.toContain(URL_);
  });

  it("data šablony a výchozí rozvržení", () => {
    const d = receiptData(receipt("card"));
    expect([d.doc.promoQr, d.doc.promoText]).toEqual([URL_, "Nakupujte i na e-shopu"]);
    expect(receiptData(receipt("qr")).doc.promoQr).toBe("");
    const layout = receiptPrintable.defaultLayout();
    expect(layout.elements.some((e) => e.field === "doc.promoQr")).toBe(true);
    // neupravená šablona v6 se při nasazení převede na novou
    expect(receiptPrintable.legacyLayouts!.map((l) => JSON.stringify(l))).toContain(JSON.stringify(receiptLayoutV6()));
    // bez odkazu nic navíc (skryté prvky nezaberou místo)
    const noPromo = receiptData({ ...receipt("cash"), promo: null });
    const ids = flowGroups(layout, noPromo).flatMap((g) => g.columns.flatMap((c) => c.items.map((i) => i.el.id)));
    expect(ids).not.toContain("promoQr");
    const a6 = flowGroups(receiptLayoutA6(), d).flatMap((g) => g.columns.flatMap((c) => c.items.map((i) => i.el.id)));
    expect(a6).toContain("promoQr");
  });
});
