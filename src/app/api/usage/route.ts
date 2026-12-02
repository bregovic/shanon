import { sessionUser } from "@/server/auth";
import { recordActivity } from "@/server/usage";

export const dynamic = "force-dynamic";

/** Signál aktivity z prohlížeče (po 2 minutách práce) — přičte aktivní čas přihlášenému uživateli. */
export async function POST() {
  const u = await sessionUser();
  if (!u) return new Response(null, { status: 401 });
  await recordActivity(u.userId, u.tenantId);
  return new Response(null, { status: 204 });
}
