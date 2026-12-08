/**
 * Text se snímky obrazovky (`FieldDef.pasteImages`): v databázi prostý text s odkazy `![snímek](/api/files/<id>)`,
 * volitelně se šířkou v px `![snímek|420](/api/files/<id>)`. Editor je ukazuje přímo v textu (jako DevOps).
 */
export type ImageTextPart = { kind: "text"; text: string } | { kind: "img"; id: string; width: number | null };

export const IMAGE_LINK = /!\[[^\]|]*(?:\|(\d{1,4}))?\]\(\/api\/files\/([0-9a-f-]{36})\)/gi;

/** výchozí šířka vloženého snímku (px) */
export const IMAGE_DEFAULT_WIDTH = 480;

export function parseImageText(text: string): ImageTextPart[] {
  const out: ImageTextPart[] = [];
  let last = 0;
  for (const m of String(text ?? "").matchAll(IMAGE_LINK)) {
    if (m.index! > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    out.push({ kind: "img", id: m[2].toLowerCase(), width: m[1] ? Number(m[1]) : null });
    last = m.index! + m[0].length;
  }
  if (last < String(text ?? "").length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

export const imageLink = (id: string, width?: number | null) => `![snímek${width ? `|${Math.round(width)}` : ""}](/api/files/${id})`;

export function imageTextString(parts: ImageTextPart[]): string {
  return parts.map((p) => (p.kind === "text" ? p.text : imageLink(p.id, p.width))).join("");
}

// --- editor (DOM): text ⇄ HTML s obrázky v textu ---

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function imageHtml(id: string, width: number | null, title = "") {
  return `<span data-img="${id}" contenteditable="false"${title ? ` title="${esc(title)}"` : ""} style="box-sizing:border-box;width:${width ?? IMAGE_DEFAULT_WIDTH}px"><img src="/api/files/${id}" alt="" draggable="false"></span>`;
}

/** text → HTML editoru (řádky jako <br>, prázdný konec potřebuje <br> navíc, aby šel kurzor na nový řádek) */
export function toEditorHtml(text: string, imageTitle = ""): string {
  const html = parseImageText(text)
    .map((p) => (p.kind === "text" ? esc(p.text).replace(/\n/g, "<br>") : imageHtml(p.id, p.width, imageTitle)))
    .join("");
  return text.endsWith("\n") ? `${html}<br>` : html;
}

/**
 * Text příspěvku k zobrazení: jako `toEditorHtml` + odkazy `[popis](/cesta)` nebo `[popis](https://…)` jako tlačítka
 * (postup testování: „Otevřít Zkoušku váhy“). Jen cesty v aplikaci a http(s), nic jiného.
 */
export function toPostHtml(text: string): string {
  return toEditorHtml(text).replace(/(?<!!)\[([^\]\n]{1,120})\]\(((?:\/|https?:\/\/)[^\s)"<>]*)\)/g, (_, label: string, href: string) => {
    const external = /^https?:/.test(href);
    return `<a data-btn href="${href}"${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${label}</a>`;
  });
}

/** HTML editoru → text (Chrome občas zabalí řádek do <div>; vložené HTML se převádí na prostý text) */
export function toEditorText(root: HTMLElement): string {
  let out = "";
  const walk = (n: Node, last: boolean) => {
    if (n.nodeType === Node.TEXT_NODE) {
      out += (n.nodeValue ?? "").replace(/\u00a0/g, " ");
      return;
    }
    if (!(n instanceof HTMLElement)) return;
    if (n.dataset.img) {
      out += imageLink(n.dataset.img, Math.round(n.getBoundingClientRect().width) || parseInt(n.style.width) || null);
      return;
    }
    if (n.tagName === "BR") {
      // koncový <br> bloku jen drží prázdný řádek
      if (!last || n.parentElement === root) out += "\n";
      return;
    }
    const block = n.tagName === "DIV" || n.tagName === "P";
    if (block && out && !out.endsWith("\n")) out += "\n";
    const kids = [...n.childNodes];
    kids.forEach((k, i) => walk(k, i === kids.length - 1));
    if (block && kids.length === 1 && kids[0].nodeName === "BR") out += "\n";
  };
  const kids = [...root.childNodes];
  kids.forEach((k, i) => walk(k, i === kids.length - 1));
  // koncový <br> přidaný kvůli kurzoru (toHtml ho přidává k textu končícímu novým řádkem)
  return root.lastChild?.nodeName === "BR" && out.endsWith("\n") ? out.slice(0, -1) : out;
}

