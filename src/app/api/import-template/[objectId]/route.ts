/**
 * Šablona CSV pro import (hlavička z popisků polí). `?data=1` = i se záznamy (stejné filtry a řazení jako seznam,
 * hodnoty v tvaru pro import) — úprava v Excelu a import zpět aktualizuje záznamy podle klíče.
 * Objekt s obrázkem dostane šablonu s daty jako sešit Excelu: záznamy bez obrázku mají ve sloupci obrázku název
 * souboru podle klíče (`<kód>.png`) a druhý list nese zadání pro vygenerování obrázků (import je spáruje podle názvu).
 */
import { UserError } from "@/core/module";
import { can } from "@/core/security";
import { getSession } from "@/server/auth";
import { getObject, inTenant } from "@/server/data";
import type { RecordData } from "@/core/module";
import { getT } from "@/server/i18n";
import ExcelJS from "exceljs";
import { importLineColumns, importTemplate, importTemplateTable, loadImportLines, withExtFields } from "@/server/import";
import { hiddenFields } from "@/server/ui";

const MAX_ROWS = 50_000;
const PAGE = 2_000;

export async function GET(req: Request, { params }: { params: Promise<{ objectId: string }> }) {
  const s = await getSession();
  if (!s) return new Response(null, { status: 401 });
  const { objectId } = await params;
  try {
    const def = getObject(objectId);
    if (!s.ctx.modules.has(def.id.split(".")[0]) || !can(s.ctx.perms, def.id, "write") || def.systemOnly) throw new UserError("@SYS:NoAccess");
    const t = await getT(s.lang, s.ctx.tenantId);
    const url = new URL(req.url);
    let rows: RecordData[] | undefined;
    // svázané záznamy (adresy, kontakty subjektu…) — jen co uživatel smí upravovat
    const lineCols = importLineColumns(s.ctx, def, s.lang, "write");
    let lineData: Map<string, RecordData[][]> | undefined;
    if (url.searchParams.get("data") === "1") {
      let filters: Record<string, string> = {};
      try {
        const f = JSON.parse(url.searchParams.get("filters") ?? "{}");
        if (f && typeof f === "object") filters = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v)]));
      } catch {
        /* neplatné filtry = bez filtrů */
      }
      const sort = url.searchParams.get("sort") ?? undefined;
      const dir = url.searchParams.get("dir") === "desc" ? "desc" : "asc";
      rows = await inTenant(s.ctx, async (sess) => {
        const out: RecordData[] = [];
        for (let page = 1; out.length < MAX_ROWS; page++) {
          const r = await sess.list(objectId, { filters, sort, dir, page, pageSize: PAGE, maxPageSize: PAGE, lang: s.lang });
          out.push(...r.rows);
          if (r.rows.length < PAGE) break;
        }
        const res = out.slice(0, MAX_ROWS);
        if (lineCols.length) lineData = await loadImportLines(sess, def, lineCols, res);
        return res;
      });
    }
    const full = withExtFields(s.ctx, def);
    if (rows && Object.values(full.fields).some((f) => f.image)) {
      const buf = await imageBriefWorkbook(full, s.lang, t, hiddenFields(s.ctx, def), rows, { cols: lineCols, data: lineData }, s.ctx.dims);
      return new Response(new Uint8Array(buf), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${t(def.labelPlural)}.xlsx`)}`,
          "Cache-Control": "private, no-store",
        },
      });
    }
    const name = `${t(def.labelPlural)}.csv`;
    return new Response(importTemplate(withExtFields(s.ctx, def), s.lang, hiddenFields(s.ctx, def), rows, { cols: lineCols, data: lineData }, s.ctx.dims), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(null, { status: 403 });
    throw e;
  }
}

/** Název souboru obrázku z klíče záznamu — jen znaky bezpečné v názvu souboru. */
const imageFileName = (key: string) => `${key.trim().replace(/[^\p{L}\p{N}._-]+/gu, "_") || "obrazek"}.png`;

/** Šablona s daty jako sešit: list záznamů (název souboru u záznamů bez obrázku) + list se zadáním obrázků. */
async function imageBriefWorkbook(
  def: ReturnType<typeof getObject>,
  lang: Parameters<typeof importTemplateTable>[1],
  t: (label: string, params?: Record<string, string>) => string,
  hidden: string[],
  rows: RecordData[],
  lines: Parameters<typeof importTemplateTable>[4],
  dims: Parameters<typeof importTemplateTable>[5],
): Promise<ArrayBuffer> {
  const { head, body, fields, records } = importTemplateTable(def, lang, hidden, rows, lines, dims);
  const imageCols = fields.map((n, i) => (n && def.fields[n]?.image ? i : -1)).filter((i) => i >= 0);
  const keyOf = (r: RecordData) => String(r[def.titleField] ?? r.id ?? "");
  const needs = (r: RecordData) => imageCols.some((i) => !r[fields[i]]);
  for (let i = 0; i < body.length; i++) for (const c of imageCols) if (!records[i][fields[c]]) body[i][c] = imageFileName(keyOf(records[i]));

  const wb = new ExcelJS.Workbook();
  wb.creator = "Shanon";
  const ws = wb.addWorksheet(t(def.labelPlural).slice(0, 31));
  ws.addRow(head).font = { bold: true };
  for (const r of body) ws.addRow(r);
  ws.columns.forEach((c, i) => (c.width = Math.min(50, Math.max(10, head[i].length + 2))));
  ws.views = [{ state: "frozen", ySplit: 1 }];

  // zadání: klíč, název, popis (první textové pole) a název souboru — jen záznamy bez obrázku, každý jednou
  const label = (n: string | null) => (n ? head[fields.indexOf(n)] ?? n : null);
  const nameField = ["name", "description"].find((n) => n !== def.titleField && def.fields[n]?.edt.kind === "string") ?? null;
  const textField = Object.entries(def.fields).find(([n, f]) => f.edt.kind === "text" && !f.secret && fields.includes(n))?.[0] ?? null;
  const fileHead = t("@SYS:ImagePromptFile");
  const brief = wb.addWorksheet(t("@SYS:ImagePromptSheet").slice(0, 31));
  brief.getCell("A1").value = t("@SYS:ImagePrompt", { object: t(def.labelPlural).toLowerCase(), file: fileHead, key: label(def.titleField) ?? "" });
  brief.getCell("A1").alignment = { wrapText: true, vertical: "top" };
  brief.mergeCells("A1:D1");
  brief.getRow(1).height = 260;
  brief.getRow(3).values = [label(def.titleField), label(nameField), label(textField), fileHead].map((v) => v ?? "");
  brief.getRow(3).font = { bold: true };
  const seen = new Set<string>();
  for (const r of records) {
    const key = keyOf(r);
    if (!needs(r) || seen.has(key)) continue;
    seen.add(key);
    brief.addRow([key, nameField ? String(r[nameField] ?? "") : "", textField ? String(r[textField] ?? "") : "", imageFileName(key)]);
  }
  brief.columns = [{ width: 16 }, { width: 50 }, { width: 50 }, { width: 18 }];
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
