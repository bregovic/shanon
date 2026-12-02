/**
 * Prezentace — žádost o demo (veřejné, bez přihlášení). Kontroly, limity a potvrzovací e-mail:
 * `src/server/showcase-portal.ts`. Tady jen velikost těla a past na roboty.
 */
import { showcaseRequest } from "@/server/showcase-portal";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (!len || len > 5_000) return Response.json({ ok: false, error: "Požadavek je příliš velký." }, { status: 413 });
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Neplatný požadavek." }, { status: 400 });
  }
  // past na roboty: skryté pole vyplní jen automat — odpověď jako úspěch, nic se neuloží
  if (String(b.website ?? "")) return Response.json({ ok: true });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  const res = await showcaseRequest(tenant, token, { name: String(b.name ?? ""), email: String(b.email ?? ""), regNo: String(b.regNo ?? ""), consent: b.consent === true }, ip);
  if (!res) return Response.json({ ok: false, error: "Odkaz neplatí." }, { status: 404 });
  return Response.json(res, { status: res.ok ? 200 : 400 });
}
