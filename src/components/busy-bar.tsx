"use client";

/**
 * Průběh dlouhé operace: tenký proužek pod horním okrajem (od 300 ms) a od 1 s štítek dole uprostřed
 * s popisem, uplynulým časem a krokem („3/10“). Stav v `src/lib/busy.ts`, hostitel v AppShell.
 */
import { makeStyles, mergeClasses, Spinner, tokens } from "@fluentui/react-components";
import { useEffect, useState, useSyncExternalStore } from "react";
import { busyServerSnapshot, busySnapshot, busySubscribe, watchServerActions, type BusyWhat } from "@/lib/busy";

export type BusyLabels = { working: string; deleting: string; importing: string; seconds: string };

const useStyles = makeStyles({
  track: {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    height: "3px",
    zIndex: 2000,
    overflow: "hidden",
    pointerEvents: "none",
    opacity: 0,
    transitionProperty: "opacity",
    transitionDuration: "250ms",
  },
  on: { opacity: 1 },
  // neurčitý průběh: světelný pás jezdí zleva doprava
  indeterminate: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: "40%",
    borderRadius: "2px",
    backgroundImage: `linear-gradient(90deg, transparent, ${tokens.colorBrandBackground}, ${tokens.colorBrandBackgroundHover}, transparent)`,
    animationName: { from: { left: "-40%" }, to: { left: "100%" } },
    animationDuration: "1.1s",
    animationTimingFunction: "cubic-bezier(.4,0,.2,1)",
    animationIterationCount: "infinite",
  },
  determinate: {
    height: "100%",
    backgroundColor: tokens.colorBrandBackground,
    transitionProperty: "width",
    transitionDuration: "300ms",
    boxShadow: `0 0 8px ${tokens.colorBrandBackground}`,
  },
  pill: {
    position: "fixed",
    left: "50%",
    bottom: "24px",
    zIndex: 2000,
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "8px 16px 8px 12px",
    borderRadius: "999px",
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    boxShadow: tokens.shadow28,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase300,
    pointerEvents: "none",
    maxWidth: "min(520px, calc(100vw - 32px))",
    opacity: 0,
    transform: "translate(-50%, 12px)",
    transitionProperty: "opacity, transform",
    transitionDuration: "250ms",
    transitionTimingFunction: "ease",
  },
  pillOn: { opacity: 1, transform: "translate(-50%, 0)" },
  text: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  meta: { color: tokens.colorNeutralForeground3, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" },
});

const describe = (w: BusyWhat | null, l: BusyLabels) =>
  !w ? l.working : w.kind === "delete" ? l.deleting.replace("{n}", String(w.n)) : w.kind === "import" ? l.importing : w.text;

export function BusyBar({ labels }: { labels: BusyLabels }) {
  const s = useStyles();
  const st = useSyncExternalStore(busySubscribe, busySnapshot, busyServerSnapshot);
  const [now, setNow] = useState(0);
  useEffect(() => watchServerActions(), []);
  const active = st.running > 0;
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [active]);
  const elapsed = active && now ? now - st.since : 0;
  const bar = active && elapsed >= 300;
  const pill = active && elapsed >= 1000;
  const pct = st.total ? Math.min(100, Math.round(((st.done ?? 0) / st.total) * 100)) : null;
  return (
    <>
      <div className={mergeClasses(s.track, bar && s.on)} role="progressbar" aria-hidden={!bar} aria-valuenow={pct ?? undefined}>
        {pct == null ? <div className={s.indeterminate} /> : <div className={s.determinate} style={{ width: `${Math.max(pct, 3)}%` }} />}
      </div>
      <div className={mergeClasses(s.pill, pill && s.pillOn)} aria-live="polite">
        {pill && (
          <>
            <Spinner size="extra-tiny" />
            <span className={s.text}>{describe(st.what, labels)}</span>
            <span className={s.meta}>
              {st.total ? `${st.done ?? 0}/${st.total} · ` : ""}
              {labels.seconds.replace("{n}", String(Math.floor(elapsed / 1000)))}
            </span>
          </>
        )}
      </div>
    </>
  );
}
