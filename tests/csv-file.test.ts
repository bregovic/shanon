import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { csvBytes, csvText } from "@/lib/csv-file";
import { AX_FIXED_COLUMNS, axExport } from "@/extensions/dary/ax-export";

describe("CSV pro cizí systémy", () => {
  it("uvozovky jen tam, kde to obsah vyžaduje, řádky CRLF", () => {
    const text = csvText([["a", "b;c", 'd"e', "f\ng"]]);
    expect(text).toBe('a;"b;c";"d""e";"f\ng"\r\n');
  });

  it("hlavička se připojí před data", () => {
    expect(csvText([["1"]], { header: ["Kód"] })).toBe("Kód\r\n1\r\n");
  });

  it("Windows-1250: česká diakritika jedním bajtem, neznámý znak otazníkem", () => {
    const b = csvBytes([["Příliš žluťoučký kůň"]], { charset: "cp1250" });
    // text má 20 znaků + CRLF, každý znak jeden bajt
    expect(b.length).toBe(22);
    expect(b[1]).toBe(0xf8); // ř
    expect(b[0]).toBe(0x50); // P
    const em = csvBytes([["😀"]], { charset: "cp1250" });
    expect([...em.slice(0, 2)]).toEqual([0x3f, 0x3f]); // náhradní pár → dva otazníky
  });

  it("UTF-8 začíná BOM, aby Excel poznal diakritiku", () => {
    expect([...csvBytes([["á"]]).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
});

describe("export do AX", () => {
  it("řádek deníku má pevné sloupce a za nimi dimenze", () => {
    expect(AX_FIXED_COLUMNS).toBe(26);
    const file = axExport.files?.find((f) => f.id === "journal");
    expect(file && "charset" in file && file.charset).toBe("cp1250");
    expect(axExport.files?.map((f) => f.id)).toEqual(["partners", "journal"]);
  });
});
