/**
 * Vykreslení tiskové sestavy (šablona + data) do HTML — stejné pro náhled
 * v návrháři, tiskovou stránku i účtenku v kase. Rozměry v mm.
 *
 * Stránkování: prvky nad tabulkou řádků tvoří hlavičku, tabulka teče
 * (prohlížeč ji rozdělí na stránky a zopakuje záhlaví), prvky pod tabulkou
 * se posunou o skutečnou výšku tabulky.
 */
import QRCode from "qrcode";
import { PAPERS, flowGroups, tableColumns, textBlocks, valueAt, type PrintColumn, type PrintData, type PrintElement, type PrintLayout, type ValueFormat } from "@/core/print";

export function formatValue(v: unknown, f: ValueFormat | undefined, locale: string): string {
  if (v === null || v === undefined || v === "") return "";
  switch (f) {
    case "money":
      return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v));
    case "qty":
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(Number(v));
    case "percent":
      return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(v))} %`;
    case "date": {
      const s = String(v);
      const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : new Date(s);
      return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString(locale);
    }
    default:
      return String(v);
  }
}

/** Text s vloženými poli: „Faktura {doc.number}“, „{doc.gross:money} Kč“. */
export function fillText(text: string, data: PrintData, locale: string): string {
  return text.replace(/\{([a-zA-Z0-9_.]+)(?::(\w+))?\}/g, (_, path: string, f?: string) => formatValue(valueAt(data, path), f as ValueFormat, locale));
}

/** QR kód jako SVG cesta (synchronně, bez canvasu). */
export function QrSvg({ text, size }: { text: string; size: number }) {
  if (!text) return null;
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return (
    // bílý okraj 4 moduly (norma QR)
    <svg viewBox={`-4 -4 ${n + 8} ${n + 8}`} width={`${size}mm`} height={`${size}mm`} shapeRendering="crispEdges">
      <rect x={-4} y={-4} width={n + 8} height={n + 8} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

const pt = (n?: number) => (n ? `${n}pt` : undefined);

function Table({ el, rows, locale, fontSize, design }: { el: PrintElement; rows: Record<string, unknown>[]; locale: string; fontSize: number; design?: boolean }) {
  // v návrháři všechny sloupce, při tisku podle obsahu (skrytý prázdný sloupec, jednotka v hlavičce)
  const cols = design ? (el.columns ?? []) : tableColumns(el.columns ?? [], rows);
  const size = pt(el.style?.size ?? fontSize - 1);
  return (
    <table style={{ width: `${el.w}mm`, borderCollapse: "collapse", fontSize: size, tableLayout: "fixed" }}>
      <colgroup>
        {cols.map((c, i) => (
          <col key={i} style={{ width: `${c.width}mm` }} />
        ))}
      </colgroup>
      <thead style={{ display: "table-header-group" }}>
        <tr>
          {cols.map((c, i) => (
            <th key={i} style={{ textAlign: c.align ?? "left", borderBottom: "0.3mm solid #000", padding: `${(el.style?.rowPad ?? 0.6) + 0.2}mm ${cellPad(c.width)}mm`, whiteSpace: "nowrap", overflow: "hidden", fontWeight: 700, background: el.style?.fill, color: el.style?.color }}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, ri) => (
          <tr key={ri} style={{ breakInside: "avoid" }}>
            {cols.map((c, i) => (
              <td key={i} style={{ textAlign: c.align ?? "left", padding: `${el.style?.rowPad ?? 0.6}mm ${cellPad(c.width)}mm`, borderBottom: "0.1mm solid #ccc", verticalAlign: "top", ...(numericCol(c) ? { whiteSpace: "nowrap" } : { overflowWrap: "anywhere" }) }}>
                {formatValue(r[c.field], c.format, locale)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Jeden prvek na absolutní pozici (mimo tabulku řádků). */
export function ElementView({
  el,
  data,
  locale,
  fontSize,
  designMode = false,
  flow = false,
}: {
  el: PrintElement;
  data: PrintData;
  locale: string;
  fontSize: number;
  designMode?: boolean;
  /** v toku (účtenka): bez absolutní pozice a pevné výšky textu */
  flow?: boolean;
}) {
  const s = el.style ?? {};
  if (el.showIf && !designMode) {
    const v = valueAt(data, el.showIf);
    if (v === null || v === undefined || v === "" || v === "0" || v === "0.00") return null;
  }
  const box: React.CSSProperties = {
    position: flow ? "relative" : "absolute",
    left: flow ? undefined : `${el.x}mm`,
    top: flow ? undefined : `${el.y}mm`,
    width: `${el.w}mm`,
    height: el.type === "table" || el.type === "vat" || (flow && el.type === "text") ? undefined : `${el.h}mm`,
    fontSize: pt(s.size ?? fontSize),
    fontWeight: s.bold ? 700 : 400,
    fontStyle: s.italic ? "italic" : undefined,
    textAlign: s.align ?? "left",
    color: s.color,
    background: el.type === "table" || el.type === "vat" ? undefined : s.fill,
    border: s.border || el.type === "rect" ? `0.3mm solid ${el.type === "rect" && s.color ? s.color : "#000"}` : undefined,
    boxSizing: "border-box",
    overflow: designMode ? "hidden" : "visible",
    whiteSpace: "pre-wrap",
    lineHeight: 1.25,
  };
  switch (el.type) {
    case "text":
      return <div style={box}>{fillText(el.text ?? "", data, locale)}</div>;
    case "line":
      return <div style={{ ...box, height: 0, border: undefined, borderTop: `0.3mm solid ${s.color ?? "#000"}` }} />;
    case "rect":
      return <div style={box} />;
    case "image": {
      const src = el.src || (el.field ? String(valueAt(data, el.field) ?? "") : "");
      // eslint-disable-next-line @next/next/no-img-element
      return src ? <img alt="" src={src} style={{ ...box, objectFit: "contain", objectPosition: s.align === "right" ? "right center" : s.align === "center" ? "center" : "left center" }} /> : <div style={{ ...box, border: designMode ? "0.2mm dashed #999" : undefined }} />;
    }
    case "qr": {
      const text = String(valueAt(data, el.field || "qr") ?? "");
      return <div style={box}>{text ? <QrSvg text={text} size={Math.min(el.w, el.h)} /> : designMode ? "QR" : null}</div>;
    }
    case "table":
    case "vat": {
      const rows = (valueAt(data, el.type === "vat" ? "vat" : el.field || "lines") as Record<string, unknown>[]) ?? [];
      return (
        <div style={{ ...box, height: designMode ? `${el.h}mm` : undefined, overflow: designMode ? "hidden" : "visible" }}>
          <Table el={el} rows={designMode ? rows.slice(0, 50) : rows} locale={locale} fontSize={fontSize} design={designMode} />
        </div>
      );
    }
  }
}

/** Vodorovný okraj buňky: 1 mm, v úzkém sloupci (role 58 mm) méně. */
const cellPad = (w: number) => Math.round(Math.min(1, Math.max(0.3, w * 0.08)) * 100) / 100;
/** Čísla a krátké údaje se nelámou uprostřed („1 2“, „k g“). */
const numericCol = (c: PrintColumn) => c.align === "right" || c.format === "money" || c.format === "qty" || c.format === "percent";

/** Celý doklad: hlavička (absolutně), tabulka řádků (teče), zbytek pod ní. */
export function PrintDocument({ layout, data, locale = "cs-CZ" }: { layout: PrintLayout; data: PrintData; locale?: string }) {
  const paper = PAPERS[layout.paper] ?? PAPERS.a4;
  const fs0 = layout.fontSize || 9;
  // účtenka (papír bez pevné výšky): prvky pod sebou podle obsahu — delší text nebo
  // víc sazeb DPH posune vše pod sebou, nic se nepřekrývá
  if (!paper.h) {
    const groups = flowGroups(layout, data);
    return (
      <div className="print-page" style={{ width: `${paper.w}mm`, fontFamily: "Arial, Helvetica, sans-serif", color: "#000", background: "#fff" }}>
        {groups.map((g, gi) => (
          <div key={gi} style={{ display: "flex", alignItems: "flex-start", marginTop: `${g.gap}mm` }}>
            {g.columns.map((c, ci) => (
              <div key={ci} style={{ flex: "none", width: `${c.w}mm`, marginLeft: `${c.x - (ci ? g.columns[ci - 1].x + g.columns[ci - 1].w : 0)}mm` }}>
                {c.items.map(({ el, gap }) => (
                  <div key={el.id} style={{ position: "relative", marginTop: `${gap}mm`, marginLeft: `${el.x - c.x}mm`, width: `${el.w}mm`, minHeight: el.type === "text" ? undefined : `${el.h}mm` }}>
                    <ElementView el={{ ...el, x: 0, y: 0 }} data={data} locale={locale} fontSize={fs0} flow />
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }
  const table = layout.elements.find((e) => e.type === "table");
  const page: React.CSSProperties = { width: `${paper.w}mm`, position: "relative", fontFamily: "Arial, Helvetica, sans-serif", color: "#000", background: "#fff" };
  const fs = layout.fontSize || 9;
  if (!table && layout.elements.some((e) => e.style?.flow || e.style?.pageBreak)) return <FlowingDocument layout={layout} data={data} locale={locale} />;
  if (!table) {
    const h = paper.h || Math.max(20, ...layout.elements.map((e) => e.y + e.h)) + 2;
    return (
      <div className="print-page" style={{ ...page, height: `${h}mm` }}>
        {layout.elements.map((el) => (
          <ElementView key={el.id} el={el} data={data} locale={locale} fontSize={fs} />
        ))}
      </div>
    );
  }
  const top = table.y;
  const bottom = table.y + table.h;
  // nad začátkem tabulky = hlavička; ostatní se posunou o skutečnou výšku tabulky
  const head = layout.elements.filter((e) => e !== table && e.y < top);
  const rest = layout.elements.filter((e) => e !== table && e.y >= top);
  const restH = Math.max(0, ...rest.map((e) => e.y - bottom + e.h));
  const rows = (valueAt(data, table.field || "lines") as Record<string, unknown>[]) ?? [];
  return (
    <div className="print-page" style={page}>
      <div style={{ position: "relative", height: `${top}mm` }}>
        {head.map((el) => (
          <ElementView key={el.id} el={el} data={data} locale={locale} fontSize={fs} />
        ))}
      </div>
      {/* pevná stránka: tabulka zabere aspoň navrženou výšku → souhrn zůstane dole, posune se jen při přetečení;
          role (účtenka): tabulka jen podle obsahu, souhrn hned pod ní — bez prázdného papíru */}
      <div style={{ marginLeft: `${table.x}mm`, minHeight: paper.h ? `${table.h}mm` : undefined }}>
        <Table el={table} rows={rows} locale={locale} fontSize={fs} />
      </div>
      <div style={{ position: "relative", height: `${restH + 2}mm`, breakInside: "avoid" }}>
        {rest.map((el) => (
          <ElementView key={el.id} el={{ ...el, y: el.y - bottom }} data={data} locale={locale} fontSize={fs} />
        ))}
      </div>
    </div>
  );
}

/** Sestava s tekoucími texty (smlouva): pevné prvky po úsecích, tekoucí text odstavci, `pageBreak` = nová stránka (jako PDF). */
function FlowingDocument({ layout, data, locale }: { layout: PrintLayout; data: PrintData; locale: string }) {
  const paper = PAPERS[layout.paper] ?? PAPERS.a4;
  const fs = layout.fontSize || 9;
  const els = [...layout.elements].sort((a, b) => a.y - b.y);
  const out: React.ReactNode[] = [];
  let base = 0;
  let fixed: PrintElement[] = [];
  const flush = (end: number, key: string) => {
    const h = Math.max(end, ...fixed.map((e) => e.y + e.h)) - base;
    if (fixed.length || h > 0)
      out.push(
        <div key={key} style={{ position: "relative", height: `${Math.max(0, h)}mm`, breakInside: "avoid" }}>
          {fixed.map((el) => (
            <ElementView key={el.id} el={{ ...el, y: el.y - base }} data={data} locale={locale} fontSize={fs} />
          ))}
        </div>,
      );
    fixed = [];
  };
  for (const el of els) {
    if (el.style?.pageBreak) {
      flush(el.y, `s-${el.id}`);
      out.push(<div key={`pb-${el.id}`} style={{ breakBefore: "page", height: "12mm" }} />);
      base = el.y;
    }
    if (!el.style?.flow) {
      fixed.push(el);
      continue;
    }
    flush(el.y, `s-${el.id}`);
    const size = el.style.size ?? fs;
    const blocks = textBlocks(fillText(el.text ?? "", data, locale));
    const ind = size * 3.2;
    out.push(
      <div key={el.id} style={{ marginLeft: `${el.x}mm`, width: `${el.w}mm`, fontSize: pt(size), color: el.style.color, lineHeight: 1.25 }}>
        {blocks.map((b, i) => {
          const head = b.kind === "title" || b.kind === "h" || b.kind === "sub";
          const left = b.kind === "point" || b.kind === "cont" ? ind : b.kind === "bullet" ? ind + size * 1.2 : 0;
          const gap = !i ? 0 : b.kind === "title" ? size * 1.4 : b.kind === "h" ? size : b.kind === "sub" ? size * 0.6 : b.kind === "point" || b.gap ? size * 0.4 : size * 0.25;
          return (
            <div
              key={i}
              style={{ position: "relative", paddingLeft: pt(left), marginTop: pt(gap), fontWeight: head ? 700 : 400, fontSize: b.kind === "title" ? pt(size + 3) : b.kind === "h" ? pt(size + 1.5) : undefined, textAlign: head || /https?:\/\//.test(b.text) ? "left" : "justify", breakAfter: head ? "avoid" : undefined, breakInside: "avoid" }}
            >
              {b.kind === "point" && <span style={{ position: "absolute", left: 0 }}>{b.num}</span>}
              {b.kind === "bullet" && <span style={{ position: "absolute", left: pt(ind) }}>–</span>}
              {b.text}
            </div>
          );
        })}
      </div>,
    );
    base = el.y + el.h - 2;
  }
  flush(base, "end");
  return <div className="print-page" style={{ width: `${paper.w}mm`, position: "relative", fontFamily: "Arial, Helvetica, sans-serif", color: "#000", background: "#fff" }}>{out}</div>;
}

/**
 * CSS pro tisk. Pevný papír (A4, A5, štítek): velikost stránky, bez okrajů prohlížeče.
 * Účtenka (role 80 / 58 mm, výška podle obsahu): velikost se nenastavuje — tiskne se na papír tiskárny,
 * bez okrajů prohlížeče a na střed. Ovladače rolí hlásí papír dvojím způsobem: jen potisknutelnou šířku
 * (XP-58: papír „58(48)“ = 48 mm, odsazení 0) nebo celou roli s nepotisknutelným okrajem (58 mm, 5 mm
 * po stranách). Dřívější pevný okraj 4 mm sedí jen na ten druhý — na XP-58 posunul účtenku doprava
 * a 48 mm široká šablona se do 40 mm nevešla a ořízla. Na střed sedí obojí i A4.
 */
export function printCss(layout: PrintLayout): string {
  const p = PAPERS[layout.paper] ?? PAPERS.a4;
  // účtenka na listu (A6): list pevné velikosti, obsah na střed, delší pokračuje na dalším listu
  if (p.sheet)
    return `@page { size: ${p.sheet.w}mm ${p.sheet.h}mm; margin: ${p.sheet.margin}mm 0; } @media print { html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; } body > div { min-height: 0 !important; } .no-print { display: none !important; } .print-page { break-inside: auto; } body .print-sheet { margin: 0 auto !important; } }`;
  if (p.h)
    return `@page { size: ${p.w}mm ${p.h}mm; margin: 0; } @media print { html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; } .no-print { display: none !important; } .print-page { break-inside: auto; } }`;
  // role: na střed papíru; obal stránky nesmí mít výšku obrazovky (na roli by to byly metry prázdného papíru)
  return `@page { margin: 0; } @media print { html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; } body > div { min-height: 0 !important; } .no-print { display: none !important; } .print-page { break-inside: auto; } body .print-sheet { margin: 0 auto !important; } }`;
}
