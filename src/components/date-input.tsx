"use client";

/** Pole data se zkratkami jako v AX (d = dnes, d+1, 15, 1511, 15.11.…); ukládá ISO. `time` = datum a čas („d+1 9:30“, pražský čas). */
import { useRef, useState } from "react";
import { Button, Input, Popover, PopoverSurface, PopoverTrigger, makeStyles, tokens, type InputProps } from "@fluentui/react-components";
import { CalendarLtr20Regular, ChevronLeft20Regular, ChevronRight20Regular } from "@fluentui/react-icons";
import { formatDateInput, formatDateTimeInput, parseDateInput, parseDateTimeInput } from "@/lib/date-input";

const useStyles = makeStyles({
  cal: { display: "flex", flexDirection: "column", gap: "6px", minWidth: "238px" },
  head: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" },
  month: { fontWeight: 600, textTransform: "capitalize" },
  grid: { display: "grid", gridTemplateColumns: "repeat(7, 30px)", gap: "2px" },
  dow: { textAlign: "center", fontSize: "11px", color: tokens.colorNeutralForeground3, padding: "2px 0" },
  day: { minWidth: "30px", height: "28px", padding: 0, fontWeight: 400 },
  // dny sousedních měsíců jsou vidět, ale nemají tahat oko
  other: { color: tokens.colorNeutralForeground4 },
  today: { boxShadow: `inset 0 0 0 1px ${tokens.colorBrandStroke1}` },
});

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const localeOf = (lang: string) => (lang === "en" ? "en-GB" : "cs-CZ");

/** Pondělí jako první den týdne (ne neděle — Shanon píše data evropsky i v angličtině). */
function monthGrid(first: Date): Date[] {
  const start = new Date(first);
  start.setDate(1);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
}

export function DateInput({
  value,
  onChange,
  lang = "cs",
  time = false,
  ...rest
}: { value: string | null | undefined; onChange: (iso: string | null) => void; lang?: string; time?: boolean } & Omit<InputProps, "value" | "onChange" | "type">) {
  const s = useStyles();
  const format = (v: string | null | undefined) => (time ? formatDateTimeInput(v, lang) : formatDateInput(v, lang));
  const [text, setText] = useState(format(value));
  const [bad, setBad] = useState(false);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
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

  // vybraný den z kalendáře jde stejnou cestou jako psaní rukou: parser si ohlídá
  // pražské pásmo i zachování času (bez časového tokenu si vezme čas původní hodnoty)
  const choose = (d: Date) => {
    const iso = time ? parseDateTimeInput(ymd(d), value) : parseDateInput(ymd(d));
    if (iso === undefined) return;
    setBad(false);
    setText(format(iso));
    if ((iso ?? null) !== (value || null)) onChange(iso);
    setOpen(false);
    inputRef.current?.focus();
  };

  const today = new Date();
  const selected = /^\d{4}-\d{2}-\d{2}/.exec(String(value ?? ""))?.[0] ?? (time && value ? ymd(new Date(value)) : null);
  const [shownMonth, setShownMonth] = useState<string | null>(null);
  const base = shownMonth ? new Date(`${shownMonth}-01T12:00:00`) : new Date(`${selected ?? ymd(today)}T12:00:00`);
  const moveMonth = (by: number) => {
    const d = new Date(base);
    d.setDate(1);
    d.setMonth(d.getMonth() + by);
    setShownMonth(ymd(d).slice(0, 7));
  };
  const locale = localeOf(lang);
  const dows = monthGrid(base)
    .slice(0, 7)
    .map((d) => d.toLocaleDateString(locale, { weekday: "narrow" }));

  return (
    <Input
      // datum se píše zkratkami (d, d+1, 1511) — nabídka dřív psaných textů prohlížeče jen překáží
      autoComplete="off"
      {...rest}
      ref={inputRef}
      value={text}
      placeholder={rest.placeholder ?? (lang === "en" ? `dd/mm/yyyy${time ? " hh:mm" : ""} · d = today` : `d.m.rrrr${time ? " h:mm" : ""} · d = dnes`)}
      aria-invalid={bad || undefined}
      style={{ ...(rest.style ?? {}), ...(bad ? { outline: "2px solid var(--colorPaletteRedBorder2)" } : {}) }}
      contentAfter={
        rest.disabled || rest.readOnly ? (
          rest.contentAfter
        ) : (
          <Popover
            open={open}
            onOpenChange={(_, d) => {
              setOpen(d.open);
              if (!d.open) setShownMonth(null);
            }}
            trapFocus
            positioning="below-end"
          >
            <PopoverTrigger disableButtonEnhancement>
              <Button
                // mimo pořadí tabulátoru — psaní zkratek zůstává hlavní cestou a Tab musí
                // dál skákat mezi poli, ne na ikonu (mřížka řádků by se rozbila)
                tabIndex={-1}
                size="small"
                appearance="transparent"
                icon={<CalendarLtr20Regular />}
                aria-label={lang === "en" ? "Pick a date" : "Vybrat datum"}
              />
            </PopoverTrigger>
            <PopoverSurface>
              <div className={s.cal}>
                <div className={s.head}>
                  <Button size="small" appearance="subtle" icon={<ChevronLeft20Regular />} onClick={() => moveMonth(-1)} aria-label={lang === "en" ? "Previous month" : "Předchozí měsíc"} />
                  <span className={s.month}>{base.toLocaleDateString(locale, { month: "long", year: "numeric" })}</span>
                  <Button size="small" appearance="subtle" icon={<ChevronRight20Regular />} onClick={() => moveMonth(1)} aria-label={lang === "en" ? "Next month" : "Další měsíc"} />
                </div>
                <div className={s.grid}>
                  {dows.map((d, i) => (
                    <div key={i} className={s.dow}>
                      {d}
                    </div>
                  ))}
                  {monthGrid(base).map((d) => {
                    const iso = ymd(d);
                    const inMonth = d.getMonth() === base.getMonth();
                    return (
                      <Button
                        key={iso}
                        size="small"
                        appearance={iso === selected ? "primary" : "subtle"}
                        className={`${s.day} ${inMonth ? "" : s.other} ${iso === ymd(today) && iso !== selected ? s.today : ""}`}
                        onClick={() => choose(d)}
                      >
                        {d.getDate()}
                      </Button>
                    );
                  })}
                </div>
                <Button size="small" appearance="subtle" onClick={() => choose(today)}>
                  {lang === "en" ? "Today" : "Dnes"}
                </Button>
              </div>
            </PopoverSurface>
          </Popover>
        )
      }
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
