"use client";

/** Pole data se zkratkami jako v AX (d = dnes, d+1, 15, 1511, 15.11.…); ukládá ISO. `time` = datum a čas („d+1 9:30“, pražský čas). */
import { useState } from "react";
import { Input, type InputProps } from "@fluentui/react-components";
import { formatDateInput, formatDateTimeInput, parseDateInput, parseDateTimeInput } from "@/lib/date-input";

export function DateInput({
  value,
  onChange,
  lang = "cs",
  time = false,
  ...rest
}: { value: string | null | undefined; onChange: (iso: string | null) => void; lang?: string; time?: boolean } & Omit<InputProps, "value" | "onChange" | "type">) {
  const format = (v: string | null | undefined) => (time ? formatDateTimeInput(v, lang) : formatDateInput(v, lang));
  const [text, setText] = useState(format(value));
  const [bad, setBad] = useState(false);
  // změna hodnoty zvenku (načtení, předvyplnění) → přepsat text (odvozený stav, bez efektu)
  const [shown, setShown] = useState(`${value ?? ""}|${lang}`);
  if (shown !== `${value ?? ""}|${lang}`) {
    setShown(`${value ?? ""}|${lang}`);
    setText(format(value));
    setBad(false);
  }
  const commit = () => {
    const iso = time ? parseDateTimeInput(text, value) : parseDateInput(text);
    if (iso === undefined) return setBad(true);
    setBad(false);
    setText(format(iso));
    if ((iso ?? null) !== (value || null)) onChange(iso);
  };
  return (
    <Input
      // datum se píše zkratkami (d, d+1, 1511) — nabídka dřív psaných textů prohlížeče jen překáží
      autoComplete="off"
      {...rest}
      value={text}
      placeholder={rest.placeholder ?? (lang === "en" ? `dd/mm/yyyy${time ? " hh:mm" : ""} · d = today` : `d.m.rrrr${time ? " h:mm" : ""} · d = dnes`)}
      aria-invalid={bad || undefined}
      style={{ ...(rest.style ?? {}), ...(bad ? { outline: "2px solid var(--colorPaletteRedBorder2)" } : {}) }}
      onChange={(_, d) => setText(d.value)}
      onBlur={(e) => {
        commit();
        rest.onBlur?.(e);
      }}
      onKeyDown={(e) => {
        // Enter: nejdřív převést zkratku, pak teprve obsluha mřížky (uložení řádku)
        if (e.key === "Enter") commit();
        rest.onKeyDown?.(e);
      }}
    />
  );
}
