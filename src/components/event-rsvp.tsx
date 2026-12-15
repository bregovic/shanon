"use client";

/**
 * Odpověď na pozvánku (veřejná stránka z e-mailu). Účast / Neúčast z odkazu se zapíše hned po načtení stránky
 * (poděkování); Částečná účast = výběr dne příjezdu a odjezdu (vícedenní akce) a poznámka. Logo a pozadí z akce.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Button, Field, makeStyles, mergeClasses, Select, Spinner, Text, Textarea, tokens } from "@fluentui/react-components";
import { CalendarAdd24Regular, CheckmarkCircle24Filled, DismissCircle24Filled, QuestionCircle24Filled } from "@fluentui/react-icons";
import type { RsvpInfo } from "@/server/event-rsvp";
import { RsvpExpensesBox } from "./event-rsvp-expenses";
import { RsvpProfileBox } from "./event-rsvp-profile";
import { Person24Regular } from "@fluentui/react-icons";

const useStyles = makeStyles({
  page: {
    minHeight: "100vh",
    backgroundColor: tokens.colorNeutralBackground3,
    backgroundImage: "var(--bg)",
    backgroundSize: "cover",
    backgroundPosition: "center",
    backgroundAttachment: "fixed",
    padding: "48px 16px",
    "@media (max-width: 600px)": { padding: "16px 10px", backgroundImage: "var(--bg-mobile, var(--bg))" },
    display: "flex",
    justifyContent: "center",
    alignItems: "flex-start",
  },
  card: {
    width: "100%",
    maxWidth: "560px",
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: "16px",
    boxShadow: tokens.shadow28,
    padding: "28px 28px 22px",
    display: "flex",
    flexDirection: "column",
    gap: "18px",
    "@media (max-width: 600px)": { padding: "20px 16px" },
  },
  logo: {
    maxHeight: "64px",
    maxWidth: "220px",
    objectFit: "contain",
    alignSelf: "flex-start",
  },
  company: {
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
  },
  title: {
    fontSize: "26px",
    lineHeight: "32px",
    fontWeight: tokens.fontWeightSemibold,
    marginTop: "-10px",
  },
  facts: {
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    columnGap: "14px",
    rowGap: "4px",
  },
  muted: { color: tokens.colorNeutralForeground3 },
  choices: {
    display: "grid",
    gridTemplateColumns: "repeat(3, 1fr)",
    gap: "10px",
    "@media (max-width: 480px)": { gridTemplateColumns: "1fr" },
  },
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
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  yes: {
    border: `2px solid ${tokens.colorPaletteGreenBorder2}`,
    backgroundColor: tokens.colorPaletteGreenBackground1,
    ":hover": { backgroundColor: tokens.colorPaletteGreenBackground1 },
  },
  partial: {
    border: `2px solid ${tokens.colorPaletteMarigoldBorder2}`,
    backgroundColor: tokens.colorPaletteMarigoldBackground1,
    ":hover": { backgroundColor: tokens.colorPaletteMarigoldBackground1 },
  },
  no: {
    border: `2px solid ${tokens.colorPaletteRedBorder2}`,
    backgroundColor: tokens.colorPaletteRedBackground1,
    ":hover": { backgroundColor: tokens.colorPaletteRedBackground1 },
  },
  days: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" },
  row: { display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" },
  done: {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    padding: "16px",
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  foot: {
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingTop: "14px",
  },
  family: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingTop: "14px",
  },
  famRow: { display: "flex", flexDirection: "column", gap: "6px" },
  famName: { fontWeight: 600 },
  famChoices: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px" },
  famChoice: { padding: "8px 6px", fontSize: tokens.fontSizeBase200 },
});

const ANSWERS = [
  {
    value: "yes",
    label: "Přijdu",
    icon: <CheckmarkCircle24Filled primaryFill={tokens.colorPaletteGreenForeground1} />,
  },
  {
    value: "partial",
    label: "Jen část",
    icon: <QuestionCircle24Filled primaryFill={tokens.colorPaletteMarigoldForeground1} />,
  },
  {
    value: "no",
    label: "Nepřijdu",
    icon: <DismissCircle24Filled primaryFill={tokens.colorPaletteRedForeground1} />,
  },
] as const;
const SAVED = {
  yes: "Účast",
  partial: "Částečná účast",
  no: "Neúčast",
} as Record<string, string>;
const dayLabel = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("cs-CZ", {
    weekday: "short",
    day: "numeric",
    month: "numeric",
  });

/** `openExpense` = tlačítko Zadat výdaj z pozvánky: rovnou otevřít zápis výdaje */
export function EventRsvp({
  action,
  base,
  expenseAction,
  ics,
  info,
  preset,
  openExpense = false,
}: {
  action: string;
  /** `/api/rsvp/<tenant>` — odpověď za zastoupené se ukládá na jejich vlastní klíč */
  base: string;
  expenseAction: string;
  ics: string;
  info: RsvpInfo;
  preset: "yes" | "partial" | "no" | null;
  openExpense?: boolean;
}) {
  const s = useStyles();
  const [showProfile, setShowProfile] = useState(false);
  const multi = info.days.length > 1;
  const [answer, setAnswer] = useState<string>(preset ?? (info.response !== "none" ? info.response : ""));
  const [note, setNote] = useState(info.note);
  const [arrive, setArrive] = useState(info.arrive ?? info.days[0] ?? "");
  const [leave, setLeave] = useState(info.leave ?? info.days.at(-1) ?? "");
  const [saved, setSaved] = useState<string>(info.response !== "none" ? info.response : "");
  const [editing, setEditing] = useState(!saved || preset === "partial");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(a: string) {
    setBusy(true);
    setError("");
    try {
      const body = {
        answer: a,
        note,
        ...(a === "partial" && multi ? { arrive, leave } : {}),
      };
      const r = await fetch(action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error();
      setSaved(a);
      setEditing(false);
    } catch {
      setError("Odpověď se nepodařilo uložit. Zkuste to prosím znovu.");
    } finally {
      setBusy(false);
    }
  }

  // odpověď za zastoupené (děti): klíč každého zvlášť, ukládá se hned po kliknutí
  const [fam, setFam] = useState<Record<string, string>>(() => Object.fromEntries(info.family.map((f) => [f.token, f.response !== "none" ? f.response : ""])));
  const [famBusy, setFamBusy] = useState<string>("");
  const sendFor = async (token: string, a: string) => {
    setFamBusy(token);
    setError("");
    try {
      const r = await fetch(`${base}/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer: a, note: "" }) });
      if (!r.ok) throw new Error();
      setFam((p) => ({ ...p, [token]: a }));
    } catch {
      setError("Odpověď se nepodařilo uložit. Zkuste to prosím znovu.");
    } finally {
      setFamBusy("");
    }
  };

  // jede se: vlastní účast, nebo účast někoho ze zastoupených (rodič platí za děti)
  const going = ["yes", "partial"].includes(saved) || Object.values(fam).some((v) => v === "yes" || v === "partial");

  // Účast / Neúčast z tlačítka v e-mailu: zapsat hned (jen jednou, v prohlížeči — ne kontrolou pošty)
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || info.closed || (preset !== "yes" && preset !== "no")) return;
    auto.current = true;
    void send(preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jednorázově po načtení
  }, []);

  const pick = (a: string) => {
    setAnswer(a);
    if (a !== "partial") void send(a);
  };

  return (
    <main
      className={s.page}
      style={
        // pozadí: na úzké obrazovce to pro mobil, není-li, záskokem hlavní (jako u portálu)
        info.background
          ? ({ "--bg": `url(${info.background})`, ...(info.backgroundMobile ? { "--bg-mobile": `url(${info.backgroundMobile})` } : {}) } as CSSProperties)
          : undefined
      }
    >
      <div className={s.card}>
        {/* eslint-disable-next-line @next/next/no-img-element -- logo z přílohy akce, bez optimalizace */}
        {info.logo && <img src={info.logo} alt="" className={s.logo} />}
        <span className={s.company}>{info.company}</span>
        <span className={s.title}>{info.title}</span>
        <div className={s.facts}>
          <Text className={s.muted}>Kdy</Text>
          <Text weight="semibold">{info.when}</Text>
          {info.location && (
            <>
              <Text className={s.muted}>Kde</Text>
              <Text>
                {info.location}
                {info.navigate && (
                  <>
                    {" · "}
                    <a href={info.navigate} target="_blank" rel="noreferrer">
                      Navigovat
                    </a>
                  </>
                )}
              </Text>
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

        {busy && !editing && <Spinner size="small" label="Ukládám odpověď…" />}
        {saved && !editing && !busy && (
          <div className={s.done}>
            {ANSWERS.find((a) => a.value === saved)?.icon}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 2,
                flexGrow: 1,
              }}
            >
              <Text weight="semibold">Děkujeme, máte zapsáno: {SAVED[saved]}</Text>
              {saved === "partial" && multi && (
                <Text className={s.muted}>
                  {dayLabel(arrive)} – {dayLabel(leave)}
                </Text>
              )}
            </div>
            {!info.closed && (
              <Button appearance="subtle" size="small" onClick={() => setEditing(true)}>
                Změnit
              </Button>
            )}
          </div>
        )}

        {/* účastník: výdaje za akci přímo tady (stránka jde přidat na plochu telefonu);
            kdo odpověděl za zastoupené, zapisuje výdaje taky — platí za ně */}
        {info.expenses && (openExpense || going || info.attended === "yes" || info.attended === "partial") && !editing && !busy && (
          <RsvpExpensesBox action={expenseAction} data={info.expenses} openExpense={openExpense} />
        )}

        {/* Mé údaje: co o něm vedeme, a účty pro vrácení peněz — až na vyžádání */}
        {!editing && !busy && (
          <div>
            <Button appearance="subtle" size="small" icon={<Person24Regular />} onClick={() => setShowProfile((x) => !x)}>
              {showProfile ? "Skrýt mé údaje" : "Mé údaje"}
            </Button>
          </div>
        )}
        {showProfile && !editing && !busy && <RsvpProfileBox data={info.profile} action={expenseAction} />}

        {info.closed ? (
          <Text className={s.muted}>Akce už proběhla, odpověď nejde změnit.</Text>
        ) : (
          editing && (
            <>
              <Text weight="semibold" size={400}>
                Přijdete?
              </Text>
              <div className={s.choices} role="radiogroup">
                {ANSWERS.map((a) => (
                  <button
                    key={a.value}
                    type="button"
                    role="radio"
                    aria-checked={answer === a.value}
                    disabled={busy}
                    className={mergeClasses(s.choice, answer === a.value && s[a.value])}
                    onClick={() => pick(a.value)}
                  >
                    {a.icon}
                    {a.label}
                  </button>
                ))}
              </div>
              {answer === "partial" && (
                <>
                  {multi && (
                    <div className={s.days}>
                      <Field label="Přijedu">
                        <Select value={arrive} onChange={(_, d) => (setArrive(d.value), d.value > leave && setLeave(d.value))}>
                          {info.days.map((d) => (
                            <option key={d} value={d}>
                              {dayLabel(d)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Odjedu">
                        <Select value={leave} onChange={(_, d) => setLeave(d.value)}>
                          {info.days
                            .filter((d) => d >= arrive)
                            .map((d) => (
                              <option key={d} value={d}>
                                {dayLabel(d)}
                              </option>
                            ))}
                        </Select>
                      </Field>
                    </div>
                  )}
                  <Field label={multi ? "Poznámka" : "Kdy přijdete / odejdete"}>
                    <Textarea value={note} maxLength={255} resize="vertical" onChange={(_, d) => setNote(d.value)} />
                  </Field>
                  <div className={s.row}>
                    <Button appearance="primary" disabled={busy} onClick={() => void send("partial")} icon={busy ? <Spinner size="tiny" /> : undefined}>
                      Odeslat
                    </Button>
                  </div>
                </>
              )}
              {error && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{error}</Text>}
            </>
          )
        )}

        {/* za koho ještě odpovídám (rodič za děti): jméno a účast u každého zvlášť */}
        {!info.closed && info.family.length > 0 && (
          <div className={s.family}>
            <Text weight="semibold" size={400}>
              Odpovídáte i za
            </Text>
            {info.family.map((f) => (
              <div key={f.token} className={s.famRow}>
                <Text className={s.famName}>{f.name}</Text>
                <div className={s.famChoices} role="radiogroup" aria-label={f.name}>
                  {ANSWERS.map((a) => (
                    <button
                      key={a.value}
                      type="button"
                      role="radio"
                      aria-checked={fam[f.token] === a.value}
                      disabled={!!famBusy}
                      className={mergeClasses(s.choice, s.famChoice, fam[f.token] === a.value && s[a.value])}
                      onClick={() => void sendFor(f.token, a.value)}
                    >
                      {a.icon}
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {famBusy && <Spinner size="tiny" />}
          </div>
        )}

        <div className={mergeClasses(s.row, s.foot)}>
          <Button as="a" href={ics} icon={<CalendarAdd24Regular />} size="small">
            Přidat do kalendáře
          </Button>
          <Button as="a" href={info.google} target="_blank" rel="noopener noreferrer" appearance="subtle" size="small">
            Google kalendář
          </Button>
        </div>
      </div>
    </main>
  );
}
