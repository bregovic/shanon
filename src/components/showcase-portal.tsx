"use client";

/**
 * Prezentační stránka (portál „Prezentace“): slogan, popis, video, přednosti a „Mám zájem“ → žádost o demo
 * (jméno, e-mail, IČO, souhlas). Kontroly, limity a potvrzení e-mailem hlídá server (src/server/showcase-portal.ts).
 */
import { useState } from "react";
import { Button, Checkbox, Field, Input, makeStyles, Spinner, Text, tokens } from "@fluentui/react-components";
import { Checkmark20Filled, CheckmarkCircle48Filled, MailCheckmark24Regular } from "@fluentui/react-icons";
import type { DemoConfirmView, ShowcaseInfo } from "@/server/showcase-portal";
import { PortalLogo, portalBackground, useNarrow } from "@/components/portal-theme";

const useStyles = makeStyles({
  page: { minHeight: "100vh", padding: "40px 16px 60px", "@media (max-width: 600px)": { padding: "20px 12px 40px" }, display: "flex", justifyContent: "center" },
  wrap: { width: "100%", maxWidth: "860px", display: "flex", flexDirection: "column", gap: "22px" },
  hero: { display: "flex", flexDirection: "column", gap: "10px", padding: "0 4px" },
  company: { fontSize: tokens.fontSizeBase300, opacity: 0.85, letterSpacing: "0.04em", textTransform: "uppercase" },
  title: { fontSize: "40px", lineHeight: "48px", fontWeight: tokens.fontWeightBold, margin: 0, "@media (max-width: 600px)": { fontSize: "30px", lineHeight: "36px" } },
  intro: { fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, opacity: 0.92, maxWidth: "640px", whiteSpace: "pre-wrap" },
  ctaTop: { alignSelf: "flex-start", marginTop: "8px" },
  card: { backgroundColor: tokens.colorNeutralBackground1, borderRadius: "16px", boxShadow: tokens.shadow28, padding: "28px", "@media (max-width: 600px)": { padding: "18px 14px" }, display: "flex", flexDirection: "column", gap: "18px" },
  video: { width: "100%", borderRadius: "12px", backgroundColor: "#000", aspectRatio: "16 / 9", display: "block" },
  features: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "12px", margin: 0, padding: 0, listStyleType: "none" },
  feature: { display: "flex", gap: "10px", alignItems: "flex-start", fontSize: tokens.fontSizeBase400, lineHeight: tokens.lineHeightBase400 },
  tick: { color: tokens.colorBrandForeground1, flexShrink: 0, marginTop: "2px" },
  grid2: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px", alignItems: "start" },
  muted: { color: tokens.colorNeutralForeground3 },
  error: { color: tokens.colorPaletteRedForeground1 },
  done: { display: "flex", flexDirection: "column", alignItems: "center", gap: "10px", textAlign: "center", padding: "8px 0" },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  honey: { position: "absolute", left: "-10000px", width: "1px", height: "1px", overflow: "hidden" },
});

export function ShowcasePortal({ action, info }: { action: string; info: ShowcaseInfo }) {
  const s = useStyles();
  const look = portalBackground(info.design, useNarrow());
  const radius = info.design.corners === "square" ? { borderRadius: 4 } : undefined;
  const L = info.labels;
  const [form, setForm] = useState({ name: "", email: "", regNo: "", consent: false, website: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<string>();
  const scrollToForm = () => document.getElementById("zajem")?.scrollIntoView({ behavior: "smooth", block: "start" });

  const send = async () => {
    setBusy(true);
    setError(undefined);
    const res = await fetch(action, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) }).catch(() => null);
    const j = (await res?.json().catch(() => null)) as { ok: boolean; message?: string; error?: string } | null;
    setBusy(false);
    if (j?.ok) setSent(j.message ?? L.sent.replace("{email}", form.email));
    else setError(j?.error ?? "Žádost se nepodařilo odeslat. Zkuste to prosím znovu.");
  };

  return (
    <main className={s.page} style={{ background: look.background }}>
      <div className={s.wrap}>
        <header className={s.hero} style={{ color: look.heroColor }}>
          <PortalLogo design={info.design} />
          {info.design.showCompany && <span className={s.company}>{info.companyName}</span>}
          <h1 className={s.title}>{info.title}</h1>
          {info.intro && <div className={s.intro}>{info.intro}</div>}
          <Button appearance="primary" size="large" className={s.ctaTop} onClick={scrollToForm}>
            {info.cta}
          </Button>
        </header>

        {(info.video || info.features.length > 0) && (
          <section className={s.card} style={radius}>
            {info.video && (
              <video className={s.video} src={info.video} controls playsInline preload="metadata" />
            )}
            {info.features.length > 0 && (
              <ul className={s.features}>
                {info.features.map((f) => (
                  <li key={f} className={s.feature}>
                    <Checkmark20Filled className={s.tick} />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section id="zajem" className={s.card} style={radius}>
          {sent ? (
            <div className={s.done}>
              <MailCheckmark24Regular className={s.ok} style={{ fontSize: 48 }} />
              <Text size={500} weight="semibold">
                {sent}
              </Text>
            </div>
          ) : (
            <>
              <div>
                <Text as="h2" size={600} weight="semibold" block style={{ margin: 0 }}>
                  {L.formTitle}
                </Text>
                <Text className={s.muted}>{L.formIntro}</Text>
              </div>
              <div className={s.grid2}>
                <Field label={L.name} required>
                  <Input value={form.name} onChange={(_, d) => setForm((f) => ({ ...f, name: d.value }))} autoComplete="name" />
                </Field>
                <Field label={L.regNo}>
                  <Input value={form.regNo} onChange={(_, d) => setForm((f) => ({ ...f, regNo: d.value }))} inputMode="numeric" maxLength={10} />
                </Field>
              </div>
              <Field label={L.email} required>
                <Input type="email" value={form.email} onChange={(_, d) => setForm((f) => ({ ...f, email: d.value }))} autoComplete="email" />
              </Field>
              {/* past na roboty: člověk pole nevidí */}
              <input className={s.honey} tabIndex={-1} autoComplete="off" aria-hidden value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} />
              <Checkbox checked={form.consent} onChange={(_, d) => setForm((f) => ({ ...f, consent: !!d.checked }))} label={L.consent} />
              {error && <Text className={s.error}>{error}</Text>}
              <Button appearance="primary" size="large" disabled={busy || !form.consent || !form.name || !form.email} onClick={() => void send()} icon={busy ? <Spinner size="tiny" /> : undefined}>
                {L.send}
              </Button>
            </>
          )}
        </section>
        {info.design.footer && <Text className={s.muted} style={{ whiteSpace: "pre-wrap", textAlign: "center" }}>{info.design.footer}</Text>}
      </div>
    </main>
  );
}

/** Potvrzení žádosti o demo (odkaz z e-mailu): založení až tlačítkem — náhled odkazu poštovním programem nic nespustí. */
export function DemoConfirm({ action, view }: { action: string; view: DemoConfirmView }) {
  const s = useStyles();
  const look = portalBackground(view.design, useNarrow());
  const radius = view.design.corners === "square" ? { borderRadius: 4 } : undefined;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(view.state === "done" ? { ok: true, text: view.labels.done } : null);
  const confirm = async () => {
    setBusy(true);
    const res = await fetch(action, { method: "POST" }).catch(() => null);
    const j = (await res?.json().catch(() => null)) as { ok: boolean; message?: string; error?: string } | null;
    setBusy(false);
    setResult(j?.ok ? { ok: true, text: j.message ?? view.labels.done } : { ok: false, text: j?.error ?? view.labels.invalid });
  };
  return (
    <main className={s.page} style={{ background: look.background }}>
      <div className={s.wrap} style={{ maxWidth: 620 }}>
        <header className={s.hero} style={{ color: look.heroColor }}>
          <PortalLogo design={view.design} />
          <h1 className={s.title}>{view.title}</h1>
        </header>
        <section className={s.card} style={radius}>
          <Text size={600} weight="semibold">
            {view.labels.title}
          </Text>
          {result ? (
            <div className={s.done}>
              {result.ok && <CheckmarkCircle48Filled className={s.ok} />}
              <Text size={500} className={result.ok ? undefined : s.error}>
                {result.text}
              </Text>
            </div>
          ) : view.state === "invalid" ? (
            <Text className={s.error}>{view.labels.invalid}</Text>
          ) : (
            <>
              <Text>{view.labels.text}</Text>
              <Button appearance="primary" size="large" disabled={busy} onClick={() => void confirm()} icon={busy ? <Spinner size="tiny" /> : undefined}>
                {view.labels.button}
              </Button>
              {busy && <Text className={s.muted}>Připravujeme zkušební prostředí s vaší firmou – trvá to obvykle do minuty.</Text>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
