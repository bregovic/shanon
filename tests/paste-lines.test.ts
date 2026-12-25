/** Vložení řádků ze schránky (Excel) do mřížky: rozbor tabulky, nadpisy, založení a úprava řádků, vše nebo nic. */
import { beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, listRecords, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { pasteLines } from "@/server/paste-lines";
import { parseClipboardTable, pasteColumns } from "@/lib/paste-table";

describe("tabulka ze schránky", () => {
  it("sloupce, řádky, uvozovky, prázdný konec", () => {
    expect(parseClipboardTable("Jan\r\nEva\r\n")).toEqual([["Jan"], ["Eva"]]);
    expect(parseClipboardTable('a\t"b ""x""\nc"\t\r\n\t2\t\r\n\r\n')).toEqual([["a", 'b "x"\nc'], ["", "2"]]);
    expect(parseClipboardTable("a\n\nb")).toEqual([["a"], [""], ["b"]]);
    expect(parseClipboardTable('"nedokončené\tx')).toEqual([['"nedokončené', "x"]]);
    expect(parseClipboardTable("\r\n")).toEqual([]);
  });
  it("sloupce od vybraného, s nadpisy podle názvu", () => {
    const labels = ["Jméno", "Kontakt", "E-mail"];
    expect(pasteColumns([["a", "b"]], labels, 1)).toEqual({ cols: [1, 2], rows: [["a", "b"]] });
    expect(pasteColumns([["email", "JMENO"], ["x", "y"]], labels, 2)).toEqual({ cols: [2, 0], rows: [["x", "y"]] });
    expect(pasteColumns([["Jméno", "něco"]], labels, 0).rows).toHaveLength(1);
  });
});

const client = createPrisma();
const run = Date.now().toString(36);
let T: Ctx;
let journalId: string;
let eventId: string;
const lines = async () => (await listRecords(T, "gl.journalLine", { filter: { journalId }, sort: "lineNum", dir: "asc" }, client)).rows;
const COLS = [["date"], ["accountType"], ["accountId", "customerId", "vendorId", "bankAccountId", "cashDeskId"], ["text"], ["debit"], ["credit"]];
const paste = (rows: { id: string | null; version?: number; cells: string[] }[], columns = COLS) => pasteLines(T, "gl.journalLine", { parentField: "journalId", parentId: journalId, columns, base: {}, rows }, "cs", client);

beforeAll(async () => {
  T = (await provisionTenant(client, { code: `t-pst-${run}`, name: "PST", adminEmail: `pst-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gl", "gab"], company: { code: "P", name: "P" } })).ctx;
  journalId = String((await saveRecord(T, "gl.journal", null, { date: "2026-11-13", description: "Vložení" }, undefined, client)).id);
  eventId = String((await inTenant(T, (s) => s.save("gab.event", null, { title: "Akce", start: "2026-07-01T08:00:00.000Z" }), client)).id);
}, 60_000);

describe("deník", () => {
  it("založí řádky v pořadí, převede datum, částku, druh účtu a účet; vyrovnaný doklad má jedno číslo", async () => {
    const r = await paste([
      { id: null, cells: ["13.11.2026", "Hlavní kniha", "518", "Nájem", "1 234,50", ""] },
      { id: null, cells: ["", "", "", "", "", ""] },
      { id: null, cells: ["13.11.2026", "Hlavní kniha", "395000", "Nájem", "", "1 234,50 Kč"] },
    ]);
    expect(r.errors).toEqual([]);
    expect([r.created, r.ids.length]).toEqual([2, 2]);
    const got = await lines();
    expect(got.map((l) => [String(l.date).slice(0, 10), l.text, Number(l.debit), Number(l.credit)])).toEqual([
      ["2026-11-13", "Nájem", 1234.5, 0],
      ["2026-11-13", "Nájem", 0, 1234.5],
    ]);
    expect(got[0].voucherNum).toBeTruthy();
    expect(got[1].voucherNum).toBe(got[0].voucherNum);
  });

  it("jediná chyba = neuloží se nic a hlásí řádek a sloupec", async () => {
    const r = await paste([
      { id: null, cells: ["13.11.2026", "Hlavní kniha", "518000", "ok", "1", ""] },
      { id: null, cells: ["13.11.2026", "Hlavní kniha", "999999", "bez účtu", "1", ""] },
    ]);
    expect([r.created, r.ids, r.errors.length, r.errors[0].row]).toEqual([0, [], 1, 2]);
    expect(r.errors[0].message).toContain("999999");
    expect(await lines()).toHaveLength(2);
  });

  it("přepíše uložené řádky, prázdná buňka hodnotu nemění; cizí doklad a neznámé pole odmítne", async () => {
    const [a, b] = await lines();
    const r = await paste([{ id: String(a.id), version: Number(a.version), cells: ["Nový text"] }, { id: String(b.id), version: Number(b.version), cells: [""] }], [["text"]]);
    expect([r.updated, r.created, r.errors]).toEqual([1, 0, []]);
    expect((await lines()).map((l) => l.text)).toEqual(["Nový text", "Nájem"]);
    const other = String((await saveRecord(T, "gl.journal", null, { date: "2026-11-13", description: "Jiný" }, undefined, client)).id);
    await expect(pasteLines(T, "gl.journalLine", { parentField: "journalId", parentId: other, columns: [["text"]], base: {}, rows: [{ id: String(a.id), cells: ["x"] }] }, "cs", client)).rejects.toThrow();
    await expect(paste([{ id: null, cells: ["x"] }], [["nesmysl"]])).rejects.toThrow();
  });
});

describe("účastníci akce", () => {
  it("sloupec jmen založí účastníky", async () => {
    const r = await pasteLines(T, "gab.eventAttendee", { parentField: "eventId", parentId: eventId, columns: [["name"]], base: {}, rows: ["Bohumil Zvěřina", "Květa Dlouhá"].map((n) => ({ id: null, cells: [n] })) }, "cs", client);
    expect([r.created, r.errors]).toEqual([2, []]);
    const got = (await listRecords(T, "gab.eventAttendee", { filter: { eventId } }, client)).rows;
    expect(got.map((x) => x.name).sort()).toEqual(["Bohumil Zvěřina", "Květa Dlouhá"]);
    expect(got.every((x) => x.subjectId)).toBe(true);
  });
});
