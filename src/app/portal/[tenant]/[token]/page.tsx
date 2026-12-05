/** Veřejný portál (bez přihlášení): nahrání dokladů dodavateli, nebo uzavření smlouvy (členství). */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SupplierPortal } from "@/components/supplier-portal";
import { AgreementPortal } from "@/components/agreement-portal";
import { PortalTheme } from "@/components/portal-theme";
import { appEntryOf, portalInfo } from "@/server/supplier-portal";
import { PortalAppPage } from "@/app/p/portal-app-page";
import { agreementPortalInfo } from "@/server/agreement-portal";
import { CustomerDisplay } from "@/components/customer-display";
import { displayPortalInfo } from "@/server/display-portal";
import { ShowcasePortal } from "@/components/showcase-portal";
import { showcaseInfo } from "@/server/showcase-portal";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ tenant: string; token: string }> }): Promise<Metadata> {
  const { tenant, token } = await params;
  const base: Metadata = { title: "Portál", robots: { index: false, follow: false } };
  // portál pro aplikaci se instaluje jako aplikace Portál (ne Shanon)
  if (!(await appEntryOf(tenant, token).catch(() => null))) return base;
  return { ...base, manifest: "/portal-app.webmanifest", appleWebApp: { capable: true, title: "Portál", statusBarStyle: "default" }, icons: { apple: "/icons/portal-192.png" } };
}

export default async function PortalPage({ params, searchParams }: { params: Promise<{ tenant: string; token: string }>; searchParams: Promise<{ link?: string }> }) {
  const { tenant, token } = await params;
  // portál pro aplikaci: adresa otevře přihlášení do aplikace Portál (s vzhledem tohoto portálu)
  const app = await appEntryOf(tenant, token);
  if (app) return <PortalAppPage tenant={app.tenantCode} portalId={app.portalId} link={(await searchParams).link} />;
  // zákaznická obrazovka pokladny
  const disp = await displayPortalInfo(tenant, token);
  if (disp)
    return (
      <PortalTheme design={{ ...disp.design, footer: "" }}>
        <CustomerDisplay endpoint={`/api/portal/${tenant}/${token}/display`} logo={disp.design.logo} title={disp.title} intro={disp.intro} companyName={disp.companyName} texts={disp.texts} />
      </PortalTheme>
    );
  // prezentace a žádost o demo
  const show = await showcaseInfo(tenant, token);
  if (show)
    return (
      <PortalTheme design={show.design}>
        <ShowcasePortal action={`/api/portal/${tenant}/${token}/demo`} info={show} />
      </PortalTheme>
    );
  const agr = await agreementPortalInfo(tenant, token);
  if (agr)
    return (
      <PortalTheme design={agr.design}>
        <AgreementPortal action={`/api/portal/${tenant}/${token}/agreement`} info={agr} />
      </PortalTheme>
    );
  const info = await portalInfo(tenant, token);
  if (!info) notFound();
  return (
    <PortalTheme design={info.design}>
      <SupplierPortal action={`/api/portal/${tenant}/${token}`} info={info} />
    </PortalTheme>
  );
}
