import { DRIVERS, directionAllows } from "@/modules/int/driver-kinds";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attioPerson, attioQuery } from "@/modules/int/attio";

afterEach(() => vi.unstubAllGlobals());

describe("CRM Attio", () => {
  it("osoba: jméno, e-mail, telefon a klíč", () => {
    const p = attioPerson(
      {
        id: { record_id: "r1" },
        values: {
          name: [{ first_name: "Jana", last_name: "Testová", full_name: "Jana Testová" }],
          email_addresses: [{ email_address: "Jana@Example.cz" }],
          phone_numbers: [{ phone_number: "+420600000000" }],
          hx_app_id: [{ value: 1234 }],
        },
      },
      "hx_app_id",
    );
    expect(p).toEqual({ recordId: "r1", key: "1234", name: "Jana Testová", email: "jana@example.cz", phone: "+420600000000" });
  });

  it("dotaz: jen s klíčem a změněné od kurzoru, po stránkách", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ data: [{ id: { record_id: "a" } }] }), { status: 200 });
    });
    const since = new Date("2026-12-01T00:00:00Z");
    const r = await attioQuery("x", { object: "people", keyAttr: "hx_app_id", onlyWithKey: true, changedAttr: "last_change", since });
    expect(r).toHaveLength(1);
    expect(bodies[0].filter).toEqual({ $and: [{ hx_app_id: { $gte: 0 } }, { last_change: { $gte: since.toISOString() } }] });
    expect(bodies[0].sorts).toEqual([{ attribute: "last_change", direction: "asc" }]);
  });
});

describe("CRM podmínky a mapování", () => {
  it("podmínky → filtr Attia", async () => {
    const { attioCondition } = await import("@/modules/int/attio");
    expect(attioCondition({ attribute: "payer", op: "eq", value: "Company" })).toEqual({ payer: { $eq: "Company" } });
    expect(attioCondition({ attribute: "hx_app_id", op: "gte", value: "1000" })).toEqual({ hx_app_id: { $gte: 1000 } });
    expect(attioCondition({ attribute: "name.last_name", op: "startsWith", value: "Nov" })).toEqual({ name: { last_name: { $starts_with: "Nov" } } });
    expect(attioCondition({ attribute: "ico", op: "empty" })).toEqual({ $not: { ico: { $not_empty: true } } });
  });

  it("plochý záznam pro mapování", async () => {
    const { attioFlat } = await import("@/modules/int/attio");
    const f = attioFlat({ id: { record_id: "r" }, values: { name: [{ full_name: "Jan Novák", first_name: "Jan" }], payer: [{ option: { title: "Company" } }], hx_app_id: [{ value: 7 }] } });
    expect(f).toMatchObject({ name: "Jan Novák", "name.first_name": "Jan", payer: "Company", hx_app_id: "7" });
  });
});

describe("CRM mapování atributů na adresář", () => {
  it("Sloupec, Hodnota a Pevná hodnota jako u importu", async () => {
    const { crmPeople } = await import("@/server/crm-pull");
    const rows = crmPeople(
      [{ id: { record_id: "r1" }, values: { name: [{ full_name: "Jan Novák" }], email_addresses: [{ email_address: "JAN@x.cz" }], hx_app_id: [{ value: 7 }], language: [{ option: { title: "English" } }] } }],
      "hx_app_id",
      [
        { kind: "column", source: "name.full_name", field: "name", target: null },
        { kind: "column", source: "email_addresses", field: "email", target: null },
        { kind: "column", source: "language", field: "docLanguage", target: null },
        { kind: "value", source: "English", field: "docLanguage", target: "en" },
        { kind: "fixed", source: null, field: "country", target: "CZ" },
      ],
    );
    expect(rows).toEqual([{ recordId: "r1", key: "7", email: "jan@x.cz", values: { name: "Jan Novák", email: "jan@x.cz", docLanguage: "en", country: "CZ" } }]);
  });
});

describe("Směr napojení API", () => {
  it("IN = jen zápis, OUT = jen čtení, IN/OUT i prázdné = obojí; Attio je ovladač druhu API", () => {
    expect(directionAllows("in", "in")).toBe(true);
    expect(directionAllows("in", "out")).toBe(false);
    expect(directionAllows("out", "out")).toBe(true);
    expect(directionAllows("out", "in")).toBe(false);
    expect(directionAllows("both", "in") && directionAllows("both", "out")).toBe(true);
    expect(directionAllows(null, "in") && directionAllows(undefined, "out")).toBe(true);
    expect(DRIVERS.api).toEqual(["rest", "attio"]);
    expect(DRIVERS.crm).toBeUndefined();
  });
});
