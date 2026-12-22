/**
 * Odeslání dokladu e-mailem: akce „Odeslat e-mailem“ na vydané faktuře / záloze / účtence
 * založí koncept v Odeslané poště (příjemce z partnera, předmět a text ze šablony organizace
 * `org.entity.mail*` s proměnnými, PDF dokladu s vloženým ISDOC jako příloha) a otevře ho; „Odeslat“
 * ho pošle napojením pošty (HTML s hlavičkou firmy + text). Testovací prostředí (TEST-MAIL) pošle
 * zprávu přihlášenému uživateli. Odeslaný doklad dostane příznak (`emailedAt`, `emailedTo`).
 * Síť běží mimo transakci (`outside`).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type ActionOutcome, type RecordData } from "@/core/module";
import { ADMIN } from "@/core/security";
import { writeLog } from "@/modules/int/drivers";
import { deliverMail, inlineImages, parseAddresses } from "@/modules/int/mail";
import { addFile, readFile } from "./docuref";
import { logMail, type MailLogInfo } from "./mail-log";
import { feedbackMailBlock, feedbackUrl, newFeedbackKey } from "./doc-feedback";
import { handlersFor, inTenant, type Ctx } from "./data";
import { printJob } from "./print";
import { documentMailHtml, mailPlainText } from "./mail-templates";
import { fillMail, MAIL_DEFAULTS, MAIL_FIELDS, type MailDocKind } from "@/modules/org/mail-template";
import { registry } from "@/registry";
import { renderPdf, renderTextPdf } from "./print-pdf";
import { getT } from "./i18n";
import { pickMailConnection } from "@/modules/int/live-guard";
import { partnerEmails } from "@/modules/gab/contacts";

const sysCtx = (ctx: Ctx): Ctx => ({ ...ctx, perms: ADMIN });

/** Aktivní napojení pošty: testovací (TEST-…) → vlastní server firmy → Systémová pošta Shanonu, pak podle kódu. */
const mailConnections = (list: RecordData[]) => {
  const rank = (c: RecordData) => (String(c.code).startsWith("TEST-") ? 0 : c.driver === "system" ? 2 : 1);
  return list.sort((a, b) => rank(a) - rank(b) || String(a.code).localeCompare(String(b.code)));
};

interface DraftSpec {
  /** faktura / záloha / účtenka = šablona organizace; jiný objekt = texty z `ObjectDef.mail` */
  objectId: string;
  numField: string;
  amountField: string;
  dueField: string;
  subject: string;
  body: string;
}

async function draftFor(ctx: Ctx, id: string, spec: DraftSpec, client?: PrismaClient): Promise<ActionOutcome> {
  // (1) údaje dokladu a příjemce
  const prep = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const t = s.sys().eventCtx(spec.objectId).t;
      const doc = await api.get(spec.objectId, id);
      if (!doc) throw new UserError("@SYS:NotFound");
      const partner = doc.customerId ? await api.get("ar.customer", String(doc.customerId)) : null;
      const subject = partner?.subjectId ? await api.get("gab.subject", String(partner.subjectId)) : null;
      // příjemci podle účelu kontaktů (Fakturace → faktury a zálohy, účtenky); bez nich e-mail pro doklady / subjektu
      const recipients = await partnerEmails(api, partner, subject, spec.objectId === "pos.receipt" ? "forReceipts" : "forInvoices");
      const company = ctx.companyId ? await api.get("sys.company", ctx.companyId) : null;
      const org = (await api.find("org.entity", {}, { take: 1 }).catch(() => []))[0];
      const currency = doc.currencyId ? await api.get("sys.currency", String(doc.currencyId)) : null;
      const conn = mailConnections(await api.find("int.connection", { kind: "mail", active: true }, { take: 20 }))[0]; // jen podpis konceptu, odeslání hlídá sendMail
      const taxDoc = spec.objectId === "ar.advance" && !!doc.taxDocNum;
      const num = String(taxDoc ? doc.taxDocNum : doc[spec.numField] ?? "");
      const locale = ctx.lang === "en" ? "en-GB" : "cs-CZ";
      const params = {
        num,
        company: String(org?.tradeName || org?.legalName || company?.name || ""),
        amount: Number(doc[spec.amountField] ?? 0).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        currency: String(currency?.code ?? "CZK"),
        due: doc[spec.dueField] ? new Date(String(doc[spec.dueField])).toLocaleDateString(locale) : "",
        customer: String(subject?.name ?? doc.buyerName ?? ""),
      };
      // šablona organizace (prázdné pole = výchozí text); daňový doklad k záloze má vlastní text
      const generic = !["ar.invoice", "ar.advance", "pos.receipt"].includes(spec.objectId);
      const kind: MailDocKind = spec.objectId === "ar.invoice" ? "invoice" : spec.objectId === "ar.advance" ? "advance" : "receipt";
      const tpl = (f: string, fallback: string) => fillMail(String(org?.[f] || fallback), params);
      // podpis: napojení pošty (kdo konkrétně posílá) → organizace → výchozí
      const signature = conn?.signature ? fillMail(String(conn.signature), params) : tpl("mailSignature", MAIL_DEFAULTS.signature);
      const text = generic ? t(spec.body, { ...params, date: params.due }) : taxDoc ? t("@INT:MailTaxDocBody", params) : tpl(MAIL_FIELDS[kind].body, MAIL_DEFAULTS[kind].body);
      const body = `${text}\n\n${signature}`;
      return {
        to: recipients.join(", "),
        subject: generic ? t(spec.subject, { ...params, date: params.due }) : taxDoc ? t("@INT:MailTaxDocSubject", params) : tpl(MAIL_FIELDS[kind].subject, MAIL_DEFAULTS[kind].subject),
        body,
        num,
        connectionId: conn?.id ?? null,
        label: `${t(generic ? (registry.objects.get(spec.objectId)?.label ?? "@SYS:Record") : spec.objectId === "ar.invoice" ? "@AR:Invoice" : spec.objectId === "pos.receipt" ? "@POS:Receipt" : taxDoc ? "@TAX:AdvanceTaxDoc" : "@AR:Advance")} ${num}`,
      };
    },
    client,
  );
  // (2) PDF dokladu (faktura s vloženým ISDOC)
  const job = await printJob(ctx, spec.objectId, id, null, client);
  const pdf = await renderPdf(job.layout, job.data, { locale: ctx.lang === "en" ? "en-GB" : "cs-CZ", title: job.title, attachments: job.attachments });
  // (3) koncept + příloha
  const mailId = await inTenant(
    ctx,
    async (s) => {
      const m = await s.sys().api().create("int.mail", {
        mailTo: prep.to || null,
        subject: prep.subject,
        body: prep.body,
        status: "draft",
        connectionId: prep.connectionId,
        reference: prep.label.slice(0, 250),
        sourceObject: spec.objectId,
        sourceId: id,
      } as RecordData);
      return String(m.id);
    },
    client,
  );
  await addFile(sysCtx(ctx), "int.mail", mailId, { name: `${(job.title || prep.num || "doklad").replace(/[^\w.-]+/g, "_")}.pdf`, type: "application/pdf", data: pdf }, client);
  // další přílohy podle modulů (faktura → výkaz práce v Excelu, když se do ní vyfakturovaly řádky výkazů)
  const extra = await inTenant(
    ctx,
    async (s) => {
      const doc = await s.sys().api().get(spec.objectId, id);
      const out: { name: string; type: string; data: Buffer }[] = [];
      for (const h of handlersFor(ctx, spec.objectId)) if (h.mailAttachments && doc) out.push(...(await h.mailAttachments(s.sys().eventCtx(spec.objectId), doc)));
      return out;
    },
    client,
  );
  for (const f of extra) await addFile(sysCtx(ctx), "int.mail", mailId, f, client);
  return { open: { object: "int.mail", id: mailId } };
}

/**
 * Odeslat e-mailem (tlačítko u dokladu / v tisku): koncept s PDF a hned odeslat, když má příjemce
 * (e-mail odběratele). Bez příjemce nebo když odeslání selže → otevře se koncept k doplnění.
 */
async function draftThenSend(ctx: Ctx, draft: ActionOutcome, client?: PrismaClient): Promise<ActionOutcome> {
  const mailId = draft.open!.id;
  const m = await inTenant(ctx, (s) => s.sys().api().get("int.mail", mailId), client);
  if (!parseAddresses(m?.mailTo).length) return draft;
  const t = await getT(ctx.lang === "en" ? "en" : "cs", ctx.tenantId);
  try {
    const r = await sendMail(ctx, mailId, client);
    return { message: r.test ? t("@INT:MailTestSentTo", { to: r.testTo ?? "—" }) : t("@INT:MailSentTo", { to: r.to.join(", ") }) };
  } catch (e) {
    const reason = e instanceof UserError ? t(e.label, e.params) : e instanceof Error ? e.message : String(e);
    return { ...draft, message: t("@INT:MailNotSent", { reason }), warn: true };
  }
}

/**
 * Odeslat e-mailem obecně (`ObjectDef.mail`): nejdřív akce `prepare` (vystavení), pak koncept s PDF a odeslání.
 */
export async function documentMailSend(ctx: Ctx, objectId: string, id: string, client?: PrismaClient): Promise<ActionOutcome> {
  const def = registry.objects.get(objectId);
  if (!def?.mail) throw new UserError("@SYS:InvalidValue");
  const m = def.mail;
  if (m.prepare) await inTenant(ctx, (s) => s.sys().action(objectId, id, m.prepare!), client);
  const draft = await draftFor(ctx, id, { objectId, numField: m.numField, amountField: m.amountField ?? m.numField, dueField: m.dateField ?? "", subject: String(m.subject), body: String(m.body) }, client);
  return draftThenSend(ctx, draft, client);
}

export const invoiceMailSend = async (ctx: Ctx, id: string, client?: PrismaClient) => draftThenSend(ctx, await invoiceMailDraft(ctx, id, client), client);
export const receiptMailSend = async (ctx: Ctx, id: string, client?: PrismaClient) => draftThenSend(ctx, await receiptMailDraft(ctx, id, client), client);
export const advanceMailSend = async (ctx: Ctx, id: string, client?: PrismaClient) => draftThenSend(ctx, await advanceMailDraft(ctx, id, client), client);

export const invoiceMailDraft = (ctx: Ctx, id: string, client?: PrismaClient) =>
  draftFor(ctx, id, { objectId: "ar.invoice", numField: "invoiceNum", amountField: "amountGross", dueField: "dueDate", subject: "@INT:MailInvoiceSubject", body: "@INT:MailInvoiceBody" }, client);

export const receiptMailDraft = (ctx: Ctx, id: string, client?: PrismaClient) =>
  draftFor(ctx, id, { objectId: "pos.receipt", numField: "receiptNum", amountField: "amountGross", dueField: "date", subject: "@INT:MailReceiptSubject", body: "@INT:MailReceiptBody" }, client);

/**
 * Odeslat doklad hned (pokladna): koncept s PDF jako „Odeslat e-mailem“, příjemce zadaný na pokladně,
 * pak odeslání napojením pošty. Bez napojení pošty zůstane koncept v Odeslané poště a vrátí se chyba.
 */
export async function sendDocumentNow(ctx: Ctx, objectId: "ar.invoice" | "pos.receipt", id: string, to: string, client?: PrismaClient): Promise<SentMail> {
  const draft = objectId === "ar.invoice" ? await invoiceMailDraft(ctx, id, client) : await receiptMailDraft(ctx, id, client);
  const mailId = draft.open!.id;
  await inTenant(ctx, (s) => s.sys().api().update("int.mail", mailId, { mailTo: to }), client);
  return sendMail(ctx, mailId, client);
}

/** Výsledek odeslání: komu šlo; testovací prostředí = šlo uživateli (`testTo`), ne příjemci. */
export interface SentMail {
  to: string[];
  test: boolean;
  testTo: string | null;
}

export const advanceMailDraft = (ctx: Ctx, id: string, client?: PrismaClient) =>
  draftFor(ctx, id, { objectId: "ar.advance", numField: "advanceNum", amountField: "amount", dueField: "dueDate", subject: "@INT:MailAdvanceSubject", body: "@INT:MailAdvanceBody" }, client);

/** Odeslaná pošta: firemní zpráva patří firmě, zdroj = doklad (jinak koncept e-mailu). */
const mailLogInfo = (ctx: Ctx, m: RecordData, id: string): MailLogInfo => ({
  tenantId: ctx.tenantId,
  companyId: ctx.companyId,
  userId: ctx.userId,
  kind: "document",
  sourceObject: m.sourceObject ? String(m.sourceObject) : "int.mail",
  sourceId: m.sourceId ? String(m.sourceId) : id,
});

/** Odeslat koncept napojením pošty (z e-mailu, jinak první aktivní). */
export async function sendMail(ctx: Ctx, id: string, client?: PrismaClient, o: { quietTest?: boolean } = {}): Promise<SentMail> {
  const prep = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const m = await api.get("int.mail", id);
      if (!m) throw new UserError("@SYS:NotFound");
      if (m.status === "sent") throw new UserError("@SYS:Locked");
      const all = await api.find("int.connection", { kind: "mail", active: true }, { take: 20 });
      // ostré povolené na testovacím serveru → testovací → uložené v konceptu → …; zablokované ostré = testovací
      const conn = pickMailConnection(all, m.connectionId as string | null)?.conn;
      if (!conn) throw new UserError("@INT:MailNoConnection");
      const to = parseAddresses(m.mailTo);
      if (!to.length) throw new UserError("@INT:MailNoRecipient");
      const cc = parseAddresses(m.mailCc);
      // interní příloha zprávy (pracovní podklad) se neodesílá
      const refs = await s.tx.sysDocuRef.findMany({ where: { tenantId: ctx.tenantId, objectId: "int.mail", recordId: { in: [id, ...(m.parentId ? [String(m.parentId)] : [])] }, kind: "file", internal: false }, orderBy: { createdAt: "asc" } });
      // vzhled e-mailu: hlavička s firmou, kontakty organizace, odpovědi na e-mail organizace
      const org = (await api.find("org.entity", {}, { take: 1 }).catch(() => []))[0];
      const company = ctx.companyId ? await api.get("sys.company", ctx.companyId) : null;
      const name = String(org?.tradeName || org?.legalName || company?.name || "");
      const addr = org ? [[org.street, [org.houseNo, org.orientNo].filter(Boolean).join("/")].filter(Boolean).join(" "), [org.zipCode, org.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
      const t = s.sys().eventCtx("int.mail").t;
      // doklad s připomínkami (`ObjectDef.mailFeedback`): blok s tlačítkem Nahlásit nesrovnalost, klíč jen v e-mailu
      const fb = m.sourceObject && m.sourceId && registry.objects.get(String(m.sourceObject))?.mailFeedback ? newFeedbackKey() : null;
      const bodyText = fb ? `${String(m.body ?? "")}

${feedbackMailBlock(t, feedbackUrl(ctx.tenantId, fb.token))}` : String(m.body ?? "");
      const html = documentMailHtml({ company: name, text: bodyText, contacts: [addr, org?.phone as string, org?.email as string, org?.web as string].filter(Boolean) as string[], note: t("@INT:MailFooterNote", { company: name }) });
      // testovací prostředí: zprávu dostane přihlášený uživatel
      // `quietTest` = hromadné rozeslání: uživateli přijde jen první zpráva jako ukázka, ostatní jen do protokolu
      const me = conn.driver === "mailTest" && !o.quietTest ? await s.tx.sysUser.findFirst({ where: { id: ctx.userId, tenantId: ctx.tenantId }, select: { email: true } }) : null;
      // kopie odeslaných dokladů (Organizace): skrytě na e-mail pro kopie, jinak e-mail organizace
      const copyTo = org?.docCopy ? String(org.docCopyEmail || org.email || "").trim() : "";
      return { m, conn, to, cc, refs: refs.map((r) => r.id), html, text: bodyText, feedbackHash: fb?.hash ?? null, fromName: name, replyTo: (org?.email as string) || null, testTo: me?.email ?? null, testNote: t("@INT:MailTestFor", { to: to.join(", ") }), bcc: copyTo && !to.includes(copyTo) ? [copyTo] : [] };
    },
    client,
  );
  const attachments: { filename: string; content: Buffer; contentType: string; cid?: string }[] = [];
  for (const ref of prep.refs) {
    const f = await readFile(sysCtx(ctx), ref, client);
    attachments.push({ filename: f.name, content: f.data, contentType: f.mime });
  }
  // obrázky vložené v těle zprávy (QR platby vyúčtování): uložené u zprávy, takže platí i po přepočtu vyúčtování
  for (const im of inlineImages(prep.m)) attachments.push({ filename: `${im.cid}.png`, content: Buffer.from(im.data, "base64"), contentType: im.mime, cid: im.cid });
  const { m, conn } = prep;
  try {
    // napojení bez vlastního jména odesílatele: název firmy
    // odesílatel = zkrácený název firmy (jinak obchodní jméno); testovací pošta jen s „(test)“, ne „Shanon – test“
    const c = { ...conn, fromName: conn.driver === "mailTest" && prep.fromName ? `${prep.fromName} (test)` : conn.fromName || prep.fromName };
    const messageId = await deliverMail(c, { to: prep.to, cc: prep.cc, subject: String(m.subject), text: mailPlainText(prep.text), html: prep.html, attachments }, { testTo: prep.testTo, replyTo: prep.replyTo, testNote: prep.testNote, bcc: prep.bcc });
    const test = conn.driver === "mailTest";
    await inTenant(
      ctx,
      async (s) => {
        const api = s.sys().api();
        const t = s.sys().eventCtx("int.mail").t;
        const now = new Date().toISOString();
        await api.update("int.mail", id, { status: "sent", sentAt: now, messageId: messageId.slice(0, 250), connectionId: conn.id, error: null, sentBy: ctx.human ? ctx.userId : null, feedbackKey: prep.feedbackHash });
        await writeLog(api, conn, "mail.send", "ok", {
          reference: String(m.reference ?? m.subject).slice(0, 250),
          externalId: messageId.slice(0, 250),
          message: `${prep.to.join(", ")}`.slice(0, 250),
          detail: test ? `${prep.testTo ? t("@INT:MailTestSentTo", { to: prep.testTo }) : t("@INT:MailTestSent")}\n\n${m.subject}\n\n${m.body ?? ""}` : null,
        });
        // příznak na dokladu: kdy a komu; testovací prostředí poctivě — komu zpráva skutečně šla
        const src = m.sourceObject ? registry.objects.get(String(m.sourceObject)) : null;
        const sentTo = test ? t("@INT:MailTestFlag", { user: prep.testTo ?? "—", to: prep.to.join(", ") }) : prep.to.join(", ");
        if (src && m.sourceId && "emailedAt" in src.fields)
          await api.update(src.id, String(m.sourceId), { emailedAt: now, ...("emailedTo" in src.fields ? { emailedTo: sentTo.slice(0, 254) } : {}) });
      },
      client,
    );
    await logMail(mailLogInfo(ctx, m, id), { channel: "company", to: [...prep.to, ...prep.cc], subject: String(m.subject), status: test ? "test" : "sent", actualTo: test && prep.testTo ? [prep.testTo] : null, providerId: messageId }, client);
    return { to: prep.to, test, testTo: test ? prep.testTo : null };
  } catch (e) {
    const reason = e instanceof UserError ? null : e instanceof Error ? e.message : String(e);
    await inTenant(
      ctx,
      async (s) => {
        const api = s.sys().api();
        const t = s.sys().eventCtx("int.mail").t;
        const msg = e instanceof UserError ? t(e.label, e.params) : t("@INT:MailFailed", { reason: reason ?? "" });
        await api.update("int.mail", id, { error: msg.slice(0, 250), connectionId: conn.id });
        await writeLog(api, conn, "mail.send", "error", { reference: String(m.reference ?? m.subject).slice(0, 250), message: msg.slice(0, 250) });
      },
      client,
    );
    await logMail(mailLogInfo(ctx, m, id), { channel: "company", to: [...prep.to, ...prep.cc], subject: String(m.subject), status: "failed", error: e instanceof UserError ? e.label : reason }, client);
    if (e instanceof UserError) throw e;
    throw new UserError("@INT:MailFailed", { reason: reason ?? "" });
  }
}

/**
 * Smlouva uzavřená na portálu: vyplněná smlouva (tisková sestava Smlouva) a obchodní podmínky (celé, vlastní PDF)
 * členovi e-mailem, s platebními údaji v textu. Síť mimo transakci uzavření – selhání smlouvu neovlivní.
 */
export async function sendAgreementMail(ctx: Ctx, agreementId: string, pay: { amount: string; vs: string; account: string; dueDate: string } | null, client?: PrismaClient): Promise<SentMail> {
  const prep = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const t = s.sys().eventCtx("ar.agreement").t;
      const agr = await api.get("ar.agreement", agreementId);
      if (!agr) throw new UserError("@SYS:NotFound");
      const cust = await api.get("ar.customer", String(agr.customerId));
      const subj = cust?.subjectId ? await api.get("gab.subject", String(cust.subjectId)) : null;
      const org = (await api.find("org.entity", {}, { take: 1 }).catch(() => []))[0];
      const company = ctx.companyId ? await api.get("sys.company", ctx.companyId) : null;
      const conn = mailConnections(await api.find("int.connection", { kind: "mail", active: true }, { take: 20 }))[0];
      const params = {
        num: String(agr.agreementNum ?? ""),
        company: String(org?.tradeName || org?.legalName || company?.name || ""),
        customer: String(subj?.name ?? ""),
        amount: pay ? Number(pay.amount).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "",
        vs: pay?.vs ?? String(agr.vs ?? ""),
        account: pay?.account ?? "",
        due: pay?.dueDate ? pay.dueDate.split("-").reverse().join(". ") : "",
      };
      const signature = conn?.signature ? fillMail(String(conn.signature), params) : fillMail(String(org?.mailSignature || MAIL_DEFAULTS.signature), params);
      const body = `${t("@INT:MailAgreementBody", params)}${pay ? `

${t("@INT:MailAgreementPay", params)}` : ""}

${signature}`;
      return { to: String(subj?.email ?? ""), subject: t("@INT:MailAgreementSubject", params), body, num: params.num, terms: String(agr.terms ?? ""), company: params.company, connectionId: conn?.id ?? null };
    },
    client,
  );
  if (!prep.to) throw new UserError("@INT:MailNoRecipient");
  const job = await printJob(ctx, "ar.agreement", agreementId, null, client);
  const pdf = await renderPdf(job.layout, job.data, { locale: "cs-CZ", title: job.title });
  const terms = prep.terms.trim() ? await renderTextPdf(`Obchodní podmínky – ${prep.company}`, prep.terms) : null;
  const mailId = await inTenant(
    ctx,
    async (s) => String((await s.sys().api().create("int.mail", { mailTo: prep.to, subject: prep.subject, body: prep.body, status: "draft", connectionId: prep.connectionId, reference: `Smlouva ${prep.num}`.slice(0, 250), sourceObject: "ar.agreement", sourceId: agreementId } as RecordData)).id),
    client,
  );
  const safe = (x: string) => x.replace(/[^\w.-]+/g, "_");
  await addFile(sysCtx(ctx), "int.mail", mailId, { name: `Smlouva_${safe(prep.num)}.pdf`, type: "application/pdf", data: pdf }, client);
  if (terms) await addFile(sysCtx(ctx), "int.mail", mailId, { name: "Obchodni_podminky.pdf", type: "application/pdf", data: terms }, client);
  return sendMail(ctx, mailId, client);
}
