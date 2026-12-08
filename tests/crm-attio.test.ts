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
