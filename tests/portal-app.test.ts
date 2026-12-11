/**
 * Aplikace Portál: zaměstnanec (pozvánka → heslo → přihlášení osobním číslem, zámek po chybách, firmy podle karet),
 * dodavatel (odkaz jen pro e-mail z Kontaktů portálu, neznámý e-mail nic nedostane, odkaz platí jednou),
 * podání: účtenka zaměstnance → doklad ke zpracování (zdroj app) → zalistování na dodavatele zaměstnance s profilem ZAM.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// cookie a systémová pošta mimo Next.js: vlastní úložiště cookie, zachycené e-maily
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers(),
}));
const mails: { to: string; subject: string; text: string }[] = [];
vi.mock("@/server/system-mail", async (orig) => ({
  ...(await orig<typeof import("@/server/system-mail")>()),
  sendSystemMail: async (m: { to: string; subject: string; text: string }) => {
    mails.push(m);
    return true;
  },
}));

import { createPrisma } from "@/server/db";
import { getRecord, inTenant, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { appHome, consumeVendorCode, consumeVendorLink, employeeByToken, employeeLogin, portalIdentity, requestVendorLink, setEmployeePassword } from "@/server/portal-auth";
import { portalAgendas, portalAppSubmit } from "@/server/portal-app";
import { approveRegistration, submitRegistration } from "@/server/portal-registration";
import { actOnWorkItem } from "@/server/workflow-bar";
import { appEntryOf, appPortalImage, appPortalView, portalInfo } from "@/server/supplier-portal";
import { applyExtraction } from "@/modules/int/documents";
import type { OcrResult } from "@/modules/int/ocr";
import { fireWorkflowEvent } from "@/server/workflow";

const client = createPrisma();
const run = Date.now().toString(36);
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n");
const linkOf = (text: string) => /https?:\/\/\S+\?t=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? "";

describe("aplikace Portál", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("zaměstnanec: pozvánka, heslo, přihlášení, firmy, účtenka → dodavatel zaměstnance (ZAM)", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 })); // registr / vytěžení mimo test
    const code = `t-pa-${run}`;
    const T = (await provisionTenant(client, { code, name: "PortálApp", adminEmail: `pa-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "int", "hr", "bank"], company: { code: "A", name: "Alfa s.r.o." } })).ctx;
    // portál firmy pro aplikaci (zaměstnanci zapnutí)
    await saveRecord(T, "int.portal", null, { name: "Portál", appEmployees: true }, undefined, client);
    const emp = await saveRecord(T, "hr.employee", null, { personalNum: "e-007", firstName: "Eva", lastName: "Malá", email: `eva-${run}@test.local` }, undefined, client);
    expect([emp.personalNum, emp.name]).toEqual(["E-007", "Eva Malá"]);

    // pozvánka (akce mimo transakci) → e-mail s odkazem na nastavení hesla
    await runAction(T, "hr.employee", String(emp.id), "invite", client);
    const inv = mails.pop()!;
    expect(inv.to).toBe(`eva-${run}@test.local`);
    expect(inv.text).toContain("E-007");
    const token = linkOf(inv.text);
    expect(await employeeByToken(code, token, client)).toBe("E-007");
    expect((await getRecord(T, "hr.employee", String(emp.id), client))!.portalInvitedAt).toBeTruthy();

    // krátké heslo nejde; nastavení heslo přihlásí, odkaz pak neplatí
    await expect(setEmployeePassword(code, token, "123", client)).rejects.toMatchObject({ label: "@INT:AppPasswordShort" });
    await setEmployeePassword(code, token, "heslo-eva-1", client);
    expect(await employeeByToken(code, token, client)).toBeNull();
    const id = (await portalIdentity(code, client))!;
    expect([id.kind, id.login, id.name, id.companies.map((c) => c.companyName)]).toEqual(["employee", "E-007", "Eva Malá", ["Alfa s.r.o."]]);
    // vzhled aplikace z nastavení portálu: nadpis, zobrazit firmu, barva; obrázky bez klíče portálu
    expect(await appPortalView(T.tenantId, code, null, client)).toMatchObject({ title: "", companyName: "Alfa s.r.o.", design: { accent: null } });
    const [pApp] = (await listRecords(T, "int.portal", { filter: { appEmployees: true } }, client)).rows;
    await saveRecord(T, "int.portal", String(pApp.id), { title: "Stavba", showCompany: false, accentColor: "#2e7d32" }, undefined, client);
    const view = (await appPortalView(T.tenantId, code, id.companies[0].portalId, client))!;
    expect([view.title, view.companyName, view.design.accent]).toEqual(["Stavba", "", "#2e7d32"]);
    expect(JSON.stringify(view)).not.toContain(String(pApp.token));
    expect(await appPortalImage(code, String(pApp.id), "logo", client)).toBeNull();
    // adresa portálu otevře aplikaci jen s účelem Aplikace; nahrání bez přihlášení pak nejde
    expect(await appEntryOf(T.tenantId, String(pApp.token), client)).toBeNull();
    await saveRecord(T, "int.portal", String(pApp.id), { purpose: "app" }, undefined, client);
    expect(await portalInfo(T.tenantId, String(pApp.token), client)).toBeNull();
    expect(await appEntryOf(T.tenantId, String(pApp.token), client)).toEqual({ tenantCode: code, portalId: String(pApp.id) });
    // domovská adresa aplikace = krátká adresa portálu (jen s nastavenou zkratkou organizace), jinak /p/<kód>
    const url = String((await getRecord(T, "int.portal", String(pApp.id), client))!.publicUrl);
    expect(await appHome(T.tenantId, code, client)).toBe(/^\/[a-z0-9-]+\/[a-z0-9-]+$/.test(url) ? url : `/p/${code}`);

    // přihlášení: špatné heslo → obecná hláška, 5× → zámek; správné po odemčení projde
    jar.clear();
    await expect(employeeLogin(code, "e-007", "spatne", "1.1.1.1", client)).rejects.toMatchObject({ label: "@INT:AppLoginFailed" });
    await expect(employeeLogin(code, "neexistuje", "x", "1.1.1.1", client)).rejects.toMatchObject({ label: "@INT:AppLoginFailed" });
    await employeeLogin(code, "e-007", "heslo-eva-1", "1.1.1.1", client);
    // jedno přihlášení: e-mail z karty místo osobního čísla; e-mail bez hesla = odkaz na nastavení hesla
    await employeeLogin(code, `EVA-${run}@test.local`, "heslo-eva-1", "1.1.1.3", client);
    await expect(employeeLogin(code, `eva-${run}@test.local`, "spatne", "1.1.1.3", client)).rejects.toMatchObject({ label: "@INT:AppLoginFailed" });
    mails.length = 0;
    expect(await requestVendorLink(code, `eva-${run}@test.local`, "1.1.1.3", client)).toBe(true);
    expect(mails.map((m) => m.to)).toEqual([`eva-${run}@test.local`]);
    expect(await employeeByToken(code, linkOf(mails[0].text), client)).toBe("E-007");
    expect((await portalIdentity(code, client))?.login).toBe("E-007");
    for (let i = 0; i < 5; i++) await employeeLogin(code, "e-007", "spatne", "1.1.1.2", client).catch(() => undefined);
    await expect(employeeLogin(code, "e-007", "heslo-eva-1", "1.1.1.2", client)).rejects.toMatchObject({ label: "@INT:AppLocked" });
    await client.sysPortalAccount.updateMany({ where: { tenantId: T.tenantId, login: "E-007" }, data: { lockedUntil: null, failedLogins: 0 } });

    // bez přístupu (vypnutý přístup na kartě) → žádná firma, identita neplatí
    await saveRecord(T, "hr.employee", String(emp.id), { portalAccess: false }, undefined, client);
    expect(await portalIdentity(code, client)).toBeNull();
    await saveRecord(T, "hr.employee", String(emp.id), { portalAccess: true }, undefined, client);

    // agendy zaměstnance a podání účtenky
    const me = (await portalIdentity(code, client))!;
    const ag = (await portalAgendas(me, T.companyId!, client))!;
    expect(ag.agendas.map((a) => a.id)).toEqual(["receipt", "companyDoc"]);
    expect((await portalAppSubmit(me, { companyId: T.companyId!, agenda: "invoice", note: "", files: [{ name: "u.pdf", type: "application/pdf", data: pdf }] }, client)).ok).toBe(false);
    const res = await portalAppSubmit(me, { companyId: T.companyId!, agenda: "receipt", note: "Parkování", files: [{ name: "uctenka.pdf", type: "application/pdf", data: pdf }] }, client);
    expect(res.ok).toBe(true);

    // pracovní poměr → agenda Žádost se zůstatkem dovolené; žádost o dovolenou ke schválení
    const start = `${new Date().getUTCFullYear()}-01-01`;
    const job = await saveRecord(T, "hr.employment", null, { employeeId: emp.id, kind: "full", startDate: start, manager: T.userId }, undefined, client);
    const ag2 = (await portalAgendas(me, T.companyId!, client))!;
    expect(ag2.agendas.slice(0, 2).map((a) => a.id)).toEqual(["attendance", "request"]);
    expect(ag2.work!.dayHours).toBe(8);
    // způsoby úhrady: jen „Pro Portál“
    expect(ag2.payMethods).toEqual([]);
    await saveRecord(T, "bank.paymentMethod", null, { code: "REVOLUT", name: "Firemní karta", kind: "card", portal: true }, undefined, client);
    await saveRecord(T, "bank.paymentMethod", null, { code: "GPAY", name: "Google Pay", kind: "card" }, undefined, client);
    expect((await portalAgendas(me, T.companyId!, client))!.payMethods.map((m) => m.label)).toEqual(["Firemní karta"]);

    // docházka a práce: bez hodin ne, zápis nahradí den, 0 h = nepracoval
    const day = new Date().toISOString().slice(0, 10);
    const att = (hours: string, description = "") => portalAppSubmit(me, { companyId: T.companyId!, agenda: "attendance", note: "", files: [], work: { date: day, description, hours, material: "", amount: "" } }, client);
    // bez hodin = celý den podle smlouvy
    expect((await att("")).ok).toBe(true);
    expect((await portalAppSubmit(me, { companyId: T.companyId!, agenda: "attendance", note: "", files: [], work: { date: "2999-01-01", description: "", hours: "8", material: "", amount: "" } }, client)).ok).toBe(false);
    expect((await att("6,5", "Zdění")).ok).toBe(true);
    expect((await att("7", "Omítky")).ok).toBe(true);
    const work = async () => (await listRecords(T, "hr.attendance", { filter: { employeeId: String(emp.id), kind: "work" }, pageSize: 1000 }, client)).rows.filter((r) => String(r.date).startsWith(day));
    expect((await work()).map((r) => [Number(r.hours), r.note, r.source])).toEqual([[7, "Omítky", "manual"]]);
    expect((await portalAgendas(me, T.companyId!, client))!.work!.days.find((d) => d.date === day)).toMatchObject({ hours: 7, note: "Omítky" });
    // příchod a odchod → hodiny z časů
    expect((await portalAppSubmit(me, { companyId: T.companyId!, agenda: "attendance", note: "", files: [], start: "07:00", end: "15:30", work: { date: day, description: "", hours: "", material: "", amount: "" } }, client)).ok).toBe(true);
    expect((await work()).map((r) => [Number(r.hours), r.start, r.end])).toEqual([[8.5, "07:00", "15:30"]]);
    expect((await att("0")).ok).toBe(true);
    expect(await work()).toEqual([]);
    // nepracoval: zůstane den bez práce s 0 h, aby ho plán znovu nepředvyplnil; kalendář ho ukáže
    const cal = (await portalAgendas(me, T.companyId!, client))!.work!.calendar.filter((d) => d.date === day);
    expect(cal.map((d) => [d.kind, d.hours])).toEqual([["unpaid", 0]]);
    expect(ag2.requests!.kinds.map((k) => k.id)).not.toContain("sickDay");
    expect(ag2.requests!.vacationLeft).toBe(160);
    const far = `${new Date().getUTCFullYear() + 1}-03-01`;
    expect((await portalAppSubmit(me, { companyId: T.companyId!, agenda: "request", note: "", files: [], request: { kind: "sickDay", dateFrom: far, dateTo: "", hours: "" } }, client)).ok).toBe(false);
    const rq = await portalAppSubmit(me, { companyId: T.companyId!, agenda: "request", note: "Dovolená", files: [], request: { kind: "doctor", dateFrom: far, dateTo: "", hours: "2" } }, client);
    expect(rq.ok).toBe(true);
    const [mine] = (await listRecords(T, "hr.request", { filter: { employeeId: String(emp.id) } }, client)).rows;
    expect([mine.kind, mine.employmentId, mine.hours, mine.status, mine.approver]).toEqual(["doctor", job.id, "2.00", "submitted", T.userId]);
    const [doc] = (await listRecords(T, "int.document", { filter: { source: "app" } }, client)).rows;
    expect([doc.employeeId, doc.senderName, doc.senderNote, doc.target]).toEqual([emp.id, "Eva Malá", "Parkování", "apInvoice"]);

    // vytěžená účtenka z obchodu → zalistuje se na dodavatele zaměstnance s profilem ZAM, ne na obchod
    const receipt = {
      docType: "receipt", confidence: "high", uncertainFields: [],
      issuer: { name: "Parkoviště Centrum", regNo: "12345678", vatId: null, street: null, city: null, zip: null, country: "CZ", bankAccount: null, iban: null },
      recipient: { name: null, regNo: null, vatId: null, street: null, city: null, zip: null, country: null, bankAccount: null, iban: null },
      docNumber: "P-991", orderNumber: null, issueDate: "2026-11-19", taxDate: "2026-11-19", dueDate: null, vs: null, currency: "CZK",
      amountNet: 100, taxAmount: 21, amountGross: 121, lines: [], note: null,
    } as unknown as OcrResult;
    await inTenant(T, async (s) => {
      const api = s.sys().api();
      await applyExtraction(api, (await api.get("int.document", String(doc.id)))!, receipt, await api.get("sys.company", T.companyId!), s.sys().eventCtx("int.document").t);
      await fireWorkflowEvent(s.sys(), "int.document", String(doc.id), "extracted");
    }, client);
    const listed = (await getRecord(T, "int.document", String(doc.id), client))!;
    expect([listed.status, listed.resultObject]).toEqual(["listed", "ap.invoice"]);
    const apInv = (await getRecord(T, "ap.invoice", String(listed.resultId), client))!;
    const empNow = (await getRecord(T, "hr.employee", String(emp.id), client))!;
    expect(apInv.vendorId).toBe(empNow.vendorId);
    const vendor = (await getRecord(T, "ap.vendor", String(empNow.vendorId), client))!;
    const [zam] = (await listRecords(T, "ap.postingProfile", { filter: { code: "ZAM" } }, client)).rows;
    expect(vendor.postingProfileId).toBe(zam.id);
    expect([apInv.docType, apInv.externalNum, apInv.description]).toEqual(["receipt", "P-991", "Parkoviště Centrum"]);

    // zaměstnanec, který je zároveň dodavatelem (OSVČ): pod stejným přihlášením i faktura, ne na proplacení
    expect((await portalAgendas(me, T.companyId!, client))!.agendas.map((a) => a.id)).not.toContain("invoice");
    const osvc = await saveRecord(T, "gab.subject", null, { name: "Eva Malá – řemesla", type: "person", regNo: "87654321" }, undefined, client);
    await runAction(T, "gab.subject", String(osvc.id), "createVendor", client);
    await saveRecord(T, "hr.employee", String(emp.id), { subjectId: osvc.id }, undefined, client);
    const ag3 = (await portalAgendas(me, T.companyId!, client))!;
    expect(ag3.agendas.map((a) => a.id)).toContain("invoice");
    const fi = await portalAppSubmit(me, { companyId: T.companyId!, agenda: "invoice", note: "Faktura za listopad", files: [{ name: "faktura.pdf", type: "application/pdf", data: pdf }] }, client);
    expect(fi.ok).toBe(true);
    const fdoc = (await listRecords(T, "int.document", { filter: { source: "app", senderNote: "Faktura za listopad" } }, client)).rows[0];
    expect([fdoc.employeeId ?? null, fdoc.target, fdoc.paymentState]).toEqual([null, "apInvoice", "toPay"]);
  }, 180_000);

  it("dodavatel: odkaz jen pro známý e-mail, jen jeho firmy, odkaz platí jednou", async () => {
    jar.clear();
    mails.length = 0;
    const code = `t-pv-${run}`;
    const { ctx: T } = await provisionTenant(client, { code, name: "PortálDod", adminEmail: `pv-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "int"], company: { code: "A", name: "Alfa s.r.o." } });
    // druhá firma bez kontaktu
    const b = await saveRecord(T, "sys.company", null, { code: "B", name: "Beta s.r.o." }, undefined, client);
    const B: Ctx = { ...T, companyId: String(b.id) };
    await saveRecord(T, "int.portal", null, { name: "Portál" }, undefined, client);
    await saveRecord(B, "int.portal", null, { name: "Portál B" }, undefined, client);
    const mail = `fakturace-${run}@dodavatel.test`;
    const contact = await saveRecord(T, "int.portalContact", null, { email: mail, name: "Dodavatel a.s." }, undefined, client);

    // neznámý e-mail: odpověď stejná (true), e-mail nepřijde
    expect(await requestVendorLink(code, `cizi-${run}@nekdo.test`, "2.2.2.2", client)).toBe(true);
    expect(mails.length).toBe(0);
    expect(await requestVendorLink(code, "neni-email", "2.2.2.2", client)).toBe(false);

    // pozvánka z karty kontaktu → odkaz rovnou přihlásí
    await runAction(T, "int.portalContact", String(contact.id), "invite", client);
    const inv = mails.pop()!;
    expect(inv.to).toBe(mail);
    expect(await consumeVendorLink(code, linkOf(inv.text), client)).toBe(true);
    const id = (await portalIdentity(code, client))!;
    expect([id.kind, id.companies.map((c) => c.companyName)]).toEqual(["vendor", ["Alfa s.r.o."]]);
    expect((await portalAgendas(id, T.companyId!, client))!.agendas.map((a) => a.id)).toEqual(["invoice", "advance", "order", "other"]);
    // cizí firma (Beta) nejde
    expect((await portalAppSubmit(id, { companyId: String(b.id), agenda: "invoice", note: "", files: [{ name: "f.pdf", type: "application/pdf", data: pdf }] }, client)).ok).toBe(false);

    // přihlašovací odkaz platí jednou
    jar.clear();
    expect(await requestVendorLink(code, mail.toUpperCase(), "2.2.2.3", client)).toBe(true);
    const link = linkOf(mails.pop()!.text);
    expect(await consumeVendorLink(code, link, client)).toBe(true);
    expect(await consumeVendorLink(code, link, client)).toBe(false);

    // vypnutý kontakt = konec přístupu
    await saveRecord(T, "int.portalContact", String(contact.id), { active: false }, undefined, client);
    expect(await portalIdentity(code, client)).toBeNull();
  }, 180_000);

  it("dodavatel majetku: doklad s kartou, výkaz práce s fotkou ke schválení", async () => {
    mails.length = 0;
    jar.clear();
    const code = `t-pfa-${run}`;
    const { ctx: T } = await provisionTenant(client, { code, name: "PortálMaj", adminEmail: `pfa-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "int", "fa", "wf"], company: { code: "M", name: "Majetková s.r.o." } });
    await saveRecord(T, "int.portal", null, { name: "Portál" }, undefined, client);
    const grp = (await listRecords(T, "ap.group", {}, client)).rows[0];
    const subj = await saveRecord(T, "gab.subject", null, { name: "Servis kotlů" }, undefined, client);
    const vendor = await saveRecord(T, "ap.vendor", null, { subjectId: subj.id, groupId: grp.id }, undefined, client);
    const mail = `servis-${run}@dodavatel.test`;
    const contact = await saveRecord(T, "int.portalContact", null, { email: mail, name: "Servis kotlů", vendorId: vendor.id }, undefined, client);
    const [type] = (await listRecords(T, "fa.assetType", { filter: { code: "STROJ" } }, client)).rows;
    const boiler = await saveRecord(T, "fa.asset", null, { name: "Kotel", typeId: type.id, regime: "company", location: "Kotelna", responsible: T.userId }, undefined, client);
    const other = await saveRecord(T, "fa.asset", null, { name: "Cizí stroj", typeId: type.id, regime: "company" }, undefined, client);

    await runAction(T, "int.portalContact", String(contact.id), "invite", client);
    expect(await consumeVendorLink(code, linkOf(mails.pop()!.text), client)).toBe(true);
    const id = (await portalIdentity(code, client))!;
    // bez přiřazení ke kartě: žádná agenda Výkaz práce
    expect((await portalAgendas(id, T.companyId!, client))!.agendas.map((a) => a.id)).not.toContain("workReport");
    await saveRecord(T, "fa.assetVendor", null, { assetId: boiler.id, vendorId: vendor.id }, undefined, client);
    const info = (await portalAgendas(id, T.companyId!, client))!;
    expect(info.agendas.map((a) => a.id)).toContain("workReport");
    expect(info.assets.map((a) => a.id)).toEqual([boiler.id]);

    // doklad s kartou → doklad ke zpracování nese kartu; cizí karta se ignoruje
    const sent = await portalAppSubmit(id, { companyId: T.companyId!, agenda: "invoice", note: "", assetId: String(boiler.id), files: [{ name: "f.pdf", type: "application/pdf", data: pdf }] }, client);
    expect(sent.ok).toBe(true);
    const [doc] = (await listRecords(T, "int.document", { filter: { senderEmail: mail } }, client)).rows;
    expect(doc.faAssetId).toBe(boiler.id);
    const foreign = await portalAppSubmit(id, { companyId: T.companyId!, agenda: "workReport", note: "", assetId: String(other.id), files: [], work: { date: "2026-12-01", description: "Nic", hours: "", material: "", amount: "" } }, client);
    expect(foreign.ok).toBe(false);

    // výkaz práce s fotkou protokolu
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0003050200a9d0b8aa0000000049454e44ae426082", "hex");
    const w = await portalAppSubmit(id, { companyId: T.companyId!, agenda: "workReport", note: "", assetId: String(boiler.id), files: [{ name: "protokol.png", type: "image/png", data: png }], work: { date: "2026-12-01", description: "Revize kotle", hours: "2,5", material: "těsnění", amount: "3500" } }, client);
    expect(w.ok).toBe(true);
    const [rep] = (await listRecords(T, "fa.workReport", { filter: { assetId: String(boiler.id) } }, client)).rows;
    expect([rep.status, rep.hours, rep.amount, rep.vendorId, String(rep.date).slice(0, 10)]).toEqual(["submitted", "2.5000", "3500.00", vendor.id, "2026-12-01"]);
    const task = (await listRecords(T, "wf.workItem", { filter: { refId: String(rep.id) } }, client)).rows;
    expect(task.map((x) => [x.status, x.assignedTo])).toEqual([["open", T.userId]]);
    await runAction(T, "fa.workReport", String(rep.id), "approve", client);
    expect((await getRecord(T, "fa.workReport", String(rep.id), client))!.status).toBe("approved");
    expect((await listRecords(T, "wf.workItem", { filter: { refId: String(rep.id) } }, client)).rows[0].status).toBe("done");
  }, 180_000);

  it("žádost o přístup: podání z přihlášení, schválení založí subjekt, účet, dodavatele a kartu a pošle pozvánku", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
    const code = `t-pr-${run}`;
    const T = (await provisionTenant(client, { code, name: "Registrace", adminEmail: `pr-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ap", "int", "hr"], company: { code: "R", name: "Reg s.r.o." } })).ctx;
    const portal = await saveRecord(T, "int.portal", null, { name: "Pracovníci", purpose: "app", appEmployees: true, appVendors: false }, undefined, client);
    const input = { kind: "employee", firstName: "Jan", lastName: "Novák", email: `jan-${run}@test.local`, phone: "", regNo: "", companyName: "", street: "Hlavní 1", city: "Brno", zipCode: "60200", bankAccount: "123456789/0100", note: "" };
    // registrace vypnutá → nic
    expect(await submitRegistration(code, String(portal.id), input, "1.1.1.1", client)).toBe("@INT:AppError");
    await saveRecord(T, "int.portal", String(portal.id), { appRegistration: true }, undefined, client);
    expect((await appPortalView(T.tenantId, code, String(portal.id), client))!.registration).toEqual({ employee: true, vendor: false });
    expect(await submitRegistration(code, String(portal.id), { ...input, lastName: "" }, "1.1.1.1", client)).toBe("@INT:AppRegMissing");
    // účet bez kódu banky odmítne už formulář
    expect(await submitRegistration(code, String(portal.id), { ...input, bankAccount: "123456465" }, "1.1.1.1", client)).toBe("@INT:AppRegBadAccount");
    expect(await submitRegistration(code, String(portal.id), { ...input, kind: "vendor", regNo: "12345678" }, "1.1.1.1", client)).toBe("@INT:AppError");
    expect(await submitRegistration(code, String(portal.id), input, "1.1.1.1", client)).toBeNull();
    // opakovaná žádost stejného e-mailu jen upraví čekající
    expect(await submitRegistration(code, String(portal.id), { ...input, phone: "777123456" }, "1.1.1.1", client)).toBeNull();
    const regs = (await listRecords(T, "int.portalRegistration", {}, client)).rows;
    expect(regs.map((r) => [r.name, r.status, r.phone])).toEqual([["Jan Novák", "new", "777123456"]]);
    expect((await listRecords(T, "wf.workItem", { filter: { refId: String(regs[0].id) } }, client)).rows).toHaveLength(1);

    mails.length = 0;
    // schválení úkolu v Mých úkolech vyřídí žádost (akce záznamu podle ObjectDef.approval)
    const [task] = (await listRecords(T, "wf.workItem", { filter: { refId: String(regs[0].id) } }, client)).rows;
    expect(task.description ?? null).toBe(input.note || null);
    // schvalovatel doplní pracovní vztah: spolupráce 2500 Kč/den od 1. 12.
    await saveRecord(T, "int.portalRegistration", String(regs[0].id), { employmentKind: "contractor", employmentStart: "2026-12-01", payRate: "2500", rateUnit: "day" }, undefined, client);
    const out = (await actOnWorkItem(T, String(task.id), "approve", null)) as { open: { object: string; id: string } };
    expect(out.open?.object).toBe("hr.employee");
    const emp = (await getRecord(T, "hr.employee", out.open!.id, client))!;
    expect([emp.firstName, emp.lastName, emp.portalAccess]).toEqual(["Jan", "Novák", true]);
    const acc = (await listRecords(T, "gab.bankAccount", { filter: { subjectId: String(emp.subjectId) } }, client)).rows;
    expect(acc.map((a) => a.accountNum)).toEqual(["123456789/0100"]);
    expect((await listRecords(T, "gab.address", { filter: { subjectId: String(emp.subjectId) } }, client)).rows[0].city).toBe("Brno");
    expect(emp.vendorId).toBeTruthy();
    expect(mails.map((m) => m.to)).toEqual([input.email]);
    const reg = (await getRecord(T, "int.portalRegistration", String(regs[0].id), client))!;
    expect([reg.status, String(reg.employeeId)]).toEqual(["approved", out.open!.id]);
    const rel = (await getRecord(T, "hr.employment", String(reg.employmentId), client))!;
    expect([rel.kind, String(rel.startDate).slice(0, 10), String(rel.employeeId)]).toEqual(["contractor", "2026-12-01", out.open!.id]);
    const [terms] = (await listRecords(T, "hr.employmentTerms", { filter: { employmentId: String(rel.id) } }, client)).rows;
    expect([Number(terms.payRate), terms.rateUnit]).toEqual([2500, "day"]);
    expect((await listRecords(T, "wf.workItem", { filter: { refId: String(regs[0].id) } }, client)).rows[0].status).toBe("done");
    await expect(approveRegistration(T, String(regs[0].id), client)).rejects.toThrow();
    // tlačítko přímo na úkolu (akce wf.workItem) vyřídí žádost taky: Zamítnout → žádost zamítnutá
    expect(await submitRegistration(code, String(portal.id), { ...input, firstName: "Kryštof", lastName: "Ježek", email: `kj-${run}@test.local` }, "2.2.2.2", client)).toBeNull();
    const [reg2] = (await listRecords(T, "int.portalRegistration", { filter: { status: "new" } }, client)).rows;
    const [task2] = (await listRecords(T, "wf.workItem", { filter: { refId: String(reg2.id) } }, client)).rows;
    await runAction(T, "wf.workItem", String(task2.id), "reject", client);
    expect((await getRecord(T, "int.portalRegistration", String(reg2.id), client))!.status).toBe("rejected");
    expect((await getRecord(T, "wf.workItem", String(task2.id), client))!.status).not.toBe("open");
  }, 180_000);
  it("výdaj akce: přihlášení kódem, výdaj za vybrané → doklad na účastníka, rozúčtování", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
    jar.clear();
    mails.length = 0;
    const code = `t-pe-${run}`;
    const { ctx: T } = await provisionTenant(client, { code, name: "Oddíl", adminEmail: `pe-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "gl", "ar", "ap", "int"], company: { code: "O", name: "Oddíl z.s." } });
    await saveRecord(T, "int.portal", null, { name: "Portál" }, undefined, client);
    const now = Date.now();
    const ev = await saveRecord(T, "gab.event", null, { title: "Výprava", allDay: true, start: new Date(now - 86_400_000).toISOString(), end: new Date(now + 86_400_000).toISOString(), expensePortal: "event" }, undefined, client);
    const anna = `anna-${run}@oddil.test`;
    const a = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: "Anna Malá", email: anna, response: "yes" }, undefined, client);
    const b = await saveRecord(T, "gab.eventAttendee", null, { eventId: ev.id, name: "Bohouš Velký", email: `bohous-${run}@oddil.test`, response: "yes" }, undefined, client);
    await runAction(T, "gab.event", String(ev.id), "attendeePartners", client);

    // přihlášení kódem z e-mailu: špatný kód nejde, správný přihlásí a podruhé neplatí
    expect(await requestVendorLink(code, anna, "3.3.3.3", client)).toBe(true);
    const otp = /(\d{6})/.exec(mails.pop()!.subject)?.[1] ?? "";
    expect(otp).toMatch(/^\d{6}$/);
    expect(await consumeVendorCode(code, anna, otp === "000000" ? "111111" : "000000", client)).toBe(false);
    expect(await consumeVendorCode(code, anna, otp, client)).toBe(true);
    expect(await consumeVendorCode(code, anna, otp, client)).toBe(false);
    const id = (await portalIdentity(code, client))!;
    const ag = (await portalAgendas(id, T.companyId!, client))!;
    expect(ag.agendas[0].id).toBe("eventExpense");
    expect(ag.events.map((e) => [e.title, e.me, e.attendees.length])).toEqual([["Výprava", String(a.id), 2]]);

    // výdaj 250 jen za Bohouše → doklad ke zpracování na Annina dodavatele + výdaj akce
    const bad = await portalAppSubmit(id, { companyId: T.companyId!, agenda: "eventExpense", note: "Jízdenky", files: [{ name: "j.pdf", type: "application/pdf", data: pdf }], expense: { eventId: String(ev.id), amount: "0", forAll: true, attendeeIds: [] } }, client);
    expect(bad.ok).toBe(false);
    const res = await portalAppSubmit(id, { companyId: T.companyId!, agenda: "eventExpense", note: "Jízdenky", files: [{ name: "j.pdf", type: "application/pdf", data: pdf }], expense: { eventId: String(ev.id), amount: "250", forAll: false, attendeeIds: [String(b.id)] } }, client);
    expect(res.ok).toBe(true);
    const [x] = (await listRecords(T, "gab.eventExpense", { filter: { eventId: String(ev.id) } }, client)).rows;
    expect([x.payerId, Number(x.amount), x.forAll, x.description]).toEqual([a.id, 250, false, "Jízdenky"]);
    const doc = (await getRecord(T, "int.document", String(x.documentId), client))!;
    const [vendorA] = (await listRecords(T, "ap.vendor", { filter: { name: "Anna Malá" } }, client)).rows;
    expect([doc.payerVendorId, doc.eventId, doc.paymentState, doc.docType]).toEqual([vendorA.id, ev.id, "employee", "receipt"]);

    // vytěžená účtenka obchodu se zalistuje na Annu (k proplacení), ne na obchod
    const receipt = {
      docType: "receipt", confidence: "high", uncertainFields: [],
      issuer: { name: "České dráhy", regNo: "70994226", vatId: null, street: null, city: null, zip: null, country: "CZ", bankAccount: null, iban: null },
      recipient: { name: null, regNo: null, vatId: null, street: null, city: null, zip: null, country: null, bankAccount: null, iban: null },
      docNumber: "J-1", orderNumber: null, issueDate: new Date().toISOString().slice(0, 10), taxDate: null, dueDate: null, vs: null, currency: "CZK",
      amountNet: 250, taxAmount: 0, amountGross: 250, lines: [], note: null,
    } as unknown as OcrResult;
    await inTenant(T, async (s) => {
      const api = s.sys().api();
      await applyExtraction(api, (await api.get("int.document", String(doc.id)))!, receipt, await api.get("sys.company", T.companyId!), s.sys().eventCtx("int.document").t);
      await fireWorkflowEvent(s.sys(), "int.document", String(doc.id), "extracted");
    }, client);
    const listed = (await getRecord(T, "int.document", String(doc.id), client))!;
    expect([listed.status, listed.resultObject]).toEqual(["listed", "ap.invoice"]);
    expect((await getRecord(T, "ap.invoice", String(listed.resultId), client))!.vendorId).toBe(vendorA.id);

    // rozúčtování: Anna +250, Bohouš −250
    await runAction(T, "gab.event", String(ev.id), "settle", client);
    const rows = (await listRecords(T, "gab.eventAttendee", { filter: { eventId: String(ev.id) } }, client)).rows;
    expect(Object.fromEntries(rows.map((r) => [String(r.name), Number(r.expBalance)]))).toEqual({ "Anna Malá": 250, "Bohouš Velký": -250 });
  }, 180_000);
});
