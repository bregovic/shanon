/**
 * Přijaté faktury: úhrada zaúčtované faktury jde změnit (formulář i import exportu podle čísla faktury), ostatní pole ne;
 * hromadné schválení workflow ze seznamu (úkol schválení → zaúčtování).
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, listRecords, runAction, saveRecord } from "@/server/data";
import { importRecords } from "@/server/import";
import { provisionTenant } from "@/server/provision";
import { actOnRecordApproval, hasApprovalWorkflow } from "@/server/workflow-bar";

const client = createPrisma();
const run = Date.now().toString(36);

describe("přijaté faktury: úhrada po zaúčtování, hromadné schválení", () => {
  it("import exportu změní úhradu zaúčtované faktury, jiné pole ne", async () => {
    const T = (await provisionTenant(client, { code: `t-pi-${run}`, name: "Pi", adminEmail: `pi-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap"], company: { code: "P", name: "P" } })).ctx;
    const grp = (await listRecords(T, "ap.group", {}, client)).rows[0];
    const s = await saveRecord(T, "gab.subject", null, { name: "Dodavatel" }, undefined, client);
    const v = await saveRecord(T, "ap.vendor", null, { subjectId: s.id, groupId: grp.id }, undefined, client);
    const inv = await saveRecord(T, "ap.invoice", null, { vendorId: v.id, invoiceDate: "2026-11-10", externalNum: "FA-77" }, undefined, client);
    await saveRecord(T, "ap.invoiceLine", null, { invoiceId: inv.id, description: "Služba", qty: "1", unitPrice: "1000" }, undefined, client);
    await runAction(T, "ap.invoice", String(inv.id), "post", client);
    const posted = (await getRecord(T, "ap.invoice", String(inv.id), client))!;
    expect([posted.status, posted.paymentState]).toEqual(["posted", "toPay"]);

    // formulář: celý záznam se změněnou úhradou projde, změna popisu ne
    await saveRecord(T, "ap.invoice", String(inv.id), { ...posted, paymentState: "paid" }, undefined, client);
    expect((await getRecord(T, "ap.invoice", String(inv.id), client))!.paymentState).toBe("paid");
    const cur = (await getRecord(T, "ap.invoice", String(inv.id), client))!;
    await expect(saveRecord(T, "ap.invoice", String(inv.id), { ...cur, description: "jiný" }, undefined, client)).rejects.toMatchObject({ label: "@SYS:Locked" });

    // import: číslo faktury jako klíč → aktualizace, ne nová faktura
    const table = { headers: ["Číslo faktury", "externalNum", "Úhrada"], rows: [[String(posted.invoiceNum), "FA-77", "K zaplacení"]] };
    const r = await importRecords(T, "ap.invoice", table, { dryRun: false, lang: "cs" }, client);
    expect(r.errors).toEqual([]);
    expect([r.created, r.updated]).toEqual([0, 1]);
    expect((await getRecord(T, "ap.invoice", String(inv.id), client))!.paymentState).toBe("toPay");
    expect((await listRecords(T, "ap.invoice", {}, client)).total).toBe(1);
    // změna zamčeného pole importem: chyba řádku
    const bad = await importRecords(T, "ap.invoice", { headers: ["Číslo faktury", "externalNum"], rows: [[String(posted.invoiceNum), "FA-78"]] }, { dryRun: false, lang: "cs" }, client);
    expect(bad.errors.length).toBe(1);
  }, 120_000);

  it("Schválit ze seznamu vyřídí úkol schválení a faktura se zaúčtuje", async () => {
    const T = (await provisionTenant(client, { code: `t-pa-${run}`, name: "Pa", adminEmail: `pa-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "wf"], company: { code: "A", name: "A" } })).ctx;
    expect(await hasApprovalWorkflow(T, "ap.invoice")).toBe(true);
    const grp = (await listRecords(T, "ap.group", {}, client)).rows[0];
    const s = await saveRecord(T, "gab.subject", null, { name: "Dodavatel" }, undefined, client);
    const v = await saveRecord(T, "ap.vendor", null, { subjectId: s.id, groupId: grp.id }, undefined, client);
    const inv = await saveRecord(T, "ap.invoice", null, { vendorId: v.id, invoiceDate: "2026-11-10", externalNum: "FA-1" }, undefined, client);
    await saveRecord(T, "ap.invoiceLine", null, { invoiceId: inv.id, description: "Služba", qty: "1", unitPrice: "500" }, undefined, client);
    const items = (await listRecords(T, "wf.workItem", { filter: { refId: String(inv.id), status: "open" } }, client)).rows;
    expect(items.some((w) => w.kind === "approval")).toBe(true);
    await actOnRecordApproval(T, "ap.invoice", String(inv.id), "approve");
    expect((await getRecord(T, "ap.invoice", String(inv.id), client))!.status).toBe("posted");
    // podruhé už nic nečeká
    await expect(actOnRecordApproval(T, "ap.invoice", String(inv.id), "approve")).rejects.toMatchObject({ label: "@WF:NoApproval" });
  }, 120_000);
});
