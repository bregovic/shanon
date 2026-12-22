/**
 * Tiskové sestavy: šablona = rozvržení prvků na stránce (v milimetrech),
 * data = sada hodnot dokladu (`PrintData`). Moduly deklarují tisknutelné
 * doklady (`ModuleDef.printables`): odkud se berou data a jaká pole nabídnout
 * v návrháři. Vykresluje `src/lib/print-render.tsx` (náhled, tisk, kasa).
 */
import type { DataApi } from "./module";
import type { LabelRef } from "./labels";

export type PaperKind = "a4" | "a5" | "receipt80" | "receipt58" | "receiptA6" | "label";

/**
 * Rozměry papíru v mm (výška 0 = podle obsahu, účtenka). `sheet` = účtenka v toku na listu pevné velikosti
 * (A6): obsah široký `w` na střed listu, delší účtenka pokračuje na dalším listu.
 */
export const PAPERS: Record<PaperKind, { w: number; h: number; sheet?: { w: number; h: number; margin: number } }> = {
  a4: { w: 210, h: 297 },
  a5: { w: 148, h: 210 },
  receipt80: { w: 72, h: 0 },
  receipt58: { w: 48, h: 0 },
  receiptA6: { w: 93, h: 0, sheet: { w: 105, h: 148, margin: 6 } },
  label: { w: 100, h: 60 },
};

export type ValueFormat = "text" | "money" | "date" | "qty" | "percent";

export interface PrintColumn {
  /** pole řádku (např. "description", "qty") */
  field: string;
  label: string;
  width: number;
  align?: "left" | "right" | "center";
  format?: ValueFormat;
  /** sloupec bez hodnoty ve všech řádcích se nevytiskne (šířku dostane nejširší textový sloupec) */
  hideEmpty?: boolean;
  /** pole jednotky (např. "unit"): mají-li ji všechny řádky stejnou, přidá se do hlavičky („Množství (h)“) a sloupec jednotky se skryje */
  unitFrom?: string;
}

/** Sloupce tabulky k tisku podle obsahu řádků (`hideEmpty`, `unitFrom`); skrytou šířku dostane nejširší levý sloupec. */
export function tableColumns(cols: PrintColumn[], rows: Record<string, unknown>[]): PrintColumn[] {
  const val = (r: Record<string, unknown>, f: string) => String(r[f] ?? "").trim();
  const out = cols.map((c) => ({ ...c }));
  const hidden = new Set<string>();
  for (const c of out) {
    if (!c.unitFrom || !rows.length) continue;
    const units = rows.map((r) => val(r, c.unitFrom!));
    const unitCol = out.find((u) => u.field === c.unitFrom);
    if (units[0] && units.every((u) => u === units[0])) {
      c.label = `${c.label} (${units[0]})`;
      hidden.add(c.unitFrom);
      // šířku sloupce jednotky dostane množství (delší hlavička se nezalomí)
      if (unitCol) {
        c.width += unitCol.width;
        unitCol.width = 0;
      }
    }
  }
  for (const c of out) if (c.hideEmpty && !rows.some((r) => val(r, c.field))) hidden.add(c.field);
  if (!hidden.size) return out;
  const keep = out.filter((c) => !hidden.has(c.field));
  const freed = out.filter((c) => hidden.has(c.field)).reduce((s, c) => s + c.width, 0);
  const wide = keep.filter((c) => (c.align ?? "left") === "left").sort((a, b) => b.width - a.width)[0] ?? keep[0];
  if (wide) wide.width += freed;
  return keep;
}

export interface PrintElement {
  id: string;
  /** text = statický text s vloženými poli {doc.number} / {doc.gross:money} */
  type: "text" | "table" | "vat" | "qr" | "image" | "line" | "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  /** zdroj QR (výchozí "qr" = QR platba); u tabulky zdroj řádků (výchozí "lines", např. "partLines") */
  field?: string;
  /** obrázek jako data: URL (logo) */
  src?: string;
  /** prvek se vytiskne jen, když pole (cesta) má hodnotu — např. kód EET */
  showIf?: string;
  columns?: PrintColumn[];
  style?: { size?: number; bold?: boolean; italic?: boolean; align?: "left" | "center" | "right"; color?: string; border?: boolean; fill?: string; /** tabulka: svislý okraj buňky v mm (výchozí 0,6) */ rowPad?: number;
    /** text teče přes stránky (odstavce, nadpisy „1. NÁZEV“ tučně) a prvky pod ním se posunou – znění smlouvy */
    flow?: boolean;
    /** prvek začne na nové stránce (a s ním prvky pod ním) */
    pageBreak?: boolean;
    /** prvek pod tabulkou ukotvený dole (podpisy nad patičkou): drží navrženou pozici, i když se zbytek posouvá s tabulkou,
     *  a ustoupí (celá ukotvená skupina) jen tomu, co by překryl */
    anchor?: "bottom" };
}

export interface PrintLayout {
  paper: PaperKind;
  /** výchozí písmo v bodech */
  fontSize: number;
  elements: PrintElement[];
}

export type PrintData = Record<string, unknown>;

/** Barvy tisku šablony: barevně, odstíny šedi (barvy → šedá stejného jasu), černobíle (text a čáry černě, bez výplní). */
export type PrintColorMode = "color" | "gray" | "black";

function grayOf(c: string): string {
  let h = c.replace("#", "");
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split("").map((x) => x + x).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  if ([r, g, b].some((x) => Number.isNaN(x))) return c;
  const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b).toString(16).padStart(2, "0");
  return `#${y}${y}${y}`;
}

/** Rozvržení v barevném režimu šablony (obrázky převádí tisk zvlášť). */
export function applyColorMode(layout: PrintLayout, mode: PrintColorMode | string | null | undefined): PrintLayout {
  if (!mode || mode === "color") return layout;
  const conv = (c: string | undefined, fill: boolean): string | undefined => {
    if (!c || !/^#[0-9a-f]{3,8}$/i.test(c)) return c;
    if (mode === "gray") return grayOf(c);
    if (fill) return undefined;
    // černobíle: světlé čáry (oddělovače) zůstanou šedé, jinak černá
    return parseInt(grayOf(c).slice(1, 3), 16) > 200 ? "#bbbbbb" : "#000000";
  };
  return {
    ...layout,
    elements: layout.elements.map((e) => {
      if (!e.style) return e;
      // černobíle: text a záhlaví tabulek černě (bílý text na barevné výplni by bez výplně zmizel); čáry a rámečky podle jasu
      const textual = e.type !== "line" && e.type !== "rect";
      const color = mode === "black" && textual && e.style.color ? "#000000" : conv(e.style.color, false);
      return { ...e, style: { ...e.style, color, fill: conv(e.style.fill, true) } };
    }),
  };
}

/**
 * Podpisy do sestavy: dataset vrátí `signatures: { klíč: { objectId, recordId } }` (osoba z adresáře),
 * tisk doplní `sig.<klíč>` = obrázek přílohy druhu „Podpis“ toho záznamu (prvek image s `field: "sig.<klíč>"`).
 */
export type PrintSignatures = Record<string, { objectId: string; recordId: string }>;

export interface PrintField {
  path: string;
  label: LabelRef;
  format?: ValueFormat;
}

export interface PrintableDef {
  /** druh dokladu = id objektu (ar.invoice, pos.receipt) */
  id: string;
  label: LabelRef;
  defaultPaper: PaperKind;
  /** pole pro vkládání do textu: firma, doklad, partner */
  fields: PrintField[];
  /** pole řádku pro sloupce tabulky */
  lineFields: PrintField[];
  /** pole čísla dokladu (výběr v náhledu) */
  numberField: string;
  dataset(data: DataApi, companyId: string | null, id: string): Promise<PrintData>;
  /** výchozí šablona (zakládá výchozí nastavení) */
  defaultLayout: () => PrintLayout;
  /** výchozí rozvržení pro jiný papír tiskárny (účtenka na A6) — použije se místo přepočtu neupravené výchozí šablony */
  paperLayouts?: Partial<Record<PaperKind, () => PrintLayout>>;
  /** dřívější výchozí rozvržení — neupravené šablony v této podobě se převedou na nové */
  legacyLayouts?: PrintLayout[];
  /** role, na kterou se doklad tiskne (tiskárna pokladny) — šablona navržená na jinou roli se přeskládá */
  rollPaper?: (data: DataApi, companyId: string | null, id: string) => Promise<PaperKind | null>;
  /** Tisk v seznamu / detailu tiskne rovnou (bez náhledu) — účtenka do účtenkové tiskárny */
  directPrint?: boolean;
  /**
   * další sestavy téhož dokladu (splátkový kalendář smlouvy): výchozí nastavení založí šablonu s kódem, když chybí;
   * v detailu dokladu jsou v nabídce Tisk ▾. Firma si šablonu s tímto kódem upraví po svém (jiné rozvržení).
   */
  extraTemplates?: { code: string; name: LabelRef; layout: () => PrintLayout }[];
  /** soubory vložené do PDF (ISDOC u faktury) */
  attachments?: (data: DataApi, companyId: string | null, id: string) => Promise<{ name: string; mime: string; data: string | Buffer }[]>;
}

/**
 * Šablona účtenky navržená na jinou roli (výchozí je 80 mm) přeskládaná na roli tiskárny.
 * Rozměry se přepočtou poměrem šířek, písmo méně (na 58 mm by poměrem bylo nečitelné) — účtenka
 * se skládá pod sebe podle obsahu, takže delší řádek se zalomí a nic se nepřekryje.
 * Bez toho prohlížeč 72 mm širokou účtenku na 48 mm roli zmenší, posune a kraj ořízne (XP-58).
 */
export function fitRoll(layout: PrintLayout, target: PaperKind | null | undefined): PrintLayout {
  const src = PAPERS[layout.paper], dst = target ? PAPERS[target] : undefined;
  if (!src || !dst || src.h || dst.h || src.w === dst.w) return layout;
  const k = dst.w / src.w;
  const f = k < 1 ? Math.min(1, k + (1 - k) * 0.55) : 1;
  const mm = (v: number) => Math.round(v * k * 100) / 100;
  // nejmenší písmo 6 bodů — menší termotisk na 203 dpi slévá
  const pt = (v: number | undefined) => (v === undefined ? v : Math.max(Math.min(v, 6), Math.round(v * f * 10) / 10));
  return {
    ...layout,
    paper: target!,
    fontSize: pt(layout.fontSize) ?? layout.fontSize,
    elements: layout.elements.map((e) => ({
      ...e,
      x: mm(e.x),
      y: mm(e.y),
      w: mm(e.w),
      h: mm(e.h),
      ...(e.columns ? { columns: fitColumns(e.columns, mm(e.w), k) } : {}),
      ...(e.style ? { style: { ...e.style, size: pt(e.style.size) } } : {}),
    })),
  };
}

/**
 * Rozvržení na papír tiskárny: šablona navržená na jiný papír se přeskládá (`fitRoll`); neupravená výchozí
 * šablona se nahradí výchozím rozvržením pro ten papír (`PrintableDef.paperLayouts`, účtenka na A6).
 */
export function layoutForPaper(p: PrintableDef, base: PrintLayout, paper: PaperKind | null): PrintLayout {
  if (!paper || base.paper === paper) return base;
  const own = p.paperLayouts?.[paper];
  if (own && JSON.stringify(base) === JSON.stringify(p.defaultLayout())) return own();
  return fitRoll(base, paper);
}

/**
 * Sloupce tabulky na užší roli: čísla a krátké údaje (MJ, sazba) se zúží méně než poměrem — jinak se „kg“
 * nebo „12“ zlomí na dva řádky; zbytek dostane první textový sloupec (název položky se klidně zalomí).
 * Tabulka, která textem nezačíná (rekapitulace DPH), se zúží poměrem.
 */
function fitColumns(cols: PrintColumn[], width: number, k: number): PrintColumn[] {
  const scaled = cols.map((c) => ({ ...c, width: Math.round(c.width * k * 100) / 100 }));
  const first = cols[0];
  if (k >= 1 || !first || first.align === "right" || first.format === "money" || first.format === "qty") return scaled;
  const rest = scaled.slice(1).map((c, i) => ({ ...c, width: Math.round(Math.max(c.width, cols[i + 1].width * 0.8) * 100) / 100 }));
  const left = Math.round((width - rest.reduce((a, c) => a + c.width, 0)) * 100) / 100;
  return left >= first.width * k * 0.6 ? [{ ...scaled[0], width: left }, ...rest] : scaled;
}

/** Prvek se podmínkou `showIf` skryje, když pole nemá hodnotu. */
export function isShown(el: PrintElement, data: PrintData): boolean {
  if (!el.showIf) return true;
  const v = valueAt(data, el.showIf);
  return !(v === null || v === undefined || v === "" || v === "0" || v === "0.00");
}

export interface FlowColumn {
  x: number;
  w: number;
  /** prvky sloupce pod sebou; `gap` = mezera nad prvkem v mm */
  items: { el: PrintElement; gap: number }[];
}
export interface FlowGroup {
  gap: number;
  columns: FlowColumn[];
}

/**
 * Účtenka v toku (papír bez pevné výšky): prvky se skládají pod sebe podle obsahu, nic se nepřekrývá.
 * Prvky, které se v návrhu svisle překrývají, tvoří skupinu; uvnitř ní jsou vedle sebe sloupce podle
 * vodorovné polohy (QR platba vlevo, texty vpravo). Skrytý prvek nezabere místo: zbude-li ve skupině
 * jediný sloupec, roztáhne se na šířku celé skupiny. Mezera z návrhu nejvýš 4 mm — větší je místo
 * po skrytém prvku. Jeden výpočet pro náhled, tisk i PDF.
 */
export function flowGroups(layout: PrintLayout, data: PrintData): FlowGroup[] {
  const sorted = [...layout.elements].sort((a, b) => a.y - b.y || a.x - b.x);
  const raw: PrintElement[][] = [];
  let bottom = -Infinity;
  for (const el of sorted) {
    // tolerance: šablona přepočtená na jinou roli zaokrouhluje polohy na setiny mm
    if (raw.length && el.y < bottom - 0.05) raw[raw.length - 1].push(el);
    else {
      raw.push([el]);
      bottom = -Infinity;
    }
    bottom = Math.max(bottom, el.y + el.h);
  }
  const groups: FlowGroup[] = [];
  let prevBottom: number | null = null;
  for (const all of raw) {
    // sloupce = shluky prvků s překrývající se vodorovnou polohou
    const cols: { x0: number; x1: number; els: PrintElement[] }[] = [];
    for (const el of [...all].sort((a, b) => a.x - b.x)) {
      const last = cols[cols.length - 1];
      if (last && el.x < last.x1 - 0.05) {
        last.els.push(el);
        last.x1 = Math.max(last.x1, el.x + el.w);
      } else cols.push({ x0: el.x, x1: el.x + el.w, els: [el] });
    }
    const visible = cols.map((c) => ({ ...c, els: c.els.filter((e) => isShown(e, data)).sort((a, b) => a.y - b.y) })).filter((c) => c.els.length);
    if (!visible.length) continue;
    const widen = cols.length > 1 && visible.length === 1;
    const gx0 = Math.min(...cols.map((c) => c.x0)), gx1 = Math.max(...cols.map((c) => c.x1));
    const top = Math.min(...visible.flatMap((c) => c.els.map((e) => e.y)));
    const columns: FlowColumn[] = visible.map((c) => {
      let colBottom = top;
      return {
        x: widen ? gx0 : c.x0,
        w: widen ? gx1 - gx0 : c.x1 - c.x0,
        items: c.els.map((e) => {
          const gap = Math.min(4, Math.max(0, e.y - colBottom));
          colBottom = Math.max(colBottom, e.y + e.h);
          return { el: widen ? { ...e, x: gx0, w: gx1 - gx0 } : e, gap };
        }),
      };
    });
    groups.push({ gap: prevBottom === null ? 0 : Math.min(4, Math.max(0, top - prevBottom)), columns });
    prevBottom = Math.max(...visible.flatMap((c) => c.els.map((e) => e.y + e.h)));
  }
  return groups;
}

/** Hodnota podle cesty "doc.number" / "company.name". */
export function valueAt(data: PrintData, path: string): unknown {
  let v: unknown = data;
  for (const k of path.split(".")) {
    if (v === null || v === undefined || typeof v !== "object") return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  return v;
}

/** České číslo účtu (předčíslí-číslo/banka) → IBAN. */
/**
 * IBAN k uložení účtu: prázdný = z českého čísla účtu; změněné číslo účtu přepočte IBAN, který byl dopočtený
 * ze starého čísla (ručně zadaný jiný IBAN zůstane). `before` = uložený záznam před změnou.
 */
export function ibanFor(d: Record<string, unknown>, before: Record<string, unknown> | null): string | null {
  const acc = d.accountNum ? String(d.accountNum) : "";
  const iban = d.iban ? String(d.iban).replace(/\s/g, "").toUpperCase() : "";
  if (!acc) return iban || null;
  if (!iban) return czIban(acc) ?? null;
  const changedAcc = !!before && String(before.accountNum ?? "") !== acc;
  const ibanTouched = !!before && String(before.iban ?? "").replace(/\s/g, "").toUpperCase() !== iban;
  const wasDerived = !!before && (!before.iban || czIban(String(before.accountNum ?? "")) === String(before.iban).replace(/\s/g, "").toUpperCase());
  if (changedAcc && !ibanTouched && wasDerived) return czIban(acc) ?? iban;
  return iban;
}

export function czIban(account: string | null | undefined): string | null {
  const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(String(account ?? "").replace(/\s/g, ""));
  if (!m) return null;
  const bban = `${m[3]}${(m[1] ?? "").padStart(6, "0")}${m[2].padStart(10, "0")}`;
  // kontrolní číslice: (BBAN + "CZ00" převedené na čísla) mod 97
  const num = `${bban}123500`;
  let rem = 0;
  for (const ch of num) rem = (rem * 10 + Number(ch)) % 97;
  return `CZ${String(98 - rem).padStart(2, "0")}${bban}`;
}

/** Řetězec QR platby (SPAYD) pro bankovní aplikace. */
export function spayd(p: { iban: string; amount: string | number; currency?: string; vs?: string | null; date?: string | null; message?: string | null }): string {
  // Zpráva pro příjemce: banky přijímají jen základní znaky – bez diakritiky, pomlček a ostatních symbolů (jinak QR odmítnou).
  const clean = (s: string) =>
    s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9 .,:/()+]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  const parts = [`SPD*1.0*ACC:${p.iban.replace(/\s/g, "")}`, `AM:${Number(p.amount).toFixed(2)}`, `CC:${p.currency ?? "CZK"}`];
  if (p.vs) parts.push(`X-VS:${String(p.vs).replace(/\D/g, "").slice(0, 10)}`);
  if (p.date) parts.push(`DT:${p.date.replace(/-/g, "")}`);
  if (p.message) parts.push(`MSG:${clean(p.message)}`);
  return parts.join("*");
}

/**
 * Rozbor textu podmínek na bloky pro sazbu (PDF smlouvy, samostatné podmínky, náhled):
 * title = nadpis části (velkými písmeny bez čísla), h = kapitola „1. NÁZEV“, sub = mezititulek (krátký řádek
 * s dvojtečkou nebo bez tečky před bodem), point = bod „1.1.“ (číslo předsazené), cont = odstavec uvnitř bodu,
 * bullet = odrážka, p = odstavec. Pevné mezery: „čl. 2.10“, „č. 480/2004 Sb.“, „500 Kč“ se nezalomí.
 */
export type TextBlock = { kind: "title" | "h" | "sub" | "point" | "cont" | "bullet" | "p"; text: string; num?: string; gap: boolean };

const NBSP = "\u00a0";
export function nbsp(t: string): string {
  return t
    .replace(/(?<!\p{L})(čl|č|odst|písm|bod|Sb|tj|např|resp)\.\s+(?=[\d\p{L}(])/giu, (m, w) => `${w}.${NBSP}`)
    .replace(/(\d)\s+(Kč|EUR|€|%|Sb\.|let|dní|dnů|měsíc\w*)/gu, `$1${NBSP}$2`)
    .replace(/\s+([-–])\s+(?=\d)/g, `${NBSP}$1 `);
}

export function textHeading(line: string): "title" | "h" | "sub" | null {
  // „Údaj: hodnota“ (vyplněný formulář) nadpis není, i když je velkými písmeny (PSČ: 11000)
  if (/:\s*\S/.test(line)) return null;
  if (/^\d+\.\s+\p{Lu}[\p{Lu}\s,.–-]{3,}$/u.test(line)) return "h";
  if (line.length < 90 && line === line.toUpperCase() && /\p{Lu}{3}/u.test(line)) return /^\d/.test(line) ? "h" : "title";
  if (line.length < 70 && /:$/.test(line)) return "sub";
  return null;
}

export function textBlocks(text: string): TextBlock[] {
  const raw = String(text ?? "").replace(/\r/g, "").split("\n").map((l) => l.trim());
  const out: TextBlock[] = [];
  let gap = false;
  let inPoint = false;
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    if (!line) {
      gap = true;
      continue;
    }
    const next = raw.slice(i + 1).find((x) => x) ?? "";
    let kind: TextBlock["kind"] | null = textHeading(line);
    // mezititulek bez dvojtečky: krátký řádek bez koncové tečky, za ním bod
    if (!kind && line.length < 60 && !/[.;,:!?]$/.test(line) && /^\p{Lu}/u.test(line) && /^\d+\.\d+/.test(next)) kind = "sub";
    if (kind) {
      inPoint = false;
      out.push({ kind, text: nbsp(line), gap });
      gap = false;
      continue;
    }
    const m = /^(\d+(?:\.\d+)+\.?)\s+(.+)$/.exec(line);
    // vložený výčet „…v případě: - vážných…“ → odrážky
    const parts = (m ? m[2] : line).split(/\s+-\s+(?=\p{Ll})/u);
    if (m) {
      inPoint = true;
      out.push({ kind: "point", num: m[1], text: nbsp(parts[0]), gap });
    } else out.push({ kind: inPoint ? "cont" : "p", text: nbsp(parts[0]), gap });
    for (const b of parts.slice(1)) out.push({ kind: "bullet", text: nbsp(b), gap: false });
    gap = false;
  }
  return out;
}
