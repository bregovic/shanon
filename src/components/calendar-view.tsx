"use client";

/**
 * Kalendář: panel nejbližších akcí na úvodní stránce (u úkolů) a měsíční mřížka (/gab/month).
 * Časy v pražském čase; klik na prázdné místo dne založí událost na ten den (9:00).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card, makeStyles, mergeClasses, Text, tokens } from "@fluentui/react-components";
import { Add20Regular, ArrowRepeatAll16Regular, CalendarLtr20Regular, ChevronLeft20Regular, ChevronRight20Regular } from "@fluentui/react-icons";
import { isWeekend } from "@/lib/holidays";
import { pragueDay, pragueToUtc } from "@/modules/gab/ics";
import type { CalItem, CalSource } from "@/server/calendar";
import { ActionBar, Crumbs, PageContent, Spacer } from "./page";

/** odkaz položky: událost kalendáře, nebo vlastní (žádost o nepřítomnost; bez práva číst žádosti nikam) */
const itemHref = (it: CalItem) => (it.href === undefined ? `/gab/event/${it.id}` : (it.href ?? "#"));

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
  holiday: string;
  show?: string;
};

/** skryté zdroje kalendáře (id kalendářů, "holidays") — volba uživatele v prohlížeči, společná měsíci i přehledu */
const HIDDEN_KEY = "gab.calendar.hidden";
function useHiddenSources(): [Set<string>, (id: string) => void] {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- volba z localStorage až po hydrataci
      if (Array.isArray(v) && v.length) setHidden(new Set(v.map(String)));
    } catch {
      /* poškozená volba = vše zobrazit */
    }
  }, []);
  const toggle = (id: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...n]));
      return n;
    });
  return [hidden, toggle];
}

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
  monthHead: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "12px" },
  monthTitle: { textTransform: "capitalize", marginLeft: "8px" },
  legend: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  legendLabel: { marginRight: "2px", color: tokens.colorNeutralForeground3 },
  chip: {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    padding: "3px 10px 3px 8px",
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightMedium,
    cursor: "pointer",
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  chipOff: { color: tokens.colorNeutralForeground4, backgroundColor: tokens.colorNeutralBackground2, textDecorationLine: "line-through" },
  chipBox: { width: "12px", height: "12px", borderRadius: "3px", flexShrink: 0, boxSizing: "border-box" },
  legendFree: { backgroundColor: tokens.colorPaletteRedBackground2, border: `1px solid ${tokens.colorPaletteRedBorder1}` },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
    gap: "1px",
    backgroundColor: tokens.colorNeutralStroke2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusXLarge,
    overflow: "hidden",
    boxShadow: tokens.shadow4,
  },
  wd: { padding: "8px 10px", fontSize: "11px", fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase", color: tokens.colorNeutralForeground3, backgroundColor: tokens.colorNeutralBackground1 },
  wdFree: { color: tokens.colorPaletteRedForeground1 },
  cell: {
    minHeight: "112px",
    padding: "6px",
    display: "flex",
    flexDirection: "column",
    gap: "3px",
    cursor: "pointer",
    backgroundColor: tokens.colorNeutralBackground1,
    transitionProperty: "background-color",
    transitionDuration: tokens.durationFaster,
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
    "@media (max-width: 600px)": { minHeight: "64px", padding: "3px" },
  },
  weekend: { backgroundColor: tokens.colorNeutralBackground2, ":hover": { backgroundColor: tokens.colorNeutralBackground2Hover } },
  holidayCell: { backgroundColor: tokens.colorPaletteRedBackground1, ":hover": { backgroundColor: tokens.colorPaletteRedBackground2 } },
  other: { opacity: 0.45 },
  // dnešek je vidět na první pohled: rámeček i podbarvení (má přednost před víkendem a svátkem)
  todayCell: {
    boxShadow: `inset 0 0 0 2px ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorBrandBackground2,
    ":hover": { backgroundColor: tokens.colorBrandBackground2Hover },
  },
  dayHead: { display: "flex", alignItems: "center", gap: "6px", minWidth: 0 },
  num: { fontSize: "13px", fontWeight: 600, minWidth: "26px", height: "26px", display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: "50%", flexShrink: 0 },
  numFree: { color: tokens.colorPaletteRedForeground1 },
  numToday: { backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand },
  // telefon: název svátku se do buňky nevejde (zbylo by „Š.“), svátek pozná podle červené barvy
  holiday: { fontSize: "11px", fontWeight: 600, color: tokens.colorPaletteRedForeground1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", "@media (max-width: 600px)": { display: "none" } },
  // celodenní / vícedenní akce = plný pruh barvy kalendáře, akce s časem = tečka + čas
  bar: {
    display: "block",
    fontSize: tokens.fontSizeBase200,
    lineHeight: "18px",
    fontWeight: tokens.fontWeightMedium,
    letterSpacing: "0.01em",
    padding: "1px 8px 1px 6px",
    borderRadius: tokens.borderRadiusMedium,
    borderLeftWidth: "3px",
    borderLeftStyle: "solid",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    textDecoration: "none",
    color: tokens.colorNeutralForeground1,
    ":hover": { filter: "brightness(0.95)" },
  },
  timed: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    fontSize: tokens.fontSizeBase200,
    lineHeight: "18px",
    letterSpacing: "0.01em",
    padding: "1px 6px",
    borderRadius: tokens.borderRadiusMedium,
    overflow: "hidden",
    whiteSpace: "nowrap",
    textDecoration: "none",
    color: tokens.colorNeutralForeground1,
    ":hover": { backgroundColor: tokens.colorNeutralBackground3Hover },
  },
  timedDot: { width: "8px", height: "8px", borderRadius: "50%", flexShrink: 0 },
  timedTime: { color: tokens.colorNeutralForeground3, fontVariantNumeric: "tabular-nums", fontSize: tokens.fontSizeBase100 },
  timedTitle: { overflow: "hidden", textOverflow: "ellipsis", fontWeight: tokens.fontWeightMedium },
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
export function CalendarPanel({ items: all, today, tomorrow, L, lang }: { items: CalItem[]; today: string; tomorrow: string; L: CalendarLabels; lang: string }) {
  const s = useStyles();
  const [hidden] = useHiddenSources();
  const items = all.filter((it) => !hidden.has(it.calendarId));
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
            <Link key={`${it.id}-${i}`} href={itemHref(it)} className={s.row}>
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
  items: all,
  holidays: allHolidays = {},
  sources = [],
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
  /** kalendáře k výběru zobrazení */
  sources?: CalSource[];
  prev: string;
  next: string;
  L: CalendarLabels;
  lang: string;
}) {
  const s = useStyles();
  const router = useRouter();
  const [hidden, toggle] = useHiddenSources();
  const items = all.filter((it) => !hidden.has(it.calendarId));
  const holidays = hidden.has("holidays") ? {} : allHolidays;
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
        <Button data-main appearance="primary" icon={<Add20Regular />} onClick={() => router.push("/gab/event/new")}>
          {L.add}
        </Button>
      </ActionBar>
      <PageContent>
        <div className={s.monthHead}>
          <Button shape="circular" onClick={() => router.push("/gab/month")}>
            {L.today}
          </Button>
          <Button shape="circular" appearance="subtle" icon={<ChevronLeft20Regular />} title={L.prev} aria-label={L.prev} onClick={() => router.push(`/gab/month?m=${prev}`)} />
          <Button shape="circular" appearance="subtle" icon={<ChevronRight20Regular />} title={L.next} aria-label={L.next} onClick={() => router.push(`/gab/month?m=${next}`)} />
          <Text size={600} weight="semibold" className={s.monthTitle}>
            {monthLabel}
          </Text>
          <Spacer />
          <div className={s.legend} role="group" aria-label={L.show}>
            {L.show && <span className={s.legendLabel}>{L.show}:</span>}
            {sources.map((c) => {
              const on = !hidden.has(c.id);
              return (
                <button key={c.id} type="button" aria-pressed={on} className={mergeClasses(s.chip, !on && s.chipOff)} onClick={() => toggle(c.id)}>
                  <span className={s.chipBox} style={on ? { backgroundColor: c.color } : { border: `2px solid ${c.color}` }} />
                  {c.name}
                </button>
              );
            })}
            <button type="button" aria-pressed={!hidden.has("holidays")} className={mergeClasses(s.chip, hidden.has("holidays") && s.chipOff)} onClick={() => toggle("holidays")}>
              <span className={mergeClasses(s.chipBox, s.legendFree)} />
              {L.holiday}
            </button>
          </div>
        </div>
        <div className={s.grid}>
          {weekdays.map((w, i) => (
            <div key={w} className={mergeClasses(s.wd, i >= 5 && s.wdFree)}>
              {w}
            </div>
          ))}
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            const weekend = isWeekend(d);
            const holiday = holidays[d];
            return (
              <div
                key={d}
                className={mergeClasses(s.cell, weekend && s.weekend, holiday && s.holidayCell, d.slice(0, 7) !== month && s.other, d === today && s.todayCell)}
                onClick={() => router.push(newHref(d))}
              >
                <div className={s.dayHead}>
                  <span className={mergeClasses(s.num, (weekend || !!holiday) && s.numFree, d === today && s.numToday)}>{Number(d.slice(8))}</span>
                  {holiday && (
                    <span className={s.holiday} title={holiday}>
                      {holiday}
                    </span>
                  )}
                </div>
                {list.map((it, i) => {
                  const tip = `${it.allDay ? L.allDay : `${time(it.start, lang)}–${time(it.end, lang)}`} ${it.title}${it.location ? ` · ${it.location}` : ""}`;
                  const multi = pragueDay(new Date(it.start)) !== pragueDay(new Date(new Date(it.end).getTime() - 1));
                  return it.allDay || multi ? (
                    <Link
                      key={`${it.id}-${i}`}
                      href={itemHref(it)}
                      className={s.bar}
                      style={{ backgroundColor: `color-mix(in srgb, ${it.color} 20%, transparent)`, borderLeftColor: it.color }}
                      title={tip}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {it.title}
                    </Link>
                  ) : (
                    <Link key={`${it.id}-${i}`} href={itemHref(it)} className={s.timed} title={tip} onClick={(e) => e.stopPropagation()}>
                      <span className={s.timedDot} style={{ backgroundColor: it.color }} />
                      <span className={s.timedTime}>{time(it.start, lang)}</span>
                      <span className={s.timedTitle}>{it.title}</span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      </PageContent>
    </>
  );
}
