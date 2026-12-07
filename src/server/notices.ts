/**
 * Zvoneček: upozornění aktuální firmy pro přihlášeného uživatele (nepřečtená
 * napřed), označení přečtení. Čte systémově — upozornění vidí každý uživatel
 * s přístupem k firmě, i bez práv na správu systému.
 */
import type { Lang } from "@/core/labels";
import { inTenant, type Ctx } from "./data";
import { getT } from "./i18n";

export interface NoticeView {
  id: string;
  kind: string;
  text: string;
  message: string | null;
  href: string | null;
  at: string;
  read: boolean;
  /** osobní upozornění (úkol, schválení, odpověď) — ve zvonečku napřed */
  personal: boolean;
}

const LIMIT = 30;

export async function listNotices(ctx: Ctx, lang: Lang): Promise<{ items: NoticeView[]; unread: number }> {
  if (!ctx.companyId) return { items: [], unread: 0 };
  const t = await getT(lang, ctx.tenantId);
  return inTenant(ctx, async (s) => {
    const sys = s.sys();
    // upozornění firmy (bez uživatele) + osobní upozornění přihlášeného ze všech firem organizace (odpověď na námět
    // vzniká ve firmě toho, kdo odpovídá — adresát v ní být nemusí); přečtení osobních také napříč firmami
    const personal = await s.tx.sysNotification.findMany({ where: { tenantId: ctx.tenantId, userId: ctx.userId }, orderBy: { createdAt: "desc" }, take: LIMIT });
    const all = [...(await sys.find("sys.notification", { userId: null }, LIMIT, { createdAt: "desc" })), ...personal.map((n) => n as unknown as Record<string, unknown>)]
      .sort((a, b) => new Date(String(b.createdAt)).getTime() - new Date(String(a.createdAt)).getTime())
      .slice(0, LIMIT);
    const reads = await s.tx.sysNotificationRead.findMany({ where: { tenantId: ctx.tenantId, userId: ctx.userId }, select: { notificationId: true }, orderBy: { createdAt: "desc" }, take: 2000 });
    const read = new Set(reads.map((r) => r.notificationId));
    const items = all.map((n) => {
      let params: Record<string, string> = {};
      try {
        params = n.params ? JSON.parse(String(n.params)) : {};
      } catch {
        params = {};
      }
      // parametr s labelem (stav, druh) se přeloží do jazyka uživatele
      params = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, /^@[A-Z0-9]+:\w+$/.test(String(v)) ? t(String(v)) : String(v)]));
      return { id: String(n.id), kind: String(n.kind), text: t(String(n.title), params), message: (n.message as string) ?? null, href: (n.href as string) ?? null, at: String(n.createdAt), read: read.has(String(n.id)), personal: !!n.userId };
    });
    return { items, unread: items.filter((i) => !i.read).length };
  });
}

/** Označit přečtené (jedno, nebo všechna zobrazená). */
export async function markNoticesRead(ctx: Ctx, ids: string[]): Promise<void> {
  if (!ctx.companyId || !ids.length) return;
  await inTenant(ctx, async (s) => {
    const want = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, LIMIT);
    const have = new Set((await s.tx.sysNotificationRead.findMany({ where: { tenantId: ctx.tenantId, userId: ctx.userId, notificationId: { in: want } }, select: { notificationId: true } })).map((r) => r.notificationId));
    // jen upozornění aktuální firmy, nebo osobní (z jakékoli firmy); přečtení patří firmě upozornění
    const ns = await s.tx.sysNotification.findMany({
      where: { tenantId: ctx.tenantId, id: { in: want.filter((x) => !have.has(x)) }, OR: [{ companyId: ctx.companyId! }, { userId: ctx.userId }] },
      select: { id: true, companyId: true },
    });
    if (ns.length) await s.tx.sysNotificationRead.createMany({ data: ns.map((n) => ({ tenantId: ctx.tenantId, companyId: n.companyId, notificationId: n.id, userId: ctx.userId, createdBy: ctx.userId })) });
  });
}
