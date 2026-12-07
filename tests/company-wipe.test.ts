/**
 * Vyčištění dat firmy (jen testovací server): transakce pryč, kmenová data jen založená od data,
 * nastavení zůstane, řady prázdných dokladů od 1; na produkci akce není.
 */
import { afterAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { listRecords, runAction, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { DATA_KINDS } from "@/core/data-kind";
import "@/registry";

const client = createPrisma();
const run = Date.now().toString(36);
const mode = process.env.SHANON_SERVER_MODE;
afterAll(() => {
  if (mode === undefined) delete process.env.SHANON_SERVER_MODE;
  else process.env.SHANON_SERVER_MODE = mode;
});

describe("druhy dat", () => {
  it("odvodí druh z definice a výjimek", () => {
    const k = (id: string) => DATA_KINDS.get(id);
    expect(k("gl.account")).toMatchObject({ kind: "setup", cleanup: "keep" });
    expect(k("ar.parameters")?.kind).toBe("setup");
    expect(k("ar.invoice")).toMatchObject({ kind: "trans", cleanup: "delete" });
    expect(k("ar.invoiceLine")?.kind).toBe("trans");
    expect(k("bank.statement")?.kind).toBe("trans");
    expect(k("bank.statementLine")).toMatchObject({ kind: "trans", cleanup: "delete" });
    expect(k("gab.subject")).toMatchObject({ kind: "master", cleanup: "since" });
    expect(k("ar.customer")?.kind).toBe("master");
    expect(k("gab.address")).toMatchObject({ kind: "master", cleanup: "follow", follow: ["subjectId"] });
    expect(k("gl.dimensionValue")).toMatchObject({ kind: "setup", cleanup: "follow", follow: ["subjectId"] });
    expect(k("sys.batchRun")?.kind).toBe("trans");
    expect(k("hr.employee")).toMatchObject({ kind: "master", cleanup: "keep" });
    // každý objekt dat firmy má druh
    expect([...DATA_KINDS.values()].every((i) => ["setup", "master", "trans"].includes(i.kind))).toBe(true);
  });
});

describe("vyčištění dat firmy", () => {
  it("smaže transakce a nová kmenová data, nastavení a starší kmenová data nechá", async () => {
    process.env.SHANON_SERVER_MODE = "test";
    const A = (await provisionTenant(client, { code: `t-wipe-${run}`, name: "Wipe", adminEmail: `wipe-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar", "inv"], company: { code: "W", name: "Zkouška" } })).ctx;
    const grp = (await listRecords(A, "ar.group", {}, client)).rows[0];
    // starší odběratel (z doby nastavení)
    const oldSubj = await saveRecord(A, "gab.subject", null, { name: "Stálý odběratel" }, undefined, client);
    const oldCust = await saveRecord(A, "ar.customer", null, { subjectId: oldSubj.id, groupId: grp.id }, undefined, client);
    await client.$executeRawUnsafe("UPDATE gab_subject SET created_at = '2026-01-01' WHERE id = $1::uuid", String(oldSubj.id));
    await client.$executeRawUnsafe("UPDATE ar_customer SET created_at = '2026-01-01' WHERE id = $1::uuid", String(oldCust.id));
    // nový odběratel z testu s fakturou
    const subj = await saveRecord(A, "gab.subject", null, { name: "Importovaný" }, undefined, client);
    await saveRecord(A, "gab.address", null, { subjectId: subj.id, street: "Ulice 1", city: "Praha" }, undefined, client);
    const cust = await saveRecord(A, "ar.customer", null, { subjectId: subj.id, groupId: grp.id }, undefined, client);
    for (const c of [cust, oldCust]) {
      const inv = await saveRecord(A, "ar.invoice", null, { customerId: c.id, invoiceDate: "2026-11-15" }, undefined, client);
      await saveRecord(A, "ar.invoiceLine", null, { invoiceId: inv.id, description: "Služba", qty: "1", unitPrice: "1000" }, undefined, client);
      await runAction(A, "ar.invoice", String(inv.id), "post", client);
    }
    const accounts = (await listRecords(A, "gl.account", {}, client)).total;
    expect((await listRecords(A, "gl.trans", {}, client)).total).toBeGreaterThan(0);

    // náhled nic nesmaže
    const prev = await runAction(A, "sys.company", String(A.companyId), "wipePreview", client, undefined, { since: "2026-06-01" });
    expect(prev?.message).toMatch(/2/);
    expect((await listRecords(A, "ar.invoice", {}, client)).total).toBe(2);
    const pol = (await listRecords(A, "sys.dataPolicy", {}, client)).rows.find((r) => r.objectId === "ar.invoice");
    expect(pol).toMatchObject({ codeKind: "trans", rowCount: 2, toDelete: 2 });

    await runAction(A, "sys.company", String(A.companyId), "wipeData", client, undefined, { since: "2026-06-01" });
    for (const o of ["ar.invoice", "ar.invoiceLine", "gl.trans", "gl.voucher", "ar.trans"]) expect((await listRecords(A, o, {}, client)).total, o).toBe(0);
    expect((await listRecords(A, "ar.customer", {}, client)).rows.map((r) => r.id)).toEqual([oldCust.id]);
    expect((await listRecords(A, "gab.subject", {}, client)).rows.map((r) => r.id)).toContain(oldSubj.id);
    expect((await listRecords(A, "gab.subject", {}, client)).rows.map((r) => r.id)).not.toContain(subj.id);
    expect((await listRecords(A, "gab.address", {}, client)).total).toBe(0);
    expect((await listRecords(A, "gl.account", {}, client)).total).toBe(accounts);
    // řada faktur znovu od 1
    const seq = (await listRecords(A, "sys.numberSeq", {}, client)).rows.find((r) => r.usedFor === "ar.invoice");
    expect(Number(seq?.nextNumber)).toBe(1);

    // na produkci akce není
    process.env.SHANON_SERVER_MODE = "production";
    await expect(runAction(A, "sys.company", String(A.companyId), "wipeData", client, undefined, { since: "2026-06-01" })).rejects.toBeTruthy();
  }, 180_000);
});
