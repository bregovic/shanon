/**
 * Obrázky k importu v prohlížeči: rozbalí ZIP, velké obrázky zmenší (delší strana 1600 px, WebP) a rozdělí je do dávek
 * pod limit těla požadavku. Název souboru (relativní cesta) zůstává — podle něj import páruje sloupec Obrázek;
 * druh obrázku server pozná podle obsahu.
 */
import { unzipSync } from "fflate";

const IMAGE = /\.(jpe?g|png|webp|gif)$/i;
/** menší soubor se nemění */
const KEEP_BELOW = 400 * 1024;
const MAX_SIDE = 1600;
/** dávka obrázků v jednom požadavku (limit těla akce je 30 MB) */
export const IMAGE_BATCH_BYTES = 20 * 1024 * 1024;

const pathOf = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;

async function shrink(f: File): Promise<File> {
  if (f.size < KEEP_BELOW || /\.gif$/i.test(f.name) || typeof createImageBitmap !== "function") return f;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/webp", 0.85));
    return blob && blob.size < f.size ? new File([blob], pathOf(f), { type: blob.type }) : f;
  } catch {
    return f;
  }
}

/** Vybrané soubory → obrázky připravené k odeslání (ZIP rozbalený, velké zmenšené). */
export async function prepareImages(files: File[]): Promise<File[]> {
  const out: File[] = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const entries = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: (e) => IMAGE.test(e.name) && !e.name.startsWith("__MACOSX/") });
      for (const [name, data] of Object.entries(entries)) out.push(await shrink(new File([data as Uint8Array<ArrayBuffer>], name)));
    } else if (IMAGE.test(f.name)) out.push(await shrink(f));
  }
  return out;
}

/** Rozdělí obrázky do dávek do `max` bajtů (obrázek větší než dávka jde sám). */
export function imageBatches(files: File[], max = IMAGE_BATCH_BYTES): File[][] {
  const batches: File[][] = [];
  let cur: File[] = [];
  let size = 0;
  for (const f of files) {
    if (cur.length && size + f.size > max) {
      batches.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(f);
    size += f.size;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/** Cesta obrázku pro párování (relativní cesta ve vybrané složce, jinak název). */
export const imagePath = pathOf;
