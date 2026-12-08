/**
 * Nahlásit nesrovnalost z e-mailu s dokladem (`ObjectDef.mailFeedback`): odkaz `/doklad/<tenant>/<klíč>` bez přihlášení.
 * Klíč vzniká při odeslání e-mailu (`sendMail`), v DB jen jeho otisk na `int.mail.feedbackKey`; platí 90 dní od odeslání.
 * Stránka ukáže údaje dokladu a komu přišel; komentář založí `int.docFeedback` (workflow → úkol) a zákazník dostane potvrzení.
 * Stránka nic neodesílá sama (kontroly pošty odkazy otevírají), počet připomínek k jednomu e-mailu i z jedné adresy je omezený.
 * Vyřešit (`int.docFeedback:resolve`, mimo transakci): odpověď zákazníkovi e-mailem a dokončení úkolu workflow.
 */
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { isEmail } from "@/core/edt";
import { UserError, type ActionOutcome, type RecordData } from "@/core/module";
import { ADMIN } from "@/core/security";
import { registry } from "@/registry";
import { prisma, withTenant } from "./db";
import { inTenant, type Ctx } from "./data";
import { getT } from "./i18n";
import { sendMail } from "./mail";
import { companyModules } from "./modules";
import { publicUrl } from "./system-mail";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{30,60}$/;
export const FEEDBACK_DAYS = 90;
const MAX_PER_MAIL = 5;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Nový klíč odkazu: do e-mailu klíč, do DB otisk. */
export function newFeedbackKey(): { token: string; hash: string } {
  const token = randomBytes(24).toString("base64url");
  return { token, hash: sha(token) };
}

export const feedbackUrl = (tenantId: string, token: string) => `${publicUrl()}/doklad/${tenantId}/${token}`;

/** Text a tlačítko do e-mailu (odstavec „[popisek](odkaz)“ vykreslí šablona jako tlačítko). */
export function feedbackMailBlock(t: (l: string, p?: Record<string, string>) => string, url: string): string {
  const host = new URL(url).host;
  return `${t("@INT:FbMailIntro")}\n\n[${t("@INT:FbMailButton")}](${url})\n\n${t("@INT:FbMailLinkNote", { host })}`;
}

// brzda: z jedné adresy nejvýš 10 odeslání za hodinu (na instanci)
const hits = new Map<string, number[]>();
function tooMany(key: string) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((x) => x > now - 3_600_000);
  list.push(now);
  hits.set(key, list);
  return list.length > 10;
}

interface Loaded {
  ctx: Ctx;
  mail: RecordData;
}

async function load(tenantId: string, token: string, client: PrismaClient): Promise<Loaded | null> {
  if (!UUID.test(tenantId) || !TOKEN.test(token)) return null;
  const tenant = await client.sysTenant.findUnique({ where: { id: tenantId }, include: { modules: true } });
  if (!tenant) return null;
  const row = await withTenant(tenantId, (tx) => tx.intMail.findFirst({ where: { tenantId, feedbackKey: sha(token), status: "sent" }, select: { id: true, companyId: true } }), client);
  if (!row) return null;
  const ctx: Ctx = {
    tenantId,
    companyId: row.companyId,
    // ne skutečný uživatel: původce připomínky určí workflow podle toho, kdo doklad odeslal
    userId: tenantId,
    userName: "Připomínka k dokladu",
    role: "admin",
    perms: ADMIN,
    modules: await companyModules(tenantId, row.companyId, tenant.modules.map((m) => m.moduleId), client),
    extensions: new Set(),
    lang: "cs",
  };
  if (!ctx.modules.has("int")) return null;
  const mail = await inTenant(ctx, (s) => s.sys().api().get("int.mail", row.id), client);
  return mail ? { ctx, mail } : null;
}

export interface FeedbackPage {
  state: "ok" | "expired";
  company: string;
  title: string;
  docNum: string;
  rows: { label: string; value: string }[];
  sentTo: string;
  sentAt: string;
  replyEmail: string;
  earlier: { at: string; comment: string }[];
}

const fmtDate = (v: unknown) => (v ? new Date(String(v).length === 10 ? `${v}T12:00:00Z` : String(v)).toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague" }) : "");

const expired = (mail: RecordData) => !mail.sentAt || Date.now() - new Date(String(mail.sentAt)).getTime() > FEEDBACK_DAYS * 86_400_000;

/** Údaje stránky; null = neplatný odkaz (stránka 404). */
export async function feedbackPage(tenantId: string, token: string, client: PrismaClient = prisma): Promise<FeedbackPage | null> {
  const l = await load(tenantId, token, client);
  if (!l) return null;
  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const t = s.sys().eventCtx("int.docFeedback").t;
      const def = registry.objects.get(String(l.mail.sourceObject ?? ""));
      const cfg = def?.mailFeedback;
      const doc = cfg && l.mail.sourceId ? await api.get(def.id, String(l.mail.sourceId)) : null;
      if (!def || !cfg || !doc) return null;
      const org = (await api.find("org.entity", {}, { take: 1 }).catch(() => []))[0];
      const company = await api.get("sys.company", String(l.ctx.companyId));
      const rows: { label: string; value: string }[] = [];
      for (const f of cfg.fields) {
        const fd = def.fields[f];
        if (!fd || doc[f] === null || doc[f] === undefined || doc[f] === "") continue;
        let value = String(doc[f]);
        if (fd.edt.kind === "date" || fd.edt.kind === "datetime") value = fmtDate(doc[f]);
        else if (fd.edt.kind === "ref" && fd.edt.refObject) value = String((await api.get(fd.edt.refObject, String(doc[f])))?.code ?? "");
        else if (fd.edt.kind === "decimal") value = Number(doc[f]).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        rows.push({ label: t(String(fd.label ?? fd.edt.label)), value });
      }
      const docNum = String(doc[cfg.numField] ?? "");
      const earlier = await api.find("int.docFeedback", { mailId: l.mail.id }, { take: 20, orderBy: { submittedAt: "asc" } });
      const to = String(l.mail.mailTo ?? "").split(/[;,]/)[0]?.trim() ?? "";
      return {
        state: expired(l.mail) ? "expired" : "ok",
        company: String(org?.tradeName || org?.legalName || company?.name || ""),
        title: `${t(def.label)} ${docNum}`,
        docNum,
        rows,
        sentTo: String(l.mail.mailTo ?? ""),
        sentAt: fmtDate(l.mail.sentAt),
        replyEmail: to,
        earlier: earlier.map((e) => ({ at: fmtDate(e.submittedAt), comment: String(e.comment ?? "") })),
      };
    },
    client,
  );
}

export type FeedbackResult = { ok: true; message: string } | { ok: false; error: string };

/** Odeslat připomínku: záznam (workflow → úkol) + potvrzení zákazníkovi. */
export async function submitFeedback(tenantId: string, token: string, input: { comment: string; replyEmail: string }, ip: string, client: PrismaClient = prisma): Promise<FeedbackResult | null> {
  const l = await load(tenantId, token, client);
  if (!l) return null;
  const t = await getT("cs", tenantId);
  if (expired(l.mail)) return { ok: false, error: t("@INT:FbPageExpired") };
  const comment = String(input.comment ?? "").trim().slice(0, 4000);
  const replyEmail = String(input.replyEmail ?? "").trim().toLowerCase();
  if (!comment) return { ok: false, error: t("@INT:FbPageEmpty") };
  if (!isEmail(replyEmail)) return { ok: false, error: t("@SYS:InvalidEmail") };
  if (tooMany(`ip:${sha(ip)}`)) return { ok: false, error: t("@INT:FbPageTooMany") };
  const def = registry.objects.get(String(l.mail.sourceObject ?? ""));
  if (!def?.mailFeedback) return null;
  const created = await inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      if ((await api.find("int.docFeedback", { mailId: l.mail.id }, { take: MAX_PER_MAIL + 1 })).length >= MAX_PER_MAIL) return null;
      const doc = await api.get(def.id, String(l.mail.sourceId));
      const docNum = String(doc?.[def.mailFeedback!.numField] ?? l.mail.reference ?? "");
      const fb = await api.create("int.docFeedback", {
        docNum: docNum.slice(0, 20),
        refObject: def.id,
        refId: String(l.mail.sourceId),
        mailId: l.mail.id,
        sentTo: String(l.mail.mailTo ?? "").split(/[;,]/)[0]?.trim().slice(0, 254) || null,
        replyEmail,
        comment,
        submittedAt: new Date().toISOString(),
        status: "new",
      });
      // potvrzení zákazníkovi: koncept pošty firmy (odeslání až po uložení, mimo transakci)
      const ack = await api.create("int.mail", {
        mailTo: replyEmail,
        subject: t("@INT:FbAckSubject", { doc: docNum }).slice(0, 250),
        body: t("@INT:FbAckBody", { doc: docNum, comment }),
        status: "draft",
        reference: `${t("@INT:Fb")} ${docNum}`.slice(0, 250),
        sourceObject: "int.docFeedback",
        sourceId: String(fb.id),
      } as RecordData);
      return { fb, ackId: String(ack.id) };
    },
    client,
  );
  if (!created) return { ok: false, error: t("@INT:FbPageTooMany") };
  await sendMail(l.ctx, created.ackId, client).catch((e) => console.error("[doc-feedback] potvrzení zákazníkovi", e));
  return { ok: true, message: t("@INT:FbPageThanks", { email: replyEmail }) };
}

/** Vyřešeno a odpovědět: e-mail zákazníkovi s odpovědí, stav Vyřešeno, úkol workflow hotový. */
export async function resolveFeedback(ctx: Ctx, id: string, client: PrismaClient = prisma): Promise<ActionOutcome> {
  const prep = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const t = s.sys().eventCtx("int.docFeedback").t;
      const fb = await api.get("int.docFeedback", id);
      if (!fb) throw new UserError("@SYS:NotFound");
      if (fb.status !== "new") throw new UserError("@SYS:Locked");
      const resolution = String(fb.resolution ?? "").trim();
      if (!resolution) throw new UserError("@SYS:FixErrors", {}, { resolution: "@INT:FbNeedResolution" });
      const doc = String(fb.docNum ?? "");
      const m = await api.create("int.mail", {
        mailTo: String(fb.replyEmail ?? fb.sentTo ?? ""),
        subject: t("@INT:FbReplySubject", { doc }).slice(0, 250),
        body: t("@INT:FbReplyBody", { doc, resolution }),
        status: "draft",
        reference: `${t("@INT:Fb")} ${doc}`.slice(0, 250),
        sourceObject: "int.docFeedback",
        sourceId: id,
      } as RecordData);
      return { mailId: String(m.id) };
    },
    client,
  );
  const sent = await sendMail(ctx, prep.mailId, client);
  await inTenant(
    ctx,
    async (s) => {
      const sys = s.sys();
      await sys.api().update("int.docFeedback", id, { status: "resolved", resolvedAt: new Date().toISOString(), replyMailId: prep.mailId });
      // úkol workflow k připomínce hotový → běh workflow skončí
      for (const w of await sys.find("wf.workItem", { refObject: "int.docFeedback", refId: id, status: "open" }, 20)) await sys.action("wf.workItem", String(w.id), "done", undefined, false, { workflow: true });
    },
    client,
  );
  const t = await getT(ctx.lang === "en" ? "en" : "cs", ctx.tenantId);
  return { message: sent.test ? t("@INT:MailTestSentTo", { to: sent.testTo ?? "—" }) : t("@INT:MailSentTo", { to: sent.to.join(", ") }) };
}
