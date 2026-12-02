"use client";

/**
 * Aktivní čas v aplikaci (Správa systému → Využití): po 2 minutách pošle signál, jen když uživatel mezitím
 * klikal, psal nebo posouval a okno je vidět. Nečinnost (otevřené, ale nepoužívané okno) se nepočítá.
 */
import { useEffect } from "react";

const INTERVAL = 120_000;

export function UsageHeartbeat() {
  useEffect(() => {
    let active = false;
    const mark = () => {
      active = true;
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, mark, { passive: true, capture: true });
    const timer = window.setInterval(() => {
      if (!active || document.visibilityState !== "visible") return;
      active = false;
      void fetch("/api/usage", { method: "POST", keepalive: true }).catch(() => undefined);
    }, INTERVAL);
    return () => {
      window.clearInterval(timer);
      for (const e of events) window.removeEventListener(e, mark, { capture: true });
    };
  }, []);
  return null;
}
