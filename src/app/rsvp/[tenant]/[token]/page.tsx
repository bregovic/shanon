/** Odpověď na pozvánku z kalendáře (veřejná stránka z odkazu v e-mailu, bez přihlášení). */
import { notFound } from "next/navigation";
import { EventRsvp } from "@/components/event-rsvp";
import { rsvpInfo } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pozvánka", robots: { index: false, follow: false } };

export default async function RsvpPage({ params, searchParams }: { params: Promise<{ tenant: string; token: string }>; searchParams: Promise<{ r?: string }> }) {
  const { tenant, token } = await params;
  const { r } = await searchParams;
  const info = await rsvpInfo(tenant, token);
  if (!info) notFound();
  return <EventRsvp action={`/api/rsvp/${tenant}/${token}`} ics={`/rsvp/${tenant}/${token}/ics`} info={info} preset={r === "yes" || r === "partial" || r === "no" ? r : null} />;
}
