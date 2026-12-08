/** Odeslání připomínky k dokladu (veřejné, bez přihlášení; klíč e-mailu v adrese) — `src/server/doc-feedback.ts`. */
import { submitFeedback } from "@/server/doc-feedback";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (!len || len > 20_000) return Response.json({ ok: false }, { status: 413 });
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  const r = await submitFeedback(tenant, token, { comment: String(b.comment ?? ""), replyEmail: String(b.replyEmail ?? "") }, ip);
  if (!r) return Response.json({ ok: false }, { status: 404 });
  return Response.json(r, { status: r.ok ? 200 : 400 });
}
