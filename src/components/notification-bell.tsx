"use client";

/**
 * Zvoneček v hlavičce: upozornění firmy, nepřečtená s počtem, kontrola každou minutu.
 * Sekce podle důležitosti: Pro vás (osobní — úkoly, schválení, odpovědi), Provoz (chyby a varování dávek,
 * co nejde zaúčtovat…), Informace. Upozornění s odkazem se označí jako přečtené, jakmile uživatel jeho stránku
 * otevře — kliknutím ve zvonečku i jinou cestou (Moje úkoly, menu).
 */
import { useCallback, useEffect, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button, CounterBadge, makeStyles, Popover, PopoverSurface, PopoverTrigger, Switch, Text, tokens, Tooltip } from "@fluentui/react-components";
import { Alert24Regular, CheckmarkCircle20Regular, ErrorCircle20Regular, Info20Regular, PersonCircle20Regular, Warning20Regular } from "@fluentui/react-icons";
import { markNoticesReadAction, noticesAction } from "@/app/actions";
import type { NoticeView } from "@/server/notices";

const useStyles = makeStyles({
  wrap: { position: "relative", display: "inline-flex" },
  badge: { position: "absolute", top: "0", right: "0", pointerEvents: "none" },
  surface: { width: "400px", maxWidth: "calc(100vw - 32px)", padding: "0" },
  head: { display: "flex", alignItems: "center", gap: "8px", padding: "10px 14px", borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  list: { maxHeight: "60vh", overflowY: "auto" },
  section: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    padding: "8px 14px 4px",
    color: tokens.colorNeutralForeground3,
    backgroundColor: tokens.colorNeutralBackground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    position: "sticky",
    top: "0",
    zIndex: 1,
  },
  item: {
    display: "flex",
    gap: "10px",
    padding: "10px 14px 10px 11px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    borderLeft: "3px solid transparent",
    cursor: "pointer",
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  unread: { backgroundColor: tokens.colorBrandBackground2 },
  edgeError: { borderLeftColor: tokens.colorPaletteRedBorder2 },
  edgeWarning: { borderLeftColor: tokens.colorPaletteDarkOrangeBorder2 },
  edgePersonal: { borderLeftColor: tokens.colorBrandStroke1 },
  text: { display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 },
  muted: { color: tokens.colorNeutralForeground3 },
  empty: { padding: "18px 14px", color: tokens.colorNeutralForeground3 },
});

const ICON: Record<string, React.ReactNode> = {
  personal: <PersonCircle20Regular style={{ color: tokens.colorBrandForeground1 }} />,
  error: <ErrorCircle20Regular style={{ color: tokens.colorPaletteRedForeground1 }} />,
  warning: <Warning20Regular style={{ color: tokens.colorPaletteDarkOrangeForeground1 }} />,
  info: <Info20Regular style={{ color: tokens.colorNeutralForeground3 }} />,
};

type Group = "personal" | "operations" | "info";
const groupOf = (n: NoticeView): Group => (n.personal ? "personal" : n.kind === "error" || n.kind === "warning" ? "operations" : "info");
const ORDER: Group[] = ["personal", "operations", "info"];

/** Odkaz upozornění odpovídá otevřené stránce (cesta, případně i s parametry). */
const samePage = (href: string, path: string, search: string) => {
  const [p, q] = href.split("?");
  if (p !== path) return false;
  if (!q) return true;
  const want = new URLSearchParams(q);
  const have = new URLSearchParams(search);
  return [...want.entries()].every(([k, v]) => have.get(k) === v);
};

export function NotificationBell({ labels, lang }: { labels: { title: string; empty: string; allRead: string; showRead: string; forYou: string; operations: string; info: string }; lang: string }) {
  const s = useStyles();
  const router = useRouter();
  const pathname = usePathname();
  const [items, setItems] = useState<NoticeView[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [showRead, setShowRead] = useState(false);
  const [, start] = useTransition();

  const load = useCallback(() => {
    noticesAction()
      .then((r) => {
        setItems(r.items);
        setUnread(r.unread);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 60_000);
    return () => clearInterval(t);
  }, [load]);

  const markRead = useCallback(
    (ids: string[]) =>
      start(async () => {
        if (!ids.length) return;
        setItems((x) => x.map((i) => (ids.includes(i.id) ? { ...i, read: true } : i)));
        setUnread((u) => Math.max(0, u - ids.length));
        await markNoticesReadAction(ids);
        load();
      }),
    [load],
  );

  // otevřená stránka = přečtené upozornění, které na ni vede
  useEffect(() => {
    const search = typeof window === "undefined" ? "" : window.location.search;
    const ids = items.filter((i) => !i.read && i.href && samePage(i.href, pathname, search)).map((i) => i.id);
    if (ids.length) markRead(ids);
  }, [pathname, items, markRead]);

  const shown = items.filter((i) => showRead || !i.read);
  const groups = ORDER.map((g) => ({ g, list: shown.filter((n) => groupOf(n) === g) })).filter((x) => x.list.length);
  const title: Record<Group, string> = { personal: labels.forYou, operations: labels.operations, info: labels.info };
  const unreadErrors = items.some((i) => !i.read && (i.personal || i.kind === "error"));
  const fmt = (at: string) => new Date(at).toLocaleString(lang === "en" ? "en-GB" : "cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  const edge = (n: NoticeView) => (n.personal ? s.edgePersonal : n.kind === "error" ? s.edgeError : n.kind === "warning" ? s.edgeWarning : "");

  return (
    <Popover open={open} onOpenChange={(_, d) => (setOpen(d.open), d.open && load())} positioning="below-end" trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <span className={s.wrap}>
          <Tooltip content={labels.title} relationship="label">
            <Button appearance="subtle" icon={<Alert24Regular />} aria-label={`${labels.title}${unread ? ` (${unread})` : ""}`} />
          </Tooltip>
          {unread > 0 && <CounterBadge className={s.badge} count={unread} size="small" color={unreadErrors ? "danger" : "brand"} overflowCount={9} />}
        </span>
      </PopoverTrigger>
      <PopoverSurface className={s.surface}>
        <div className={s.head}>
          <Text weight="semibold" style={{ flex: 1 }}>
            {labels.title}
          </Text>
          <Switch label={labels.showRead} checked={showRead} onChange={(_, d) => setShowRead(d.checked)} />
        </div>
        <div className={s.list}>
          {!shown.length && <div className={s.empty}>{labels.empty}</div>}
          {groups.map(({ g, list }) => (
            <section key={g} aria-label={title[g]}>
              <div className={s.section}>
                <Text size={200} weight="semibold">
                  {title[g]}
                </Text>
                <Text size={200}>· {list.filter((n) => !n.read).length || list.length}</Text>
              </div>
              {list.map((n) => (
                <div
                  key={n.id}
                  role="button"
                  tabIndex={0}
                  className={`${s.item} ${edge(n)} ${n.read ? "" : s.unread}`}
                  onClick={() => {
                    if (!n.read) markRead([n.id]);
                    if (n.href) {
                      setOpen(false);
                      router.push(n.href);
                    }
                  }}
                  onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLElement).click()}
                >
                  {n.personal ? ICON.personal : (ICON[n.kind] ?? ICON.info)}
                  <div className={s.text}>
                    <Text weight={n.read ? "regular" : "semibold"}>{n.text}</Text>
                    {n.message && (
                      <Text size={200} className={s.muted}>
                        {n.message}
                      </Text>
                    )}
                    <Text size={100} className={s.muted}>
                      {fmt(n.at)}
                    </Text>
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
        {unread > 0 && (
          <div className={s.head} style={{ borderBottom: 0, justifyContent: "flex-end" }}>
            <Button size="small" appearance="subtle" icon={<CheckmarkCircle20Regular />} onClick={() => markRead(items.filter((i) => !i.read).map((i) => i.id))}>
              {labels.allRead}
            </Button>
          </div>
        )}
      </PopoverSurface>
    </Popover>
  );
}
