/** Běh reportu: oprávnění (číst zdrojové objekty), parametry, výsledek s popisky. */
import "server-only";
import { UserError, type RecordData } from "@/core/module";
import { defaultParams, type ReportDef, type ReportRunContext } from "@/core/report";
import { can } from "@/core/security";
import { csvBytes } from "@/lib/csv-file";
import { registry } from "@/registry";
import { attachmentsPdf } from "./attachments-pdf";
import type { AppSession } from "./auth";
import { inTenant } from "./data";
import { readFile } from "./docuref";
import { getT } from "./i18n";
import { printJob } from "./print";
import { renderPdf } from "./print-pdf";

export function findReport(module: string, id: string): ReportDef | null {
  const mod = registry.modules.get(module);
  return mod?.reports?.find((r) => r.id === id) ?? null;
}

export function canRunReport(s: AppSession, module: string, def: ReportDef): boolean {
  return s.ctx.modules.has(module) && def.requires.every((o) => can(s.ctx.perms, o, "read"));
}

/** Parametry z požadavku: jen známé, s výchozími hodnotami. */
export function reportParams(def: ReportDef, input: RecordData): RecordData {
  const out = defaultParams(def);
  for (const p of def.params) {
    const v = input[p.name];
    if (v === undefined || v === null || v === "") continue;
    if (p.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) continue;
    if (p.kind === "ref" && !/^[0-9a-f-]{36}$/i.test(String(v))) continue;
    out[p.name] = p.kind === "bool" ? v === true || v === "true" : String(v).slice(0, 40);
  }
  return out;
}

const runContext = (s: AppSession, t: ReportRunContext["t"]): ReportRunContext => ({ companyId: s.ctx.companyId, modules: s.ctx.modules, titleField: (o) => registry.objects.get(o)?.titleField ?? null, t });

export async function runReport(s: AppSession, module: string, id: string, input: RecordData) {
  const def = findReport(module, id);
  if (!def || !canRunReport(s, module, def)) throw new UserError("@SYS:NoAccess");
  const t = await getT(s.lang, s.ctx.tenantId);
  const params = reportParams(def, input);
  const res = await inTenant(s.ctx, (sess) => def.run(sess.sys().api(), params, runContext(s, t)));
  return {
    params,
    columns: res.columns.map((c) => ({ ...c, label: t(c.label) })),
    rows: res.rows,
  };
}

/** Soubor sestavy (CSV pro cizí systém, přílohy dokladů v PDF): stejná oprávnění i parametry jako výsledek na stránce. */
export async function buildReportFile(s: AppSession, module: string, id: string, fileId: string, input: RecordData): Promise<{ name: string; type: string; bytes: Uint8Array }> {
  const def = findReport(module, id);
  if (!def || !canRunReport(s, module, def)) throw new UserError("@SYS:NoAccess");
  const file = def.files?.find((f) => f.id === fileId);
  if (!file) throw new UserError("@SYS:NotFound");
  const t = await getT(s.lang, s.ctx.tenantId);
  const params = reportParams(def, input);
  const from = String(params.dateFrom ?? "");
  const to = String(params.dateTo ?? "");
  const name = file.fileName.replaceAll("{od}", from).replaceAll("{do}", to);
  if ("documents" in file) {
    const docs = await inTenant(s.ctx, (sess) => file.documents(sess.sys().api(), params, runContext(s, t)));
    const locale = s.lang === "en" ? "en-GB" : "cs-CZ";
    const day = (v: string) => (v ? new Intl.DateTimeFormat(locale, { timeZone: "UTC" }).format(new Date(`${v}T00:00:00Z`)) : "");
    const bytes = await attachmentsPdf(docs, {
      title: `${t(def.label)} ${day(from)} – ${day(to)}`,
      locale,
      t,
      read: (ref) => readFile(s.ctx, ref),
      print: async (p) => {
        const job = await printJob(s.ctx, p.object, p.id);
        return renderPdf(job.layout, job.data, { locale, title: job.title });
      },
    });
    return { name: `${name}.pdf`, type: "application/pdf", bytes };
  }
  const rows = await inTenant(s.ctx, (sess) => file.build(sess.sys().api(), params, runContext(s, t)));
  return {
    name: `${name}.csv`,
    type: "text/csv; charset=" + (file.charset === "cp1250" ? "windows-1250" : "utf-8"),
    bytes: csvBytes(rows, { delimiter: file.delimiter, charset: file.charset, header: file.header }),
  };
}
