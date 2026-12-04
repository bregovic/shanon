import type { CalendarLabels } from "@/components/calendar-view";

/** popisky kalendáře (úvodní stránka i měsíc) */
export const calendarLabels = (t: (l: string) => string): CalendarLabels => ({
  title: t("@GAB:Upcoming"),
  empty: t("@GAB:UpcomingEmpty"),
  all: t("@GAB:UpcomingAll"),
  add: t("@GAB:UpcomingNew"),
  today: t("@GAB:UpcomingToday"),
  tomorrow: t("@GAB:UpcomingTomorrow"),
  prev: t("@GAB:MonthPrev"),
  next: t("@GAB:MonthNext"),
  allDay: t("@GAB:AllDayShort"),
  holiday: t("@GAB:HolidayLegend"),
  show: t("@GAB:MonthShow"),
});
