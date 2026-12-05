/** Aplikace Portál organizace (obsah v `../portal-app-page.tsx`). */
import { PortalAppPage } from "../portal-app-page";

export const dynamic = "force-dynamic";

export default async function PortalPage({ params, searchParams }: { params: Promise<{ tenant: string }>; searchParams: Promise<{ link?: string }> }) {
  const { tenant } = await params;
  return <PortalAppPage tenant={tenant} link={(await searchParams).link} />;
}
