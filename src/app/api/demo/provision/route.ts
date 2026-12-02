/**
 * TEST: založení zkušební organizace z žádosti o demo (volá prezentační stránka na PROD). Jen s klíčem
 * `SHANON_DEMO_KEY` (hlavička Authorization: Bearer …) a jen na prostředí, které dema přijímá (`demoHostEnabled`).
 */
import { timingSafeEqual } from "node:crypto";
import { UserError } from "@/core/module";
import { demoHostEnabled, provisionDemo } from "@/server/demo";
import { getT } from "@/server/i18n";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(req: Request) {
  if (!demoHostEnabled()) return new Response(null, { status: 404 });
  const auth = req.headers.get("authorization") ?? "";
  const key = process.env.SHANON_DEMO_KEY ?? "";
  if (!key || !same(auth, `Bearer ${key}`)) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "bad request" }, { status: 400 });
  }
  try {
    const r = await provisionDemo({ regNo: String(b.regNo ?? ""), email: String(b.email ?? ""), name: String(b.name ?? "") });
    return Response.json({ ok: true, ...r });
  } catch (e) {
    if (e instanceof UserError) {
      const t = await getT("cs");
      return Response.json({ ok: false, error: t(e.label, e.params) }, { status: 400 });
    }
    console.error("demo provision", e);
    return Response.json({ ok: false, error: "Založení se nepovedlo." }, { status: 500 });
  }
}
