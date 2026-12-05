/** Zaměstnanec: nastavení hesla z pozvánky (odkaz 7 dní). */
import { PortalSetPassword } from "@/components/portal-app";
import { employeeByToken, PORTAL_MIN_PASSWORD, portalTenant } from "@/server/portal-auth";
import { appPortalView } from "@/server/supplier-portal";
import { getT } from "@/server/i18n";
import { portalLabels } from "../labels";

export const dynamic = "force-dynamic";
export const metadata = { title: "Nastavení hesla" };

export default async function PortalPassword({ params, searchParams }: { params: Promise<{ tenant: string }>; searchParams: Promise<{ t?: string }> }) {
  const { tenant } = await params;
  const { t: token = "" } = await searchParams;
  const login = await employeeByToken(tenant, token);
  const t = await getT("cs");
  const tn = await portalTenant(tenant);
  const view = tn ? await appPortalView(tn.id, tn.code, null) : null;
  return <PortalSetPassword tenant={tenant} token={token} login={login} minLength={PORTAL_MIN_PASSWORD} L={portalLabels(t)} look={view ? { design: view.design, title: view.title, intro: "" } : null} />;
}
