/**
 * Pravidla importu z jiných systémů (Integrace → Mapování importu): rozpoznání souboru podle hlavičky, hodnota „*“
 * = jinak, složený sloupec {A}-{B}, datum s časem, činnost podle kontraktu řádku (stejný kód u dvou kontraktů),
 * výkaz na období souboru (nejstarší – nejnovější datum) a čtení starého Excelu .xls (BIFF8).
 * Data jsou vymyšlená — skutečné výkazy zákazníků do repa nepatří.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { listRecords, saveRecord } from "@/server/data";
import { applyImportMap, detectImportMap, importRecords, readTable, withHeaderRow, type ImportMapRule } from "@/server/import";
import { provisionTenant } from "@/server/provision";
import { unzipFiles, zipFiles } from "@/server/zip";
import ExcelJS from "exceljs";

const client = createPrisma();
const run = Date.now().toString(36);

const rule = (kind: string, source: string | null, field: string, target: string | null = null): ImportMapRule => ({ kind, source, field, target });

/** Minimální .xls: BIFF8 (BOF, SST, BOUNDSHEET, LABELSST / NUMBER / RK) v kontejneru CFB verze 3. */
function buildXls(rows: (string | number)[][]): Buffer {
  const rec = (type: number, data: Buffer) => {
    const h = Buffer.alloc(4);
    h.writeUInt16LE(type, 0);
    h.writeUInt16LE(data.length, 2);
    return Buffer.concat([h, data]);
  };
  const bof = (dt: number) => {
    const d = Buffer.alloc(16);
    d.writeUInt16LE(0x0600, 0);
    d.writeUInt16LE(dt, 2);
    return rec(0x0809, d);
  };
  const strings = [...new Set(rows.flat().filter((x): x is string => typeof x === "string"))];
  const sstParts = strings.map((s) => {
    const wide = /[^\x00-\xff]/.test(s);
    const h = Buffer.alloc(3);
    h.writeUInt16LE(s.length, 0);
    h[2] = wide ? 1 : 0;
    return Buffer.concat([h, Buffer.from(s, wide ? "utf16le" : "latin1")]);
  });
  const sstHead = Buffer.alloc(8);
  sstHead.writeUInt32LE(strings.length, 0);
  sstHead.writeUInt32LE(strings.length, 4);
  const cells: Buffer[] = [];
  rows.forEach((r, ri) =>
    r.forEach((v, ci) => {
      if (typeof v === "string") {
        const d = Buffer.alloc(10);
        d.writeUInt16LE(ri, 0);
        d.writeUInt16LE(ci, 2);
        d.writeUInt32LE(strings.indexOf(v), 6);
        cells.push(rec(0x00fd, d));
      } else if (Number.isInteger(v)) {
        const d = Buffer.alloc(10);
        d.writeUInt16LE(ri, 0);
        d.writeUInt16LE(ci, 2);
        d.writeInt32LE((v << 2) | 2, 6); // RK celé číslo
        cells.push(rec(0x027e, d));
      } else {
        const d = Buffer.alloc(14);
        d.writeUInt16LE(ri, 0);
        d.writeUInt16LE(ci, 2);
        d.writeDoubleLE(v, 6);
        cells.push(rec(0x0203, d));
      }
    }),
  );
  const sheet = Buffer.concat([bof(0x10), ...cells, rec(0x000a, Buffer.alloc(0))]);
  const bs = Buffer.alloc(8 + 4);
  const globalsLen = bof(5).length + rec(0x00fc, Buffer.concat([sstHead, ...sstParts])).length + 4 + bs.length + 4;
  bs.writeUInt32LE(globalsLen, 0);
  bs[4] = 0;
  bs[5] = 0;
  bs[6] = 4;
  bs[7] = 0;
  bs.write("List", 8, "latin1");
  const globals = Buffer.concat([bof(5), rec(0x00fc, Buffer.concat([sstHead, ...sstParts])), rec(0x0085, bs), rec(0x000a, Buffer.alloc(0))]);
  let stream = Buffer.concat([globals, sheet]);
  if (stream.length < 4096) stream = Buffer.concat([stream, Buffer.alloc(4096 - stream.length)]); // mimo mini proud
  const SEC = 512;
  const dataSecs = Math.ceil(stream.length / SEC);
  // sektory: 0..n-1 data, n = adresář, n+1 = FAT
  const dirSec = dataSecs;
  const fatSec = dataSecs + 1;
  const fat = Buffer.alloc(SEC, 0xff);
  for (let i = 0; i < dataSecs; i++) fat.writeUInt32LE(i === dataSecs - 1 ? 0xfffffffe : i + 1, i * 4);
  fat.writeUInt32LE(0xfffffffe, dirSec * 4);
  fat.writeUInt32LE(0xfffffffd, fatSec * 4);
  const dir = Buffer.alloc(SEC);
  const entry = (o: number, name: string, type: number, start: number, size: number) => {
    dir.write(name, o, "utf16le");
    dir.writeUInt16LE((name.length + 1) * 2, o + 64);
    dir[o + 66] = type;
    dir.writeUInt32LE(0xffffffff, o + 68);
    dir.writeUInt32LE(0xffffffff, o + 72);
    dir.writeUInt32LE(type === 5 ? 1 : 0xffffffff, o + 76);
    dir.writeUInt32LE(start, o + 116);
    dir.writeUInt32LE(size, o + 120);
  };
  entry(0, "Root Entry", 5, 0xfffffffe, 0);
  entry(128, "Workbook", 2, 0, stream.length);
  const head = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(head);
  head.writeUInt16LE(0x3e, 24);
  head.writeUInt16LE(3, 26);
  head.writeUInt16LE(0xfffe, 28);
  head.writeUInt16LE(9, 30);
  head.writeUInt16LE(6, 32);
  head.writeUInt32LE(1, 44);
  head.writeUInt32LE(dirSec, 48);
  head.writeUInt32LE(4096, 56);
  head.writeUInt32LE(0xfffffffe, 60);
  head.writeUInt32LE(0xfffffffe, 68);
  for (let i = 0; i < 109; i++) head.writeUInt32LE(i === 0 ? fatSec : 0xffffffff, 76 + i * 4);
  const padded = Buffer.concat([stream, Buffer.alloc(dataSecs * SEC - stream.length)]);
  return Buffer.concat([head, padded, dir, fat]);
}

describe("pravidla importu", () => {
  it("starý Excel .xls: texty (i s diakritikou), celá i desetinná čísla", async () => {
    const xls = buildXls([
      ["Číslo plnění", "Datum plnění", "Popis", "Čas [h]"],
      ["1001", "02.11.2026 20:22", "Oprava DPH", 1],
      ["1002", "05.11.2026 9:00", "Administrativa", 2.5],
    ]);
    const t = await readTable("vykaz.xls", xls);
    expect(t.headers).toEqual(["Číslo plnění", "Datum plnění", "Popis", "Čas [h]"]);
    expect(t.rows).toEqual([
      ["1001", "02.11.2026 20:22", "Oprava DPH", "1"],
      ["1002", "05.11.2026 9:00", "Administrativa", "2.5"],
    ]);
  });

  it("nadpis nad tabulkou (i sloučená buňka) se přeskočí, Vynechat řádek (Celkem), dlouhý složený klíč = začátek + otisk", () => {
    const t = withHeaderRow([
      ["Výkaz práce", "Výkaz práce", "Výkaz práce"],
      ["2026-11-30", "", ""],
      ["", "", ""],
      ["Datum", "Popis činnosti", "Hodiny"],
      ["2026-11-02", "Velmi dlouhý popis činnosti, který se do klíče řádku celý nevejde, protože má přes šedesát znaků", "2.5"],
      ["2026-11-03", "Konzultace", "3"],
      ["Celkem", "", "5.5"],
    ]);
    expect(t.headers).toEqual(["Datum", "Popis činnosti", "Hodiny"]);
    const out = applyImportMap("hr.timesheetLine", t, [rule("column", "{Datum}-{Popis činnosti}", "externalId"), rule("column", "Datum", "date"), rule("column", "Popis činnosti", "description"), rule("skip", null, "date", "Celkem")], "cs");
    const id = out.headers.indexOf("externalId");
    expect(out.rows.map((r) => r[id])).toEqual([expect.stringMatching(/^2026-11-02-Velmi dlouhý popis činnosti, který se do~[0-9a-f]{8}$/), "2026-11-03-Konzultace"]);
    expect(out.rows[0][id]).toHaveLength(60);
  });

  it(".xlsx s předponami jmenného prostoru (<x:workbook>, export OpenXML SDK) se přečte; nečitelný soubor = hláška, ne pád", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Daily report");
    ws.addRow(["Timesheet ID", "Daily reporting - Hours"]);
    ws.addRow(["TMS1", 1.5]);
    const plain = Buffer.from(await wb.xlsx.writeBuffer());
    // jako export IGS: prvky hlavního jmenného prostoru s předponou x:, vlastnosti s ap:, BOM na začátku
    const prefixed = zipFiles(
      unzipFiles(plain).map((f) => {
        if (!/\.xml$/.test(f.name)) return f;
        let t = f.data.toString("utf8");
        const ns = /xmlns="(http:\/\/schemas\.openxmlformats\.org\/(spreadsheetml\/2006\/main|officeDocument\/2006\/extended-properties))"/.exec(t);
        if (!ns) return f;
        const p = ns[2].startsWith("spreadsheetml") ? "x" : "ap";
        t = t.replace(ns[0], `xmlns:${p}="${ns[1]}"`).replace(/<(\/?)([A-Za-z][\w]*)(?=[\s>/])/g, (m, slash, name) => (name.includes(":") ? m : `<${slash}${p}:${name}`));
        return { name: f.name, data: Buffer.from("\uFEFF" + t, "utf8") };
      }),
      { paths: true },
    );
    const t = await readTable("igs.xlsx", prefixed);
    expect([t.headers, t.rows]).toEqual([["Timesheet ID", "Daily reporting - Hours"], [["TMS1", "1.5"]]]);
    // poškozený sešit: srozumitelná chyba importu
    await expect(readTable("x.xlsx", zipFiles([{ name: "xl/workbook.xml", data: Buffer.from("<nic/>") }], { paths: true }))).rejects.toMatchObject({ label: "@SYS:ImportUnreadable" });
  });

  it("rozpoznání podle hlavičky, * = jinak, složený sloupec, činnost podle kontraktu, výkaz na období souboru", async () => {
    const T = (await provisionTenant(client, { code: `t-ir-${run}`, name: "IR", adminEmail: `ir-${run}@test.local`, adminPassword: "heslo-12345", modules: ["hr", "ar", "int"], company: { code: "IR", name: "IR" } })).ctx;
    await saveRecord(T, "hr.employee", null, { personalNum: "VK", firstName: "Vác", lastName: "Kr", userId: T.userId }, undefined, client);
    const [grp] = (await listRecords(T, "ar.group", {}, client)).rows;
    const contract = async (name: string) => {
      const subj = await saveRecord(T, "gab.subject", null, { name }, undefined, client);
      const cust = await saveRecord(T, "ar.customer", null, { subjectId: subj.id, groupId: grp.id }, undefined, client);
      return saveRecord(T, "hr.contract", null, { name, customerId: cust.id }, undefined, client);
    };
    const k1 = await contract("Odběratel A");
    const k2 = await contract("Odběratel B");
    // stejné kódy činností u obou kontraktů (z položek) — import vybere podle kontraktu řádku
    const a1 = await saveRecord(T, "hr.activity", null, { contractId: k1.id, code: "P00001", name: "Administrativa", rate: "500" }, undefined, client);
    const a2 = await saveRecord(T, "hr.activity", null, { contractId: k1.id, code: "P00002", name: "Analýza", rate: "1000" }, undefined, client);
    const b1 = await saveRecord(T, "hr.activity", null, { contractId: k2.id, code: "P00001", name: "Support", rate: "1100" }, undefined, client);
    const b2 = await saveRecord(T, "hr.activity", null, { contractId: k2.id, code: "P00002", name: "Projekt", rate: "1200" }, undefined, client);

    const maps = [
      { id: "A", code: "SEY", headers: "Číslo plnění; Účetní položka" },
      { id: "B", code: "IGS", headers: "Timesheet ID; Daily reporting - Project" },
      { id: "C", code: "BEZ", headers: null },
    ];
    const fileA = { headers: ["Číslo plnění", "Datum plnění", "Popis", "Čas [h]", "Účetní položka"], rows: [
      ["1001", "02.11.2026 20:22", "Oprava DPH", "1", "ANPR Analytické práce"],
      ["1002", "05.11.2026 23:52", "Podklady", "2", "REZ Administratívne činnosti"],
      ["1003", "30.11.2026 22:54", "Vyrovnání", "1.5", "Jiná položka"],
    ] };
    expect(detectImportMap(maps, fileA.headers)?.code).toBe("SEY");
    expect(detectImportMap(maps, ["Timesheet ID", "Daily reporting - Project", "X"])?.code).toBe("IGS");
    expect(detectImportMap(maps, ["Popis"])).toBeNull();

    const sey = applyImportMap("hr.timesheetLine", fileA, [
      rule("column", "Číslo plnění", "externalId"),
      rule("column", "Datum plnění", "date"),
      rule("column", "Čas [h]", "hours"),
      rule("column", "Účetní položka", "activityId"),
      rule("value", "REZ Administratívne činnosti", "activityId", "P00001"),
      rule("value", "*", "activityId", "P00002"),
      rule("fixed", null, "contractId", String(k1.contractNum)),
    ], "cs");
    const r1 = await importRecords(T, "hr.timesheetLine", sey, { dryRun: false, lang: "cs" }, client);
    expect([r1.errors, r1.created]).toEqual([[], 3]);
    const lines = (await listRecords(T, "hr.timesheetLine", { filter: { contractId: String(k1.id) }, sort: "date", dir: "asc" }, client)).rows;
    expect(lines.map((l) => [String(l.date).slice(0, 10), l.activityId])).toEqual([
      ["2026-11-02", a2.id],
      ["2026-11-05", a1.id],
      ["2026-11-30", a2.id],
    ]);
    // žádný výkaz nebyl → založil se na období souboru (2. – 30. 11.), všechny řádky v něm
    const ts = (await listRecords(T, "hr.timesheet", {}, client)).rows;
    expect(ts.map((x) => [String(x.period).slice(0, 10), String(x.periodTo).slice(0, 10)])).toEqual([["2026-11-02", "2026-11-30"]]);
    expect(new Set(lines.map((l) => l.timesheetId))).toEqual(new Set([ts[0].id]));

    // druhý soubor: klíč řádku složený ze sloupců, projekt → činnost druhého kontraktu (stejné kódy P00001/2)
    const fileB = { headers: ["Timesheet ID", "Daily reporting - Date", "Daily reporting - Project", "Daily reporting - Hours", "Daily reporting - Reference text", "Daily reporting - Comment"], rows: [
      ["TMS1", "2026-11-03", "Dynamics AX Support", "1.5", "41881", "Intercompany orders"],
      ["TMS1", "2026-11-12", "Dynamics 365", "2", "41727", "Legal entities"],
    ] };
    const igs = applyImportMap("hr.timesheetLine", fileB, [
      rule("column", "{Timesheet ID}-{Daily reporting - Date}-{Daily reporting - Reference text}", "externalId"),
      rule("column", "Daily reporting - Date", "date"),
      rule("column", "Daily reporting - Hours", "hours"),
      rule("column", "Daily reporting - Comment", "description"),
      rule("column", "Daily reporting - Project", "activityId"),
      rule("value", "Dynamics AX Support", "activityId", "P00001"),
      rule("value", "Dynamics 365", "activityId", "P00002"),
      rule("fixed", null, "contractId", String(k2.contractNum)),
    ], "cs");
    const r2 = await importRecords(T, "hr.timesheetLine", igs, { dryRun: false, lang: "cs" }, client);
    expect([r2.errors, r2.created]).toEqual([[], 2]);
    const l2 = (await listRecords(T, "hr.timesheetLine", { filter: { contractId: String(k2.id) }, sort: "date", dir: "asc" }, client)).rows;
    expect(l2.map((l) => [l.externalId, l.activityId])).toEqual([
      ["TMS1-2026-11-03-41881", b1.id],
      ["TMS1-2026-11-12-41727", b2.id],
    ]);
    // období souboru (3. – 12. 11.) pokrývá otevřený výkaz z prvního importu → žádný nový
    expect((await listRecords(T, "hr.timesheet", {}, client)).total).toBe(1);
    // opakovaný import řádky aktualizuje (klíč Id ve zdroji), nezdvojí
    const r3 = await importRecords(T, "hr.timesheetLine", igs, { dryRun: false, lang: "cs" }, client);
    expect([r3.created, r3.updated]).toEqual([0, 2]);
  });
});
