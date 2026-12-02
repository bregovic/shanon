/** Potvrzení žádosti o demo (odkaz z e-mailu) — založení až tlačítkem na stránce. */
import { notFound } from "next/navigation";
import { DemoConfirm } from "@/components/showcase-portal";
import { PortalTheme } from "@/components/portal-theme";
import { demoConfirmView } from "@/server/showcase-portal";

export const dynamic = "force-dynamic";
export const metadata = { title: "Potvrzení žádosti o demo", robots: { index: false, follow: false } };

export default async function DemoConfirmPage({ params, searchParams }: { params: Promise<{ tenant: string; token: string }>; searchParams: Promise<{ t?: string }> }) {
  const { tenant, token } = await params;
  const secret = String((await searchParams).t ?? "");
  const view = await demoConfirmView(tenant, token, secret);
  if (!view) notFound();
  return (
    <PortalTheme design={view.design}>
      <DemoConfirm action={`/api/portal/${tenant}/${token}/demo/confirm?t=${encodeURIComponent(secret)}`} view={view} />
    </PortalTheme>
  );
}
