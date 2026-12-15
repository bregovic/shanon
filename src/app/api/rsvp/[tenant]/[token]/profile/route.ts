/**
 * Mé údaje ze stránky pozvánky (veřejné, klíč účastníka v adrese) — `rsvpProfile`
 * v `src/server/event-rsvp.ts`. POST JSON: `{ op: "account", account }` (přidat / nastavit účet)
 * nebo `{ op: "default", id }` (účet pro vrácení peněz).
 */
import { rsvpProfile } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  let body: { op?: unknown; account?: unknown; id?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Požadavek se nepodařilo přečíst." }, { status: 400 });
  }
  const error = await rsvpProfile(tenant, token, { op: String(body.op ?? ""), account: String(body.account ?? "").slice(0, 60), id: String(body.id ?? "").slice(0, 40) });
  return Response.json({ ok: !error, error }, { status: error ? 400 : 200 });
}
