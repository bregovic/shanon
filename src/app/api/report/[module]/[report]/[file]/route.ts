/** Soubor sestavy (CSV pro cizí systém, přílohy dokladů v PDF) — stejné parametry a oprávnění jako stránka sestavy. */
import { UserError } from "@/core/module";
import { getSession } from "@/server/auth";
import { getT } from "@/server/i18n";
import { buildReportFile } from "@/server/report";

export async function GET(req: Request, { params }: { params: Promise<{ module: string; report: string; file: string }> }) {
  const s = await getSession();
  if (!s) return new Response(null, { status: 401 });
  const { module, report, file } = await params;
  const input = Object.fromEntries(new URL(req.url).searchParams.entries());
  const t = await getT(s.lang, s.ctx.tenantId);
  let built;
  try {
    built = await buildReportFile(s, module, report, file, input);
  } catch (e) {
    if (e instanceof UserError) return new Response(t(e.label, e.params), { status: 403 });
    throw e;
  }
  return new Response(new Uint8Array(built.bytes).buffer as ArrayBuffer, {
    headers: {
      "Content-Type": built.type,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(built.name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
