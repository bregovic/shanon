/**
 * Dodavatelský portál — veřejná část (bez přihlášení).
 *
 * Odkaz /portal/<tenant>/<klíč> → nastavení `int.portal` (zapnuté, klíč sedí). Soubory se po kontrole
 * (druh podle obsahu, velikost, počet, limity za hodinu z adresy a za den) uloží jako Doklady ke
 * zpracování (`int.document`, zdroj portál) s přílohou v úložišti tenanta. Vytěžení dělá dávka
 * (Vytěžit automaticky), zalistování vždy schvaluje člověk. Každý pokus jde do protokolu.
 */
import "server-only";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type RecordData } from "@/core/module";
import { ADMIN } from "@/core/security";
import { notify } from "@/modules/sys/notify";
import { sniffPortalFile, PORTAL_CAPS } from "@/modules/int/portal";
import { prisma, withTenant } from "./db";
import { companyModules } from "./modules";
import { inTenant, type Ctx } from "./data";
import { addFile, readFile } from "./docuref";
import { getT } from "./i18n";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

export type PortalKind = "invoice" | "advance" | "order" | "other";
const TARGET: Record<PortalKind, string> = { invoice: "apInvoice", advance: "apAdvance", order: "apOrder", other: "auto" };

/** Vzhled veřejné stránky portálu (barvy, pozadí, logo) – společný pro doklady i smlouvy. */
export interface PortalDesign {
  accent: string | null;
  accent2: string | null;
  background: "gradient" | "solid" | "photo" | "light";
  corners: "rounded" | "square";
  logoBadge: "none" | "light" | "dark";
  logoSize: "small" | "medium" | "large";
  logoAlign: "left" | "center" | "right";
  showCompany: boolean;
  footer: string;
  logo: string | null;
  backgroundImage: string | null;
  /** fotka pozadí pro mobil (nepovinná) */
  backgroundImageMobile: string | null;
}

export interface PortalInfo {
  design: PortalDesign;
  companyName: string;
  title: string;
  intro: string;
  kinds: { value: PortalKind; label: string }[];
  requireRegNo: boolean;
  maxFileMb: number;
  maxFiles: number;
}

export interface Loaded {
  ctx: Ctx;
  portal: RecordData;
  companyName: string;
}

/** Jednoduchá adresa /<zkratka>/<portál> → tenant a klíč portálu (registr jedinečných klíčů). */
async function resolveSimple(entity: string, path: string, client: PrismaClient): Promise<{ tenantId: string; token: string } | null> {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(entity) || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(path)) return null;
  const k = await client.sysGlobalKey.findUnique({ where: { namespace_key: { namespace: "portal", key: `${entity}/${path}` } } });
  if (!k) return null;
  const p = await withTenant(k.tenantId, (tx) => (tx as unknown as { intPortal: { findFirst(a: unknown): Promise<Record<string, unknown> | null> } }).intPortal.findFirst({ where: { tenantId: k.tenantId, id: k.ownerId } }), client);
  return p?.token ? { tenantId: k.tenantId, token: String(p.token) } : null;
}

export async function loadPortal(tenantIdOrEntity: string, tokenOrPath: string, client: PrismaClient): Promise<Loaded | null> {
  // jednoduchá adresa (zkratka organizace + adresa portálu), jinak odkaz s tajným klíčem
  let tenantId = tenantIdOrEntity;
  let token = tokenOrPath;
  if (!UUID.test(tenantId)) {
    const r = await resolveSimple(tenantIdOrEntity, tokenOrPath, client);
    if (!r) return null;
    ({ tenantId, token } = r);
  }
  if (!UUID.test(tenantId) || !TOKEN.test(token)) return null;
  const tenant = await client.sysTenant.findUnique({ where: { id: tenantId }, include: { modules: true, users: { where: { role: "admin" }, take: 1 } } });
  if (!tenant || !tenant.modules.some((m) => m.moduleId === "int")) return null;
  const found = await withTenant(
    tenantId,
    async (tx) => {
      const p = await (tx as unknown as { intPortal: { findFirst(a: unknown): Promise<Record<string, unknown> | null> } }).intPortal.findFirst({ where: { tenantId, token, active: true } });
      if (!p) return null;
      const c = await tx.sysCompany.findFirst({ where: { id: String(p.companyId), tenantId } });
      return c ? { p, company: c } : null;
    },
    client,
  );
  if (!found) return null;
  const modules = await companyModules(tenantId, String(found.p.companyId), tenant.modules.map((m) => m.moduleId), client);
  if (!modules.has("int")) return null; // Integrace není v agendě firmy portálu
  const ctx: Ctx = {
    tenantId,
    companyId: String(found.p.companyId),
    userId: String(found.p.createdBy ?? tenant.users[0]?.id ?? tenantId),
    userName: "Dodavatelský portál",
    role: "admin",
    perms: ADMIN,
    modules,
    extensions: new Set(),
    lang: "cs",
  };
  const portal = await inTenant(ctx, (s) => s.sys().api().get("int.portal", String(found.p.id)), client);
  return portal ? { ctx, portal, companyName: found.company.name } : null;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Vzhled z nastavení portálu; obrázky přes /api/portal/<adresa>/img/… (jen logo a pozadí portálu, ne jiné soubory). */
export async function portalDesign(l: Loaded, tenant: string, token: string, client: PrismaClient = prisma): Promise<PortalDesign> {
  return designOf(l.portal, `/api/portal/${encodeURIComponent(tenant)}/${encodeURIComponent(token)}/img`, (l.portal.logo as string) || (await entityLogo(l, client)));
}

/** Vzhled ze záznamu portálu; `base` = adresa obrázků (logo, pozadí), `logoRef` = logo portálu nebo organizace. */
function designOf(p: RecordData, base: string, logoRef: string | null): PortalDesign {
  const bgs = ["gradient", "solid", "photo", "light"] as const;
  const bg = (bgs as readonly string[]).includes(String(p.background)) ? (p.background as PortalDesign["background"]) : "gradient";
  return {
    accent: HEX.test(String(p.accentColor ?? "")) ? String(p.accentColor) : null,
    accent2: HEX.test(String(p.accent2Color ?? "")) ? String(p.accent2Color) : null,
    background: bg === "photo" && !p.backgroundImage ? "gradient" : bg,
    corners: p.corners === "square" ? "square" : "rounded",
    logoBadge: p.logoBadge === "light" || p.logoBadge === "dark" ? p.logoBadge : "none",
    logoSize: p.logoSize === "small" || p.logoSize === "large" ? p.logoSize : "medium",
    logoAlign: p.logoAlign === "center" || p.logoAlign === "right" ? p.logoAlign : "left",
    showCompany: p.showCompany !== false,
    footer: String(p.footer ?? ""),
    logo: logoRef ? `${base}/logo?v=${logoRef}` : null,
    backgroundImage: bg === "photo" && p.backgroundImage ? `${base}/bg?v=${p.backgroundImage}` : null,
    backgroundImageMobile: bg === "photo" && p.backgroundImageMobile ? `${base}/bgm?v=${p.backgroundImageMobile}` : null,
  };
}

async function entityLogo(l: Loaded, client: PrismaClient): Promise<string | null> {
  const ents = await inTenant(l.ctx, (s) => s.sys().api().find("org.entity", {}, { take: 1 }), client).catch(() => []);
  return ((ents[0]?.logo as string) || null) ?? null;
}

/** Logo / fotka pozadí portálu pro veřejnou stránku (jen obrázky, ne SVG). */
export async function portalImage(tenant: string, token: string, kind: string, client: PrismaClient = prisma): Promise<{ data: Buffer; mime: string } | null> {
  const l = await loadPortal(tenant, token, client);
  if (!l) return null;
  const ref = kind === "logo" ? (l.portal.logo as string) || (await entityLogo(l, client)) : kind === "bg" ? ((l.portal.backgroundImage as string) ?? null) : kind === "bgm" ? ((l.portal.backgroundImageMobile as string) ?? null) : null;
  if (!ref) return null;
  try {
    const f = await readFile(l.ctx, ref, client);
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.mime)) return null;
    return { data: f.data, mime: f.mime };
  } catch (e) {
    if (e instanceof UserError) return null;
    throw e;
  }
}

/**
 * Aplikace Portál (`/p/<kód>`) má vzhled, nadpis a zobrazení firmy z nastavení portálu firmy (Integrace → Portály).
 * Přihlášení (firma ještě není známá) bere portál s účelem Aplikace, jinak první s vlastním vzhledem / nadpisem.
 * Obrázky přes `/api/p/<kód>/img/<portál>/<logo|bg>` — klíč portálu se do aplikace nedostane.
 */
export interface AppPortalView {
  portalId: string;
  /** přihlášení nabízí žádost o přístup */
  registration: { employee: boolean; vendor: boolean } | null;
  design: PortalDesign;
  title: string;
  intro: string;
  companyName: string;
}

export async function appPortalToken(tenantId: string, portalId: string | null, client: PrismaClient, companyId?: string | null): Promise<string | null> {
  const p = await withTenant(
    tenantId,
    async (tx) => {
      const list = await (tx as unknown as { intPortal: { findMany(a: unknown): Promise<Record<string, unknown>[]> } }).intPortal.findMany({
        where: { tenantId, active: true, purpose: { in: ["documents", "app"] }, OR: [{ appEmployees: true }, { appVendors: true }], ...(portalId ? { id: portalId } : {}), ...(companyId ? { companyId } : {}) },
        orderBy: { createdAt: "asc" },
        take: 200,
      });
      const styled = (x: Record<string, unknown>) => !!(x.title || x.logo || x.accentColor || x.showCompany === false);
      return list.find((x) => x.purpose === "app") ?? list.find(styled) ?? list[0] ?? null;
    },
    client,
  );
  return p?.token ? String(p.token) : null;
}

export async function appPortalView(tenantId: string, tenantCode: string, portalId: string | null, client: PrismaClient = prisma, companyId?: string | null): Promise<AppPortalView | null> {
  if (portalId && !UUID.test(portalId)) return null;
  // firma (pozvánka na akci): její portál; nemá-li žádný, portál organizace
  const token = (companyId ? await appPortalToken(tenantId, portalId, client, companyId) : null) ?? (await appPortalToken(tenantId, portalId, client));
  const l = token ? await loadPortal(tenantId, token, client) : null;
  if (!l) return null;
  const design = designOf(l.portal, `/api/p/${encodeURIComponent(tenantCode)}/img/${l.portal.id}`, (l.portal.logo as string) || (await entityLogo(l, client)));
  const p = l.portal;
  const registration = p.appRegistration === true && (p.appEmployees || p.appVendors) ? { employee: p.appEmployees === true, vendor: p.appVendors === true } : null;
  return { portalId: String(p.id), registration, design, title: String(l.portal.title ?? "").trim(), intro: String(l.portal.intro ?? "").trim(), companyName: design.showCompany ? l.companyName : "" };
}

/** Portál s účelem Aplikace: kód organizace a portál pro vzhled (null = běžná stránka portálu). */
export async function appEntryOf(tenant: string, token: string, client: PrismaClient = prisma): Promise<{ tenantCode: string; portalId: string } | null> {
  const l = await loadPortal(tenant, token, client);
  const p = l?.portal;
  if (!p || p.purpose !== "app" || !(p.appEmployees || p.appVendors)) return null;
  const t = await client.sysTenant.findUnique({ where: { id: l.ctx.tenantId }, select: { code: true } });
  return t ? { tenantCode: t.code, portalId: String(p.id) } : null;
}

/** Logo / pozadí portálu aplikace (jen portál s aplikací). */
export async function appPortalImage(tenantCode: string, portalId: string, kind: string, client: PrismaClient = prisma) {
  if (!UUID.test(portalId) || !/^[a-z0-9][a-z0-9-]{0,39}$/i.test(tenantCode)) return null;
  const t = await client.sysTenant.findUnique({ where: { code: tenantCode.toLowerCase() } });
  const token = t ? await appPortalToken(t.id, portalId, client) : null;
  return t && token ? portalImage(t.id, token, kind, client) : null;
}

const kindsOf = (p: RecordData): PortalKind[] =>
  (["invoice", "advance", "order", "other"] as const).filter((k) => p[`allow${k[0].toUpperCase()}${k.slice(1)}`] !== false);

/** Údaje pro veřejnou stránku (null = odkaz neplatí). */
export async function portalInfo(tenantId: string, token: string, client: PrismaClient = prisma): Promise<PortalInfo | null> {
  const l = await loadPortal(tenantId, token, client);
  // portál aplikace (s přihlášením) nahrání bez přihlášení nenabízí
  if (!l || l.portal.purpose === "app") return null;
  const t = await getT("cs", l.ctx.tenantId);
  const labels: Record<PortalKind, string> = { invoice: t("@AP:Invoice"), advance: t("@AP:Advance"), order: t("@AP:Order"), other: t("@INT:OtherDoc") };
  return {
    design: await portalDesign(l, tenantId, token, client),
    companyName: l.companyName,
    title: String(l.portal.title ?? "") || l.companyName,
    intro: String(l.portal.intro ?? ""),
    kinds: kindsOf(l.portal).map((value) => ({ value, label: labels[value] })),
    requireRegNo: l.portal.requireRegNo !== false,
    maxFileMb: Math.min(PORTAL_CAPS.maxFileMb, Number(l.portal.maxFileMb ?? 10)),
    maxFiles: Math.min(PORTAL_CAPS.maxFiles, Number(l.portal.maxFiles ?? 5)),
  };
}

export interface PortalInput {
  kind: string;
  regNo: string;
  name: string;
  email: string;
  note: string;
  files: { name: string; type: string; data: Buffer }[];
}
export interface PortalResult {
  ok: boolean;
  error?: string;
  files: { name: string; ok: boolean; docNum?: string; error?: string }[];
}

/** Přijetí dokladů z veřejné stránky. `ip` slouží jen k limitu (ukládá se otisk, ne adresa). */
export async function portalSubmit(tenantId: string, token: string, input: PortalInput, ip: string, client: PrismaClient = prisma): Promise<PortalResult | null> {
  const l = await loadPortal(tenantId, token, client);
  if (!l || l.portal.purpose === "app") return null;
  const t = await getT("cs", l.ctx.tenantId);
  const p = l.portal;
  const ipHash = createHash("sha256").update(`${l.ctx.tenantId}|${ip}`).digest("hex").slice(0, 32);
  const maxMb = Math.min(PORTAL_CAPS.maxFileMb, Number(p.maxFileMb ?? 10));
  const maxFiles = Math.min(PORTAL_CAPS.maxFiles, Number(p.maxFiles ?? 5));
  const name = input.name.trim().slice(0, 120);
  const regNo = input.regNo.replace(/\s/g, "").slice(0, 20);
  const email = input.email.trim().slice(0, 254);
  const note = input.note.trim().slice(0, 255);
  const kind = input.kind as PortalKind;

  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const log = (status: "accepted" | "rejected", reason: string | null, file?: { name: string; size: number }, documentId?: string) =>
        api.create("int.portalUpload", {
          portalId: p.id,
          at: new Date().toISOString(),
          status,
          reason: reason?.slice(0, 255) ?? null,
          fileName: file?.name.slice(0, 255) ?? null,
          size: file?.size ?? null,
          ipHash,
          senderName: name || null,
          senderRegNo: regNo || null,
          documentId: documentId ?? null,
        });
      const reject = async (msg: string): Promise<PortalResult> => {
        await log("rejected", msg);
        return { ok: false, error: msg, files: [] };
      };

      // limity: pokusy z adresy za hodinu, přijaté doklady za den
      const hourAgo = new Date(Date.now() - 3600_000).toISOString();
      const dayAgo = new Date(Date.now() - 86400_000).toISOString();
      const fromIp = (await api.find("int.portalUpload", { portalId: p.id, ipHash, at: { gte: hourAgo } }, { take: 1000 })).length;
      if (fromIp >= Number(p.ipHourLimit ?? 10)) return { ok: false, error: t("@INT:PortalErrIpLimit"), files: [] }; // bez zápisu — zahlcení by plnilo protokol
      const today = (await api.find("int.portalUpload", { portalId: p.id, status: "accepted", at: { gte: dayAgo } }, { take: 5000 })).length;
      if (today + input.files.length > Number(p.dailyLimit ?? 100)) return reject(t("@INT:PortalErrDaily"));

      // údaje odesílatele
      if (!kindsOf(p).includes(kind)) return reject(t("@INT:PortalErrKind"));
      if (!name) return reject(t("@INT:PortalErrName"));
      if ((p.requireRegNo !== false || regNo) && !/^\d{8}$/.test(regNo)) return reject(t("@INT:PortalErrRegNo"));
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reject(t("@INT:PortalErrEmail"));
      if (!input.files.length) return reject(t("@SYS:Required"));
      if (input.files.length > maxFiles) return reject(t("@INT:PortalErrCount", { max: String(maxFiles) }));

      const out: PortalResult["files"] = [];
      for (const f of input.files) {
        const fname = f.name.replace(/[\\/]/g, "_").slice(0, 200) || "doklad";
        if (f.data.length > maxMb * 1024 * 1024) {
          const e = t("@INT:PortalErrSize", { max: String(maxMb) });
          await log("rejected", e, { name: fname, size: f.data.length });
          out.push({ name: fname, ok: false, error: e });
          continue;
        }
        const sniff = sniffPortalFile(fname, f.data);
        if (!sniff) {
          const e = t("@INT:PortalErrType");
          await log("rejected", e, { name: fname, size: f.data.length });
          out.push({ name: fname, ok: false, error: e });
          continue;
        }
        const doc = await api.create("int.document", {
          fileName: fname,
          target: TARGET[kind],
          source: "portal",
          portalId: p.id,
          senderName: name,
          senderRegNo: regNo || null,
          senderEmail: email || null,
          senderNote: note || null,
          // údaje od odesílatele jako výchozí; vytěžení je upřesní
          partnerName: name,
          regNo: /^\d{8}$/.test(regNo) ? regNo : null,
        });
        out.push({ name: fname, ok: true, docNum: String(doc.docNum ?? "") });
        await log("accepted", null, { name: fname, size: f.data.length }, String(doc.id));
        (f as { docId?: string }).docId = String(doc.id);
      }
      const accepted = out.filter((x) => x.ok).length;
      if (accepted)
        await notify(api, { kind: "info", title: "@INT:NotifyPortal", params: { name, count: String(accepted) }, href: "/int/document?filter.source=portal", key: `portal-${p.id}-${Date.now()}` });
      return { ok: accepted > 0, error: accepted ? undefined : out[0]?.error, files: out };
    },
    client,
  ).then(async (res) => {
    // soubory do úložiště mimo hlavní transakci (velké soubory, vlastní transakce úložiště)
    for (const f of input.files as ({ docId?: string } & PortalInput["files"][number])[]) {
      if (!f.docId) continue;
      try {
        await addFile(l.ctx, "int.document", f.docId, { name: f.name.replace(/[\\/]/g, "_").slice(0, 200), type: f.type || "application/octet-stream", data: f.data }, client);
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
      }
    }
    return res;
  });
}
