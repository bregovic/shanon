/**
 * REST API Shanonu (v1). Autorizace: `Authorization: Bearer shn.…` (klíč
 * z Integrace → Napojení druhu API). Rozsah klíče = moduly / objekty.
 *
 *   GET   /api/v1                       informace o klíči (rozsah, firma)
 *   GET   /api/v1/<objekt>?field=hodnota&q=&sort=&dir=&page=&pageSize=
 *   GET   /api/v1/<objekt>/<id>
 *   POST  /api/v1/<objekt>               založení (JSON)
 *   PATCH /api/v1/<objekt>/<id>          úprava (JSON, jen uvedená pole)
 *   POST  /api/v1/<objekt>/<id>/<akce>   akce záznamu (Zaúčtovat…)
 *   GET   /api/v1/<objekt>/<id>/attachments   přílohy záznamu (poznámky, soubory, snímky obrazovky)
 *   GET   /api/v1/files/<id>             obsah souboru přílohy (právo číst záznam, ke kterému patří)
 *
 * Mazání přes API není. Chyby: 400 { error, fields }, 401, 403, 404.
 */
import { UserError, type RecordData } from "@/core/module";
import { fillLabel, resolveLabel } from "@/core/labels";
import { labelTable, registry } from "@/registry";
import { apiContext } from "@/server/api";
import { directionAllows } from "@/modules/int/driver-kinds";
import { getRecord, listRecords, runAction, saveRecord } from "@/server/data";
import { listDocuRefs, readFile } from "@/server/docuref";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const txt = (ref: string, params?: Record<string, string>) => fillLabel(resolveLabel(labelTable, ref, "cs"), params);

async function handle(req: Request, path: string[], method: "GET" | "POST" | "PATCH") {
  const auth = await apiContext(req.headers.get("authorization"));
  if (!auth) return json({ error: "Neplatný nebo neaktivní klíč API." }, 401);
  const { ctx, scopes, direction } = auth;
  const [objectId, id, action] = path;
  // směr napojení: čtení = data ze Shanonu (OUT), zápis a akce = data do Shanonu (IN); informace o klíči vždy
  if (objectId && !directionAllows(direction, method === "GET" ? "out" : "in"))
    return json({ error: txt("@INT:ApiDirectionDenied", { direction: direction === "in" ? "IN" : "OUT" }) }, 403);
  try {
    if (!objectId) return json({ scopes, companyId: ctx.companyId, objects: [...registry.objects.values()].filter((o) => scopes.some((s) => s === o.id || o.id.startsWith(`${s}.`))).map((o) => ({ id: o.id, fields: Object.keys(o.fields) })) });
    if (objectId === "files" && id && method === "GET") {
      const f = await readFile(ctx, id);
      return new Response(new Uint8Array(f.data), { headers: { "Content-Type": f.mime, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
    }
    const def = registry.objects.get(objectId);
    if (!def) return json({ error: "Neznámý objekt." }, 404);
    if (method === "GET" && id && action === "attachments") return json(await listDocuRefs(ctx, objectId, id));
    if (method === "GET" && !id) {
      const u = new URL(req.url);
      const filter: RecordData = {};
      // stránkování a řazení mají přednost před stejně pojmenovaným polem (námět má pole `page`)
      const RESERVED = new Set(["page", "pageSize", "sort", "dir", "q"]);
      for (const [k, v] of u.searchParams) if (k in def.fields && !RESERVED.has(k)) filter[k] = v;
      const r = await listRecords(ctx, objectId, {
        filter,
        q: u.searchParams.get("q") ?? undefined,
        sort: u.searchParams.get("sort") ?? undefined,
        dir: u.searchParams.get("dir") === "desc" ? "desc" : "asc",
        page: Number(u.searchParams.get("page") ?? 1),
        pageSize: Math.min(Number(u.searchParams.get("pageSize") ?? 100), 200),
      });
      return json({ total: r.total, page: r.page, rows: r.rows });
    }
    if (method === "GET") {
      const r = await getRecord(ctx, objectId, id);
      return r ? json(r) : json({ error: "Záznam nenalezen." }, 404);
    }
    if (method === "POST" && id && action) {
      await runAction(ctx, objectId, id, action);
      return json(await getRecord(ctx, objectId, id));
    }
    const body = (await req.json().catch(() => null)) as RecordData | null;
    if (!body || typeof body !== "object") return json({ error: "Tělo musí být JSON objekt." }, 400);
    if (method === "POST" && !id) return json(await saveRecord(ctx, objectId, null, body), 201);
    if (method === "PATCH" && id) return json(await saveRecord(ctx, objectId, id, body));
    return json({ error: "Nepodporovaná operace." }, 405);
  } catch (e) {
    if (e instanceof UserError) {
      const status = e.label === "@SYS:NoAccess" ? 403 : e.label === "@SYS:NotFound" ? 404 : 400;
      return json({ error: txt(e.label, e.params), fields: Object.fromEntries(Object.entries(e.fields ?? {}).map(([k, v]) => [k, txt(String(v))])) }, status);
    }
    throw e;
  }
}

type P = { params: Promise<{ path?: string[] }> };
export const GET = async (req: Request, { params }: P) => handle(req, (await params).path ?? [], "GET");
export const POST = async (req: Request, { params }: P) => handle(req, (await params).path ?? [], "POST");
export const PATCH = async (req: Request, { params }: P) => handle(req, (await params).path ?? [], "PATCH");
