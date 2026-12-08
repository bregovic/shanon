/**
 * Protokol odchozí pošty (`sys.mailLog`, Správa systému → Protokol pošty). Zapisuje každé odeslání systémové pošty
 * (`sendSystemMail`) i firemní pošty (`sendMail`): komu, co, výsledek. Stav doručení doplňuje `refreshMailDelivery`
 * z Resendu (seznam zpráv za posledních 7 dní, z plánovače každých 15 minut); neodeslaná nebo nedoručená zpráva
 * pošle upozornění tomu, kdo ji odeslal. Záznamy starší než rok se mažou.
 *
 * Text zprávy se neukládá: systémové zprávy nesou odkazy na nastavení hesla (fungují jako klíč k účtu).
 * Zápis do protokolu nesmí shodit odeslání — chyba jen do logu serveru.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { ADMIN } from "@/core/security";
import { notify } from "@/modules/sys/notify";
import { prisma } from "./db";
import { inTenant, type Ctx } from "./data";

/** kdo a odkud zprávu posílá; bez organizace se zpráva nezapíše (jen log serveru) */
export interface MailLogInfo {
  tenantId: string;
  companyId?: string | null;
  userId?: string | null;
  kind: string;
  sourceObject?: string | null;
  sourceId?: string | null;
}

export interface MailLogResult {
  channel: "system" | "company";
  to: string[];
  subject: string;
  status: "sent" | "test" | "failed" | "notConfigured";
  actualTo?: string[] | null;
  error?: string | null;
  providerId?: string | null;
}

const KEEP_DAYS = 365;
const DELIVERY_DAYS = 7;

const logCtx = (tenantId: string, companyId: string | null, userId: string | null): Ctx => ({
  tenantId,
  companyId,
  userId: userId ?? tenantId,
  userName: "Shanon",
  role: "admin",
  perms: ADMIN,
  modules: new Set(["sys"]),
  extensions: new Set(),
  lang: "cs",
});

/** id zprávy u Resendu (jiné id = SMTP / testovací, stav doručení se nezjišťuje) */
const resendId = (id: string | null | undefined) => (id && /^[0-9a-f-]{36}$/i.test(id) ? id : null);

export async function logMail(info: MailLogInfo | null | undefined, r: MailLogResult, client: PrismaClient = prisma): Promise<void> {
  if (!info?.tenantId) {
    if (r.status !== "sent") console.warn(`[mail-log] bez organizace: ${r.to.join(", ")} · ${r.subject} · ${r.status} ${r.error ?? ""}`);
    return;
  }
  const to = r.to.join(", ").slice(0, 500);
  const subject = r.subject.slice(0, 250);
  try {
    await inTenant(
      logCtx(info.tenantId, info.companyId ?? null, info.userId ?? null),
      async (s) => {
        const api = s.sys().api();
        // chyba jako label (UserError) → text v jazyce organizace
        const error = r.error?.startsWith("@") ? s.sys().eventCtx("sys.mailLog").t(r.error) : r.error;
        await api.create("sys.mailLog", {
          sentAt: new Date().toISOString(),
          mailCompanyId: info.companyId ?? null,
          channel: r.channel,
          kind: info.kind,
          mailTo: to,
          actualTo: r.actualTo?.length ? r.actualTo.join(", ").slice(0, 500) : null,
          subject,
          status: r.status,
          error: error ? error.slice(0, 250) : null,
          delivery: r.status === "sent" || r.status === "test" ? (resendId(r.providerId) ? "pending" : "unknown") : null,
          providerId: r.providerId ? r.providerId.slice(0, 250) : null,
          userId: info.userId ?? null,
          sourceObject: info.sourceObject ?? null,
          sourceId: info.sourceId ?? null,
        });
        // neodesláno: upozornit odesílatele (upozornění patří firmě — bez firmy jen protokol)
        if (r.status === "failed" && info.userId && info.companyId)
          await notify(api, { kind: "error", title: "@SYS:NotifyMailFailed", params: { subject, to }, message: error ?? undefined, href: "/sys/mailLog", userId: info.userId });
      },
      client,
    );
  } catch (e) {
    console.error("[mail-log] zápis protokolu", e);
  }
}

/** Resend `last_event` → stav doručení */
function deliveryOf(event: string): string | null {
  switch (event) {
    case "delivered":
    case "opened":
    case "clicked":
      return "delivered";
    case "delivery_delayed":
      return "delayed";
    case "bounced":
    case "failed":
    case "suppressed":
    case "canceled":
      return "bounced";
    case "complained":
      return "complained";
    default:
      return null;
  }
}

type ResendList = { data?: { id: string; created_at: string; last_event?: string }[]; has_more?: boolean };

/** stav zpráv z posledních dní (seznam po stránkách, ne dotaz za zprávu) */
async function resendEvents(key: string, since: Date, f: typeof fetch): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let after: string | null = null;
  for (let page = 0; page < 30; page++) {
    const res = await f(`https://api.resend.com/emails?limit=100${after ? `&after=${after}` : ""}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as ResendList;
    const rows = j.data ?? [];
    for (const e of rows) if (e.last_event) out.set(e.id, e.last_event);
    const last = rows[rows.length - 1];
    if (!j.has_more || !last || new Date(last.created_at.replace(" ", "T").replace(/\+00$/, "Z")) < since) break;
    after = last.id;
  }
  return out;
}

let lastCleanup = 0;

/**
 * Doplní stav doručení zpráv čekajících na výsledek (Resend), u odmítnutých upozorní odesílatele;
 * jednou denně smaže záznamy starší než rok. Vrací počet změněných záznamů.
 */
export async function refreshMailDelivery(client: PrismaClient = prisma, f: typeof fetch = fetch, now = new Date()): Promise<number> {
  const key = process.env.RESEND_API_KEY;
  const since = new Date(now.getTime() - DELIVERY_DAYS * 86_400_000);
  const cleanup = now.getTime() - lastCleanup > 86_400_000;
  if (!key && !cleanup) return 0;
  // síť mimo transakci: stav zpráv za posledních 7 dní jedním seznamem
  const events = key ? await resendEvents(key, since, f).catch((e) => (console.error("[mail-log] Resend", e), null)) : null;
  let changed = 0;
  const bounced: Record<string, unknown>[] = [];
  for (const t of await client.sysTenant.findMany({ select: { id: true } })) {
    await inTenant(
      logCtx(t.id, null, null),
      async (s) => {
        const api = s.sys().api();
        if (events) {
          const open = await api.find("sys.mailLog", { delivery: { in: ["pending", "delayed"] } }, { take: 2000 });
          {
            for (const m of open) {
              const state = deliveryOf(events.get(String(m.providerId)) ?? "");
              const old = new Date(String(m.sentAt)) < since;
              const next = state ?? (old ? "unknown" : null);
              if (!next || next === m.delivery) continue;
              await api.update("sys.mailLog", String(m.id), { delivery: next, deliveryAt: now.toISOString() });
              changed++;
              if ((next === "bounced" || next === "complained") && m.userId && m.mailCompanyId) bounced.push({ ...m, tenantId: t.id, delivery: next });
            }
          }
        }
        if (cleanup) {
          const old = await api.find("sys.mailLog", { sentAt: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString() } }, { take: 5000 });
          for (const m of old) await api.remove("sys.mailLog", String(m.id));
        }
      },
      client,
    );
  }
  // upozornění patří firmě odesílatele — každé ve vlastní operaci (ne vnořeně v transakci organizace)
  for (const m of bounced) {
    const tenantId = String(m.tenantId);
    await inTenant(
      logCtx(tenantId, String(m.mailCompanyId), String(m.userId)),
      async (s) => {
        const t = s.sys().eventCtx("sys.mailLog").t;
        const state = t(m.delivery === "bounced" ? "@SYS:MailDeliveryBounced" : "@SYS:MailDeliveryComplained");
        await notify(s.sys().api(), { kind: "error", title: "@SYS:NotifyMailBounced", params: { subject: String(m.subject ?? ""), to: String(m.mailTo ?? ""), state }, href: "/sys/mailLog", userId: String(m.userId), key: `mail:${String(m.id)}` });
      },
      client,
    ).catch((e) => console.error("[mail-log] upozornění", e));
  }
  if (cleanup) lastCleanup = now.getTime();
  return changed;
}
