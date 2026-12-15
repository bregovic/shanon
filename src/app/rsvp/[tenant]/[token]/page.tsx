/** Odpověď na pozvánku z kalendáře (veřejná stránka z odkazu v e-mailu, bez přihlášení). */
import { notFound } from "next/navigation";
import { EventRsvp } from "@/components/event-rsvp";
import { rsvpInfo } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";
const META = { title: "Pozvánka", robots: { index: false, follow: false } };

/** manifest této pozvánky: na ploše telefonu se otevře rovnou ona (výdaje za akci) */
export async function generateMetadata({ params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  return { ...META, manifest: `/rsvp/${tenant}/${token}/manifest` };
}

export default async function RsvpPage({ params, searchParams }: { params: Promise<{ tenant: string; token: string }>; searchParams: Promise<{ r?: string; vydaj?: string }> }) {
  const { tenant, token } = await params;
  const { r, vydaj } = await searchParams;
  const info = await rsvpInfo(tenant, token);
  if (!info) notFound();
  return (
    <EventRsvp
      action={`/api/rsvp/${tenant}/${token}`}
      base={`/api/rsvp/${tenant}`}
      expenseAction={`/api/rsvp/${tenant}/${token}/expense`}
      ics={`/rsvp/${tenant}/${token}/ics`}
      info={info}
      preset={r === "yes" || r === "partial" || r === "no" ? r : null}
      openExpense={vydaj === "1"}
    />
  );
}
