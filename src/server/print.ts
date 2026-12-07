/**
 * Tisk dokladů podle šablon (Tiskové sestavy): data dokladu, výběr šablony,
 * katalog polí pro návrhář. Oprávnění: tisk = právo číst doklad.
 */
import sharp from "sharp";
import { storageFor } from "./storage";

/**
 * Podpis z fotky / skenu pro tisk: ořízne prázdný okraj, světlé pozadí (papír) zprůhlední a zmenší
 * (fotka z telefonu má megabajty, do PDF stačí 900 px). Nejde-li to, použije se obrázek, jak je.
 */
export async function cleanSignature(bytes: Uint8Array | Buffer): Promise<string> {
  try {
    const { data, info } = await sharp(bytes)
      .rotate()
      .trim({ threshold: 40 })
      .resize({ width: 900, height: 400, fit: "inside", withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    for (let i = 0; i < data.length; i += 4) {
      // papír = světlé a bez barvy; inkoust (modrý / černý) zůstane, jeho světlé okraje se plynule prolnou
      const light = Math.min(data[i], data[i + 1], data[i + 2]);
      if (light > 228) data[i + 3] = 0;
      else if (light > 195) data[i + 3] = Math.round(((228 - light) / 33) * data[i + 3]);
    }
    const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
  }
}
import { UserError, type DataApi, type RecordData } from "@/core/module";
import { can } from "@/core/security";
import { applyColorMode, layoutForPaper, type PaperKind, type PrintLayout, type PrintableDef, type PrintSignatures } from "@/core/print";
import { labelTable, registry, modules } from "@/registry";
import { resolveLabel } from "@/core/labels";
import { docLanguageFor } from "@/modules/sys/country";
import { inTenant, type Ctx } from "./data";
import type { PrismaClient } from "@/generated/prisma/client";

export function findPrintable(docType: string): PrintableDef | null {
  for (const m of modules) for (const p of m.printables ?? []) if (p.id === docType) return p;
  return null;
}

/** Tisknutelné doklady zapnutých modulů, které uživatel smí číst. */
export function printablesFor(ctx: Ctx): PrintableDef[] {
  return modules.filter((m) => ctx.modules.has(m.id)).flatMap((m) => m.printables ?? []).filter((p) => can(ctx.perms, p.id, "read"));
}

function assertPrintable(ctx: Ctx, docType: string): PrintableDef {
  const p = findPrintable(docType);
  if (!p || !ctx.modules.has(docType.split(".")[0]) || !can(ctx.perms, docType, "read")) throw new UserError("@SYS:NoAccess");
  return p;
}

export function parseLayout(raw: unknown, p: PrintableDef): PrintLayout {
  try {
    const l = JSON.parse(String(raw ?? "")) as PrintLayout;
    if (l && Array.isArray(l.elements)) return l;
  } catch {
    /* poškozené rozvržení → výchozí */
  }
  return p.defaultLayout();
}

/**
 * Jazyk dokladu: pole dokladu → partner (první odkaz na objekt s polem `docLanguage`: odběratel, dodavatel, subjekt)
 * → jeho subjekt adresáře → země adresy z číselníku států (`docLanguageFor`). Nic = null (výchozí šablona).
 */
async function docLanguageOf(api: DataApi, docType: string, record: RecordData): Promise<string | null> {
  const def = registry.objects.get(docType);
  if (!def) return null;
  if (def.fields.docLanguage && record.docLanguage) return String(record.docLanguage);
  for (const [name, f] of Object.entries(def.fields)) {
    const target = f.edt.kind === "ref" && f.edt.refObject ? registry.objects.get(f.edt.refObject) : undefined;
    if (!target?.fields.docLanguage || !record[name]) continue;
    if (target.id === "gab.subject") return docLanguageFor(api, String(record[name]));
    const rec = await api.get(target.id, String(record[name])).catch(() => null);
    if (!rec) continue;
    if (rec.docLanguage) return String(rec.docLanguage);
    return target.fields.subjectId ? docLanguageFor(api, rec.subjectId as string | null) : null;
  }
  return null;
}

/** Data dokladu a šablona (zvolená, jinak výchozí druhu v jazyce partnera). */
/** `paper` = papír tiskárny, na kterou se tiskne (tisková stanice); jinak podle tiskárny pokladny */
export async function printJob(ctx: Ctx, docType: string, recordId: string, templateId?: string | null, client?: PrismaClient, paper?: PaperKind | null) {
  const p = assertPrintable(ctx, docType);
  return inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const rec0 = await s.get(docType, recordId);
      if (!rec0) throw new UserError("@SYS:NotFound");
      const all = await api.find("prt.template", { docType }, { take: 50, orderBy: { code: "asc" } });
      // jazyk dokladů partnera: šablony v tom jazyce, jinak šablony bez jazyka (výchozí), jinak všechny
      const lang = await docLanguageOf(api, docType, rec0);
      const inLang = lang ? all.filter((t) => t.language === lang) : [];
      const neutral = all.filter((t) => !t.language);
      const templates = inLang.length ? inLang : neutral.length ? neutral : all;
      // papír tiskárny (účtenka: role pokladny / A6) — šablona navržená přímo na něj má přednost
      const roll = !p.rollPaper ? null : paper !== undefined ? paper : await p.rollPaper(api, ctx.companyId, recordId).catch(() => null);
      const forPaper = roll ? templates.filter((t) => parseLayout(t.layout, p).paper === roll) : [];
      const data = await p.dataset(api, ctx.companyId, recordId);
      // druh partnera dokladu (organizace / osoba): šablona určená pro něj má přednost, šablona pro jiný druh se nepoužije
      const ptype = String((data.partner as Record<string, unknown> | undefined)?.type ?? "");
      const pick = (list: RecordData[]) => {
        const ok = list.filter((t) => !t.partnerType || t.partnerType === ptype);
        const own = ok.filter((t) => !!t.partnerType);
        return own.find((t) => t.isDefault) ?? own[0] ?? ok.find((t) => t.isDefault) ?? ok[0];
      };
      const tpl =
        // šablona podle id, nebo podle kódu (další sestava dokladu z nabídky Tisk, např. SPLATKY)
        all.find((t) => t.id === templateId || (!!templateId && t.code === templateId)) ??
        pick(forPaper) ??
        pick(templates) ??
        templates[0] ??
        null;
      // barevnost: šablona, jinak Parametry tisku firmy
      const [prtParams] = await api.find("prt.parameters", {}, { take: 1 }).catch(() => [] as RecordData[]);
      const colorMode = String(tpl?.colorMode || prtParams?.colorMode || "color");
      // způsob platby účtenky v jazyce uživatele
      const doc = data.doc as Record<string, unknown> | undefined;
      const payLabels: Record<string, string> = { cash: "@POS:Cash", card: "@POS:Card", qr: "@POS:QrPayment" };
      const textLang = (lang === "cs" || lang === "en" ? lang : null) ?? ctx.lang ?? "cs";
      if (doc && typeof doc.payment === "string" && payLabels[doc.payment]) doc.payment = resolveLabel(labelTable, payLabels[doc.payment], textLang);
      if (doc?.qr) doc.qrNote = resolveLabel(labelTable, "@POS:QrAwaitingNote", textLang);
      const record = (await api.get(docType, recordId)) as RecordData;
      // logo firmy (příloha Organizace) → data: URL pro sestavu
      const co = data.company as Record<string, unknown> | undefined;
      if (co?.logoId) {
        const ref = await s.tx.sysDocuRef.findFirst({ where: { id: String(co.logoId), tenantId: ctx.tenantId } });
        const bytes = ref?.storageKey ? await storageFor(ref.storage).get(s.tx, ctx.tenantId, ref.storageKey) : null;
        // šablona v odstínech šedi / černobíle: logo taky šedě
        const mono = colorMode === "gray" || colorMode === "black";
        const img = bytes && mono ? await sharp(Buffer.from(bytes)).grayscale().png().toBuffer().catch(() => null) : null;
        if (bytes && ref) co.logo = img ? `data:image/png;base64,${img.toString("base64")}` : `data:${ref.mime ?? "image/png"};base64,${Buffer.from(bytes).toString("base64")}`;
      }
      // podpisy osob (příloha druhu Podpis, nejnovější) → data: URL; hromadně jedním dotazem
      const sigs = data.signatures as PrintSignatures | undefined;
      if (sigs && Object.keys(sigs).length) {
        const refs = await s.tx.sysDocuRef.findMany({
          where: { tenantId: ctx.tenantId, docType: "signature", kind: "file", OR: Object.values(sigs).map((x) => ({ objectId: x.objectId, recordId: x.recordId })) },
          orderBy: { createdAt: "desc" },
        });
        const sig: Record<string, string> = {};
        for (const [key, who] of Object.entries(sigs)) {
          const ref = refs.find((r) => r.objectId === who.objectId && r.recordId === who.recordId);
          const bytes = ref?.storageKey ? await storageFor(ref.storage).get(s.tx, ctx.tenantId, ref.storageKey) : null;
          if (bytes && ref) sig[key] = await cleanSignature(bytes);
        }
        data.sig = sig;
      }
      // přílohy PDF (ISDOC); chyba přílohy tisk nezastaví
      const attachments = p.attachments ? await p.attachments(api, ctx.companyId, recordId).catch(() => []) : [];
      const base = tpl ? parseLayout(tpl.layout, p) : p.defaultLayout();
      return {
        attachments,
        title: String(record[p.numberField] ?? ""),
        layout: applyColorMode(layoutForPaper(p, base, roll), colorMode),
        templateId: tpl ? String(tpl.id) : null,
        // výběr v náhledu: všechny šablony druhu (i v jiném jazyce)
        templates: all.map((t) => ({ id: String(t.id), name: String(t.name) })),
        data,
      };
    },
    client,
  );
}

/** Poslední doklady druhu pro výběr v náhledu návrháře. */
export async function recentDocs(ctx: Ctx, docType: string, q = "") {
  const p = assertPrintable(ctx, docType);
  return inTenant(ctx, async (s) => {
    const r = await s.list(docType, { q: q || undefined, sort: "createdAt", dir: "desc", pageSize: 30 });
    return r.rows.map((x) => ({ id: String(x.id), number: String(x[p.numberField] ?? "") }));
  });
}

/** Nejvýš tolik dokladů najednou — každý je vlastní transakce, PDF roste se stránkami. */
export const PRINT_BATCH_MAX = 100;

/** Id dokladů hromadného tisku z adresy (?ids=a,b,c), bez duplicit, v pořadí výběru. */
export function batchIds(raw: string | null | undefined): string[] {
  const ids = [...new Set(String(raw ?? "").split(",").map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (!ids.length) throw new UserError("@SYS:Required");
  if (ids.length > PRINT_BATCH_MAX) throw new UserError("@PRT:BatchTooMany", { max: String(PRINT_BATCH_MAX) });
  return ids;
}

/** Doklady, které se v seznamu a detailu tisknou rovnou (bez náhledu) — účtenka. */
export function directPrintObjectIds(): Set<string> {
  return new Set(modules.flatMap((m) => (m.printables ?? []).filter((p) => p.directPrint).map((p) => p.id)));
}

export function printableObjectIds(): Set<string> {
  return new Set(modules.flatMap((m) => (m.printables ?? []).map((p) => p.id)));
}

void registry;
