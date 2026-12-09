/**
 * Nahlásit nesrovnalost: faktura e-mailem nese tlačítko s odkazem, stránka ukáže údaje dokladu, připomínka založí
 * záznam a úkol workflow tomu, kdo fakturu odeslal, zákazník dostane potvrzení; Vyřešeno a odpovědět pošle odpověď
 * a úkol dokončí. Automaticky odeslaná faktura nemá odesílatele (řešitele určí typ účastníka).
 */
import { describe, expect, it, vi } from "vitest";

const sent: Record<string, unknown>[] = [];
vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: async (m: Record<string, unknown>) => (sent.push(m), { messageId: `<m${sent.length}@smtp.test>` }),
      verify: async () => true,
    }),
  },
}));

import { createPrisma } from "@/server/db";
import { getRecord, listRecords, runAction, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { feedbackPage, submitFeedback } from "@/server/doc-feedback";

const client = createPrisma();
const run = Date.now().toString(36);

describe("nahlásit nesrovnalost", () => {
  it("odkaz v e-mailu, stránka, připomínka → úkol, odpověď", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
    const P = (await provisionTenant(client, { code: `t-fb-${run}`, name: "FB", adminEmail: `fb-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar", "int", "org", "wf"], company: { code: "F", name: "Firma F" } })).ctx;
    const T = { ...P, human: true };
    const [org] = (await listRecords(T, "org.entity", {}, client)).rows;
    await saveRecord(T, "org.entity", String(org.id), { legalName: "Firma F s.r.o.", bankAccount: "123456789/0100" }, undefined, client);
    const subj = await saveRecord(T, "gab.subject", null, { name: "Zákazník Z", email: "info@z.test" }, undefined, client);
    const [grp] = (await listRecords(T, "ar.group", {}, client)).rows;
    const cust = await saveRecord(T, "ar.customer", null, { subjectId: subj.id, groupId: grp.id, docEmail: "faktury@z.test" }, undefined, client);
    const inv = await saveRecord(T, "ar.invoice", null, { customerId: cust.id, invoiceDate: "2026-12-01", dueDate: "2026-12-15" }, undefined, client);
    await saveRecord(T, "ar.invoiceLine", null, { invoiceId: inv.id, description: "Služba", qty: "1", unitPrice: "1000" }, undefined, client);
    await runAction(T, "ar.invoice", String(inv.id), "post", client);
    for (const c of (await listRecords(T, "int.connection", { filter: { kind: "mail" } }, client)).rows) await saveRecord(T, "int.connection", String(c.id), { active: false }, undefined, client);
    await saveRecord(T, "int.connection", null, { code: "SMTP", name: "Pošta", kind: "mail", driver: "smtp", smtpHost: "smtp.f.test", smtpPort: 465, smtpSecurity: "tls", fromEmail: "fakturace@f.test" }, undefined, client);
    expect((await listRecords(T, "wf.definition", { filter: { code: "WF-NESROVNALOST" } }, client)).rows).toHaveLength(1);

    // e-mail s fakturou: tlačítko s odkazem, v DB jen otisk klíče, odesílatel = přihlášený uživatel
    await runAction(T, "ar.invoice", String(inv.id), "email", client);
    const mailText = String(sent[sent.length - 1].text);
    expect(mailText).toContain("Nahlásit nesrovnalost: http");
    const token = /\/doklad\/[0-9a-f-]{36}\/([A-Za-z0-9_-]+)/.exec(mailText)![1];
    const [mail] = (await listRecords(T, "int.mail", { filter: { sourceId: String(inv.id) } }, client)).rows;
    expect(mail.sentBy).toBe(T.userId);
    expect(mail.feedbackKey).toMatch(/^[0-9a-f]{64}$/);
    expect(String(mail.body)).not.toContain(token);

    // stránka: údaje dokladu; neplatný klíč = nic
    const page = (await feedbackPage(P.tenantId, token, client))!;
    expect(page.state).toBe("ok");
    expect(page.docNum).toBe(inv.invoiceNum);
    expect(page.rows.map((r) => r.value.replace(/\s/g, " "))).toContain("1 210,00");
    expect(page.replyEmail).toBe("faktury@z.test");
    expect(await feedbackPage(P.tenantId, "x".repeat(32), client)).toBeNull();

    // připomínka: prázdná ne; platná → záznam, úkol odesílateli, potvrzení zákazníkovi
    expect((await submitFeedback(P.tenantId, token, { comment: " ", replyEmail: "faktury@z.test" }, "1.1.1.1", client))?.ok).toBe(false);
    const before = sent.length;
    const r = await submitFeedback(P.tenantId, token, { comment: "Chybí číslo objednávky 4711.", replyEmail: "ucetni@z.test" }, "1.1.1.1", client);
    expect(r?.ok).toBe(true);
    const [fb] = (await listRecords(T, "int.docFeedback", {}, client)).rows;
    expect([fb.docNum, fb.status, fb.replyEmail, fb.comment]).toEqual([inv.invoiceNum, "new", "ucetni@z.test", "Chybí číslo objednávky 4711."]);
    const [task] = (await listRecords(T, "wf.workItem", { filter: { refObject: "int.docFeedback", refId: String(fb.id), status: "open" } }, client)).rows;
    expect(task.assignedTo).toBe(T.userId);
    expect(task.description).toBe("Chybí číslo objednávky 4711.");
    expect(sent.length).toBe(before + 1);
    expect(sent[sent.length - 1].to).toEqual(["ucetni@z.test"]);
    expect(String(sent[sent.length - 1].text)).not.toContain("Nahlásit nesrovnalost");
    expect((await feedbackPage(P.tenantId, token, client))!.earlier).toHaveLength(1);

    // oprava splatnosti zaúčtované faktury: projde a položka salda ji převezme; jiné pole zamčené
    await saveRecord(T, "ar.invoice", String(inv.id), { dueDate: "2026-12-31" }, undefined, client);
    const [tr] = (await listRecords(T, "ar.trans", { filter: { invoiceId: String(inv.id) } }, client)).rows;
    expect(String(tr.dueDate).slice(0, 10)).toBe("2026-12-31");
    await expect(saveRecord(T, "ar.invoice", String(inv.id), { invoiceDate: "2026-12-02" }, undefined, client)).rejects.toThrow();

    // výchozí splatnost z Parametrů: 14 dní, když ji nemá odběratel ani skupina
    const inv2 = await saveRecord(T, "ar.invoice", null, { customerId: cust.id, invoiceDate: "2026-12-01" }, undefined, client);
    expect(String(inv2.dueDate).slice(0, 10)).toBe("2026-12-15");

    // vyřešit: bez odpovědi chyba; s odpovědí e-mail, stav, úkol hotový
    await expect(runAction(T, "int.docFeedback", String(fb.id), "resolve", client)).rejects.toThrow();
    await saveRecord(T, "int.docFeedback", String(fb.id), { resolution: "Opravili jsme, opravená faktura přijde zvlášť." }, undefined, client);
    await runAction(T, "int.docFeedback", String(fb.id), "resolve", client);
    const done = (await getRecord(T, "int.docFeedback", String(fb.id), client))!;
    expect([done.status, !!done.resolvedAt, !!done.replyMailId]).toEqual(["resolved", true, true]);
    expect(String(sent[sent.length - 1].text)).toContain("Opravili jsme");
    expect((await getRecord(T, "wf.workItem", String(task.id), client))!.status).toBe("done");

    // automaticky odeslaná (bez přihlášeného člověka): odesílatel prázdný
    await runAction(P, "ar.invoice", String(inv.id), "email", client);
    const rows = (await listRecords(T, "int.mail", { filter: { sourceId: String(inv.id) }, sort: "sentAt", dir: "desc" }, client)).rows;
    expect(rows[0].sentBy ?? null).toBeNull();
  }, 120_000);
});
