/**
 * Odkaz ke sdílení (`FieldDef.share`) e-mailem z aplikace: jedna i víc adres (středník, čárka, řádek), každému adresátovi
 * zvlášť (o sobě nevědí). Pošta firmy (`int.mail` + `sendMail`): hlavička s firmou, odkaz jako tlačítko, záznam v Poště
 * a protokolu, na testu pojistka ostré pošty. Texty podle hodnoty pole (`share.by`, portál podle účelu).
 */
import "server-only";
import { isEmail } from "@/core/edt";
import { can } from "@/core/security";
import { UserError, type RecordData } from "@/core/module";
import type { FieldDef } from "@/core/object";
import { mailingListEmails } from "@/modules/gab/mailing-list";
import { registry } from "@/registry";
import { getRecord, inTenant, listRecords, type Ctx } from "./data";
import { getT } from "./i18n";
import { sendMail } from "./mail";
import { publicUrl } from "./system-mail";

/**
 * E-maily záznamu adresáře (Poslat e-mailem → Z adresáře): kontakty druhu e-mail
 * a e-mail subjektu. Čte se s právy uživatele (bez práva na adresář chyba).
 */
export async function subjectEmails(ctx: Ctx, subjectId: string): Promise<{ name: string; emails: string[] }> {
  const s = await getRecord(ctx, "gab.subject", subjectId);
  if (!s) throw new UserError("@SYS:NotFound");
  const contacts = (await listRecords(ctx, "gab.contact", { filter: { subjectId, kind: "email" }, pageSize: 500 })).rows;
  const all = [String(s.email ?? ""), ...contacts.map((c) => String(c.value ?? ""))].map((x) => x.trim().toLowerCase()).filter((x) => isEmail(x));
  return { name: String(s.name ?? ""), emails: [...new Set(all)] };
}

/** E-maily distribučního seznamu (bez odhlášených) — jen s právem číst seznamy, jinak chyba. */
export async function listEmails(ctx: Ctx, listId: string): Promise<{ name: string; emails: string[] }> {
  if (!can(ctx.perms, "gab.mailingList", "read")) throw new UserError("@SYS:NoAccess");
  return inTenant(ctx, (s) => mailingListEmails(s.sys().api(), listId));
}

/** nejvýš tolik adres v jednom odeslání */
export const SHARE_MAX = 50;

export interface ShareDraft {
  subject: string;
  body: string;
  url: string;
  /** předvyplnění adresáti z rozesílacího seznamu záznamu (`share.listField`) */
  to: string;
}

export interface ShareSent {
  sent: string[];
  failed: { email: string; error: string }[];
  /** testovací prostředí: zprávy dostal přihlášený uživatel */
  test: boolean;
}

/** Adresy z textu: středník, čárka, mezera, řádek; i „Jméno <adresa>“. Bez duplicit, neplatné zvlášť. */
export function parseRecipients(text: string): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  const parts = String(text ?? "")
    .split(/[,;\r\n]+/)
    .flatMap((x) => (/<[^>]+>/.test(x) ? [/<([^>]+)>/.exec(x)![1]] : x.split(/\s+/)));
  for (const raw of parts) {
    const v = raw.trim().toLowerCase();
    if (!v) continue;
    if (!isEmail(v) || v.length > 254) invalid.push(raw.trim());
    else if (!emails.includes(v)) emails.push(v);
  }
  return { emails, invalid };
}

/** Odstavec tvořený jen odkazem → `[popisek](odkaz)` (v e-mailu tlačítko). */
export function withButton(body: string, url: string, label: string): string {
  return body
    .split(/(\n{2,})/)
    .map((p) => (p.trim() === url ? `[${label}](${url})` : p))
    .join("");
}

function shareField(objectId: string, field: string): FieldDef {
  const f = registry.objects.get(objectId)?.fields[field];
  if (!f?.share) throw new UserError("@SYS:NotFound");
  return f;
}

async function load(ctx: Ctx, objectId: string, id: string, field: string) {
  const f = shareField(objectId, field);
  // právo číst záznam = právo jeho odkaz poslat dál
  const rec = await getRecord(ctx, objectId, id);
  if (!rec) throw new UserError("@SYS:NotFound");
  const raw = String(rec[field] ?? "").trim();
  if (!raw) throw new UserError("@SYS:ShareNoLink");
  const url = /^https?:\/\//.test(raw) ? raw : `${publicUrl()}${raw.startsWith("/") ? "" : "/"}${raw}`;
  const texts = (f.share!.by && f.share!.by.texts[String(rec[f.share!.by.field] ?? "")]) || f.share!;
  return { rec, url, texts };
}

async function companyName(ctx: Ctx): Promise<string> {
  return inTenant(ctx, async (s) => {
    const api = s.sys().api();
    const org = ctx.modules.has("org") ? (await api.find("org.entity", {}, { take: 1 }).catch(() => []))[0] : null;
    const company = ctx.companyId ? await api.get("sys.company", ctx.companyId) : null;
    return String(org?.tradeName || org?.legalName || company?.name || "");
  });
}

const fill = (x: string, p: Record<string, string>) => x.replace(/\{(\w+)\}/g, (m, k: string) => p[k] ?? m);

/** Předvyplněný předmět a text e-mailu (adresa, firma, nadpis záznamu). */
export async function shareMailDraft(ctx: Ctx, objectId: string, id: string, field: string): Promise<ShareDraft> {
  const { rec, url, texts } = await load(ctx, objectId, id, field);
  const t = await getT(ctx.lang ?? "cs", ctx.tenantId);
  const company = await companyName(ctx);
  const p = { url, company, title: String(rec.title || rec.name || company) };
  // distribuční seznam na záznamu (portál: Vedoucí…) = výchozí adresáti; bez práva na adresář prázdné
  const listId = shareField(objectId, field).share!.listField ? String(rec[shareField(objectId, field).share!.listField!] ?? "") : "";
  const to = listId ? ((await listEmails(ctx, listId).catch(() => null))?.emails ?? []).join("; ") : "";
  return { subject: fill(t(texts.subject), p), body: fill(t(texts.body), p), url, to };
}

/** Odeslání: každému adresátovi vlastní e-mail z pošty firmy; výsledek po adresách. */
export async function sendShareMail(ctx: Ctx, objectId: string, id: string, field: string, input: { to: string; subject: string; body: string }): Promise<ShareSent> {
  if (!ctx.modules.has("int")) throw new UserError("@INT:MailNoConnection");
  const { rec, url, texts } = await load(ctx, objectId, id, field);
  const { emails, invalid } = parseRecipients(input.to);
  if (invalid.length) throw new UserError("@SYS:ShareInvalid", { list: invalid.slice(0, 5).join(", ") });
  if (!emails.length) throw new UserError("@SYS:ShareNoRecipients");
  if (emails.length > SHARE_MAX) throw new UserError("@SYS:ShareTooMany", { max: String(SHARE_MAX) });
  const subject = String(input.subject ?? "").trim().slice(0, 250);
  let body = String(input.body ?? "").replace(/\r\n/g, "\n").trim().slice(0, 8000);
  if (!subject) throw new UserError("@SYS:ShareNoSubject");
  const t = await getT(ctx.lang ?? "cs", ctx.tenantId);
  // odkaz v textu chybí = doplnit na konec; samostatný odkaz = tlačítko
  if (!body.includes(url)) body = `${body}\n\n${url}`;
  body = withButton(body, url, t(texts.button ?? "@SYS:ShareButton"));
  const ref = String(rec.title || rec.name || subject).slice(0, 200);
  const ids = await inTenant(ctx, async (s) => {
    const api = s.sys().api();
    const out: [string, string][] = [];
    for (const email of emails)
      out.push([email, String((await api.create("int.mail", { mailTo: email, subject, body, status: "draft", reference: ref, sourceObject: objectId, sourceId: id } as RecordData)).id)]);
    return out;
  });
  const res: ShareSent = { sent: [], failed: [], test: false };
  for (const [email, mailId] of ids) {
    try {
      const r = await sendMail(ctx, mailId);
      res.sent.push(email);
      if (r.test) res.test = true;
    } catch (e) {
      res.failed.push({ email, error: e instanceof UserError ? t(e.label, e.params) : e instanceof Error ? e.message : String(e) });
    }
  }
  return res;
}
