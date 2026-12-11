/** Aplikace Portál organizace (obsah v `../portal-app-page.tsx`). */
import { notFound, redirect } from "next/navigation";
import { appHome, portalTenant } from "@/server/portal-auth";
import { PortalAppPage } from "../portal-app-page";

export const dynamic = "force-dynamic";

export default async function PortalPage({ params, searchParams }: { params: Promise<{ tenant: string }>; searchParams: Promise<{ link?: string; akce?: string }> }) {
  const { tenant } = await params;
  const { link, akce } = await searchParams;
  const tn = await portalTenant(tenant);
  if (!tn) notFound();
  // portál s účelem Aplikace = domovská adresa (i pro instalovanou aplikaci a odkazy z e-mailu)
  const home = await appHome(tn.id, tn.code);
  // odkaz z pozvánky na akci zůstává na /p/<kód> (vzhled a e-mail z akce)
  if (home !== `/p/${tn.code}` && !akce) redirect(link ? `${home}?link=${encodeURIComponent(link)}` : home);
  return <PortalAppPage tenant={tenant} link={link} akce={akce} />;
}
