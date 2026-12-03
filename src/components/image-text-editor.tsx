"use client";

/**
 * Editor textu se snímky obrazovky přímo v textu (jako DevOps): Ctrl+V / přetažení obrázku vloží snímek na místo
 * kurzoru, velikost se mění tažením za pravý dolní roh, dvojklik otevře obrázek v plné velikosti. Hodnota zůstává
 * prostý text s odkazy (`src/lib/image-text.ts`), takže ji čte i API a export.
 */
import { useEffect, useRef } from "react";
import { makeStyles, mergeClasses, tokens } from "@fluentui/react-components";
import { imageHtml, toEditorHtml, toEditorText } from "@/lib/image-text";

const useStyles = makeStyles({
  box: {
    // pevná výška s posuvníkem: zvětšení snímku nenafukuje pole; pole samo jde zvětšit za spodní okraj
    height: "260px",
    minHeight: "84px",
    resize: "vertical",
    overflowY: "auto",
    padding: "6px 10px",
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderBottomColor: tokens.colorNeutralStrokeAccessible,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    outlineStyle: "none",
    ":focus-within": { borderBottomColor: tokens.colorCompoundBrandStroke, borderBottomWidth: "2px" },
    "& [data-img]": {
      display: "inline-block",
      maxWidth: "100%",
      overflow: "hidden",
      verticalAlign: "bottom",
      margin: "4px 0",
      border: `1px solid ${tokens.colorNeutralStroke2}`,
      borderRadius: tokens.borderRadiusMedium,
      backgroundColor: tokens.colorNeutralBackground3,
    },
    "& [data-img] img": { display: "block", width: "100%", height: "auto", pointerEvents: "none" },
  },
  editable: { "& [data-img]": { resize: "horizontal", minWidth: "60px" } },
  readOnly: { backgroundColor: tokens.colorNeutralBackgroundDisabled, color: tokens.colorNeutralForeground2 },
});

export function ImageTextEditor({
  value,
  readOnly,
  onChange,
  onImages,
  imageTitle = "",
}: {
  value: string;
  readOnly: boolean;
  onChange: (text: string) => void;
  /** nahrát obrázky → id souborů (null = nic nevkládat, chybu ukáže volající) */
  onImages: (files: File[]) => Promise<string[] | null>;
  /** nápověda nad snímkem (změna velikosti, plná velikost) */
  imageTitle?: string;
}) {
  const s = useStyles();
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);

  // vnější změna hodnoty (načtení záznamu, zrušení změn) → překreslit; vlastní psaní ne (kurzor by skočil)
  useEffect(() => {
    if (!ref.current || shown.current === value) return;
    ref.current.innerHTML = toEditorHtml(value, imageTitle);
    shown.current = value;
  }, [value, imageTitle]);

  const emit = () => {
    if (!ref.current) return;
    // prázdné řádky na konci (Chrome je přidává kvůli kurzoru) se neukládají
    const t = toEditorText(ref.current).replace(/\n+$/, "");
    if (t === shown.current) return;
    shown.current = t;
    onChange(t);
  };

  const insertImages = async (files: File[]) => {
    const sel = window.getSelection();
    const range = sel && sel.rangeCount && ref.current?.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0).cloneRange() : null;
    const ids = await onImages(files);
    if (!ids?.length || !ref.current) return;
    const frag = document.createRange().createContextualFragment(ids.map((id) => `${imageHtml(id, null, imageTitle)}<br>`).join(""));
    if (range) {
      range.deleteContents();
      range.insertNode(frag);
    } else ref.current.appendChild(frag);
    emit();
  };

  return (
    <div
      ref={ref}
      className={mergeClasses(s.box, readOnly ? s.readOnly : s.editable)}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      onInput={emit}
      onBlur={emit}
      // změna velikosti snímku tažením nevyvolá input
      onMouseUp={() => !readOnly && emit()}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !readOnly) {
          e.preventDefault();
          document.execCommand("insertLineBreak");
        }
      }}
      onPaste={(e) => {
        if (readOnly) return;
        const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
        e.preventDefault();
        if (files.length) void insertImages(files);
        else document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
      onDragOver={(e) => {
        if (!readOnly && [...e.dataTransfer.items].some((x) => x.type.startsWith("image/"))) e.preventDefault();
      }}
      onDrop={(e) => {
        const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
        if (readOnly || !files.length) return;
        e.preventDefault();
        void insertImages(files);
      }}
      onDoubleClick={(e) => {
        const img = (e.target as HTMLElement).closest<HTMLElement>("[data-img]");
        if (img) window.open(`/api/files/${img.dataset.img}`, "_blank", "noopener");
      }}
      onClick={(e) => {
        // jen ke čtení: klik otevře obrázek
        const img = (e.target as HTMLElement).closest<HTMLElement>("[data-img]");
        if (readOnly && img) window.open(`/api/files/${img.dataset.img}`, "_blank", "noopener");
      }}
    />
  );
}
