/**
 * Přílohy dokladů v jednom PDF: vpředu seznam dokladů se stránkou, kde příloha začíná, pak PDF a fotky v pořadí seznamu.
 * Fotka = jedna strana A4 (zmenšená, natočená podle EXIF). Co vložit nejde (ISDOC, zaheslované PDF), je v seznamu uvedené.
 */
import "server-only";
import { join } from "node:path";
import { PDFDocument as PdfLib, StandardFonts, rgb } from "pdf-lib";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { UserError } from "@/core/module";
import type { ReportDocument } from "@/core/report";

/** Souhrnná velikost příloh: soubor se skládá v paměti serveru. */
export const MAX_BYTES = 150 * 1024 * 1024;
const FONT_DIR = join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf");
const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 28;

type T = (label: string, params?: Record<string, string>) => string;
interface Row {
  doc: ReportDocument;
  /** pořadí první strany přílohy v části za seznamem (0 = první), null = nic se nevložilo */
  start: number | null;
  notes: string[];
}

/** Seznam dokladů; `offset` = počet stran seznamu (čísla stran příloh). */
function cover(rows: Row[], title: string, offset: number, locale: string, t: T): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: MARGIN + 8, info: { Title: title } });
  doc.registerFont("R", join(FONT_DIR, "DejaVuSans.ttf"));
  doc.registerFont("B", join(FONT_DIR, "DejaVuSans-Bold.ttf"));
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const x0 = MARGIN + 8;
  const widths = [58, 82, 88, 150, 92, 51];
  const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2 });
  const day = new Intl.DateTimeFormat(locale, { timeZone: "UTC" });
  let y = MARGIN + 8;
  const line = (cells: string[], bold = false) => {
    doc.font(bold ? "B" : "R").fontSize(7.5);
    const h = Math.max(...cells.map((c, i) => doc.heightOfString(c || " ", { width: widths[i] - 6 }))) + 5;
    if (y + h > A4.h - MARGIN - 12) {
      doc.addPage();
      y = MARGIN + 8;
    }
    let x = x0;
    cells.forEach((c, i) => {
      doc.fillColor("#000").text(c, x, y, { width: widths[i] - 6, align: i >= 4 ? "right" : "left" });
      x += widths[i];
    });
    doc.lineWidth(0.4).strokeColor("#ccc").moveTo(x0, y + h - 3).lineTo(x0 + widths.reduce((a, b) => a + b, 0), y + h - 3).stroke();
    y += h;
  };
  doc.font("B").fontSize(13).text(title, x0, y);
  y += 26;
  line([t("@TAX:TaxDate"), t("@TAX:DocumentNum"), t("@TAX:AttachmentsExternal"), t("@TAX:Partner"), t("@TAX:AmountGross"), t("@TAX:AttachmentsPage")], true);
  for (const r of rows) {
    const d = r.doc;
    const page = r.start === null ? (r.notes.length ? "–" : t("@TAX:AttachmentsMissing")) : String(offset + r.start + 1);
    line([d.date ? day.format(new Date(`${d.date}T00:00:00Z`)) : "", d.num, d.externalNum, [d.partner, ...r.notes].filter(Boolean).join("\n"), `${money.format(Number(d.gross))} ${d.currency}`.trim(), page]);
  }
  doc.end();
  return done;
}

export async function attachmentsPdf(
  docs: ReportDocument[],
  opts: { title: string; locale: string; t: T; read: (id: string) => Promise<{ name: string; mime: string; data: Buffer }>; print: (p: { object: string; id: string }) => Promise<Buffer> },
): Promise<Buffer> {
  const { t } = opts;
  const size = docs.reduce((a, d) => a + d.files.reduce((b, f) => b + (f.size ?? 0), 0), 0);
  if (size > MAX_BYTES) throw new UserError("@TAX:AttachmentsTooBig", { size: String(Math.ceil(size / 1048576)), max: String(MAX_BYTES / 1048576) });
  const out = await PdfLib.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const rows: Row[] = [];
  // po jednom: v paměti je vždy jen jeden zdrojový soubor
  for (const doc of docs) {
    const from = out.getPageCount();
    const notes: string[] = [];
    const append = async (pdf: Uint8Array) => {
      const src = await PdfLib.load(pdf, { updateMetadata: false });
      for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
    };
    if (doc.print) {
      try {
        await append(await opts.print(doc.print));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        notes.push(t(e.label, e.params));
      }
    }
    for (const f of doc.files) {
      const isPdf = f.mime === "application/pdf" || /\.pdf$/i.test(f.name);
      if (!isPdf && !f.mime?.startsWith("image/")) {
        notes.push(t("@TAX:AttachmentsNotPrintable", { name: f.name }));
        continue;
      }
      const file = await opts.read(f.id);
      try {
        if (isPdf) await append(file.data);
        else {
          const jpg = await sharp(file.data).rotate().flatten({ background: "#fff" }).resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
          const img = await out.embedJpg(jpg);
          const landscape = img.width > img.height;
          const [w, h] = landscape ? [A4.h, A4.w] : [A4.w, A4.h];
          const k = Math.min((w - 2 * MARGIN) / img.width, (h - 2 * MARGIN) / img.height, 1);
          out.addPage([w, h]).drawImage(img, { x: (w - img.width * k) / 2, y: (h - img.height * k) / 2, width: img.width * k, height: img.height * k });
        }
      } catch {
        // zaheslované nebo poškozené PDF, neznámý formát obrázku
        notes.push(t("@TAX:AttachmentsUnreadable", { name: f.name }));
      }
    }
    // číslo dokladu na prvním listu, ať jde vytištěný list přiřadit
    if (out.getPageCount() > from) {
      const page = out.getPage(from);
      const label = doc.num.normalize("NFD").replace(/[^\x20-\x7e]/g, "");
      if (label && page.getRotation().angle === 0) page.drawText(label, { x: page.getMediaBox().x + 8, y: page.getMediaBox().y + 6, size: 7, font, color: rgb(0.35, 0.35, 0.35) });
    }
    rows.push({ doc, start: out.getPageCount() > from ? from : null, notes });
  }
  // počet stran seznamu na číslech stran nezávisí
  const pages = (await PdfLib.load(await cover(rows, opts.title, 0, opts.locale, t))).getPageCount();
  const front = await PdfLib.load(await cover(rows, opts.title, pages, opts.locale, t));
  (await out.copyPages(front, front.getPageIndices())).forEach((page, i) => out.insertPage(i, page));
  out.setTitle(opts.title);
  return Buffer.from(await out.save());
}
