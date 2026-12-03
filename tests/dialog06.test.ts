import { describe, expect, it } from "vitest";
import { ACK, ENQ, EOT, ESC, ETX, NAK, STX, encodeClear, encodeStatusQuery, encodeStatusRequest, encodeUnitPrice, parseDialog06, scaleText, type Dialog06Message } from "../src/lib/dialog06";
import { ScaleDriver, type ScaleState, type ScaleTransport } from "../src/lib/scale-driver";
import { SimScaleTransport } from "../src/lib/scale-sim";

const bytes = (...parts: (number | string)[]) => parts.flatMap((p) => (typeof p === "number" ? [p] : [...p].map((c) => c.charCodeAt(0))));

describe("Dialog 06 — kodek (předběžné rámce)", () => {
  it("cena za kg: EOT STX 01 ESC 6 číslic (haléře) ESC ETX; s tárou 03 (TEM EGE-M ji odmítá)", () => {
    expect(Array.from(encodeUnitPrice(31900))).toEqual(bytes(EOT, STX, "01", ESC, "031900", ESC, ETX));
    expect(Array.from(encodeUnitPrice(31900, undefined, 0))).toEqual(bytes(EOT, STX, "03", ESC, "031900", ESC, "0000", ESC, ETX));
  });
  it("cena + název: zpráva 04, text bez diakritiky, nejvýš 13 znaků; s tárou 05", () => {
    expect(Array.from(encodeUnitPrice(31900, "Pražská šunka na kosti"))).toEqual(bytes(EOT, STX, "04", ESC, "031900", ESC, "Prazska sunka", ESC, ETX));
    expect(Array.from(encodeUnitPrice(31900, "Šunka", 0))).toEqual(bytes(EOT, STX, "05", ESC, "031900", ESC, "0000", ESC, "Sunka", ESC, ETX));
    expect(scaleText("Žluťoučký kůň")).toBe("Zlutoucky kun");
  });
  it("vymazání ceny a dotaz na stav", () => {
    expect(Array.from(encodeClear())).toEqual(bytes(EOT, STX, "01", ESC, "000000", ESC, ETX));
    expect(Array.from(encodeStatusRequest())).toEqual([EOT, ENQ]);
  });
  it("datová zpráva: hmotnost a ceny jako text přesně z váhy", () => {
    const r = parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00384", ESC, "031900", ESC, "012250", ETX));
    expect(r?.msg).toMatchObject({ kind: "data", weight: "0.384", unitPrice: "319.00", total: "122.50" });
    expect((r?.msg as { raw: string }).raw).toMatch(/^02 30 32 1b/);
  });
  it("skutečná odpověď TEM EGE-M: 0,330 kg × 100,00 Kč/kg = 33,00 Kč", () => {
    const r = parseDialog06([0x02, 0x30, 0x32, 0x1b, 0x33, 0x1b, 0x30, 0x30, 0x33, 0x33, 0x30, 0x1b, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x1b, 0x30, 0x30, 0x33, 0x33, 0x30, 0x30, 0x03]);
    expect(r?.msg).toMatchObject({ kind: "data", weight: "0.330", unitPrice: "100.00", total: "33.00" });
  });
  it("skutečné odpovědi CAS ER Plus (7O1): vážení i stavy s kontrolními bajty a CR LF za zprávou", () => {
    const tail = [0x03, 0x6d, 0x0d, 0x0a];
    const r = parseDialog06([...bytes(STX, "02", ESC, "3", ESC, "00094", ESC, "010000", ESC, "000940", ETX), 0x15, 0x51, 0x0d, 0x0a]);
    expect(r?.msg).toMatchObject({ kind: "data", weight: "0.094", unitPrice: "100.00", total: "9.40" });
    expect(parseDialog06([...bytes(STX, "09", ESC, "31", ETX), ...tail])?.msg).toMatchObject({ kind: "status", status: "belowMin" });
    expect(parseDialog06([...bytes(STX, "09", ESC, "20", ETX), ...tail])?.msg).toMatchObject({ kind: "status", status: "unstable" });
    // po přečteném vážení, zboží pořád na váze
    expect(parseDialog06([...bytes(STX, "09", ESC, "00", ETX), ...tail])?.msg).toMatchObject({ kind: "status", status: "noZero", code: "00" });
  });
  it("stav, ACK, nedokončená zpráva", () => {
    expect(parseDialog06(bytes(STX, "09", ESC, "32", ETX))?.msg).toMatchObject({ kind: "status", status: "overload", code: "32" });
    expect(parseDialog06(bytes(STX, "09", ESC, "21", ETX))?.msg).toMatchObject({ kind: "status", status: "noZero", code: "21" });
    // TEM EGE-M: 31 prázdná váha, 33 zboží na váze už při zadání ceny
    expect(parseDialog06(bytes(STX, "09", ESC, "31", ETX))?.msg).toMatchObject({ kind: "status", status: "belowMin" });
    expect(parseDialog06(bytes(STX, "09", ESC, "33", ETX))?.msg).toMatchObject({ kind: "status", status: "noZero" });
    expect(parseDialog06(bytes(STX, "09", ESC, "99", ETX))?.msg).toMatchObject({ kind: "status", status: "error" });
    expect(parseDialog06([ACK])?.msg).toEqual({ kind: "ack" });
    expect(parseDialog06(bytes(STX, "02", ESC, "3"))).toBeNull();
  });
});

/** počkat, až driver dojde do stavu */
const until = (d: ScaleDriver, ok: (s: ScaleState) => boolean, ms = 8000) =>
  new Promise<ScaleState>((res, rej) => {
    let off = () => {};
    let done = false;
    const t = setTimeout(() => (off(), rej(new Error(`stav ${d.snapshot.phase} / ${d.snapshot.problem}`))), ms);
    off = d.subscribe((s) => {
      if (done || !ok(s)) return;
      done = true;
      clearTimeout(t);
      queueMicrotask(() => off());
      res(s);
    });
  });

const HAM = { id: "i1", name: "Pražská šunka", unitPrice: "319.00" };

describe("ScaleDriver se simulátorem váhy", () => {
  it("cena do váhy → neustáleno → ustáleno; čtení přesně z váhy", async () => {
    const d = new ScaleDriver(new SimScaleTransport());
    expect(await d.connect()).toBe(true);
    await d.setUnitPrice(HAM);
    const s = await until(d, (x) => x.phase === "stable");
    expect(s.reading?.unitPrice).toBe("319.00");
    expect(s.reading?.weight).toMatch(/^\d\.\d{3}$/);
    expect(s.reading?.total).toMatch(/^\d+\.\d{2}$/);
    expect(s.reading?.raw).toMatch(/^02 /);
    await d.dispose();
  }, 15000);

  it("po přidání další vážení až po návratu na nulu", async () => {
    const d = new ScaleDriver(new SimScaleTransport());
    await d.connect();
    await d.setUnitPrice(HAM);
    await until(d, (x) => x.phase === "stable");
    await d.clear(true);
    await d.setUnitPrice(HAM);
    // zboží ještě leží → needZero, pak prázdná váha → waiting, pak nové zboží → stable
    await until(d, (x) => x.phase === "needZero");
    await until(d, (x) => x.phase === "waiting");
    await until(d, (x) => x.phase === "stable");
    await d.dispose();
  }, 20000);

  it("neshoda ceny za kg = chyba, nepřidat", async () => {
    // váha vrátí jinou cenu za kg, než pokladna poslala
    const t: ScaleTransport = {
      open: async () => {},
      close: async () => {},
      exchange: async (req): Promise<Dialog06Message | null> =>
        req[1] === ENQ ? parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00500", ESC, "029900", ESC, "014950", ETX))!.msg : { kind: "ack" },
    };
    const d = new ScaleDriver(t);
    await d.connect();
    await d.setUnitPrice(HAM);
    const s = await until(d, (x) => x.problem === "priceMismatch");
    expect(s.reading).toBeNull();
    await d.dispose();
  });

  it("NAK na dotaz o hmotnost → dotaz na stav (08) → stav z váhy (09), ne chyba spojení (TEM EGE-M)", async () => {
    expect([...encodeStatusQuery()]).toEqual(bytes(EOT, STX, "08", ETX));
    const sent: number[][] = [];
    const t: ScaleTransport = {
      open: async () => {},
      close: async () => {},
      exchange: async (req): Promise<Dialog06Message | null> => {
        sent.push([...req]);
        if (req[1] === ENQ) return { kind: "nak" };
        if (req[1] === STX && req[2] === "0".charCodeAt(0) && req[3] === "8".charCodeAt(0)) return parseDialog06(bytes(STX, "09", ESC, "20", ETX))!.msg;
        return { kind: "ack" };
      },
    };
    const d = new ScaleDriver(t);
    await d.connect();
    await d.setUnitPrice(HAM);
    const s = await until(d, (x) => x.phase === "needZero" || x.phase === "weighing");
    expect(s.problem).toBeNull();
    expect(sent.some((r) => r[1] === STX && String.fromCharCode(r[2], r[3]) === "08")).toBe(true);
    void NAK;
    await d.dispose();
  });

  it("váha odmítne cenu s názvem (04) → pošle jen cenu (01) a dál už bez názvu (TEM EGE-M)", async () => {
    const recs: string[] = [];
    const t: ScaleTransport = {
      open: async () => {},
      close: async () => {},
      exchange: async (req): Promise<Dialog06Message | null> => {
        if (req[1] === ENQ) return parseDialog06(bytes(STX, "09", ESC, "31", ETX))!.msg;
        const rec = String.fromCharCode(req[2], req[3]);
        recs.push(rec);
        return rec === "01" ? { kind: "ack" } : { kind: "nak" };
      },
    };
    const d = new ScaleDriver(t);
    await d.connect();
    await d.setUnitPrice(HAM);
    expect(d.snapshot.problem).toBeNull();
    expect(recs).toEqual(["04", "04", "04", "01"]);
    await d.setUnitPrice(HAM);
    expect(recs.at(-1)).toBe("01");
    expect(recs.filter((r) => r === "04").length).toBe(3);
    await d.dispose();
  });

  it("po vydání výsledku váha vynuluje cenu (TEM EGE-M) → výsledek zůstane, cena se znovu neposílá", async () => {
    let enq = 0;
    let prices = 0;
    const t: ScaleTransport = {
      open: async () => {},
      close: async () => {},
      exchange: async (req): Promise<Dialog06Message | null> => {
        if (req[1] !== ENQ) {
          prices++;
          return { kind: "ack" };
        }
        enq++;
        if (enq === 1) return parseDialog06(bytes(STX, "09", ESC, "31", ETX))!.msg; // prázdná
        if (enq === 2) return parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00330", ESC, "031900", ESC, "010527", ETX))!.msg; // výsledek
        return parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00330", ESC, "000000", ESC, "000000", ETX))!.msg; // cena vynulovaná
      },
    };
    const d = new ScaleDriver(t);
    await d.connect();
    await d.setUnitPrice(HAM);
    const s = await until(d, (x) => x.phase === "stable");
    expect(s.reading).toMatchObject({ weight: "0.330", unitPrice: "319.00", total: "105.27" });
    await new Promise((r) => setTimeout(r, 1500));
    expect(d.snapshot).toMatchObject({ phase: "stable", problem: null });
    expect(d.snapshot.reading?.total).toBe("105.27");
    expect(prices).toBe(1);
    await d.dispose();
  });

  it("zboží na váze dřív než cena (33) → Zvedněte a položte zpět → hmotnost bez dalšího klepnutí", async () => {
    const seq = ["33", "33", "31", "20", "data"];
    let i = 0;
    const t: ScaleTransport = {
      open: async () => {},
      close: async () => {},
      exchange: async (req): Promise<Dialog06Message | null> => {
        if (req[1] !== ENQ) return { kind: "ack" };
        const x = seq[Math.min(i++, seq.length - 1)];
        return x === "data" ? parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00500", ESC, "031900", ESC, "015950", ETX))!.msg : parseDialog06(bytes(STX, "09", ESC, x, ETX))!.msg;
      },
    };
    const d = new ScaleDriver(t);
    await d.connect();
    await d.setUnitPrice(HAM);
    const lift = await until(d, (x) => x.phase === "needZero");
    expect(lift.product?.id).toBe(HAM.id);
    const s = await until(d, (x) => x.phase === "stable");
    expect(s.reading?.total).toBe("159.50");
    await d.dispose();
  });

  it("po odmítnutí váha cenu zahodí: zvednout → pokladna pošle cenu znovu → položit → hmotnost (bez nového klepnutí)", async () => {
    let price = false;
    let goods = true;
    let prices = 0;
    let enq = 0;
    const t: ScaleTransport = {
      open: async () => {},
      close: async () => {},
      exchange: async (req): Promise<Dialog06Message | null> => {
        if (req[1] !== ENQ) {
          prices++;
          price = !goods; // cena do zatížené váhy neplatí
          return { kind: "ack" };
        }
        enq++;
        if (enq === 3) goods = false; // zvednuto
        if (enq === 6) goods = true; // položeno zpět
        if (!goods) return parseDialog06(bytes(STX, "09", ESC, "31", ETX))!.msg;
        if (!price) return enq < 3 ? parseDialog06(bytes(STX, "09", ESC, "33", ETX))!.msg : parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00500", ESC, "000000", ESC, "000000", ETX))!.msg;
        return parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00500", ESC, "031900", ESC, "015950", ETX))!.msg;
      },
    };
    const d = new ScaleDriver(t);
    await d.connect();
    await d.setUnitPrice(HAM);
    await until(d, (x) => x.phase === "needZero");
    const s = await until(d, (x) => x.phase === "stable");
    expect(s.reading?.total).toBe("159.50");
    expect(prices).toBe(2);
    await d.dispose();
  });

  it("vážení na Hotovo: po ceně se váhy neptá (postupné přidávání), Hotovo zváží", async () => {
    let enq = 0;
    const t: ScaleTransport = {
      open: async () => {},
      close: async () => {},
      exchange: async (req): Promise<Dialog06Message | null> => {
        if (req[1] !== ENQ) return { kind: "ack" };
        enq++;
        return parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00500", ESC, "031900", ESC, "015950", ETX))!.msg;
      },
    };
    const d = new ScaleDriver(t);
    d.confirmMode = true;
    await d.connect();
    await d.setUnitPrice(HAM);
    await new Promise((r) => setTimeout(r, 800));
    expect(d.snapshot.phase).toBe("waiting");
    expect(enq).toBe(0);
    d.confirm();
    const s = await until(d, (x) => x.phase === "stable");
    expect(s.reading?.total).toBe("159.50");
    await d.dispose();
  });

  it("vážení na Hotovo: výměna zboží (zatíženo → prázdná) pošle cenu znovu, Hotovo pak zváží", async () => {
    const seq = ["20", "33", "31", "31"];
    let q = 0;
    let prices = 0;
    const t: ScaleTransport = {
      open: async () => {},
      close: async () => {},
      exchange: async (req): Promise<Dialog06Message | null> => {
        if (req[1] === ENQ) return parseDialog06(bytes(STX, "02", ESC, "3", ESC, "00500", ESC, "031900", ESC, "015950", ETX))!.msg;
        if (req[2] === 0x30 && req[3] === 0x38) return parseDialog06(bytes(STX, "09", ESC, seq[Math.min(q++, seq.length - 1)], ETX))!.msg; // 08 → stav
        prices++;
        return { kind: "ack" };
      },
    };
    const d = new ScaleDriver(t);
    d.confirmMode = true;
    await d.connect();
    await d.setUnitPrice(HAM);
    await new Promise((r) => setTimeout(r, 3200));
    expect(prices).toBe(2);
    expect(d.snapshot.phase).toBe("waiting");
    d.confirm();
    const s = await until(d, (x) => x.phase === "stable");
    expect(s.reading?.total).toBe("159.50");
    await d.dispose();
  }, 10000);

  it("váha neodpovídá 3× → Chyba", async () => {
    const t: ScaleTransport = { open: async () => {}, close: async () => {}, exchange: async () => null };
    const d = new ScaleDriver(t);
    await d.connect();
    await d.setUnitPrice(HAM);
    expect(d.snapshot).toMatchObject({ phase: "error", problem: "noResponse" });
    await d.dispose();
  });

  it("odpojená váha → Odpojeno", async () => {
    const t: ScaleTransport = { open: async () => Promise.reject(new Error("no port")), close: async () => {}, exchange: async () => null };
    const d = new ScaleDriver(t);
    expect(await d.connect()).toBe(false);
    expect(d.snapshot.phase).toBe("disconnected");
    await d.dispose();
  });
});
