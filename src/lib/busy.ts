/**
 * Průběh dlouhých operací (CR: „vypadá to, že se nic neděje“): jeden stav pro celou aplikaci.
 * Každá serverová akce Next.js jde přes `fetch` s hlavičkou `next-action` — `watchServerActions()` je
 * počítá, takže proužek ukáže i akce, které o průběhu nic nevědí. Popis a počet („Mažu 12 záznamů“,
 * „3/10“) dodá volající přes `withBusy()` / `busyProgress()`. Zobrazení: `components/busy-bar.tsx`.
 */
export type BusyWhat = { kind: "delete"; n: number } | { kind: "import" } | { kind: "text"; text: string };
export type BusyState = { running: number; since: number; what: BusyWhat | null; done: number | null; total: number | null };

let state: BusyState = { running: 0, since: 0, what: null, done: null, total: null };
const listeners = new Set<() => void>();
const emit = (patch: Partial<BusyState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};

export const busySubscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const busySnapshot = () => state;
const IDLE: BusyState = { running: 0, since: 0, what: null, done: null, total: null };
export const busyServerSnapshot = () => IDLE;

let labelled = 0;
function begin() {
  emit(state.running === 0 && labelled === 0 ? { running: 1, since: Date.now() } : { running: state.running + 1 });
}
function end() {
  const running = Math.max(0, state.running - 1);
  emit(running === 0 && labelled === 0 ? { ...IDLE } : { running });
}

/** Operace s popisem: po dobu `fn` ukazuje, co se děje (vnořené volání přepíše popis). */
export async function withBusy<T>(what: BusyWhat, fn: () => Promise<T>): Promise<T> {
  labelled++;
  const prev = state.what;
  emit({ what, ...(state.running === 0 && labelled === 1 ? { since: Date.now(), done: null, total: null } : {}) });
  begin();
  try {
    return await fn();
  } finally {
    labelled--;
    emit({ what: labelled ? prev : null, ...(labelled ? {} : { done: null, total: null }) });
    end();
  }
}

/** Průběh po krocích (hromadná akce po záznamech): 3 z 10. */
export function busyProgress(done: number, total: number) {
  emit({ done, total });
}

let watching = false;
let lastInput = 0;
/** Má fetch tuhle hlavičku? (headers může být Headers, pole dvojic i prostý objekt) */
function header(h: HeadersInit | undefined, name: string): boolean {
  if (!h) return false;
  if (h instanceof Headers) return h.has(name);
  if (Array.isArray(h)) return h.some(([k]) => k.toLowerCase() === name);
  return Object.keys(h).some((k) => k.toLowerCase() === name);
}

/**
 * Počítat serverové akce Next.js (volá jednou hostitel proužku). Akce bez popisu jen ty, kterým těsně
 * předcházelo kliknutí / klávesa (do 5 s — Next.js akce řadí za sebe) — obnova na pozadí (zvoneček, seznamy) proužek neukazuje.
 *
 * Počítá i přechody na jinou stránku (otevření dokladu, seznamu): ty jdou jako RSC požadavek, ne jako
 * akce, takže se dřív nepočítaly a při otevírání formuláře proužek nenaskočil. Načítání na pozadí
 * (`Next-Router-Prefetch`) se nepočítá — jinak by proužek blikal nad odkazy, na které uživatel jen najel.
 */
export function watchServerActions() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  const touch = () => void (lastInput = Date.now());
  window.addEventListener("pointerdown", touch, true);
  window.addEventListener("keydown", touch, true);
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const h = init?.headers;
    const isAction = header(h, "next-action");
    const isNavigation = header(h, "rsc") && !header(h, "next-router-prefetch");
    if ((!isAction && !isNavigation) || (labelled === 0 && Date.now() - lastInput > 5000)) return orig(input, init);
    begin();
    return orig(input, init).finally(end);
  };
}
