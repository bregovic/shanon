/**
 * Testování a vývoj → Prezentace a pozvánky (jen superuživatel): odkaz na prezentační stránku (int.portal účel „showcase“),
 * video a zvací e-mail na jednu nebo víc adres. Pošta jde systémovou poštou (`sendSystemMail`), každá adresa zvlášť
 * (příjemci o sobě nevědí). Prezentace se hledá v aktuální firmě, jinak v ostatních firmách organizace.
 */
import "server-only";
import { UserError } from "@/core/module";
import type { AppSession } from "./auth";
import { inTenant, type Ctx } from "./data";
import { videoUrl } from "./help";
import { getT } from "./i18n";
import { showcaseInviteMail } from "./mail-templates";
import { companyModules } from "./modules";
import { publicUrl, sendSystemMail } from "./system-mail";

/** nejvýš tolik adres v jednom odeslání */
export const INVITE_MAX = 30;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;

export interface ShowcaseTarget {
  company: string;
  title: string;
  intro: string;
  features: string[];
  url: string;
  video: string | null;
  cta: string;
}

/** Prezentace organizace: nejdřív aktuální firma, pak ostatní (první aktivní portál účelu showcase s adresou). */
export async function showcaseTarget(s: AppSession): Promise<ShowcaseTarget | null> {
  const order = [...s.companies].sort((a, b) => (a.id === s.ctx.companyId ? -1 : b.id === s.ctx.companyId ? 1 : 0));
  const t = await getT(s.lang, s.ctx.tenantId);
  for (const c of order) {
    const modules = c.id === s.ctx.companyId ? s.ctx.modules : await companyModules(s.ctx.tenantId, c.id, []);
    if (!modules.has("int")) continue;
    const ctx: Ctx = { ...s.ctx, companyId: c.id, modules };
    const [p] = await inTenant(ctx, (x) => x.sys().api().find("int.portal", { purpose: "showcase", active: true }, { take: 1 }));
    if (!p?.publicUrl) continue;
    return {
      company: c.name,
      title: String(p.title ?? "") || c.name,
      intro: String(p.intro ?? ""),
      features: String(p.showcaseFeatures ?? "").split(/\r?\n/).map((x) => x.replace(/^[-–•*]\s*/, "").trim()).filter(Boolean).slice(0, 12),
      // adresa portálu se ukládá bez serveru (/zkratka/portal) — do e-mailu vždy celá
      url: /^https?:\/\//.test(String(p.publicUrl)) ? String(p.publicUrl) : `${publicUrl()}${String(p.publicUrl)}`,
      video: videoUrl(String(p.showcaseVideo ?? "").trim() || undefined),
      cta: String(p.ctaLabel ?? "") || t("@INT:ShowcaseDefaultCta"),
    };
  }
  return null;
}

/** Adresy z textu (čárka, středník, mezera, řádek; i „Jméno <adresa>“) — bez duplicit; neplatné zvlášť. */
export function parseRecipients(text: string): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  // „Jméno <adresa>“ = jen adresa; jinak každé slovo zvlášť
  const parts = String(text ?? "")
    .split(/[,;\r\n]+/)
    .flatMap((x) => (/<[^>]+>/.test(x) ? [/<([^>]+)>/.exec(x)![1]] : x.split(/\s+/)));
  for (const raw of parts) {
    const v = raw.trim().toLowerCase();
    if (!v) continue;
    if (!EMAIL.test(v) || v.length > 254) invalid.push(raw.trim());
    else if (!emails.includes(v)) emails.push(v);
  }
  return { emails, invalid };
}

export interface InviteResult {
  email: string;
  ok: boolean;
  error?: string;
}

/** Zvací e-mail na prezentaci: každému příjemci zvlášť, výsledek po adresách. */
export async function sendShowcaseInvites(s: AppSession, input: { recipients: string; note?: string }): Promise<InviteResult[]> {
  if (!s.superUser) throw new UserError("@SYS:NoAccess");
  const t = await getT("cs", s.ctx.tenantId);
  const target = await showcaseTarget(s);
  if (!target) throw new UserError("@QA:InviteNoShowcase");
  const { emails, invalid } = parseRecipients(input.recipients);
  if (invalid.length) throw new UserError("@QA:InviteInvalid", { list: invalid.slice(0, 5).join(", ") });
  if (!emails.length) throw new UserError("@QA:InviteNoRecipients");
  if (emails.length > INVITE_MAX) throw new UserError("@QA:InviteTooMany", { max: String(INVITE_MAX) });
  const mail = showcaseInviteMail(t, { ...target, note: String(input.note ?? "").trim().slice(0, 1000), inviter: s.ctx.userName ?? "" });
  const out: InviteResult[] = [];
  for (const email of emails) {
    try {
      await sendSystemMail({ to: email, ...mail, log: { tenantId: s.ctx.tenantId, companyId: s.ctx.companyId, userId: s.ctx.userId, kind: "showcase" } });
      out.push({ email, ok: true });
    } catch (e) {
      out.push({ email, ok: false, error: e instanceof UserError ? t(e.label, e.params) : e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
