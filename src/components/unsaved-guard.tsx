"use client";

/**
 * Neuložené změny ve formuláři: odchod (odkaz v aplikaci, Esc, zavření šuplíku) se zeptá
 * Uložit / Neukládat / Zpět; zavření nebo obnovení okna prohlížeče ukáže upozornění prohlížeče.
 * Formulář hlásí změny přes `isDirty()` (změna pole uživatelem, po uložení zase čisto).
 */
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from "@fluentui/react-components";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

export type UnsavedLabels = { title: string; text: string; save: string; discard: string; back: string };

const NAVIGATE = "shanon:navigate";

/**
 * Rozepsané řádky mřížek na stránce: mřížka se ukládá sama (odchod z řádku), ale odchod ze stránky
 * nebo z karty řádku by rozepsaný řádek zahodil mlčky. Mřížka se sem hlásí a hlídání odchodu se jí ptá
 * stejně jako formuláře; Uložit uloží nejdřív rozepsané řádky.
 */
const grids = new Map<string, { dirty: () => boolean; save: () => Promise<unknown> }>();

/** Mřížka hlásí, že má rozepsaný řádek (a jak ho uložit); vrací odhlášení. */
export function registerDirtyGrid(key: string, entry: { dirty: () => boolean; save: () => Promise<unknown> }): () => void {
  grids.set(key, entry);
  return () => void grids.delete(key);
}

/** po volbě Neukládat se rozepsané řádky chvíli neřeší (stránka hned odchází), jinak by se dotaz vrátil */
let discardUntil = 0;
const gridsDirty = () => Date.now() > discardUntil && [...grids.values()].some((g) => g.dirty());
const saveGrids = async () => {
  for (const g of grids.values()) if (g.dirty()) await g.save();
};

/**
 * Přechod tlačítkem (proklik na odkazovaný záznam u pole, Ctrl+Enter) — ne odkazem `<a>`, takže ho hlídání
 * kliků nezachytí. Otevřený formulář s neuloženými změnami přechod zastaví a zeptá se.
 */
export function navigateGuarded(router: { push: (href: string) => void }, href: string) {
  const ev = new CustomEvent(NAVIGATE, { detail: { href }, cancelable: true });
  if (window.dispatchEvent(ev)) router.push(href);
}

export function useUnsavedGuard(isDirty: () => boolean, save: () => Promise<boolean>, opts: { links?: boolean } = {}) {
  const router = useRouter();
  const [pending, setPending] = useState<(() => void) | null>(null);
  const dirtyFn = useRef(isDirty);
  useEffect(() => {
    dirtyFn.current = isDirty;
  });
  const links = opts.links !== false;
  const anyDirty = () => dirtyFn.current() || gridsDirty();

  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (!anyDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    // odkazy v aplikaci (menu, drobečky, proklik na záznam) — dřív než je zpracuje router
    const click = (e: MouseEvent) => {
      if (!anyDirty() || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      // šuplík (links: false) hlídá jen odkazy ve svém formuláři, ne seznam pod ním
      if (!links && !a.closest(".fui-OverlayDrawer, .fui-InlineDrawer, .fui-DrawerBody")) return;
      const href = a.getAttribute("href") ?? "";
      if (!href || href.startsWith("#") || (/^https?:/i.test(href) && !href.startsWith(location.origin))) return;
      if (a.closest(".fui-DialogSurface")) return;
      e.preventDefault();
      e.stopPropagation();
      setPending(() => () => router.push(href));
    };
    // proklik tlačítkem (navigateGuarded) — hlídá se i v šuplíku, kde se odkazy nehlídají
    const nav = (e: Event) => {
      if (!anyDirty()) return;
      e.preventDefault();
      const href = (e as CustomEvent<{ href: string }>).detail.href;
      setPending(() => () => router.push(href));
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener(NAVIGATE, nav);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener(NAVIGATE, nav);
      document.removeEventListener("click", click, true);
    };
  }, [links, router]);

  /** provést odchod; s neuloženými změnami nejdřív dotaz */
  const guard = (go: () => void) => (anyDirty() ? setPending(() => go) : go());

  const dialog = (l: UnsavedLabels): ReactNode => (
    <Dialog open={!!pending} onOpenChange={(_, d) => !d.open && setPending(null)}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{l.title}</DialogTitle>
          <DialogContent>{l.text}</DialogContent>
          <DialogActions>
            <Button onClick={() => setPending(null)}>{l.back}</Button>
            <Button
              onClick={() => {
                const go = pending;
                setPending(null);
                dirtyFn.current = () => false;
                discardUntil = Date.now() + 5000;
                go?.();
              }}
            >
              {l.discard}
            </Button>
            <Button
              appearance="primary"
              onClick={async () => {
                const go = pending;
                setPending(null);
                await saveGrids();
                if (await save()) go?.();
              }}
            >
              {l.save}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );

  return { guard, dialog };
}
