"use client";

/**
 * Potvrzení (Uloženo, Odesláno na …): bublina vpravo nahoře, obsah neposouvá,
 * plynule se objeví a po chvíli zmizí. Hostitel je v AppShell, takže přežije
 * přechod na jinou stránku (nový záznam → jeho stránka po uložení).
 */
import { makeStyles, tokens } from "@fluentui/react-components";
import { CheckmarkCircle20Filled, Warning20Filled } from "@fluentui/react-icons";
import { useEffect, useState } from "react";

const EVENT = "shanon:toast";

/** Ukázat potvrzení (úspěch) nebo nezávazné varování (`warning`) — chyby zůstávají u formuláře. */
export function toast(text: string, kind: "success" | "warning" = "success") {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT, { detail: { text, kind } }));
}

const useStyles = makeStyles({
  box: {
    position: "fixed",
    top: "64px",
    right: "24px",
    zIndex: 1000,
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "10px 16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    boxShadow: tokens.shadow16,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    pointerEvents: "none",
    maxWidth: "min(560px, calc(100vw - 32px))",
    transitionProperty: "opacity, transform",
    transitionTimingFunction: "ease",
  },
  icon: { color: tokens.colorPaletteGreenForeground1, flexShrink: 0 },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1, flexShrink: 0 },
});

export function ToastHost() {
  const s = useStyles();
  const [msg, setMsg] = useState<{ text: string; kind: string; n: number } | null>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as { text: string; kind: string };
      setMsg((m) => ({ text: d.text, kind: d.kind, n: (m?.n ?? 0) + 1 }));
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  // objevit (200 ms), držet 2,5 s, pomalu zmizet (600 ms)
  useEffect(() => {
    if (!msg) return;
    const a = setTimeout(() => setShown(true), 20);
    // varování déle (je potřeba ho přečíst), delší potvrzení (komu odešel e-mail) úměrně délce
    const hold = msg.kind === "warning" ? 7000 : Math.min(6000, Math.max(2500, msg.text.length * 70));
    const b = setTimeout(() => setShown(false), hold);
    const c = setTimeout(() => setMsg(null), hold + 700);
    return () => [a, b, c].forEach(clearTimeout);
  }, [msg]);

  if (!msg) return null;
  return (
    <div className={s.box} role="status" aria-live="polite" style={{ opacity: shown ? 1 : 0, transform: shown ? "none" : "translateY(-4px)", transitionDuration: shown ? "200ms" : "600ms" }}>
      {msg.kind === "warning" ? <Warning20Filled className={s.warn} /> : <CheckmarkCircle20Filled className={s.icon} />}
      {msg.text}
    </div>
  );
}
