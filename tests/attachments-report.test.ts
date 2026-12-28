/** Přílohy dokladů za období: seznam s chybějícími přílohami a jedno PDF (PDF, fotka, nečitelný soubor, vydaná faktura). */
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import type { AppSession } from "@/server/auth";
import { createPrisma } from "@/server/db";
import { listRecords, runAction, saveRecord } from "@/server/data";
import { addFile } from "@/server/docuref";
import { provisionTenant } from "@/server/provision";
import { buildReportFile, runReport } from "@/server/report";
import { defaultParams } from "@/core/report";
import { attachmentsReport } from "@/modules/tax/attachments-report";

const client = createPrisma();
const run = Date.now().toString(36);

describe("přílohy dokladů za období", () => {
  it("výchozí období je minulý měsíc", () => {
    expect(defaultParams(attachmentsReport, new Date("2026-01-15T10:00:00Z"))).toMatchObject({ dateFrom: "2025-12-01", dateTo: "2025-12-31", received: true, issued: false });
  });

  it("seznam podle DUZP a sloučené PDF", async () => {
    const T = (await provisionTenant(client, { code: `t-at-${run}`, name: "AT", adminEmail: `at-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "ar", "prt"], company: { code: "A", name: "A s.r.o.", regNo: "12345678", vatId: "CZ12345678" } })).ctx;
    const s = { ctx: T, lang: "cs" } as unknown as AppSession;
    const one = async (o: string, filter: Record<string, string> = {}) => (await listRecords(T, o, { filter }, client)).rows[0];
    const subj = await saveRecord(T, "gab.subject", null, { name: "Řeznictví Žížala", regNo: "33445566" }, undefined, client);
    const taxGroupId = (await one("tax.taxGroup", { code: "TUZ" })).id;
    const vendor = await saveRecord(T, "ap.vendor", null, { subjectId: subj.id, groupId: (await one("ap.group")).id, taxGroupId }, undefined, client);
    const customer = await saveRecord(T, "ar.customer", null, { subjectId: subj.id, groupId: (await one("ar.group")).id, taxGroupId }, undefined, client);
    const itemTaxGroupId = (await one("tax.itemTaxGroup", { code: "S21" })).id;
    const eur = (await one("sys.currency", { code: "EUR" })).id;
    const invoice = async (o: "ap" | "ar", date: string, taxDate: string, num?: string, currencyId?: unknown) => {
      const i = await saveRecord(T, `${o}.invoice`, null, { ...(o === "ap" ? { vendorId: vendor.id, externalNum: num } : { customerId: customer.id }), invoiceDate: date, taxDate, ...(currencyId ? { currencyId } : {}) }, undefined, client);
      await saveRecord(T, `${o}.invoiceLine`, null, { invoiceId: i.id, description: "Zboží", qty: "1", unitPrice: "100", itemTaxGroupId }, undefined, client);
      return String(i.id);
    };
    const withFiles = await invoice("ap", "2026-11-10", "2026-11-10", "A-1");
    await invoice("ap", "2026-11-20", "2026-11-20", "A-2"); // bez přílohy
    await invoice("ap", "2026-12-02", "2026-11-30", "A-3", eur); // vystaveno v prosinci, DUZP listopad
    await invoice("ap", "2026-12-05", "2026-12-05", "A-4"); // mimo období
    const issued = await invoice("ar", "2026-11-15", "2026-11-15");
    await runAction(T, "ar.invoice", issued, "post", client);

    const two = await PDFDocument.create();
    two.addPage([300, 300]);
    two.addPage([300, 300]);
    await addFile(T, "ap.invoice", withFiles, { name: "faktura.pdf", type: "application/pdf", data: Buffer.from(await two.save()) }, client);
    await addFile(T, "ap.invoice", withFiles, { name: "fotka.png", type: "image/png", data: await sharp({ create: { width: 60, height: 30, channels: 3, background: "#888" } }).png().toBuffer() }, client);
    await addFile(T, "ap.invoice", withFiles, { name: "vadne.pdf", type: "application/pdf", data: Buffer.from("%PDF-1.4 rozbité") }, client);

    const params = { dateFrom: "2026-11-01", dateTo: "2026-11-30", received: "true", issued: "true" };
    const res = await runReport(s, "tax", "attachments", params);
    expect(res.rows.map((r) => [r.date, r.externalNum, r.gross, r.currency, r.files])).toEqual([
      ["2026-11-10", "A-1", "121.00", "CZK", "3"],
      ["2026-11-15", "", "121.00", "CZK", "PDF"],
      ["2026-11-20", "A-2", "121.00", "CZK", "chybí"],
      ["2026-11-30", "A-3", "121.00", "EUR", "chybí"],
    ]);

    // jen s DPH = zaúčtované s daní (koncepty daňové transakce nemají)
    expect((await runReport(s, "tax", "attachments", { ...params, vatOnly: "true" })).rows.map((r) => r.date)).toEqual(["2026-11-15"]);

    const f = await buildReportFile(s, "tax", "attachments", "pdf", params);
    expect([f.name, f.type]).toEqual(["prilohy_2026-11-01_2026-11-30.pdf", "application/pdf"]);
    const out = await PDFDocument.load(f.bytes);
    const sizes = out.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
    // seznam, 2 strany PDF, fotka na šířku, tisk vydané faktury
    expect(sizes.slice(0, 4)).toEqual([[595, 842], [300, 300], [300, 300], [842, 595]]);
    expect(sizes.length).toBeGreaterThanOrEqual(5);
    // bez vydaných: jen seznam a přílohy
    expect((await PDFDocument.load((await buildReportFile(s, "tax", "attachments", "pdf", { ...params, issued: "false" })).bytes)).getPageCount()).toBe(4);
  });
});
