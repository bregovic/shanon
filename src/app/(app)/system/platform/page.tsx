import { notFound } from "next/navigation";
import { switchTenantAction } from "@/app/actions";
import { PlatformView } from "@/components/platform-view";
import { requireSession } from "@/server/auth";
import { getT } from "@/server/i18n";
import { tenantOverview } from "@/server/platform";

export const metadata = { title: "Platforma" };

/** Správa systému → Platforma: všechny organizace a uživatelé; jen správce platformy (`SHANON_PLATFORM_ADMINS`). */
export default async function PlatformPage() {
  const s = await requireSession();
  if (!s.platformAdmin) notFound();
  const t = await getT(s.lang, s.ctx.tenantId);
  const tenants = await tenantOverview(s.ctx.tenantId);
  return (
    <PlatformView
      crumbs={[{ label: t("@SYS:Module"), href: "/sys" }, { label: t("@SYS:Platform") }]}
      tenants={tenants}
      actingFor={s.actingFor}
      switchAction={switchTenantAction}
      labels={{
        hint: t("@SYS:PlatformHint"),
        acting: t("@SYS:PlatformActing", { tenant: s.tenant.name, home: s.actingFor ?? "" }),
        back: t("@SYS:PlatformBack", { home: s.actingFor ?? "" }),
        switchTo: t("@SYS:PlatformSwitch"),
        own: t("@SYS:PlatformOwn"),
        demo: t("@SYS:PlatformDemo"),
        created: t("@SYS:PlatformCreated"),
        companies: t("@SYS:Companies"),
        user: t("@SYS:Users"),
        email: t("@SYS:Email"),
        role: t("@SYS:Role"),
        state: t("@SYS:PlatformState"),
        lastLogin: t("@SYS:PlatformLastLogin"),
        invited: t("@SYS:PlatformInvited"),
        inactive: t("@SYS:PlatformInactive"),
        admin: t("@SYS:PlatformAdminRole"),
        noUsers: t("@SYS:PlatformNoUsers"),
      }}
    />
  );
}
