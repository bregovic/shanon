/**
 * Import vydaných faktur z ISDOC (.isdoc, .isdocx, PDF s ISDOC) — tlačítko Import nad vydanými fakturami.
 *
 * Založí koncept faktury s číslem z ISDOC (převod z jiného systému), odběratele najde podle IČO / DIČ,
 * jinak ho založí (IČO → ARES), řádky s daňovým kódem podle sazby a soubor přiloží. Zaúčtování zůstává
 * na uživateli. Faktura se stejným číslem = chyba (nic se nezaloží). Zkontrolovat = jen kontrola bez zápisu.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { fillLabel, resolveLabel, type Lang } from "@/core/labels";
import { UserError, type DataApi, type RecordData } from "@/core/module";
import { labelTable } from "@/registry";
import { createFromRegistry, createPartner } from "@/modules/gab/registry-lookup";
import { taxCodeFor } from "@/modules/int/documents";
import type { OcrParty, OcrResult } from "@/modules/int/ocr";
import { isdocFromFile, parseIsdoc } from "@/modules/prt/isdoc";
import { inTenant, type Ctx } from "./data";
import { addFile } from "./docuref";
import type { ImportReport } from "./import";

const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const normVat = (s: unknown) => String(s ?? "").replace(/\s/g, "").toUpperCase();

/** Je soubor ISDOC? (vrátí XML, jinak null) */
export const isdocXml = (name: string, data: Buffer) => {
  try {
    return isdocFromFile(name, data);
  } catch {
    return null;
  }
};

async function findCustomer(data: DataApi, p: OcrParty): Promise<RecordData | null> {
  const reg = digits(p.regNo);
  if (reg) {
    const [c] = await data.find("ar.customer", { regNo: reg }, { take: 1 });
    if (c) return c;
  }
  let subj: RecordData | undefined;
  if (reg) [subj] = await data.find("gab.subject", { regNo: reg }, { take: 1 });
  if (!subj && p.vatId) [subj] = await data.find("gab.subject", { vatId: normVat(p.vatId) }, { take: 1 });
  if (!subj) return null;
  const [c] = await data.find("ar.customer", { subjectId: subj.id }, { take: 1 });
  return c ?? (await createPartner(data, String(subj.id), "ar.customer"));
}

async function createCustomer(data: DataApi, p: OcrParty): Promise<RecordData> {
  const query = digits(p.regNo) || normVat(p.vatId);
  const id = query ? await createFromRegistry(data, query, {}).catch(() => null) : null;
  const subj = id
    ? await data.get("gab.subject", id)
    : await data.create("gab.subject", { name: String(p.name || p.regNo || p.vatId || "?").slice(0, 120), regNo: digits(p.regNo) || null, vatId: p.vatId ? normVat(p.vatId) : null });
  const [c] = await data.find("ar.customer", { subjectId: subj!.id }, { take: 1 });
  return c ?? (await createPartner(data, String(subj!.id), "ar.customer"));
}

/** Skupiny zápisů jednotky (ISDOC posílá kód UN/ECE nebo text) — první = kód v číselníku. */
const UNIT_ALIASES = [
  ["h", "hod", "hodina", "hodiny", "hr", "hrs", "hour", "hours", "hur"],
  ["ks", "kus", "kusy", "pcs", "pc", "c62", "ea"],
  ["den", "dny", "dní", "day", "days", "dav"],
  ["měs", "měsíc", "mes", "month", "mon"],
  ["kg", "kgm"],
  ["m2", "m²", "mtk"],
];
const unitKey = (code: unknown) => {
  const c = String(code ?? "").trim().toLowerCase().replace(/\.$/, "");
  return UNIT_ALIASES.find((g) => g.includes(c))?.[0] ?? c;
};

/** Jednotka řádku z číselníku podle kódu z ISDOC (h = hod = HUR…); nenajde-li, řádek bez jednotky. */
function unitFinder(data: DataApi) {
  let units: RecordData[] | null = null;
  return async (code: string | null): Promise<string | null> => {
    if (!code) return null;
    units ??= await data.find("inv.unit", {}, { take: 500 }).catch(() => []);
    const k = unitKey(code);
    return (units.find((u) => unitKey(u.code) === k)?.id as string) ?? null;
  };
}

/** Kontrola a založení jedné faktury (v transakci). */
async function importOne(data: DataApi, r: OcrResult, write: boolean, report: ImportReport): Promise<string | null> {
  const err = (message: string) => {
    report.errors.push({ row: 1, column: null, message });
    return null;
  };
  if (r.docType === "advance") return err("@TAX:IsdocNotInvoice");
  if (!r.docNumber) return err("@TAX:IsdocNoNumber");
  if ((await data.find("ar.invoice", { invoiceNum: r.docNumber }, { take: 1 })).length) return err("@TAX:IsdocDuplicate");
  // odběratel = příjemce faktury
  const p = r.recipient;
  if (!p.name && !p.regNo && !p.vatId) return err("@TAX:IsdocNoCustomer");
  let cust = await findCustomer(data, p);
  if (!cust && !write) {
    report.warnings.push({ row: 1, column: null, message: "@TAX:IsdocNewCustomer" });
    report.created++;
    return null;
  }
  cust ??= await createCustomer(data, p);
  if (!write) {
    report.created++;
    return null;
  }
  const [cur] = r.currency ? await data.find("sys.currency", { code: r.currency }, { take: 1 }) : [];
  const header = await data.create("ar.invoice", {
    customerId: cust.id,
    invoiceNum: r.docNumber,
    invoiceDate: r.issueDate,
    taxDate: r.taxDate ?? r.issueDate,
    dueDate: r.dueDate ?? null,
    vs: r.vs ?? null,
    currencyId: cur?.id ?? null,
    description: r.note?.slice(0, 255) ?? null,
  });
  const lines = r.lines.length ? r.lines : [{ description: r.docNumber, qty: 1, unit: null, unitPrice: r.amountNet ?? r.amountGross ?? 0, taxRate: null, amountNet: null }];
  const unitOf = unitFinder(data);
  for (const l of lines) {
    const rate = l.taxRate ?? (r.amountNet ? Math.round(((r.taxAmount ?? 0) / r.amountNet) * 100) : null);
    await data.create("ar.invoiceLine", {
      invoiceId: header.id,
      description: String(l.description ?? "—").slice(0, 255),
      qty: l.qty ?? 1,
      unitId: await unitOf(l.unit),
      unitPrice: l.unitPrice ?? l.amountNet ?? 0,
      taxCodeId: await taxCodeFor(data, rate, "output"),
    });
  }
  // zaokrouhlení podle ISDOC (vystavená faktura už je daná — ne podle pravidla měny v Shanonu)
  let fresh = (await data.get("ar.invoice", String(header.id)))!;
  if (r.rounding !== null && r.rounding !== undefined && Number(fresh.roundingAmount ?? 0) !== r.rounding)
    fresh = await data.update("ar.invoice", String(header.id), { roundingAmount: r.rounding.toFixed(2) });
  // součet podle ISDOC (k úhradě = s DPH + zaokrouhlení) — rozdíl jen upozorní (sleva na dokladu, jiné DPH)
  const payable = r.amountGross === null ? null : r.amountGross + (r.rounding ?? 0);
  if (payable !== null && Math.abs(Number(fresh.amountGross) - payable) >= 0.01)
    report.warnings.push({ row: 1, column: null, message: "@TAX:IsdocTotalDiffers" });
  report.created++;
  return String(header.id);
}

/** Import ISDOC do vydaných faktur (tvar výsledku jako obecný import). */
export async function importIssuedIsdoc(
  ctx: Ctx,
  file: { name: string; data: Buffer },
  dryRun: boolean,
  lang: Lang = "cs",
  client?: PrismaClient,
  /** další soubory k faktuře (PDF se stejným názvem z archivu) */
  extra: { name: string; data: Buffer }[] = [],
): Promise<ImportReport> {
  const xml = isdocXml(file.name, file.data);
  if (!xml) throw new UserError("@INT:IsdocInvalid");
  const r = parseIsdoc(xml);
  const report: ImportReport = { total: 1, created: 0, updated: 0, skipped: 0, columns: [], missing: [], errors: [], warnings: [], applied: false };
  const id = await inTenant(ctx, (s) => importOne(s.api(), r, !dryRun, report), client);
  if (id && !report.errors.length) {
    // soubor k faktuře (vlastní transakce)
    const type = /\.pdf$/i.test(file.name) ? "application/pdf" : /\.isdocx$/i.test(file.name) ? "application/zip" : "application/xml";
    await addFile(ctx, "ar.invoice", id, { name: file.name, type, data: file.data }, client);
    for (const x of extra) await addFile(ctx, "ar.invoice", id, { name: x.name, type: /\.pdf$/i.test(x.name) ? "application/pdf" : "application/octet-stream", data: x.data }, client);
    report.applied = true;
  }
  // hlášky v jazyce uživatele (jako obecný import)
  const t = (ref: string) => fillLabel(resolveLabel(labelTable, ref, lang), { num: String(r.docNumber ?? "") });
  for (const x of [...report.errors, ...report.warnings]) x.message = t(x.message);
  return report;
}

const ISDOC_FILE = /\.(isdoc|isdocx|pdf|xml)$/i;
const fileName = (n: string) => n.split(/[\\/]/).pop() ?? n;
const baseName = (n: string) => fileName(n).replace(/\.[^.]+$/, "").toLowerCase();

/**
 * Víc souborů ISDOC najednou (vybrané soubory, archiv ZIP): každá faktura zvlášť (vlastní transakce), vadný soubor
 * nebo faktura, která už existuje, se přeskočí s upozorněním a ostatní se naimportují. PDF se stejným názvem jako
 * soubor .isdoc / .isdocx se přiloží k jeho faktuře.
 */
export async function importIssuedIsdocMany(ctx: Ctx, files: { name: string; data: Buffer }[], dryRun: boolean, lang: Lang = "cs", client?: PrismaClient): Promise<ImportReport> {
  const t = (ref: string) => fillLabel(resolveLabel(labelTable, ref, lang), {});
  const all = files.filter((f) => ISDOC_FILE.test(f.name) && !/(^|\/)__MACOSX\//.test(f.name));
  const xmlBases = new Set(all.filter((f) => /\.(isdoc|isdocx|xml)$/i.test(f.name)).map((f) => baseName(f.name)));
  // PDF ke stejnojmennému ISDOC = jen příloha
  const extraOf = new Map<string, { name: string; data: Buffer }[]>();
  const main: { name: string; data: Buffer }[] = [];
  for (const f of all) {
    if (/\.pdf$/i.test(f.name) && xmlBases.has(baseName(f.name))) extraOf.set(baseName(f.name), [...(extraOf.get(baseName(f.name)) ?? []), { ...f, name: fileName(f.name) }]);
    else main.push(f);
  }
  const report: ImportReport = { total: main.length, created: 0, updated: 0, skipped: 0, columns: [], missing: [], errors: [], warnings: [], applied: false };
  if (!main.length) throw new UserError("@INT:IsdocInvalid");
  let row = 0;
  for (const f of main) {
    row++;
    const name = fileName(f.name);
    try {
      const r = await importIssuedIsdoc(ctx, { name, data: f.data }, dryRun, lang, client, extraOf.get(baseName(f.name)) ?? []);
      for (const w of r.warnings) report.warnings.push({ row, column: name, message: `${name}: ${w.message}` });
      if (r.errors.length) {
        report.skipped++;
        for (const e of r.errors) report.warnings.push({ row, column: name, message: `${name}: ${e.message}` });
      } else report.created += r.created;
      if (r.applied) report.applied = true;
    } catch (e) {
      report.skipped++;
      report.warnings.push({ row, column: name, message: `${name}: ${e instanceof UserError ? t(e.label) : e instanceof Error ? e.message : String(e)}` });
    }
  }
  if (!dryRun) report.applied = true;
  return report;
}
