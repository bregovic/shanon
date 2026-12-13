/** Přijatá faktura bez výpisu: Uhradit (deník banky s vyrovnáním, zaúčtovaný) a QR platba na účet dodavatele. */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { deleteRecord, getRecord, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";

const client = createPrisma();
const run = Date.now().toString(36);

describe("úhrada přijaté faktury", () => {
  it("QR platba a Uhradit vyrovná fakturu", async () => {
    const T: Ctx = (await provisionTenant(client, { code: `t-pay-${run}`, name: "Pay", adminEmail: `pay-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "bank", "gab"], company: { code: "P", name: "Pay" } })).ctx;
    const one = async (obj: string, filter: Record<string, string>) => (await listRecords(T, obj, { filter }, client)).rows[0];
    await saveRecord(T, "bank.account", null, { code: "KB", name: "Účet", accountNum: "123456789/0100", glAccountId: (await one("gl.account", { accountNum: "221000" })).id }, undefined, client);
    const subj = await saveRecord(T, "gab.subject", null, { name: "Petr Pracovitý", type: "person" }, undefined, client);
    await saveRecord(T, "gab.bankAccount", null, { subjectId: subj.id, accountNum: "19-2000145399/0800", isDefault: true }, undefined, client);
    const vendor = await saveRecord(T, "ap.vendor", null, { subjectId: subj.id, groupId: (await one("ap.group", {})).id }, undefined, client);
    const inv = await saveRecord(T, "ap.invoice", null, { vendorId: vendor.id, externalNum: "VYK-2026-12-PETHA", invoiceDate: "2026-12-01", taxDate: "2026-12-01", dueDate: "2026-12-01" }, undefined, client);
    await saveRecord(T, "ap.invoiceLine", null, { invoiceId: inv.id, description: "Práce", qty: "2.5", unitPrice: "3000", expenseAccountId: (await one("gl.account", { accountNum: "518000" })).id, taxCodeId: (await one("tax.taxCode", { code: "P0" }))?.id ?? null }, undefined, client);

    // koncept zaplatit nejde
    await expect(runAction(T, "ap.invoice", String(inv.id), "pay", client)).rejects.toThrow();
    await runAction(T, "ap.invoice", String(inv.id), "post", client);

    const q = await runAction(T, "ap.invoice", String(inv.id), "payQr", client);
    expect(q && q.qr?.text).toMatch(/^SPD\*1\.0\*ACC:CZ\d{22}\*AM:7500\.00\*CC:CZK/);
    expect(q && q.qr?.caption).toContain("Petr Pracovitý");

    const r = await runAction(T, "ap.invoice", String(inv.id), "pay", client, undefined, { paidDate: "2026-12-05" });
    expect(r && r.message).toMatch(/Uhrazeno/);
    const [tr] = (await listRecords(T, "ap.trans", { filter: { invoiceId: String(inv.id), kind: "invoice" } }, client)).rows;
    expect([tr.closed, Math.abs(Number(tr.paidAmount))]).toEqual([true, 7500]);
    expect((await getRecord(T, "ap.invoice", String(inv.id), client))!.paymentState).toBe("paid");
    const [j] = (await listRecords(T, "gl.journal", {}, client)).rows;
    expect(j.status).toBe("posted");
    // podruhé už není co platit (tlačítko je u uhrazené neaktivní)
    await expect(runAction(T, "ap.invoice", String(inv.id), "pay", client)).rejects.toMatchObject({ label: "@SYS:Locked" });
    // zrušit zaúčtování: hláška jmenuje deník úhrady; Zrušit úhradu ho smaže, pak zaúčtování zrušit jde
    await expect(runAction(T, "ap.invoice", String(inv.id), "unpost", client)).rejects.toMatchObject({ label: "@TAX:UnpostPaidBy", params: { journals: String(j.journalNum) } });
    const u = await runAction(T, "ap.invoice", String(inv.id), "unpay", client);
    expect(u && u.message).toContain(String(j.journalNum));
    const [tr2] = (await listRecords(T, "ap.trans", { filter: { invoiceId: String(inv.id) } }, client)).rows;
    expect([tr2.closed, Number(tr2.paidAmount)]).toEqual([false, 0]);
    expect((await listRecords(T, "ap.trans", { filter: { kind: "payment" } }, client)).total).toBe(0);
    expect(await getRecord(T, "gl.journal", String(j.id), client)).toBeNull();
    const inv2 = (await getRecord(T, "ap.invoice", String(inv.id), client))!;
    expect([inv2.paymentState, Number(inv2.paidAmount)]).toEqual(["toPay", 0]);
    await expect(runAction(T, "ap.invoice", String(inv.id), "unpay", client)).rejects.toMatchObject({ label: "@SYS:Locked" });
    // zaplatit znovu a zrušit zaúčtování přímo na deníku: koncept s vyrovnáním, faktura zase k úhradě, deník jde smazat
    await runAction(T, "ap.invoice", String(inv.id), "pay", client, undefined, { paidDate: "2026-12-06" });
    const [j2] = (await listRecords(T, "gl.journal", {}, client)).rows;
    await expect(deleteRecord(T, "gl.journal", String(j2.id), client)).rejects.toMatchObject({ label: "@SYS:Locked" });
    const un = await runAction(T, "gl.journal", String(j2.id), "unpost", client);
    expect(un && un.message).toContain(String(j2.journalNum));
    expect((await getRecord(T, "gl.journal", String(j2.id), client))!.status).toBe("draft");
    expect((await listRecords(T, "gl.journalSettlement", { filter: { journalId: String(j2.id) } }, client)).total).toBe(1);
    expect((await listRecords(T, "gl.voucher", { filter: { sourceId: String(j2.id) } }, client)).total).toBe(0);
    const inv3 = (await getRecord(T, "ap.invoice", String(inv.id), client))!;
    expect([inv3.paymentState, Number(inv3.paidAmount)]).toEqual(["toPay", 0]);
    await deleteRecord(T, "gl.journal", String(j2.id), client);
    await runAction(T, "ap.invoice", String(inv.id), "unpost", client);
    expect((await getRecord(T, "ap.invoice", String(inv.id), client))!.status).toBe("draft");
  }, 120_000);
});
