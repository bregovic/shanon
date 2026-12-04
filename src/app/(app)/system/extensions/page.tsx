import { notFound } from "next/navigation";
import { ExtensionCatalog } from "@/components/extension-catalog";
import { registry } from "@/registry";
import { requireSession } from "@/server/auth";
import { prisma } from "@/server/db";
import { getT } from "@/server/i18n";
import { companyModules, extensionAvailable, extensionInForce } from "@/server/modules";

/** Rozšíření: katalog funkcí navíc (i jen pro tuto organizaci) a jejich zapnutí po firmách. */
export default async function ExtensionsPage() {
  const s = await requireSession();
  if (!s.superUser) notFound();
  const t = await getT(s.lang, s.ctx.tenantId);
  const tenantId = s.ctx.tenantId;
  const on = await prisma.sysCompanyExtension.findMany({ where: { tenantId }, select: { companyId: true, extensionId: true, validFrom: true, validTo: true, active: true } });
  const inForce = new Set((await prisma.sysCompanyExtension.findMany({ where: { tenantId, ...extensionInForce() }, select: { companyId: true, extensionId: true } })).map((r) => `${r.companyId}|${r.extensionId}`));
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const tenantModules = (await prisma.sysTenantModule.findMany({ where: { tenantId }, select: { moduleId: true } })).map((m) => m.moduleId);
  const modulesOf = new Map(await Promise.all(s.companies.map(async (c) => [c.id, await companyModules(tenantId, c.id, tenantModules)] as const)));
  const name = (id: string) => t(registry.modules.get(id)?.label ?? id);

  const cards = [...registry.extensions.values()]
    .filter((x) => extensionAvailable(x.id, tenantId))
    .map((x) => ({
      id: x.id,
      label: t(x.label),
      description: t(x.description),
      help: x.help ? t(x.help) : "",
      scope: t(x.visibility === "public" ? "@SYS:ExtensionPublic" : "@SYS:ExtensionPrivate"),
      requires: x.dependsOn.map(name).join(", "),
      keywords: (x.keywords ?? []).join(" "),
      // řádky tabulky: firmy, kde rozšíření je (i neaktivní / mimo platnost)
      rows: on
        .filter((r) => r.extensionId === x.id && s.companies.some((c) => c.id === r.companyId))
        .map((r) => ({ companyId: r.companyId, validFrom: day(r.validFrom), validTo: day(r.validTo), active: r.active, inForce: inForce.has(`${r.companyId}|${x.id}`) })),
      // firmy k výběru: mají potřebné moduly
      companies: s.companies.filter((c) => x.dependsOn.every((d) => modulesOf.get(c.id)!.has(d))).map((c) => ({ id: c.id, label: `${c.code} · ${c.name}` })),
      companyLabels: Object.fromEntries(s.companies.map((c) => [c.id, `${c.code} · ${c.name}`])),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "cs"));

  return (
    <ExtensionCatalog
      crumbs={[{ label: t("@SYS:Module"), href: "/sys" }, { label: t("@SYS:Extensions") }]}
      cards={cards}
      labels={{
        search: t("@SYS:ExtensionSearch"),
        none: t("@SYS:ExtensionNone"),
        enabledIn: t("@SYS:ExtensionEnabledIn"),
        companies: t("@SYS:ExtensionCompanies"),
        requires: t("@SYS:Requires"),
        company: t("@SYS:ExtensionCompany"),
        from: t("@SYS:ExtensionFrom"),
        to: t("@SYS:ExtensionTo"),
        active: t("@SYS:ExtensionActive"),
        inForce: t("@SYS:ExtensionInForce"),
        notInForce: t("@SYS:ExtensionNotInForce"),
        add: t("@SYS:ExtensionAdd"),
        pick: t("@SYS:ExtensionPick"),
        remove: t("@SYS:ExtensionRemove"),
        noCompany: t("@SYS:ExtensionNoCompany"),
      }}
    />
  );
}
