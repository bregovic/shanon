"use client";

/**
 * Kalendář: panel nejbližších akcí na úvodní stránce (u úkolů) a měsíční mřížka (/gab/month).
 * Časy v pražském čase; klik na prázdné místo dne založí událost na ten den (9:00).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, makeStyles, mergeClasses, Text, tokens } from "@fluentui/react-components";
import { Add20Regular, ArrowRepeatAll16Regular, CalendarLtr20Regular, ChevronLeft20Regular, ChevronRight20Regular } from "@fluentui/react-icons";
import { isWeekend } from "@/lib/holidays";
import { pragueDay, pragueToUtc } from "@/modules/gab/ics";
import type { CalItem } from "@/server/calendar";
import { ActionBar, Crumbs, PageContent, Spacer } from "./page";

export type CalendarLabels = {
  title: string;
  empty: string;
  all: string;
  add: string;
  today: string;
  tomorrow: string;
  prev: string;
  next: string;
  allDay: string;
};

const useStyles = makeStyles({
  panel: { maxWidth: "980px", marginBottom: "24px", padding: "12px 16px" },
  head: { display: "flex", alignItems: "center", gap: "8px 12px", flexWrap: "wrap", marginBottom: "4px" },
  link: { color: tokens.colorBrandForeground1, textDecoration: "none", fontSize: "13px" },
  day: { fontSize: "12px", fontWeight: 600, color: tokens.colorNeutralForeground3, marginTop: "8px", textTransform: "capitalize" },
  row: {
    display: "grid",
    gridTemplateColumns: "6px 92px minmax(0, 1fr)",
    gap: "10px",
    alignItems: "center",
    padding: "6px 4px",
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    textDecoration: "none",
    color: tokens.colorNeutralForeground1,
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  dot: { width: "6px", height: "20px", borderRadius: "3px" },
  time: { fontSize: "12px", color: tokens.colorNeutralForeground2, whiteSpace: "nowrap" },
  title: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600 },
  sub: { fontSize: "12px", color: tokens.colorNeutralForeground3, fontWeight: 400 },
  empty: { display: "flex", alignItems: "center", gap: "8px", color: tokens.colorNeutralForeground3, padding: "8px 0" },
  // měsíc
  grid: { display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, overflow: "hidden", backgroundColor: tokens.colorNeutralBackground1 },
  wd: { padding: "6px 8px", fontSize: "12px", fontWeight: 600, color: tokens.colorNeutralForeground3, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, textTransform: "capitalize" },
  cell: {
    minHeight: "108px",
    padding: "4px",
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    borderLeft: `1px solid ${tokens.colorNeutralStroke3}`,
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    cursor: "pointer",
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  other: { backgroundColor: tokens.colorNeutralBackground2, color: tokens.colorNeutralForeground3 },
  weekend: { backgroundColor: tokens.colorNeutralBackground2 },
  numFree: { color: tokens.colorPaletteRedForeground1 },
  holiday: { fontSize: "11px", color: tokens.colorPaletteRedForeground1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  num: { fontSize: "12px", fontWeight: 600, padding: "2px 4px", alignSelf: "flex-start", borderRadius: "10px" },
  numToday: { backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand },
  chip: {
    display: "block",
    fontSize: "12px",
    padding: "1px 6px",
    borderRadius: "4px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    textDecoration: "none",
    color: tokens.colorNeutralForeground1,
    borderLeft: "3px solid",
    backgroundColor: tokens.colorNeutralBackground3,
    ":hover": { backgroundColor: tokens.colorNeutralBackground3Hover },
  },
});

const time = (iso: string, lang: string) => new Date(iso).toLocaleTimeString(lang === "en" ? "en-GB" : "cs-CZ", { timeZone: "Europe/Prague", hour: "numeric", minute: "2-digit" });
const dayLabel = (day: string, lang: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === "en" ? "en-GB" : "cs-CZ", { timeZone: "UTC", weekday: "long", day: "numeric", month: "numeric" });

/** odkaz na novou událost: pražský den v 9:00 */
const newHref = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return `/gab/event/new?set.start=${encodeURIComponent(pragueToUtc(y, m, d, 9).toISOString())}`;
};

/** Nejbližší akce (dnes + dva týdny) po dnech. */
export function CalendarPanel({ items, today, tomorrow, L, lang }: { items: CalItem[]; today: string; tomorrow: string; L: CalendarLabels; lang: string }) {
  const s = useStyles();
  // vícedenní akce se ukáže v den, kdy začíná (běžící od dneška)
  const shown = items.slice(0, 12);
  const days: [string, CalItem[]][] = [];
  for (const it of shown) {
    const d = pragueDay(new Date(it.start)) < today ? today : pragueDay(new Date(it.start));
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(it);
    else days.push([d, [it]]);
  }
  return (
    <Card className={s.panel}>
      <div className={s.head}>
        <CalendarLtr20Regular />
        <Text weight="semibold">{L.title}</Text>
        <Spacer />
        <Link className={s.link} href="/gab/event/new">
          {L.add}
        </Link>
        <Link className={s.link} href="/gab/month">
          {L.all}
        </Link>
      </div>
      {!items.length && (
        <div className={s.empty}>
          <CalendarLtr20Regular /> {L.empty}
        </div>
      )}
      {days.map(([d, list]) => (
        <div key={d}>
          <div className={s.day}>{d === today ? L.today : d === tomorrow ? L.tomorrow : dayLabel(d, lang)}</div>
          {list.map((it, i) => (
            <Link key={`${it.id}-${i}`} href={`/gab/event/${it.id}`} className={s.row}>
              <span className={s.dot} style={{ backgroundColor: it.color }} />
              <span className={s.time}>{it.allDay ? L.allDay : `${time(it.start, lang)}–${time(it.end, lang)}`}</span>
              <span className={s.title}>
                {it.title} {it.repeat && <ArrowRepeatAll16Regular style={{ verticalAlign: "middle" }} />}
                {it.location && <span className={s.sub}> · {it.location}</span>}
              </span>
            </Link>
          ))}
        </div>
      ))}
    </Card>
  );
}

/** Měsíční mřížka Po–Ne. `month` = YYYY-MM, `days` = dny mřížky (YYYY-MM-DD). */
export function CalendarMonth({
  crumbs,
  month,
  monthLabel,
  today,
  days,
  weekdays,
  items,
  holidays = {},
  prev,
  next,
  L,
  lang,
}: {
  crumbs: { label: string; href?: string }[];
  month: string;
  monthLabel: string;
  /** pražský dnešek ze serveru (stejné vykreslení na serveru i v prohlížeči) */
  today: string;
  days: string[];
  weekdays: string[];
  items: CalItem[];
  /** svátky země firmy: den → název */
  holidays?: Record<string, string>;
  prev: string;
  next: string;
  L: CalendarLabels;
  lang: string;
}) {
  const s = useStyles();
  const router = useRouter();
  // výskyt patří do všech dnů, přes které vede (celodenní do konce posledního dne)
  const byDay = new Map<string, CalItem[]>();
  for (const it of items) {
    const first = pragueDay(new Date(it.start));
    const last = pragueDay(new Date(new Date(it.end).getTime() - 1));
    for (const d of days) if (d >= first && d <= (last < first ? first : last)) byDay.set(d, [...(byDay.get(d) ?? []), it]);
  }
  return (
    <>
      <ActionBar>
        <Crumbs items={crumbs} />
        <Spacer />
        <Button appearance="subtle" icon={<ChevronLeft20Regular />} title={L.prev} aria-label={L.prev} onClick={() => router.push(`/gab/month?m=${prev}`)} />
        <Button appearance="subtle" onClick={() => router.push("/gab/month")}>
          {L.today}
        </Button>
        <Button appearance="subtle" icon={<ChevronRight20Regular />} title={L.next} aria-label={L.next} onClick={() => router.push(`/gab/month?m=${next}`)} />
        <Button appearance="primary" icon={<Add20Regular />} onClick={() => router.push("/gab/event/new")}>
          {L.add}
        </Button>
      </ActionBar>
      <PageContent>
        <Text size={500} weight="semibold" style={{ display: "block", marginBottom: 12, textTransform: "capitalize" }}>
          {monthLabel}
        </Text>
        <div className={s.grid}>
          {weekdays.map((w) => (
            <div key={w} className={s.wd}>
              {w}
            </div>
          ))}
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            const weekend = isWeekend(d);
            const free = weekend || !!holidays[d];
            return (
              <div key={d} className={mergeClasses(s.cell, weekend && s.weekend, d.slice(0, 7) !== month && s.other)} onClick={() => router.push(newHref(d))}>
                <span className={mergeClasses(s.num, free && s.numFree, d === today && s.numToday)}>{Number(d.slice(8))}</span>
                {holidays[d] && (
                  <span className={s.holiday} title={holidays[d]}>
                    {holidays[d]}
                  </span>
                )}
                {list.map((it, i) => (
                  <Link
                    key={`${it.id}-${i}`}
                    href={`/gab/event/${it.id}`}
                    className={s.chip}
                    style={{ borderLeftColor: it.color }}
                    title={`${it.allDay ? L.allDay : `${time(it.start, lang)}–${time(it.end, lang)}`} ${it.title}${it.location ? ` · ${it.location}` : ""}`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {!it.allDay && pragueDay(new Date(it.start)) === d ? `${time(it.start, lang)} ` : ""}
                    {it.title}
                  </Link>
                ))}
              </div>
            );
          })}
        </div>
      </PageContent>
    </>
  );
}
