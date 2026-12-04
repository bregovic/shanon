"use client";

/**
 * Odpověď na pozvánku (veřejná stránka z e-mailu): akce, volba Účast / Částečná účast / Neúčast, poznámka
 * (u částečné třeba „jen sobota“), přidání do kalendáře. Odpověď z odkazu je jen předvybraná — uloží se tlačítkem.
 */
import { useState } from "react";
import { Button, Field, makeStyles, mergeClasses, Spinner, Text, Textarea, tokens } from "@fluentui/react-components";
import { CalendarAdd24Regular, CheckmarkCircle24Filled, DismissCircle24Filled, QuestionCircle24Filled } from "@fluentui/react-icons";
import type { RsvpInfo } from "@/server/event-rsvp";

const useStyles = makeStyles({
  page: {
    minHeight: "100vh",
    background: `linear-gradient(160deg, ${tokens.colorBrandBackground} 0%, ${tokens.colorBrandBackgroundPressed} 34%, ${tokens.colorNeutralBackground2} 34.1%)`,
    padding: "40px 16px 60px",
    "@media (max-width: 600px)": { padding: "20px 10px 40px" },
    display: "flex",
    justifyContent: "center",
  },
  wrap: { width: "100%", maxWidth: "620px", display: "flex", flexDirection: "column", gap: "18px" },
  hero: { color: tokens.colorNeutralForegroundOnBrand, display: "flex", flexDirection: "column", gap: "6px", padding: "0 4px" },
  company: { fontSize: tokens.fontSizeBase300, opacity: 0.85, letterSpacing: "0.04em", textTransform: "uppercase" },
  title: { fontSize: "30px", lineHeight: "38px", fontWeight: tokens.fontWeightSemibold },
  card: { backgroundColor: tokens.colorNeutralBackground1, borderRadius: "16px", boxShadow: tokens.shadow28, padding: "28px", display: "flex", flexDirection: "column", gap: "20px", "@media (max-width: 600px)": { padding: "18px 14px" } },
  facts: { display: "grid", gridTemplateColumns: "auto 1fr", columnGap: "14px", rowGap: "6px" },
  muted: { color: tokens.colorNeutralForeground3 },
  choices: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "10px", "@media (max-width: 480px)": { gridTemplateColumns: "1fr" } },
  choice: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "6px",
    padding: "14px 8px",
    borderRadius: tokens.borderRadiusXLarge,
    border: `2px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    cursor: "pointer",
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  yes: { border: `2px solid ${tokens.colorPaletteGreenBorder2}`, backgroundColor: tokens.colorPaletteGreenBackground1, ":hover": { backgroundColor: tokens.colorPaletteGreenBackground1 } },
  partial: { border: `2px solid ${tokens.colorPaletteMarigoldBorder2}`, backgroundColor: tokens.colorPaletteMarigoldBackground1, ":hover": { backgroundColor: tokens.colorPaletteMarigoldBackground1 } },
  no: { border: `2px solid ${tokens.colorPaletteRedBorder2}`, backgroundColor: tokens.colorPaletteRedBackground1, ":hover": { backgroundColor: tokens.colorPaletteRedBackground1 } },
  row: { display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" },
  done: { display: "flex", alignItems: "center", gap: "10px", padding: "12px 14px", borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground3 },
});

const ANSWERS = [
  { value: "yes", label: "Účast", icon: <CheckmarkCircle24Filled primaryFill={tokens.colorPaletteGreenForeground1} /> },
  { value: "partial", label: "Částečná účast", icon: <QuestionCircle24Filled primaryFill={tokens.colorPaletteMarigoldForeground1} /> },
  { value: "no", label: "Neúčast", icon: <DismissCircle24Filled primaryFill={tokens.colorPaletteRedForeground1} /> },
] as const;
const labelOf = (v: string) => ANSWERS.find((a) => a.value === v)?.label ?? "";

export function EventRsvp({ action, ics, info, preset }: { action: string; ics: string; info: RsvpInfo; preset: "yes" | "partial" | "no" | null }) {
  const s = useStyles();
  const [answer, setAnswer] = useState<string>(preset ?? (info.response !== "none" ? info.response : ""));
  const [note, setNote] = useState(info.note);
  const [saved, setSaved] = useState<string>(info.response !== "none" ? info.response : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(action, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer, note }) });
      if (!r.ok) throw new Error();
      setSaved(answer);
    } catch {
      setError("Odpověď se nepodařilo uložit. Zkuste to prosím znovu.");
    } finally {
      setBusy(false);
    }
  }

  const changed = answer && (answer !== saved || note !== info.note);
  return (
    <main className={s.page}>
      <div className={s.wrap}>
        <div className={s.hero}>
          <span className={s.company}>{info.company}</span>
          <span className={s.title}>{info.title}</span>
        </div>
        <div className={s.card}>
          <div className={s.facts}>
            <Text className={s.muted}>Kdy</Text>
            <Text weight="semibold">{info.when}</Text>
            {info.location && (
              <>
                <Text className={s.muted}>Kde</Text>
                <Text>{info.location}</Text>
              </>
            )}
            {info.name && (
              <>
                <Text className={s.muted}>Pozvaný</Text>
                <Text>{info.name}</Text>
              </>
            )}
          </div>
          {info.description && <Text style={{ whiteSpace: "pre-wrap" }}>{info.description}</Text>}

          {saved && (
            <div className={s.done}>
              {ANSWERS.find((a) => a.value === saved)?.icon}
              <Text>
                Vaše odpověď: <b>{labelOf(saved)}</b>. Děkujeme.
              </Text>
            </div>
          )}

          {info.closed ? (
            <Text className={s.muted}>Akce už proběhla, odpověď nejde změnit.</Text>
          ) : (
            <>
              <Text weight="semibold" size={400}>
                {saved ? "Změnit odpověď" : "Přijdete?"}
              </Text>
              <div className={s.choices} role="radiogroup">
                {ANSWERS.map((a) => (
                  <button key={a.value} type="button" role="radio" aria-checked={answer === a.value} className={mergeClasses(s.choice, answer === a.value && s[a.value])} onClick={() => setAnswer(a.value)}>
                    {a.icon}
                    {a.label}
                  </button>
                ))}
              </div>
              <Field label={answer === "partial" ? "Kdy přijdete (třeba jen sobota)" : "Poznámka"}>
                <Textarea value={note} maxLength={255} resize="vertical" onChange={(_, d) => setNote(d.value)} />
              </Field>
              {error && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{error}</Text>}
              <div className={s.row}>
                <Button appearance="primary" size="large" disabled={!changed || busy} onClick={send} icon={busy ? <Spinner size="tiny" /> : undefined}>
                  {answer ? `Odeslat: ${labelOf(answer)}` : "Vyberte odpověď"}
                </Button>
              </div>
            </>
          )}

          <div className={s.row}>
            <Button as="a" href={ics} icon={<CalendarAdd24Regular />}>
              Přidat do kalendáře
            </Button>
            <Button as="a" href={info.google} target="_blank" rel="noopener noreferrer" appearance="subtle">
              Google kalendář
            </Button>
          </div>
        </div>
      </div>
    </main>
  );
}
