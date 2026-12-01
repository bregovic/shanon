/** Hromadný import vydaných faktur z ISDOC: archiv ZIP (PDF se stejným názvem = příloha), duplicita se přeskočí. */
import { describe, expect, it, vi } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, listRecords, runAction, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { invoiceIsdoc } from "@/modules/prt/isdoc";
import { importIssuedIsdocMany } from "@/server/isdoc-import";
import { unzipFiles, zipFiles } from "@/server/zip";

const client = createPrisma();
const run = Date.now().toString(36);

describe("hromadný import ISDOC do vydaných faktur", () => {
  it("ZIP: dvě faktury, PDF jako příloha, duplicita přeskočena", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 })); // registry mimo test
    const A = (await provisionTenant(client, { code: `t-ibA-${run}`, name: "IBA", adminEmail: `iba-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar", "org"], company: { code: "A", name: "Starý systém" } })).ctx;
    const subj = await saveRecord(A, "gab.subject", null, { name: "Odběratel Vzor", regNo: "11223344" }, undefined, client);
    const [grp] = (await listRecords(A, "ar.group", {}, client)).rows;
    const cust = await saveRecord(A, "ar.customer", null, { subjectId: subj.id, groupId: grp.id }, undefined, client);
    const xmls: { name: string; xml: string }[] = [];
    for (const price of ["100", "250"]) {
      const inv = await saveRecord(A, "ar.invoice", null, { customerId: cust.id, invoiceDate: "2026-11-14" }, undefined, client);
      await saveRecord(A, "ar.invoiceLine", null, { invoiceId: inv.id, description: "Zboží", qty: "1", unitPrice: price }, undefined, client);
      await runAction(A, "ar.invoice", String(inv.id), "post", client);
      xmls.push(await inTenant(A, (s) => invoiceIsdoc(s.sys().api(), A.companyId, String(inv.id)), client));
    }
    const zip = zipFiles([
      { name: "a.isdoc", data: Buffer.from(xmls[0].xml) },
      { name: "a.pdf", data: Buffer.from("%PDF-1.4 test") },
      { name: "b.isdoc", data: Buffer.from(xmls[1].xml) },
      { name: "b-kopie.isdoc", data: Buffer.from(xmls[1].xml) },
      { name: "readme.txt", data: Buffer.from("x") },
    ]);
    expect(unzipFiles(zip).map((f) => f.name)).toContain("b.isdoc");

    const B = (await provisionTenant(client, { code: `t-ibB-${run}`, name: "IBB", adminEmail: `ibb-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar"], company: { code: "B", name: "Nový systém" } })).ctx;
    const check = await importIssuedIsdocMany(B, unzipFiles(zip), true, "cs", client);
    expect(check.applied).toBe(false);
    expect((await listRecords(B, "ar.invoice", {}, client)).total).toBe(0);
    const r = await importIssuedIsdocMany(B, unzipFiles(zip), false, "cs", client);
    expect([r.total, r.created, r.skipped]).toEqual([3, 2, 1]);
    expect(r.warnings.some((w) => w.message.startsWith("b-kopie.isdoc:"))).toBe(true);
    const invs = (await listRecords(B, "ar.invoice", { sort: "invoiceNum", dir: "asc" }, client)).rows;
    expect(invs.map((i) => i.invoiceNum).sort()).toEqual(xmls.map((x) => parseNum(x.xml)).sort());
    const a = invs.find((i) => i.invoiceNum === parseNum(xmls[0].xml))!;
    const files = await inTenant(B, (s) => s.tx.sysDocuRef.findMany({ where: { objectId: "ar.invoice", recordId: String(a.id), kind: "file" } }), client);
    expect(files.map((f) => f.name).sort()).toEqual(["a.isdoc", "a.pdf"]);
  }, 120_000);
});

const parseNum = (xml: string) => /<ID>([^<]+)<\/ID>/.exec(xml)![1];
