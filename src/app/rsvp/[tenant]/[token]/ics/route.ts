/** Pozvánka .ics z odkazu v e-mailu (Přidat do kalendáře) — `src/server/event-rsvp.ts`. */
import { rsvpIcs } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  const f = await rsvpIcs(tenant, token);
  if (!f) return new Response("Odkaz neplatí.", { status: 404 });
  return new Response(f.data, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="${f.name}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
}
