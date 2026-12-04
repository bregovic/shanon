/** Odpověď na pozvánku z kalendáře (veřejné, bez přihlášení; klíč účastníka v adrese) — `src/server/event-rsvp.ts`. */
import { rsvpAnswer } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (!len || len > 4_000) return Response.json({ ok: false }, { status: 413 });
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  const ok = await rsvpAnswer(tenant, token, String(b.answer ?? ""), String(b.note ?? ""));
  return Response.json({ ok }, { status: ok ? 200 : 400 });
}
