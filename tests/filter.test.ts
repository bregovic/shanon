import { describe, expect, it } from "vitest";
import { parseFilter, parseSmartDate } from "@/core/filter";

const today = new Date(2026, 10, 12); // 12. 11. 2026

describe("filtry sloupců", () => {
  it("chytrá data", () => {
    expect(parseSmartDate("5", today)).toBe("2026-11-05");
    expect(parseSmartDate("1512", today)).toBe("2026-12-15");
    expect(parseSmartDate("15.12", today)).toBe("2026-12-15");
    expect(parseSmartDate("1.2.2025", today)).toBe("2025-02-01");
    expect(parseSmartDate("31.2", today)).toBeNull();
  });

  it("text", () => {
    expect(parseFilter("string", "alfa")).toEqual([{ op: "eq", value: "alfa", not: false }]);
    expect(parseFilter("string", "*alf*")).toEqual([{ op: "contains", value: "alf", not: false }]);
    expect(parseFilter("string", "al*")).toEqual([{ op: "starts", value: "al", not: false }]);
    expect(parseFilter("string", "*fa")).toEqual([{ op: "ends", value: "fa", not: false }]);
    expect(parseFilter("string", "a*b")).toEqual([{ op: "like", parts: ["a", "b"], not: false }]);
    expect(parseFilter("string", "!x, \"\"")).toEqual([
      { op: "eq", value: "x", not: true },
      { op: "empty", not: false },
    ]);
  });

  it("čísla a data", () => {
    expect(parseFilter("decimal", "> 100")).toEqual([{ op: "gt", value: "100" }]);
    expect(parseFilter("decimal", "10..20,5")).toEqual([
      { op: "range", from: "10", to: "20" },
      { op: "range", from: "5", to: "5" },
    ]);
    expect(parseFilter("date", "1.11..", today)).toEqual([{ op: "range", from: "2026-11-01", to: undefined }]);
    expect(parseFilter("date", "..15", today)).toEqual([{ op: "range", from: undefined, to: "2026-11-15" }]);
    expect(parseFilter("int", "abc")).toEqual([]);
    expect(parseFilter("bool", "ano")).toEqual([{ op: "bool", value: true }]);
    // zaškrtávací pole: "" = nezaškrtnuté, !"" = zaškrtnuté (prázdná hodnota u něj neexistuje)
    expect(parseFilter("bool", '""')).toEqual([{ op: "bool", value: false }]);
    expect(parseFilter("bool", '!""')).toEqual([{ op: "bool", value: true }]);
    expect(parseFilter("bool", "!ano")).toEqual([{ op: "bool", value: false }]);
  });
});

import { searchMenu } from "@/lib/menu-search";

describe("hledání v menu", () => {
  const menu = [
    { module: "ar", moduleLabel: "Odběratelé", icon: "x", section: "Odběratelé", label: "Vydané faktury", href: "/ar/invoice" },
    { module: "ap", moduleLabel: "Dodavatelé", icon: "x", section: "Dodavatelé", label: "Přijaté faktury", href: "/ap/invoice" },
    { module: "sys", moduleLabel: "Správa systému", icon: "x", section: "Nastavení", label: "Kurzy měn", href: "/sys/exchangeRate" },
    { module: "pos", moduleLabel: "Pokladna", icon: "x", section: "Pokladna", label: "Prodej", href: "/kasa" },
  ];
  it("bez diakritiky, více slov, i podle modulu", () => {
    expect(searchMenu(menu, "faktury").map((h) => h.href)).toEqual(["/ap/invoice", "/ar/invoice"]);
    expect(searchMenu(menu, "faktury dodav").map((h) => h.href)).toEqual(["/ap/invoice"]);
    expect(searchMenu(menu, "kurz men").map((h) => h.href)).toEqual(["/sys/exchangeRate"]);
    expect(searchMenu(menu, "POKLADNA").map((h) => h.href)).toEqual(["/kasa"]);
    expect(searchMenu(menu, "   ")).toEqual([]);
  });
});

describe("filtr v paměti (mřížka řádků dokladu)", () => {
  it("stejný zápis jako filtr seznamu", async () => {
    const { matchesFilter } = await import("@/core/filter");
    const acc = { text: "521000 · Mzdové náklady", raw: "id-1" };
    expect(matchesFilter("ref", "521000", acc)).toBe(true);
    expect(matchesFilter("ref", "mzdové náklady", acc)).toBe(true);
    expect(matchesFilter("ref", "52*", acc)).toBe(true);
    expect(matchesFilter("ref", "!521000", acc)).toBe(false);
    expect(matchesFilter("ref", "331000, 521000", acc)).toBe(true);
    expect(matchesFilter("decimal", "100..200", { text: "150.00", raw: "150.00" })).toBe(true);
    expect(matchesFilter("decimal", ">200", { text: "150.00", raw: "150.00" })).toBe(false);
    expect(matchesFilter("decimal", '""', { text: "", raw: null })).toBe(true);
    expect(matchesFilter("date", "2026-12-01..2026-12-31", { text: "4. 12. 2026", raw: "2026-12-04" })).toBe(true);
    expect(matchesFilter("string", "*řádek*", { text: "Řádek 1", raw: "Řádek 1" })).toBe(true);
  });

  it("víc vyloučení platí současně (!A, !B = ani jedno)", async () => {
    const { matchesFilter } = await import("@/core/filter");
    const pas = { text: "Jiří Paseka", raw: "Jiří Paseka" };
    const pan = { text: "Jaroslav Pantůček", raw: "Jaroslav Pantůček" };
    const jiny = { text: "Novák s.r.o.", raw: "Novák s.r.o." };
    for (const c of [pas, pan]) expect(matchesFilter("string", "!*pasek*, !*pantů*", c)).toBe(false);
    expect(matchesFilter("string", "!*pasek*, !*pantů*", jiny)).toBe(true);
    // kladné hodnoty se spojují dál jako „nebo“
    expect(matchesFilter("string", "*pasek*, *pantů*", pas)).toBe(true);
  });
});
