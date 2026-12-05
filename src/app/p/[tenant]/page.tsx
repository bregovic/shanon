/** Aplikace Portál organizace (obsah v `../portal-app-page.tsx`). */
import { notFound, redirect } from "next/navigation";
import { appHome, portalTenant } from "@/server/portal-auth";
import { PortalAppPage } from "../portal-app-page";

export const dynamic = "force-dynamic";

export default async function PortalPage({ params, searchParams }: { params: Promise<{ tenant: string }>; searchParams: Promise<{ link?: string }> }) {
  const { tenant } = await params;
  const link = (await searchParams).link;
  const tn = await portalTenant(tenant);
  if (!tn) notFound();
  // portál s „Adresa otevře aplikaci“ = domovská adresa (i pro instalovanou aplikaci a odkazy z e-mailu)
  const home = await appHome(tn.id, tn.code);
  if (home !== `/p/${tn.code}`) redirect(link ? `${home}?link=${encodeURIComponent(link)}` : home);
  return <PortalAppPage tenant={tenant} link={link} />;
}
