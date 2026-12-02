import { notFound } from "next/navigation";
import { UsageView } from "@/components/usage-view";
import { requireSession } from "@/server/auth";
import { getT } from "@/server/i18n";
import { pragueDay, usageReport } from "@/server/usage";

export const metadata = { title: "Využití" };

const iso = /^\d{4}-\d{2}-\d{2}$/;

/** Správa systému → Využití: jen superuživatel (přehled všech uživatelů organizace). */
export default async function UsagePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession();
  if (!s.superUser) notFound();
  const t = await getT(s.lang, s.ctx.tenantId);
  const sp = await searchParams;
  const today = pragueDay();
  const shift = (d: string, days: number) => new Date(Date.parse(`${d}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; // pondělí = 0
  const prevMonthEnd = shift(monthStart, -1);
  const presets = [
    { label: t("@SYS:UsageToday"), from: today, to: today },
    { label: t("@SYS:UsageWeek"), from: shift(today, -weekday), to: today },
    { label: t("@SYS:UsageMonth"), from: monthStart, to: today },
    { label: t("@SYS:UsagePrevMonth"), from: `${prevMonthEnd.slice(0, 8)}01`, to: prevMonthEnd },
  ];
  const from = sp.from && iso.test(sp.from) ? sp.from : monthStart;
  const to = sp.to && iso.test(sp.to) && sp.to >= from ? sp.to : today;
  const rows = await usageReport(s.ctx.tenantId, from, to);
  return (
    <UsageView
      crumbs={[{ label: t("@SYS:Module"), href: "/sys" }, { label: t("@SYS:AppUsage") }]}
      from={from}
      to={to}
      presets={presets}
      rows={rows}
      lang={s.lang}
      labels={{
        hint: t("@SYS:UsageHint"),
        from: t("@SYS:UsageFrom"),
        to: t("@SYS:UsageTo"),
        user: t("@SYS:Users"),
        logins: t("@SYS:UsageLogins"),
        transactions: t("@SYS:UsageTransactions"),
        time: t("@SYS:UsageTime"),
        days: t("@SYS:UsageDays"),
        lastSeen: t("@SYS:UsageLastSeen"),
        total: t("@SYS:Total"),
        inactive: t("@SYS:UsageInactive"),
      }}
    />
  );
}
