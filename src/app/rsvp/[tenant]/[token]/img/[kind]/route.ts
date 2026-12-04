/** Stránka odpovědi na pozvánku – logo a pozadí akce (`src/server/event-rsvp.ts`). */
import { rsvpImage } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ tenant: string; token: string; kind: string }> }) {
  const { tenant, token, kind } = await params;
  const img = await rsvpImage(tenant, token, kind).catch(() => null);
  if (!img) return new Response("Nenalezeno", { status: 404 });
  return new Response(new Uint8Array(img.data), { headers: { "Content-Type": img.mime, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
