/**
 * Výpis Komerční banky ve formátu BEST (.okm): pozice polí podle popisu formátu KB v1.2,
 * storna, ZIP z MojeBanky, číslo výpisu s rokem a hromadný import (data vymyšlená).
 */
import { describe, expect, it } from "vitest";
import { zipSync } from "fflate";
import { createPrisma } from "@/server/db";
import { listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { parseBest, parseFixedStatements } from "@/modules/bank/best";
import { checkStatement } from "@/modules/bank/gpc";
import { importStatementsBulk } from "@/server/bank-import";
import type { AppSession } from "@/server/auth";

/** věta pevné délky 473 znaků: [offset, text] */
const rec = (parts: [number, string][]) => {
  const a = Array(473).fill(" ");
  for (const [o, t] of parts) for (let i = 0; i < t.length; i++) a[o + i] = t[i];
  return a.join("");
};
const amt = (cents: number) => String(Math.abs(cents)).padStart(15, "0");
const sign = (cents: number) => (cents < 0 ? "-" : "+");
const ACCOUNT = "0000000123456789";

function best(o: { day: string; num: string; opening: number; lines: { code: string; cents: number; counter?: string; bank?: string; vs?: string; msg?: string; name?: string }[] }) {
  const gross = (codes: string[]) => o.lines.filter((l) => codes.includes(l.code)).reduce((s, l) => s + l.cents, 0);
  const debit = gross(["0"]) - gross(["2"]);
  const credit = gross(["1"]) - gross(["3"]);
  const closing = o.opening - debit + credit;
  return [
    rec([[0, "HO"], [2, "BEST"], [11, "261204"], [17, "MojeBanka-export trans. hist."]]),
    rec([[0, "51"], [2, ACCOUNT], [18, o.day], [26, o.num], [29, o.day], [37, String(o.lines.length).padStart(5, "0")], [42, amt(o.opening)], [57, sign(o.opening)], [58, amt(closing)], [73, sign(closing)], [74, amt(debit)], [89, "+"], [90, amt(credit)], [105, "+"], [106, "SPOLEK TEST"]]),
    ...o.lines.map((l, i) =>
      rec([[0, "52"], [2, String(i + 1).padStart(5, "0")], [7, ACCOUNT], [23, (l.counter ?? "").padStart(16, "0")], [39, (l.bank ?? "").padStart(7, "0")], [46, l.code], [47, "CZK"], [50, amt(l.cents)], [117, (l.vs ?? "").padStart(10, "0")], [175, o.day], [209, l.name ?? ""], [269, l.msg ?? ""], [409, l.code === "1" ? "Prichozi uhrada" : "Odchozi uhrada"], [439, l.name ?? ""]]),
    ),
    rec([[0, "TO"], [11, "261204"]]),
  ].join("\r\n");
}

describe("výpis KB ve formátu BEST", () => {
  it("pole, znaménka, storna, kontrola součtů, ZIP", () => {
    const text = best({
      day: "20261130",
      num: "007",
      opening: 100000,
      lines: [
        { code: "1", cents: 30000, counter: "6701002207229776", bank: "0006210", vs: "1100000296", msg: "Dar", name: "Jan Dárce" },
        { code: "0", cents: 12100, counter: "0000000019000123", bank: "0000800", name: "Dodavatel" },
        { code: "3", cents: 500, msg: "Storno kreditu" },
      ],
    });
    const [st] = parseBest(text);
    expect([st.account, st.statementNum, st.date, st.opening]).toEqual(["123456789", "2026/007", "2026-11-30", BigInt(100000)]);
    expect(st.lines.map((l) => [l.cents, l.counterAccount, l.vs])).toEqual([
      [BigInt(30000), "670100-2207229776/6210", "1100000296"],
      [BigInt(-12100), "19000123/0800", null],
      [BigInt(-500), null, null],
    ]);
    expect(st.lines[0]).toMatchObject({ message: "Dar", counterName: "Jan Dárce", date: "2026-11-30" });
    // bez zprávy: poznámka, jinak systémový popis
    expect(st.lines[1].message).toBe("Dodavatel");
    expect(checkStatement(st)).toBeNull();

    // ZIP z MojeBanky: víc denních souborů za sebou
    const second = best({ day: "20261201", num: "008", opening: 117400, lines: [{ code: "1", cents: 25000 }] });
    const zip = Buffer.from(zipSync({ "20261201.okm": new TextEncoder().encode(second), "20261130.okm": new TextEncoder().encode(text), "readme.pdf": new Uint8Array([1]) }));
    expect(parseFixedStatements(zip).map((s) => s.statementNum)).toEqual(["2026/007", "2026/008"]);
  });

  it("hromadný import: účet podle čísla, návaznost, lednový výpis není duplicita", async () => {
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-best-${run}`, name: "B", adminEmail: `best-${run}@test.local`, adminPassword: "heslo-12345", modules: ["bank"], company: { code: "B", name: "Spolek" } })).ctx;
    const [gl] = (await listRecords(T, "gl.account", { filter: { accountNum: "221000" } }, client)).rows;
    await saveRecord(T, "bank.account", null, { code: "KB", name: "Běžný", accountNum: "123456789/0100", glAccountId: gl.id }, undefined, client);
    const session = { ctx: T, lang: "cs", companies: [{ id: T.companyId!, code: "B", name: "Spolek" }], superUser: true, adminCompanyIds: [T.companyId!] } as unknown as AppSession;
    const file = (body: string) => ({ name: "20261230.okm", data: Buffer.from(body, "latin1") });
    const dec = await importStatementsBulk(session, file(best({ day: "20261230", num: "250", opening: 0, lines: [{ code: "1", cents: 5000000, msg: "Vklad" }] })));
    const jan = await importStatementsBulk(session, file(best({ day: "20270104", num: "001", opening: 5000000, lines: [{ code: "0", cents: 10000, msg: "Poplatek" }] })));
    expect([...dec, ...jan].map((r) => [r.statementNum, r.status])).toEqual([["2026/250", "imported"], ["2027/001", "imported"]]);
  });
});
