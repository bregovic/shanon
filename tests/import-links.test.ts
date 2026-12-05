import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { listRecords } from "@/server/data";
import { importRecords, parseLinks, readTable } from "@/server/import";
import { provisionTenant } from "@/server/provision";
import { isLinkStorageId, linkConfig, signedGet, storageFor } from "@/server/storage";

describe("odkazy na soubory jiného systému", () => {
  it("rozloží řádky úložiště:klíč | název", () => {
    const { links, error } = parseLinks("dms:abc/proj/invoice/1.pdf | Faktura 12.pdf\r\ndms:abc/2.jpg");
    expect(error).toBeNull();
    expect(links).toEqual([
      { storage: "dms", key: "abc/proj/invoice/1.pdf", name: "Faktura 12.pdf", mime: "application/pdf" },
      { storage: "dms", key: "abc/2.jpg", name: "2.jpg", mime: "image/jpeg" },
    ]);
  });

  it("odmítne neplatné úložiště i tvar", () => {
    expect(parseLinks("db:klic").error).toBe("db:klic");
    expect(parseLinks("jen text").error).toBe("jen text");
    expect(isLinkStorageId("dms")).toBe(true);
    expect(isLinkStorageId("db")).toBe(false);
  });

  it("konfigurace z prostředí a podepsaný GET", () => {
    const env = { SHANON_LINK_DMS_ENDPOINT: "https://acc.r2.cloudflarestorage.com/", SHANON_LINK_DMS_BUCKET: "dms", SHANON_LINK_DMS_KEY_ID: "AKID", SHANON_LINK_DMS_SECRET: "tajne" };
    expect(linkConfig("dms", {})).toBeNull();
    const cfg = linkConfig("dms", env)!;
    expect(cfg.endpoint).toBe("https://acc.r2.cloudflarestorage.com");
    const r = signedGet(cfg, "a b/č.pdf", new Date("2026-12-05T10:00:00Z"));
    expect(r.url).toBe("https://acc.r2.cloudflarestorage.com/dms/a%20b/%C4%8D.pdf");
    expect(r.headers["x-amz-date"]).toBe("20261205T100000Z");
    expect(r.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\/20261205\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  });

  it("úložiště odkazu je jen ke čtení a mazání soubor nechá", async () => {
    const st = storageFor("dms");
    expect(st.id).toBe("dms");
    await expect(st.put(null as never, "t", Buffer.from("x"))).rejects.toThrow();
    await expect(st.remove(null as never, "t", "k")).resolves.toBeUndefined();
    expect(storageFor(null).id).toBe("db");
  });
});


const client = createPrisma();
const run = Date.now().toString(36);
const csv = (rows: string[][]) => Buffer.from("\ufeff" + rows.map((r) => r.map((c) => (/[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(";")).join("\r\n"), "utf8");

describe("převod dokladů z jiného systému", () => {
  it("majetek, dodavatel a přijaté faktury s řádky a odkazy; opakovaný import nezdvojí", async () => {
    const T = (await provisionTenant(client, { code: `t-lnk-${run}`, name: "Lnk", adminEmail: `lnk-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "fa"], company: { code: "L", name: "L" } })).ctx;
    const imp = async (obj: string, rows: string[][]) => {
      const r = await importRecords(T, obj, await readTable("x.csv", csv(rows)), { dryRun: false, lang: "cs" }, client);
      expect(r.errors).toEqual([]);
      return r;
    };
    await imp("fa.asset", [["Inventární číslo", "Název", "Režim", "Druh majetku", "Nadřízená karta"], ["DUM", "Dům", "Osobní", "Stavba", ""], ["DUM-GARAZ", "Garáž", "Osobní", "Stavba", "DUM"]]);
    await imp("gab.subject", [["Název", "Typ", "Dodavatel"], ["Petr Stavař", "Osoba", "ano"]]);
    const H = ["Číslo faktury dodavatele", "Úhrada", "Dodavatel", "Datum vystavení", "Popis", "Řádek faktury: Popis", "Řádek faktury: Množství", "Řádek faktury: Cena za jednotku", "Řádek faktury: expenseAccountId", "Řádek faktury: Daňový kód", "Řádek faktury: Majetek", "Řádek faktury: Majetek – účel", "Přílohy (odkaz)"];
    const head = ["F-1", "Zaplaceno", "Petr Stavař", "1.11.2026", "Zdivo"];
    const rows = [H, [...head, "Tvárnice", "1", "1000", "491", "P0", "DUM-GARAZ", "Pořízení", "dms:u/p/invoice/a.pdf | Faktura F-1.pdf"], [...head, "Malta", "1", "200", "491", "P0", "DUM-GARAZ", "Pořízení", "dms:u/p/invoice/b.jpg"]];
    const r1 = await imp("ap.invoice", rows);
    expect(r1.created).toBe(1);
    const r2 = await imp("ap.invoice", rows);
    expect([r2.created, r2.updated]).toEqual([0, 1]);
    const inv = (await listRecords(T, "ap.invoice", {}, client)).rows;
    expect(inv.map((i) => [i.externalNum, i.paymentState, Number(i.amountGross)])).toEqual([["F-1", "paid", 1200]]);
    const lines = (await listRecords(T, "ap.invoiceLine", { filter: { invoiceId: String(inv[0].id) } }, client)).rows;
    expect(lines.map((l) => [l.description, Number(l.amountNet), l.faUse]).sort()).toEqual([["Malta", 200, "acquisition"], ["Tvárnice", 1000, "acquisition"]]);
    const refs = await client.sysDocuRef.findMany({ where: { tenantId: T.tenantId, recordId: String(inv[0].id) }, orderBy: { storageKey: "asc" } });
    expect(refs.map((r) => [r.storage, r.storageKey, r.name, r.mime])).toEqual([
      ["dms", "u/p/invoice/a.pdf", "Faktura F-1.pdf", "application/pdf"],
      ["dms", "u/p/invoice/b.jpg", "b.jpg", "image/jpeg"],
    ]);
  }, 60000);
});
