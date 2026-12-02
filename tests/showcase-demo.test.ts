/**
 * Prezentační stránka a žádost o demo: žádost (limity, IČO v ARES, potvrzovací e-mail) → potvrzení jen jednou →
 * TEST založí zkušební organizaci (tady atrapa) → pozvánka a upozornění firmy portálu. Úklid na TESTu smaže jen
 * nepřijatá dema po termínu, ostrou organizaci nikdy. ARES, pošta a volání TESTu jsou atrapy.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const mails: { to: string; subject: string; html: string; text: string }[] = [];
vi.mock("@/server/system-mail", async (orig) => ({
  ...(await orig<typeof import("@/server/system-mail")>()),
  sendSystemMail: async (m: { to: string; subject: string; html: string; text: string }) => {
    mails.push(m);
    return true;
  },
  envUrls: () => ({ prod: "https://prod.example", test: "https://test.example", self: "https://prod.example", isTest: false }),
  publicUrl: () => "https://prod.example",
}));
vi.mock("@/modules/gab/ares", async (orig) => ({
  ...(await orig<typeof import("@/modules/gab/ares")>()),
  aresByIco: async (ico: string) => (ico === "00000019" ? null : { ico, name: "Zkušební Firma s.r.o.", closed: false }),
}));

import { createPrisma } from "@/server/db";
import { inTenant, listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { confirmDemo, demoConfirmView, showcaseInfo, showcaseRequest } from "@/server/showcase-portal";
import { cleanupDemos, deleteTenant, provisionDemo } from "@/server/demo";

const client = createPrisma();
const run = Date.now().toString(36);

afterEach(() => {
  mails.length = 0;
  delete process.env.SHANON_DEMO_KEY;
});

describe("prezentace a žádost o demo", () => {
  it("žádost → potvrzovací e-mail → potvrzení jednou → pozvánka a upozornění", async () => {
    const T = (await provisionTenant(client, { code: `t-sh-${run}`, name: "SH", adminEmail: `sh-${run}@test.local`, adminPassword: "heslo-12345", modules: ["int"], company: { code: "DAT", name: "Shanon DAT" } })).ctx;
    const portal = await saveRecord(T, "int.portal", null, { name: "Prezentace", purpose: "showcase", slug: "demo", title: "Účetnictví, které vás nezdrží", intro: "Faktura za 30 sekund.", showcaseFeatures: "- Faktura s QR platbou\nPokladna i offline\n\n", showcaseVideo: "01-vydana-faktura" }, undefined, client);
    const token = String(portal.token);

    const info = (await showcaseInfo(T.tenantId, token, client))!;
    expect([info.title, info.features, info.video?.endsWith("/01-vydana-faktura.mp4"), info.cta]).toEqual(["Účetnictví, které vás nezdrží", ["Faktura s QR platbou", "Pokladna i offline"], true, "Mám zájem o demo"]);

    // chybné vstupy
    const bad = await showcaseRequest(T.tenantId, token, { name: "Jan Novák", email: "jan@firma.cz", regNo: "123", consent: true }, "1.2.3.4", client);
    expect(bad).toMatchObject({ ok: false });
    expect(await showcaseRequest(T.tenantId, token, { name: "Jan Novák", email: "jan@firma.cz", regNo: "000019", consent: true }, "1.2.3.4", client)).toMatchObject({ ok: false, error: expect.stringContaining("ARES") });
    expect(await showcaseRequest(T.tenantId, token, { name: "Jan Novák", email: "jan@firma.cz", regNo: "12345678", consent: false }, "1.2.3.4", client)).toMatchObject({ ok: false });

    // žádost: uloží se, odejde potvrzovací e-mail s odkazem
    const ok = await showcaseRequest(T.tenantId, token, { name: "Jan Novák", email: "Jan@Firma.cz", regNo: "12345678", consent: true }, "1.2.3.4", client);
    expect(ok).toMatchObject({ ok: true });
    expect(mails).toHaveLength(1);
    const secret = /demo\?t=([A-Za-z0-9_-]+)/.exec(mails[0].text)![1];
    const [req] = (await listRecords(T, "int.demoRequest", {}, client)).rows;
    expect([req.email, req.regNo, req.companyName, req.status, req.tokenHash === secret]).toEqual(["jan@firma.cz", "12345678", "Zkušební Firma s.r.o.", "new", false]);
    expect((await demoConfirmView(T.tenantId, token, secret, client))!.state).toBe("ready");
    expect((await demoConfirmView(T.tenantId, token, "x".repeat(30), client))!.state).toBe("invalid");

    // bez klíče k TESTu: chyba, žádost označená
    mails.length = 0;
    const noKey = await confirmDemo(T.tenantId, token, secret, client, async () => new Response("{}"));
    expect(noKey).toMatchObject({ ok: false });
    expect((await listRecords(T, "int.demoRequest", {}, client)).rows[0].status).toBe("failed");

    // nová žádost, s klíčem: TEST založí, odejde pozvánka s odkazem na TEST, upozornění firmě
    await showcaseRequest(T.tenantId, token, { name: "Eva Malá", email: "eva@firma.cz", regNo: "12345678", consent: true }, "1.2.3.5", client);
    const secret2 = /demo\?t=([A-Za-z0-9_-]+)/.exec(mails[mails.length - 1].text)![1];
    process.env.SHANON_DEMO_KEY = "k".repeat(40);
    const calls: { url: string; auth: string | null; body: string }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, auth: new Headers(init.headers).get("authorization"), body: String(init.body) });
      return Response.json({ ok: true, link: "https://test.example/login/heslo?t=abc", companyName: "Zkušební Firma s.r.o.", tenantCode: "demo-12345678-aaaaaa", until: new Date(Date.now() + 7 * 86_400_000).toISOString() });
    }) as unknown as typeof fetch;
    mails.length = 0;
    const done = await confirmDemo(T.tenantId, token, secret2, client, fake);
    expect(done).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    expect([calls[0].url, calls[0].auth, JSON.parse(calls[0].body)]).toEqual(["https://test.example/api/demo/provision", `Bearer ${"k".repeat(40)}`, { regNo: "12345678", email: "eva@firma.cz", name: "Eva Malá" }]);
    expect(mails.map((m) => [m.to, m.text.includes("https://test.example/login/heslo?t=abc")])).toEqual([["eva@firma.cz", true]]);
    // druhé potvrzení nic nezaloží
    expect(await confirmDemo(T.tenantId, token, secret2, client, fake)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    const reqs = await inTenant(T, (s) => s.sys().api().find("int.demoRequest", { email: "eva@firma.cz" }, { take: 5 }), client);
    expect([reqs[0].status, reqs[0].tenantCode]).toEqual(["done", "demo-12345678-aaaaaa"]);
    const notes = await inTenant(T, (s) => s.sys().api().find("sys.notification", { title: "@INT:DemoNotice" }, { take: 5 }), client);
    expect(notes).toHaveLength(1);
  });

  it("TEST: bez IČO ukázková firma s daty, zájemce správce, pozvánka; smazání celé organizace", async () => {
    const email = `zajemce-${run}@test.local`;
    const r = await provisionDemo({ regNo: "", email, name: "Petra Zkušební" });
    expect(r.link).toMatch(/\/login\/heslo\?t=/);
    expect([r.companyName, r.tenantCode.startsWith("demo-vzor-")]).toEqual(["Uzeniny Vzor s.r.o.", true]);
    const t = (await client.sysTenant.findFirst({ where: { code: r.tenantCode }, include: { users: true } }))!;
    expect([t.demoUntil !== null, t.users.map((u) => [u.email, u.role, u.name, u.passwordSetAt])]).toEqual([true, [[email, "admin", "Petra Zkušební", null]]]);
    const invoices = await client.arInvoice.findMany({ where: { tenantId: t.id } });
    expect([invoices.length, invoices.filter((i) => i.status === "posted").length]).toEqual([3, 2]);
    expect(await client.arCustomer.count({ where: { tenantId: t.id } })).toBe(3);
    await deleteTenant(t.id);
    expect(await client.sysTenant.findUnique({ where: { id: t.id } })).toBeNull();
    expect(await client.arInvoice.count({ where: { tenantId: t.id } })).toBe(0);
  }, 180_000);

  it("TEST: kontrola vstupu, úklid smaže jen nepřijaté demo po termínu, ostrou organizaci ne", async () => {
    await expect(provisionDemo({ regNo: "12", email: "a@b.cz", name: "A" })).rejects.toMatchObject({ label: "@INT:DemoBadRegNo" });
    const owner = `own-${run}@test.local`;
    const real = await provisionTenant(client, { code: `t-real-${run}`, name: "Ostrá", adminEmail: owner, adminPassword: "heslo-12345", modules: ["ar"], company: { code: "R", name: "R" } });
    await expect(provisionDemo({ regNo: "12345678", email: owner, name: "X" })).rejects.toMatchObject({ label: "@INT:DemoEmailTaken" });
    // ostrou organizaci deleteTenant odmítne
    await expect(deleteTenant(real.tenant.id)).rejects.toThrow();

    // demo s daty (firma, odběratel), po termínu, pozvánka nepřijatá → úklid ho smaže celé
    const demo = await provisionTenant(client, { code: `demo-${run}-a`, name: "Demo", adminEmail: `demo-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar"], company: { code: "D", name: "D" } });
    const subj = await saveRecord(demo.ctx, "gab.subject", null, { name: "Odběratel" }, undefined, client);
    const [grp] = (await listRecords(demo.ctx, "ar.group", {}, client)).rows;
    await saveRecord(demo.ctx, "ar.customer", null, { subjectId: subj.id, groupId: grp.id }, undefined, client);
    await client.sysTenant.update({ where: { id: demo.tenant.id }, data: { demoUntil: new Date(Date.now() - 1000) } });
    // přijaté demo (heslo nastavené) po termínu zůstane
    const kept = await provisionTenant(client, { code: `demo-${run}-b`, name: "Demo2", adminEmail: `demo2-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar"], company: { code: "D", name: "D" } });
    await client.sysTenant.update({ where: { id: kept.tenant.id }, data: { demoUntil: new Date(Date.now() - 1000) } });
    await client.sysUser.updateMany({ where: { tenantId: kept.tenant.id }, data: { passwordSetAt: new Date() } });

    expect(await cleanupDemos()).toBeGreaterThanOrEqual(1);
    expect(await client.sysTenant.findUnique({ where: { id: demo.tenant.id } })).toBeNull();
    expect(await client.sysUser.findFirst({ where: { email: `demo-${run}@test.local` } })).toBeNull();
    expect(await client.sysTenant.findUnique({ where: { id: kept.tenant.id } })).not.toBeNull();
    expect(await client.sysTenant.findUnique({ where: { id: real.tenant.id } })).not.toBeNull();
  }, 120_000);
});
