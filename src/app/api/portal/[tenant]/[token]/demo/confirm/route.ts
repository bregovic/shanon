/** Prezentace — potvrzení žádosti o demo: TEST založí zkušební organizaci, PROD pošle pozvánku (src/server/showcase-portal.ts). */
import { confirmDemo } from "@/server/showcase-portal";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

export async function POST(req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  const secret = new URL(req.url).searchParams.get("t") ?? "";
  const res = await confirmDemo(tenant, token, secret);
  if (!res) return Response.json({ ok: false, error: "Odkaz neplatí." }, { status: 404 });
  return Response.json(res, { status: res.ok ? 200 : 400 });
}
