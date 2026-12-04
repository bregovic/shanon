/**
 * Serverová část stránky „není k dispozici“: modul vypnutý v aktuální firmě → firmy uživatele, kde zapnutý je
 * (rozšíření podle zapnutých rozšíření); jinak obecná 404 v jazyce uživatele.
 */
import { registry } from "@/registry";
import { getSession, type AppSession } from "@/server/auth";
import { getT } from "@/server/i18n";
import { companiesWithModule } from "@/server/modules";
import { UnavailableView } from "./unavailable-view";

export async function ModuleUnavailable({ s, moduleId }: { s: AppSession; moduleId: string }) {
  const t = await getT(s.lang, s.ctx.tenantId);
  const mod = registry.modules.get(moduleId);
  const ids = await companiesWithModule(s.ctx.tenantId, s.companies.map((c) => c.id).filter((id) => id !== s.ctx.companyId), moduleId);
  const companies = s.companies.filter((c) => ids.includes(c.id)).map((c) => ({ id: c.id, label: `${c.code} · ${c.name}` }));
  const current = s.companies.find((c) => c.id === s.ctx.companyId);
  const name = mod ? t(mod.label) : moduleId;
  return (
    <UnavailableView
      title={t("@SYS:ModuleOffTitle", { module: name })}
      text={t(companies.length ? "@SYS:ModuleOffText" : "@SYS:ModuleOffNowhere", { module: name, company: current?.name ?? "" })}
      companies={companies}
      switchLabel={t("@SYS:ModuleOffSwitch")}
      backLabel={t("@SYS:Back")}
      homeLabel={t("@SYS:Home")}
    />
  );
}

export async function NotFoundPage() {
  const s = await getSession().catch(() => null);
  const t = await getT(s?.lang ?? "cs", s?.ctx.tenantId);
  return <UnavailableView code="404" title={t("@SYS:NotFoundTitle")} text={t("@SYS:NotFoundText")} backLabel={t("@SYS:Back")} homeLabel={t("@SYS:Home")} />;
}
