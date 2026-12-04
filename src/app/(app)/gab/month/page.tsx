import { CalendarMonth } from "@/components/calendar-view";
import { ModuleUnavailable } from "@/components/unavailable";
import { pragueDay, pragueToUtc } from "@/modules/gab/ics";
import { requireSession } from "@/server/auth";
import { calendarItems, calendarSources, holidayDays } from "@/server/calendar";
import { getT } from "@/server/i18n";
import { calendarLabels } from "./labels";

export const metadata = { title: "Kalendář" };

/** Měsíc kalendáře firmy: ?m=RRRR-MM (výchozí = tento měsíc), týden od pondělí. */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const s = await requireSession();
  if (!s.ctx.modules.has("gab")) return <ModuleUnavailable s={s} moduleId="gab" />;
  const t = await getT(s.lang, s.ctx.tenantId);
  const sp = await searchParams;
  const today = pragueDay(new Date());
  const month = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? sp.m! : today.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const startOffset = (first.getUTCDay() + 6) % 7; // pondělí = 0
  const gridStart = new Date(Date.UTC(y, m - 1, 1 - startOffset));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const weeks = Math.ceil((startOffset + daysInMonth) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => new Date(gridStart.getTime() + i * 86_400_000).toISOString().slice(0, 10));
  const [ly, lm, ld] = days[days.length - 1].split("-").map(Number);
  const from = pragueToUtc(gridStart.getUTCFullYear(), gridStart.getUTCMonth() + 1, gridStart.getUTCDate());
  const to = pragueToUtc(ly, lm, ld + 1);
  const [items, holidays, sources] = await Promise.all([calendarItems(s.ctx, from, to), holidayDays(s.ctx, days[0], days[days.length - 1]), calendarSources(s.ctx)]);
  const loc = s.lang === "en" ? "en-GB" : "cs-CZ";
  const shift = (n: number) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  const weekdays = days.slice(0, 7).map((d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(loc, { timeZone: "UTC", weekday: "short" }));
  return (
    <CalendarMonth
      crumbs={[{ label: t("@GAB:Module"), href: "/gab" }, { label: t("@GAB:CalendarView") }]}
      month={month}
      monthLabel={first.toLocaleDateString(loc, { timeZone: "UTC", month: "long", year: "numeric" })}
      today={today}
      days={days}
      weekdays={weekdays}
      items={items ?? []}
      holidays={holidays}
      sources={sources}
      prev={shift(-1)}
      next={shift(1)}
      L={calendarLabels(t)}
      lang={s.lang}
    />
  );
}
