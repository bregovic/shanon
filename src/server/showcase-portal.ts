/**
 * Prezentační stránka (int.portal účel „showcase“) — veřejná část na PROD, bez přihlášení.
 *
 * Slogan (název stránky), popis, přednosti, video a tlačítko „Mám zájem“: zájemce vyplní jméno, e-mail a IČO →
 * žádost `int.demoRequest` + potvrzovací e-mail (bez potvrzení by šlo zakládat organizace na cizí e-maily) →
 * po potvrzení PROD zavolá TEST (`/api/demo/provision`, klíč `SHANON_DEMO_KEY`), ten založí zkušební organizaci
 * z ARES a vrátí odkaz na nastavení hesla → PROD pošle pozvánku a upozorní firmu portálu.
 * Limity: žádosti z jedné adresy za hodinu (`ipHourLimit`) a za den na portál (`dailyLimit`), past na roboty v route.
 */
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { aresByIco } from "@/modules/gab/ares";
import { notify } from "@/modules/sys/notify";
import { prisma } from "./db";
import { inTenant } from "./data";
import { videoUrl } from "./help";
import { getT } from "./i18n";
import { demoConfirmMail, demoInviteMail } from "./mail-templates";
import { loadPortal, portalDesign, type PortalDesign } from "./supplier-portal";
import { envUrls, publicUrl, sendSystemMail } from "./system-mail";

/** Hodin na potvrzení žádosti. */
const CONFIRM_HOURS = 48;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export interface ShowcaseInfo {
  design: PortalDesign;
  companyName: string;
  title: string;
  intro: string;
  features: string[];
  video: string | null;
  cta: string;
  labels: Record<"formTitle" | "formIntro" | "name" | "regNo" | "email" | "consent" | "send" | "sent", string>;
}

export async function showcaseInfo(tenant: string, token: string, client: PrismaClient = prisma): Promise<ShowcaseInfo | null> {
  const l = await loadPortal(tenant, token, client);
  if (!l || l.portal.purpose !== "showcase") return null;
  const t = await getT("cs", l.ctx.tenantId);
  const p = l.portal;
  return {
    design: await portalDesign(l, tenant, token, client),
    companyName: l.companyName,
    title: String(p.title ?? "") || l.companyName,
    intro: String(p.intro ?? ""),
    features: String(p.showcaseFeatures ?? "").split(/\r?\n/).map((x) => x.replace(/^[-–•*]\s*/, "").trim()).filter(Boolean).slice(0, 12),
    video: videoUrl(String(p.showcaseVideo ?? "").trim() || undefined),
    cta: String(p.ctaLabel ?? "") || t("@INT:ShowcaseDefaultCta"),
    labels: {
      formTitle: t("@INT:ShowcaseFormTitle"),
      formIntro: t("@INT:ShowcaseFormIntro"),
      name: t("@INT:ShowcaseName"),
      regNo: t("@INT:ShowcaseRegNo"),
      email: t("@INT:ShowcaseEmail"),
      consent: t("@INT:ShowcaseConsent"),
      send: t("@INT:ShowcaseSend"),
      sent: t("@INT:ShowcaseSent"),
    },
  };
}

export type ShowcaseResult = { ok: true; message: string } | { ok: false; error: string };

/** Žádost o demo: kontrola, limity, IČO v ARES, žádost + potvrzovací e-mail. */
export async function showcaseRequest(
  tenant: string,
  token: string,
  input: { name: string; email: string; regNo: string; consent: boolean },
  ip: string,
  client: PrismaClient = prisma,
): Promise<ShowcaseResult | null> {
  const l = await loadPortal(tenant, token, client);
  if (!l || l.portal.purpose !== "showcase") return null;
  const t = await getT("cs", l.ctx.tenantId);
  const name = String(input.name ?? "").trim().slice(0, 120);
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 254);
  const regNo = String(input.regNo ?? "").replace(/\s/g, "");
  if (name.length < 2) return { ok: false, error: `${t("@INT:ShowcaseName")}: ${t("@SYS:Required")}` };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: t("@SYS:InvalidEmail") };
  // IČO nepovinné: bez něj dostane zájemce ukázkovou firmu
  if (regNo && !/^\d{6,8}$/.test(regNo)) return { ok: false, error: t("@INT:DemoBadRegNo") };
  if (!input.consent) return { ok: false, error: t("@INT:ShowcaseConsent") };
  const ipHash = sha(`${l.ctx.tenantId}|${ip}`).slice(0, 32);
  const p = l.portal;
  const hourAgo = new Date(Date.now() - 3600_000);
  const dayAgo = new Date(Date.now() - 86_400_000);
  const [fromIp, today] = await inTenant(
    l.ctx,
    async (s) => [
      (await s.sys().api().find("int.demoRequest", { ipHash, requestedAt: { gte: hourAgo } }, { take: 100 })).length,
      (await s.sys().api().find("int.demoRequest", { portalId: String(p.id), requestedAt: { gte: dayAgo } }, { take: 1000 })).length,
    ],
    client,
  );
  if (fromIp >= Math.min(Number(p.ipHourLimit ?? 10) || 10, 10) || today >= (Number(p.dailyLimit ?? 100) || 100)) return { ok: false, error: t("@INT:ShowcaseTooMany") };
  const ico = regNo ? regNo.padStart(8, "0") : "";
  const ares = ico ? await aresByIco(ico).catch(() => null) : null;
  if (ico && !ares) return { ok: false, error: "Firmu s tímto IČO jsme v ARES nenašli." };
  const secret = randomBytes(24).toString("base64url");
  await inTenant(
    l.ctx,
    (s) =>
      s.sys().api().create("int.demoRequest", {
        portalId: p.id,
        name,
        email,
        regNo: ico || null,
        companyName: (ares ? String(ares.name ?? "") : t("@INT:DemoSampleCompany")).slice(0, 120),
        status: "new",
        tokenHash: sha(secret),
        expiresAt: new Date(Date.now() + CONFIRM_HOURS * 3600_000).toISOString(),
        ipHash,
        requestedAt: new Date().toISOString(),
      }),
    client,
  );
  const link = `${publicUrl()}/portal/${encodeURIComponent(tenant)}/${encodeURIComponent(token)}/demo?t=${secret}`;
  const mail = demoConfirmMail(t, { name, company: ares ? String(ares.name ?? ico) : t("@INT:DemoSampleCompany"), link, hours: CONFIRM_HOURS });
  const sent = await sendSystemMail({ to: email, ...mail, log: { tenantId: l.ctx.tenantId, companyId: l.ctx.companyId, kind: "demo" } }).catch((e) => {
    console.error("žádost o demo – potvrzovací e-mail", e);
    return false;
  });
  if (!sent) return { ok: false, error: t("@SYS:MailFailed", { error: "e-mail se nepodařilo odeslat" }) };
  return { ok: true, message: t("@INT:ShowcaseSent", { email }) };
}

export interface DemoConfirmView {
  design: PortalDesign;
  title: string;
  state: "ready" | "done" | "invalid";
  company: string;
  email: string;
  labels: Record<"title" | "text" | "button" | "done" | "invalid", string>;
}

/** Stránka potvrzení (odkaz z e-mailu): co se potvrzuje — samotné založení až tlačítkem (POST). */
export async function demoConfirmView(tenant: string, token: string, secret: string, client: PrismaClient = prisma): Promise<DemoConfirmView | null> {
  const l = await loadPortal(tenant, token, client);
  if (!l || l.portal.purpose !== "showcase") return null;
  const t = await getT("cs", l.ctx.tenantId);
  const r = await findRequest(l.ctx, secret, client);
  const state = !r ? "invalid" : r.status === "done" ? "done" : r.status === "new" && new Date(String(r.expiresAt)) > new Date() ? "ready" : "invalid";
  const company = String(r?.companyName ?? r?.regNo ?? "");
  const email = String(r?.email ?? "");
  return {
    design: await portalDesign(l, tenant, token, client),
    title: String(l.portal.title ?? "") || l.companyName,
    state,
    company,
    email,
    labels: {
      title: t("@INT:ShowcaseConfirmTitle"),
      text: t("@INT:ShowcaseConfirmText", { company }),
      button: t("@INT:ShowcaseConfirmButton"),
      done: t("@INT:ShowcaseConfirmDone", { email }),
      invalid: t("@INT:ShowcaseConfirmInvalid"),
    },
  };
}

async function findRequest(ctx: Parameters<typeof inTenant>[0], secret: string, client: PrismaClient) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(secret)) return null;
  const [r] = await inTenant(ctx, (s) => s.sys().api().find("int.demoRequest", { tokenHash: sha(secret) }, { take: 1 }), client);
  return r ?? null;
}

/**
 * Potvrzení: žádost → potvrzená (jednou), TEST založí organizaci, PROD pošle pozvánku a upozorní firmu portálu.
 * Síť mimo transakci; výsledek (hotovo / chyba) se zapíše k žádosti.
 */
export async function confirmDemo(tenant: string, token: string, secret: string, client: PrismaClient = prisma, fetchImpl: typeof fetch = fetch): Promise<ShowcaseResult | null> {
  const l = await loadPortal(tenant, token, client);
  if (!l || l.portal.purpose !== "showcase") return null;
  const t = await getT("cs", l.ctx.tenantId);
  // jednou: z „čeká na potvrzení“ do „potvrzená“ (druhé kliknutí / obnovení stránky nic nezaloží)
  const req = await inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const [r] = /^[A-Za-z0-9_-]{20,64}$/.test(secret) ? await api.find("int.demoRequest", { tokenHash: sha(secret) }, { take: 1 }) : [];
      if (!r || r.status !== "new" || new Date(String(r.expiresAt)) <= new Date()) return r?.status === "done" ? { done: r } : null;
      return { fresh: await api.update("int.demoRequest", String(r.id), { status: "confirmed", confirmedAt: new Date().toISOString() }) };
    },
    client,
  );
  if (!req) return { ok: false, error: t("@INT:ShowcaseConfirmInvalid") };
  if ("done" in req) return { ok: true, message: t("@INT:ShowcaseConfirmDone", { email: String(req.done!.email) }) };
  const r = req.fresh!;
  const fail = async (error: string) => {
    await inTenant(
      l.ctx,
      async (s) => {
        await s.sys().api().update("int.demoRequest", String(r.id), { status: "failed", message: error.slice(0, 255) });
        await notify(s.sys().api(), { kind: "warning", title: "@INT:DemoNoticeFailed", params: { email: String(r.email), error: error.slice(0, 80) }, href: `/int/demoRequest?focus=${r.id}` });
      },
      client,
    );
    return { ok: false as const, error: t("@INT:ShowcaseConfirmFailed", { error }) };
  };
  const { test } = envUrls();
  const key = process.env.SHANON_DEMO_KEY;
  if (!test || !key) return fail("zkušební prostředí není nastavené (SHANON_TEST_URL, SHANON_DEMO_KEY)");
  let out: { ok: boolean; error?: string; link?: string; companyName?: string; tenantCode?: string; until?: string } | null = null;
  try {
    const res = await fetchImpl(`${test}/api/demo/provision`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ regNo: r.regNo, email: r.email, name: r.name }),
      signal: AbortSignal.timeout(150_000),
    });
    out = (await res.json().catch(() => null)) as typeof out;
    if (!res.ok && !out) out = { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    out = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (!out?.ok || !out.link) return fail(out?.error ?? "?");
  const company = out.companyName || String(r.companyName ?? r.regNo);
  const days = Math.max(1, Math.round((new Date(out.until ?? Date.now()).getTime() - Date.now()) / 86_400_000));
  const mail = demoInviteMail(t, { name: String(r.name), email: String(r.email), company, link: out.link, days, testUrl: test });
  const sent = await sendSystemMail({ to: String(r.email), ...mail, log: { tenantId: l.ctx.tenantId, companyId: l.ctx.companyId, kind: "demo" } }).catch(() => false);
  await inTenant(
    l.ctx,
    async (s) => {
      await s.sys().api().update("int.demoRequest", String(r.id), {
        status: sent ? "done" : "failed",
        message: sent ? null : "pozvánku se nepodařilo odeslat",
        companyName: company.slice(0, 120),
        tenantCode: out!.tenantCode?.slice(0, 40) ?? null,
        demoUntil: out!.until ?? null,
      });
      await notify(s.sys().api(), { kind: "info", title: "@INT:DemoNotice", params: { name: String(r.name), company }, href: `/int/demoRequest?focus=${r.id}` });
    },
    client,
  );
  if (!sent) return { ok: false, error: t("@INT:ShowcaseConfirmFailed", { error: "pozvánku se nepodařilo odeslat" }) };
  return { ok: true, message: t("@INT:ShowcaseConfirmDone", { email: String(r.email) }) };
}
