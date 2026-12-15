/**
 * Komunikace záznamu: u libovolného záznamu je vidět, které e-maily o něm odešly, komu, kdy
 * a s jakým výsledkem — a zprávě, kterou drží `int.mail`, jde nabídnout Poslat znovu.
 *
 * Lokálně: npm run db:local, pak npx prisma migrate deploy && npx tsx scripts/rls.ts.
 */
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createPrisma } from "@/server/db";
import { inTenant } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { logMail } from "@/server/mail-log";
import { recordMails } from "@/server/record-mails";

const client = createPrisma();
const run = Date.now().toString(36);

describe("komunikace záznamu", () => {
  it("zprávy o záznamu se stavem doručení, Poslat znovu jen u firemní pošty", async () => {
    const T = (
      await provisionTenant(client, {
        code: `t-rm-${run}`,
        name: "RM",
        adminEmail: `rm-${run}@test.local`,
        adminPassword: "heslo-12345",
        modules: ["gab", "int"],
        company: { code: "R", name: "Oddíl" },
      })
    ).ctx;
    const ev = await inTenant(T, (s) => s.save("gab.event", null, { title: "Zájezd", start: "2027-08-01T08:00:00.000Z" }), client);
    const other = await inTenant(T, (s) => s.save("gab.event", null, { title: "Jiná akce", start: "2027-09-01T08:00:00.000Z" }), client);
    const info = { tenantId: T.tenantId, companyId: T.companyId, userId: T.userId, kind: "document", sourceObject: "gab.event", sourceId: String(ev.id) };

    // dvě vyúčtování odešla, třetí se vrátilo jako chyba; k prvnímu existuje zpráva v int.mail
    await inTenant(T, (s) => s.sys().api().create("int.mail", { mailTo: "anna@test.local", subject: "Vyúčtování", status: "sent", sourceObject: "gab.event", sourceId: String(ev.id) }), client);
    // id od Resendu = stav doručení se bude zjišťovat (zatím čeká)
    await logMail(info, { channel: "company", to: ["anna@test.local"], subject: "Vyúčtování", status: "sent", providerId: randomUUID() }, client);
    await logMail(info, { channel: "company", to: ["bohus@test.local"], subject: "Vyúčtování", status: "sent" }, client);
    await logMail(info, { channel: "company", to: ["cyril@test.local"], subject: "Vyúčtování", status: "failed", error: "mailbox full" }, client);
    // pošta jiné akce se sem plést nesmí
    await logMail({ ...info, sourceId: String(other.id) }, { channel: "company", to: ["x@test.local"], subject: "Cizí", status: "sent" }, client);

    const mails = await recordMails(T, "gab.event", String(ev.id), client);
    expect(mails).toHaveLength(3);
    expect(mails.map((m) => m.to).sort()).toEqual(["anna@test.local", "bohus@test.local", "cyril@test.local"]);
    expect(mails.every((m) => m.subject === "Vyúčtování")).toBe(true);

    const anna = mails.find((m) => m.to === "anna@test.local")!;
    const cyril = mails.find((m) => m.to === "cyril@test.local")!;
    expect(anna.status).toBe("sent");
    expect(anna.delivery).toBe("pending");
    // bez id od Resendu se doručení nezjišťuje
    expect(mails.find((m) => m.to === "bohus@test.local")!.delivery).toBe("unknown");
    // doposlat jde jen tomu, u koho je složená zpráva
    expect(anna.resendId).toBeTruthy();
    expect(cyril.status).toBe("failed");
    expect(cyril.error).toBe("mailbox full");
    expect(cyril.resendId).toBeNull();

    // u jiné akce je vidět jen její vlastní zpráva
    expect((await recordMails(T, "gab.event", String(other.id), client)).map((m) => m.to)).toEqual(["x@test.local"]);
  });
});
