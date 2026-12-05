"use client";
/**
 * Aplikace Portál (mobil i počítač): přihlášení zaměstnance (osobní číslo + heslo) a dodavatele (odkaz do
 * e-mailu), nastavení hesla z pozvánky, výběr firmy a agendy, fotka / soubor s úpravou, poznámka, odeslání.
 * Poslední firma a agenda se nabídnou příště (server u přihlášeného + prohlížeč).
 * Dodavatel majetku vybere u dokladu kartu majetku; agenda Výkaz práce = hodiny, materiál a fotky na kartu.
 * Zaměstnanec podá žádost (dovolená, lékař, cesta…) se zůstatkem dovolené; příloha nepovinná.
 * Docházka a práce: den, hodiny (předvyplněné podle podmínek), kde, co dělal, fotky; pod tím zapsané dny měsíce.
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Card,
  Dropdown,
  Field,
  Input,
  makeStyles,
  MessageBar,
  Radio,
  RadioGroup,
  MessageBarBody,
  Option,
  Spinner,
  Tab,
  TabList,
  Text,
  Textarea,
  tokens,
} from "@fluentui/react-components";
import { Camera24Regular, Delete24Regular, DocumentArrowUp24Regular, Edit24Regular, SignOut24Regular } from "@fluentui/react-icons";
import { portalRegisterAction, portalAgendasAction, portalEmployeeLoginAction, portalLogoutAction, portalRememberAgendaAction, portalSetPasswordAction, portalVendorLinkAction } from "@/app/p/actions";
import type { PortalLabels } from "@/app/p/[tenant]/labels";
import { InstallAppButton } from "./install-app";
import { PortalLogo, PortalTheme, portalBackground, useNarrow } from "./portal-theme";
import type { PortalDesign } from "@/server/supplier-portal";
import { PhotoEditor } from "./photo-editor";

const useStyles = makeStyles({
  page: { minHeight: "100dvh", padding: "28px 16px 48px", "@media (max-width: 600px)": { padding: "14px 10px 32px" }, display: "flex", justifyContent: "center", boxSizing: "border-box" },
  wrap: { width: "100%", maxWidth: "640px", display: "flex", flexDirection: "column", gap: "16px" },
  hero: { display: "flex", flexDirection: "column", gap: "6px", padding: "0 4px" },
  heroTop: { display: "flex", alignItems: "flex-start", gap: tokens.spacingHorizontalS, minHeight: "32px" },
  company: { fontSize: tokens.fontSizeBase300, opacity: 0.85, letterSpacing: "0.04em", textTransform: "uppercase" },
  title: { fontSize: "28px", lineHeight: "36px", fontWeight: tokens.fontWeightSemibold, margin: 0 },
  card: {
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: "16px",
    boxShadow: tokens.shadow28,
    padding: "24px",
    "@media (max-width: 600px)": { padding: "16px 12px" },
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalL,
  },
  grow: { flexGrow: 1, minWidth: 0 },
  agendas: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: tokens.spacingHorizontalS },
  agenda: { cursor: "pointer", minHeight: "72px" },
  agendaOn: { outline: `2px solid ${tokens.colorBrandStroke1}`, backgroundColor: tokens.colorBrandBackground2 },
  row: { display: "flex", flexWrap: "wrap", gap: tokens.spacingHorizontalS, alignItems: "center" },
  file: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalS, padding: tokens.spacingVerticalXS, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  thumb: { width: "56px", height: "56px", objectFit: "cover", borderRadius: tokens.borderRadiusSmall, backgroundColor: tokens.colorNeutralBackground3 },
  big: { minHeight: "48px", fontSize: tokens.fontSizeBase400 },
  hidden: { display: "none" },
});

/** Vzhled z nastavení portálu firmy (barvy, logo, nadpis); bez nastavení vzhled Shanonu. */
export type PortalLook = { design: PortalDesign; title: string; intro: string; portalId?: string; registration?: { employee: boolean; vendor: boolean } | null } | null;

/** Vzhled bez nastavení portálu (barvy Shanonu). */
const PLAIN: PortalDesign = { accent: null, accent2: null, background: "gradient", corners: "rounded", logoBadge: "none", logoSize: "medium", logoAlign: "left", showCompany: true, footer: "", logo: null, backgroundImage: null, backgroundImageMobile: null };

/**
 * Rám aplikace jako stránka portálu: pozadí, logo, nadpis a úvod z nastavení portálu (Integrace → Portály),
 * obsah na kartě. `title` = nadpis obrazovky (bez vlastního nadpisu portálu), `sub` = řádek nad nadpisem.
 */
function Shell({ title, sub, right, children, look }: { title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode; look?: PortalLook }) {
  const s = useStyles();
  const design = look?.design ?? PLAIN;
  const bg = portalBackground(design, useNarrow());
  return (
    <PortalTheme design={design}>
      <div className={s.page} style={{ background: bg.background }}>
        <div className={s.wrap}>
          <header className={s.hero} style={{ color: bg.heroColor }}>
            <div className={s.heroTop}>
              <div className={s.grow} style={{ display: "flex", flexDirection: "column" }}>
                <PortalLogo design={design} />
              </div>
              <div style={{ color: bg.heroColor }}>{right}</div>
            </div>
            {sub && <span className={s.company}>{sub}</span>}
            <h1 className={s.title}>{title}</h1>
            {look?.intro && <Text style={{ color: "inherit", opacity: 0.9, whiteSpace: "pre-wrap" }}>{look.intro}</Text>}
          </header>
          <main className={s.card} style={design.corners === "square" ? { borderRadius: 4 } : undefined}>
            {children}
          </main>
          {design.footer && (
            <Text size={200} style={{ whiteSpace: "pre-wrap", textAlign: "center", color: tokens.colorNeutralForeground3 }}>
              {design.footer}
            </Text>
          )}
        </div>
      </div>
    </PortalTheme>
  );
}

export function PortalNoTenant({ title, text }: { title: string; text: string }) {
  return (
    <Shell title={title}>
      <MessageBar>
        <MessageBarBody>{text}</MessageBarBody>
      </MessageBar>
    </Shell>
  );
}

export function PortalLogin({ tenant, orgName, look, L, linkInvalid, initialTab }: { tenant: string; orgName: string; look?: PortalLook; L: PortalLabels; linkInvalid?: boolean; initialTab: "employee" | "vendor" }) {
  const s = useStyles();
  const router = useRouter();
  const [tab, setTab] = useState<"employee" | "vendor">(initialTab);
  const [num, setNum] = useState("");
  const [pw, setPw] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ intent: "error" | "success"; text: string } | null>(linkInvalid ? { intent: "error", text: L.AppLinkInvalid } : null);

  const [reg, setReg] = useState<Record<string, string> | null>(null);
  const [regDone, setRegDone] = useState(false);
  const regOpts = look?.registration ?? null;
  const go = async (fn: () => Promise<{ ok: boolean; message?: string }>, okText?: string) => {
    setBusy(true);
    setMsg(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) setMsg({ intent: "error", text: r.message ?? L.AppError });
    else if (okText) setMsg({ intent: "success", text: okText });
    else router.refresh();
  };

  // žádost o přístup (registrace ke schválení)
  if (reg && regOpts && look?.portalId) {
    const set = (k: string) => (_: unknown, d: { value: string }) => setReg((r) => ({ ...r!, [k]: d.value }));
    const vendor = reg.kind === "vendor";
    const field = (k: string, label: string, opts: { required?: boolean; hint?: string; type?: "email" | "tel"; auto?: string; mode?: "tel" | "email" | "numeric" } = {}) => (
      <Field label={label} required={opts.required} hint={opts.hint}>
        <Input value={reg[k] ?? ""} onChange={set(k)} type={opts.type} autoComplete={opts.auto} inputMode={opts.mode} className={s.big} />
      </Field>
    );
    return (
      <Shell look={look} title={L.AppRegisterTitle} sub={orgName}>
        {regDone ? (
          <MessageBar intent="success">
            <MessageBarBody>{L.AppRegSent}</MessageBarBody>
          </MessageBar>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void go(async () => {
                const r = await portalRegisterAction(tenant, look.portalId!, { kind: reg.kind, firstName: reg.firstName ?? "", lastName: reg.lastName ?? "", email: reg.email ?? "", phone: reg.phone ?? "", regNo: reg.regNo ?? "", companyName: reg.companyName ?? "", street: reg.street ?? "", city: reg.city ?? "", zipCode: reg.zipCode ?? "", bankAccount: reg.bankAccount ?? "", note: reg.note ?? "" });
                if (r.ok) setRegDone(true);
                return r.ok ? { ok: true, message: undefined } : r;
              }, undefined);
            }}
            style={{ display: "flex", flexDirection: "column", gap: 12 }}
          >
            <Text>{L.AppRegisterHint}</Text>
            {regOpts.employee && regOpts.vendor && (
              <RadioGroup value={reg.kind} onChange={(_, d) => setReg((r) => ({ ...r!, kind: d.value }))}>
                <Radio value="employee" label={L.AppRegWorker} />
                <Radio value="vendor" label={L.AppRegVendor} />
              </RadioGroup>
            )}
            {field("firstName", L.AppFirstName, { required: true, auto: "given-name" })}
            {field("lastName", L.AppLastName, { required: true, auto: "family-name" })}
            {field("email", L.AppEmail, { required: true, type: "email", auto: "email", mode: "email" })}
            {field("phone", L.AppPhone, { type: "tel", auto: "tel", mode: "tel" })}
            {field("regNo", L.AppRegNo, { required: vendor, hint: vendor ? undefined : L.AppRegNoHint, mode: "numeric" })}
            {vendor && field("companyName", L.AppCompanyName, { auto: "organization" })}
            {field("street", L.AppStreet, { auto: "street-address" })}
            <div className={s.row}>
              <div style={{ flex: "2 1 160px" }}>{field("city", L.AppCity, { auto: "address-level2" })}</div>
              <div style={{ flex: "1 1 90px" }}>{field("zipCode", L.AppZip, { auto: "postal-code", mode: "numeric" })}</div>
            </div>
            {field("bankAccount", L.AppBankAccount, { hint: L.AppBankAccountHint })}
            <Field label={L.AppNote}>
              <Textarea value={reg.note ?? ""} onChange={(_, d) => setReg((r) => ({ ...r!, note: d.value }))} maxLength={1000} resize="vertical" />
            </Field>
            {msg && (
              <MessageBar intent={msg.intent}>
                <MessageBarBody>{msg.text}</MessageBarBody>
              </MessageBar>
            )}
            <Button appearance="primary" type="submit" disabled={busy || !reg.firstName || !reg.lastName || !reg.email || (vendor && !reg.regNo)} className={s.big}>
              {busy ? <Spinner size="tiny" /> : L.AppSend}
            </Button>
          </form>
        )}
        <Button appearance="subtle" onClick={() => (setReg(null), setRegDone(false), setMsg(null))}>
          {L.AppBack}
        </Button>
      </Shell>
    );
  }

  return (
    <Shell look={look} title={look?.title || L.AppTitle} sub={orgName} right={<InstallAppButton label={L.AppInstall} iosText={L.AppInstallIos} installedText={L.AppInstalled} appearance="subtle" iconOnly />}>
      <TabList
        selectedValue={tab}
        onTabSelect={(_, d) => {
          setTab(d.value as "employee" | "vendor");
          // poslední záložka (zaměstnanec / dodavatel) se nabídne příště — čte ji server
          document.cookie = `shanon_portal_tab=${String(d.value)}; path=/; max-age=31536000; samesite=lax`;
          setMsg(null);
        }}
      >
        <Tab value="employee">{L.AppEmployee}</Tab>
        <Tab value="vendor">{L.AppVendor}</Tab>
      </TabList>
      {msg && (
        <MessageBar intent={msg.intent}>
          <MessageBarBody>{msg.text}</MessageBarBody>
        </MessageBar>
      )}
      {tab === "employee" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void go(() => portalEmployeeLoginAction(tenant, num, pw));
          }}
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          <Text>{L.AppEmployeeHint}</Text>
          <Field label={L.AppPersonalNum} required>
            <Input value={num} onChange={(_, d) => setNum(d.value)} autoComplete="username" autoCapitalize="characters" className={s.big} />
          </Field>
          <Field label={L.AppPassword} required>
            <Input type="password" value={pw} onChange={(_, d) => setPw(d.value)} autoComplete="current-password" className={s.big} />
          </Field>
          <Button appearance="primary" type="submit" disabled={busy || !num || !pw} className={s.big}>
            {busy ? <Spinner size="tiny" /> : L.AppSignIn}
          </Button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void go(() => portalVendorLinkAction(tenant, email), L.AppLinkSent);
          }}
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          <Text>{L.AppVendorHint}</Text>
          <Field label={L.AppEmail} required>
            <Input type="email" value={email} onChange={(_, d) => setEmail(d.value)} autoComplete="email" inputMode="email" className={s.big} />
          </Field>
          <Button appearance="primary" type="submit" disabled={busy || !email} className={s.big}>
            {busy ? <Spinner size="tiny" /> : L.AppSendLink}
          </Button>
        </form>
      )}
      {regOpts && look?.portalId && (
        <Button appearance="subtle" onClick={() => (setMsg(null), setReg({ kind: regOpts.employee ? "employee" : "vendor" }))}>
          {L.AppRegister}
        </Button>
      )}
    </Shell>
  );
}

export function PortalSetPassword({ tenant, token, login, minLength, L, look }: { tenant: string; token: string; login: string | null; minLength: number; L: PortalLabels; look?: PortalLook }) {
  const s = useStyles();
  const router = useRouter();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!login)
    return (
      <Shell look={look} title={L.AppSetPassword}>
        <MessageBar intent="error">
          <MessageBarBody>{L.AppLinkExpired}</MessageBarBody>
        </MessageBar>
      </Shell>
    );
  return (
    <Shell look={look} title={L.AppSetPassword}>
      <form
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (pw !== pw2) return setErr(L.AppPasswordMismatch);
          setBusy(true);
          const r = await portalSetPasswordAction(tenant, token, pw);
          setBusy(false);
          if (!r.ok) return setErr(r.message);
          router.replace(`/p/${tenant}`);
        }}
      >
        <Field label={L.AppPersonalNum}>
          <Input value={login} readOnly autoComplete="username" className={s.big} />
        </Field>
        <Field label={L.AppNewPassword} required hint={L.AppPasswordShortHint.replace("{min}", String(minLength))}>
          <Input type="password" value={pw} minLength={minLength} onChange={(_, d) => setPw(d.value)} autoComplete="new-password" className={s.big} />
        </Field>
        <Field label={L.AppRepeatPassword} required>
          <Input type="password" value={pw2} onChange={(_, d) => setPw2(d.value)} autoComplete="new-password" className={s.big} />
        </Field>
        {err && (
          <MessageBar intent="error">
            <MessageBarBody>{err}</MessageBarBody>
          </MessageBar>
        )}
        <Button appearance="primary" type="submit" disabled={busy || pw.length < minLength} className={s.big}>
          {busy ? <Spinner size="tiny" /> : L.AppSave}
        </Button>
      </form>
    </Shell>
  );
}

type Agenda = { id: string; label: string; hint: string };
type WorkInfo = { dayHours: number; rateUnit: "day" | "hour" | null; assets: { id: string; label: string }[]; month: string; days: { date: string; hours: number; asset: string | null; note: string | null }[] };
const today = () => new Date().toISOString().slice(0, 10);
type Picked = { id: number; file: File; url: string | null };

export function PortalApp(p: {
  tenant: string;
  kind: "employee" | "vendor";
  name: string;
  login: string;
  companies: { id: string; name: string; display: string; look: PortalLook }[];
  companyId: string;
  agendas: Agenda[];
  limits: { maxFileMb: number; maxFiles: number };
  assets: { id: string; label: string }[];
  requests: { kinds: { id: string; label: string }[]; vacationLeft: number | null } | null;
  work: WorkInfo | null;
  lastAgenda: string | null;
  L: PortalLabels;
}) {
  const s = useStyles();
  const router = useRouter();
  const L = p.L;
  const [companyId, setCompanyId] = useState(p.companyId);
  const [agendas, setAgendas] = useState(p.agendas);
  const [limits, setLimits] = useState(p.limits);
  const [assets, setAssets] = useState(p.assets);
  const [assetId, setAssetId] = useState("");
  const [requests, setRequests] = useState(p.requests);
  const [workInfo, setWorkInfo] = useState(p.work);
  const [att, setAtt] = useState({ date: today(), hours: p.work ? String(p.work.dayHours) : "", what: "", assetId: p.work?.assets.length === 1 ? p.work.assets[0].id : "" });
  const [req, setReq] = useState({ requestKind: "vacation", dateFrom: "", dateTo: "", hoursPerDay: "" });
  const [work, setWork] = useState({ workDate: new Date().toISOString().slice(0, 10), workDone: "", hours: "", material: "", amount: "" });
  const firstAgenda = (list: Agenda[], last: string | null) => (last && list.some((x) => x.id === last) ? last : list.length === 1 ? list[0].id : null);
  // poslední agenda (uložená u přihlášeného) — jen když je pořád k dispozici
  const [agenda, setAgenda] = useState<string | null>(() => firstAgenda(p.agendas, p.lastAgenda));
  const [files, setFiles] = useState<Picked[]>([]);
  const [editing, setEditing] = useState<Picked | null>(null);
  const [note, setNote] = useState("");
  // účtenka zaměstnance: platil zaměstnanec (proplatit), nebo firma (zaplaceno)
  const [paidBy, setPaidBy] = useState<"employee" | "paid">("employee");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ intent: "error" | "success"; text: string } | null>(null);
  const [sent, setSent] = useState<string[] | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const pickAgenda = (id: string) => {
    setAgenda(id);
    void portalRememberAgendaAction(p.tenant, companyId, id);
  };

  const addFiles = (list: FileList | null, fromCamera: boolean) => {
    if (!list?.length) return;
    const add = [...list].slice(0, Math.max(0, limits.maxFiles - files.length)).map((f) => ({ id: ++seq.current, file: f, url: f.type.startsWith("image/") ? URL.createObjectURL(f) : null }));
    setFiles((x) => [...x, ...add]);
    // fotka z fotoaparátu: rovnou úprava (oříznutí, narovnání)
    if (fromCamera && add[0]?.url) setEditing(add[0]);
  };

  const isWork = agenda === "workReport";
  const isRequest = agenda === "request";
  const isAtt = agenda === "attendance";
  const send = async () => {
    if (!agenda || (!files.length && !isWork && !isRequest && !isAtt)) return;
    if (isAtt && (!att.date || !att.hours.trim())) return setMsg({ intent: "error", text: L.AppAttMissing });
    if (isRequest && !req.dateFrom) return setMsg({ intent: "error", text: L.AppRequestMissing });
    if (isWork && (!assetId || !work.workDone.trim())) return setMsg({ intent: "error", text: L.AppWorkMissing });
    setBusy(true);
    setMsg(null);
    const fd = new FormData();
    fd.set("companyId", companyId);
    fd.set("agenda", agenda);
    fd.set("note", note);
    if (agenda === "receipt") fd.set("paymentState", paidBy);
    if (assetId) fd.set("assetId", assetId);
    if (isWork) for (const [k, v] of Object.entries(work)) fd.set(k, v);
    if (isRequest) for (const [k, v] of Object.entries(req)) fd.set(k, v);
    if (isAtt) {
      fd.set("workDate", att.date);
      fd.set("hours", att.hours);
      fd.set("workDone", att.what);
      if (att.assetId) fd.set("assetId", att.assetId);
    }
    for (const f of files) fd.append("files", f.file, f.file.name);
    try {
      const r = await fetch(`/api/p/${p.tenant}/submit`, { method: "POST", body: fd });
      const j = (await r.json()) as { ok: boolean; error?: string; files: { name: string; ok: boolean; docNum?: string; error?: string }[] };
      if (r.status === 401) return router.refresh();
      const bad = j.files.filter((f) => !f.ok);
      if (!j.ok) setMsg({ intent: "error", text: j.error ?? L.AppError });
      else {
        setSent(j.files.filter((f) => f.ok).map((f) => f.docNum ?? f.name));
        files.forEach((f) => f.url && URL.revokeObjectURL(f.url));
        setFiles([]);
        setNote("");
        if (isWork) setWork((w) => ({ ...w, workDone: "", hours: "", material: "", amount: "" }));
        if (isRequest) setReq((r) => ({ ...r, dateFrom: "", dateTo: "", hoursPerDay: "" }));
        if (isAtt) {
          setAtt((a) => ({ ...a, what: "" }));
          const r2 = await portalAgendasAction(p.tenant, companyId);
          if (r2.ok) setWorkInfo(r2.data.work);
        }
        if (bad.length) setMsg({ intent: "error", text: bad.map((b) => `${b.name}: ${b.error}`).join(" · ") });
      }
    } catch {
      setMsg({ intent: "error", text: L.AppError });
    } finally {
      setBusy(false);
    }
  };

  const changeCompany = async (id: string) => {
    setCompanyId(id);
    setMsg(null);
    const r = await portalAgendasAction(p.tenant, id);
    if (!r.ok) return setMsg({ intent: "error", text: r.message });
    setAgendas(r.data.agendas);
    setAgenda((a) => firstAgenda(r.data.agendas, a));
    setLimits({ maxFileMb: r.data.maxFileMb, maxFiles: r.data.maxFiles });
    setAssets(r.data.assets);
    setRequests(r.data.requests);
    setWorkInfo(r.data.work);
    setAssetId("");
  };

  const header = (
    <div className={s.row}>
      <InstallAppButton label={L.AppInstall} iosText={L.AppInstallIos} installedText={L.AppInstalled} appearance="subtle" iconOnly />
      <Button
        appearance="subtle"
        icon={<SignOut24Regular />}
        aria-label={L.AppSignOut}
        title={L.AppSignOut}
        style={{ color: "inherit" }}
        onClick={async () => {
          await portalLogoutAction();
          router.refresh();
        }}
      />
    </div>
  );

  const look = p.companies.find((c) => c.id === companyId)?.look ?? null;
  if (editing)
    return (
      <Shell look={look} title={L.AppEditPhoto} right={header}>
        <PhotoEditor
          file={editing.file}
          L={{ rotate: L.AppRotate, enhance: L.AppEnhance, done: L.AppDone, cancel: L.AppRemove, reset: L.AppReset, hint: L.AppCornersHint }}
          onCancel={() => {
            setFiles((x) => x.filter((f) => f.id !== editing.id));
            setEditing(null);
          }}
          onDone={(f) => {
            const url = URL.createObjectURL(f);
            setFiles((x) => x.map((y) => (y.id === editing.id ? (y.url && URL.revokeObjectURL(y.url), { ...y, file: f, url }) : y)));
            setEditing(null);
          }}
        />
      </Shell>
    );

  const company = p.companies.find((c) => c.id === companyId);
  return (
    <Shell look={look} title={look?.title || L.AppTitle} sub={p.companies.length > 1 ? undefined : company?.display} right={header}>
      {/* jméno zvlášť – oslovení se neskloňuje */}
      <div style={{ display: "flex", flexDirection: "column" }}>
        <Text weight="semibold" size={400}>
          {p.name}
        </Text>
        <Text>{L.AppHello}</Text>
      </div>
      {p.companies.length > 1 ? (
        <Field label={L.AppCompany}>
          <Dropdown value={company?.name ?? ""} selectedOptions={[companyId]} onOptionSelect={(_, d) => d.optionValue && void changeCompany(d.optionValue)}>
            {p.companies.map((c) => (
              <Option key={c.id} value={c.id}>
                {c.name}
              </Option>
            ))}
          </Dropdown>
        </Field>
      ) : null}

      {sent ? (
        <>
          <MessageBar intent="success">
            <MessageBarBody>
              {isAtt ? `${L.AppAttSent} ${[...new Set(sent)].join(", ")}` : isRequest ? `${L.AppRequestSent} ${[...new Set(sent)].join(", ")}` : isWork ? `${L.AppWorkSent} ${[...new Set(sent)].join(", ")}` : `${L.AppSent} ${sent.length ? `${L.AppSentDoc} ${sent.join(", ")}` : ""}`}
            </MessageBarBody>
          </MessageBar>
          {msg && (
            <MessageBar intent={msg.intent}>
              <MessageBarBody>{msg.text}</MessageBarBody>
            </MessageBar>
          )}
          <Button appearance="primary" className={s.big} onClick={() => (setSent(null), setMsg(null))}>
            {L.AppAnother}
          </Button>
        </>
      ) : !agendas.length ? (
        <MessageBar>
          <MessageBarBody>{L.AppNoAgenda}</MessageBarBody>
        </MessageBar>
      ) : (
        <>
          <Field label={L.AppAgenda}>
            <div className={s.agendas} role="radiogroup">
              {agendas.map((a) => (
                <Card key={a.id} role="radio" aria-checked={agenda === a.id} tabIndex={0} className={`${s.agenda} ${agenda === a.id ? s.agendaOn : ""}`} onClick={() => pickAgenda(a.id)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && pickAgenda(a.id)}>
                  <Text weight="semibold">{a.label}</Text>
                  <Text size={200}>{a.hint}</Text>
                </Card>
              ))}
            </div>
          </Field>

          {agenda && (
            <>
              {isRequest && requests && (
                <>
                  {requests.vacationLeft !== null && <Text weight="semibold">{L.AppVacationLeft.replace("{h}", String(requests.vacationLeft))}</Text>}
                  <Field label={L.AppRequestKind} required>
                    <Dropdown value={requests.kinds.find((k) => k.id === req.requestKind)?.label ?? ""} selectedOptions={[req.requestKind]} onOptionSelect={(_, d) => d.optionValue && setReq((r) => ({ ...r, requestKind: d.optionValue! }))}>
                      {requests.kinds.map((k) => (
                        <Option key={k.id} value={k.id}>
                          {k.label}
                        </Option>
                      ))}
                    </Dropdown>
                  </Field>
                  <div className={s.row}>
                    <Field label={L.AppDateFrom} required>
                      <Input type="date" value={req.dateFrom} onChange={(_, d) => setReq((r) => ({ ...r, dateFrom: d.value, dateTo: r.dateTo && r.dateTo >= d.value ? r.dateTo : d.value }))} />
                    </Field>
                    <Field label={L.AppDateTo}>
                      <Input type="date" value={req.dateTo} min={req.dateFrom} onChange={(_, d) => setReq((r) => ({ ...r, dateTo: d.value }))} />
                    </Field>
                  </div>
                  <Field label={L.AppHoursPerDay}>
                    <Input inputMode="decimal" value={req.hoursPerDay} onChange={(_, d) => setReq((r) => ({ ...r, hoursPerDay: d.value }))} />
                  </Field>
                  <Text size={200}>{L.AppAttachOptional}</Text>
                </>
              )}
              {isAtt && workInfo && (
                <>
                  <div className={s.row}>
                    <Field label={L.AppWorkDate} required>
                      <Input type="date" value={att.date} max={today()} onChange={(_, d) => setAtt((a) => ({ ...a, date: d.value }))} />
                    </Field>
                    <Field label={L.AppHours} required>
                      <Input inputMode="decimal" value={att.hours} onChange={(_, d) => setAtt((a) => ({ ...a, hours: d.value }))} />
                    </Field>
                  </div>
                  <Text size={200}>{L.AppAttHint}</Text>
                  {workInfo.assets.length > 1 && (
                    <Field label={L.AppAsset}>
                      <Dropdown value={workInfo.assets.find((a) => a.id === att.assetId)?.label ?? L.AppAssetNone} selectedOptions={[att.assetId]} onOptionSelect={(_, d) => setAtt((a) => ({ ...a, assetId: d.optionValue ?? "" }))}>
                        <Option value="">{L.AppAssetNone}</Option>
                        {workInfo.assets.map((a) => (
                          <Option key={a.id} value={a.id}>
                            {a.label}
                          </Option>
                        ))}
                      </Dropdown>
                    </Field>
                  )}
                  <Field label={L.AppAttWhat}>
                    <Textarea value={att.what} maxLength={200} resize="vertical" onChange={(_, d) => setAtt((a) => ({ ...a, what: d.value }))} />
                  </Field>
                </>
              )}
              {assets.length > 0 && agenda !== "receipt" && agenda !== "companyDoc" && !isRequest && !isAtt && (
                <Field label={L.AppAsset} required={isWork}>
                  <Dropdown value={assets.find((a) => a.id === assetId)?.label ?? L.AppAssetNone} selectedOptions={[assetId]} onOptionSelect={(_, d) => setAssetId(d.optionValue ?? "")}>
                    {!isWork && <Option value="">{L.AppAssetNone}</Option>}
                    {assets.map((a) => (
                      <Option key={a.id} value={a.id}>
                        {a.label}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
              )}
              {isWork && (
                <>
                  <Field label={L.AppWorkDate}>
                    <Input type="date" value={work.workDate} onChange={(_, d) => setWork((w) => ({ ...w, workDate: d.value }))} />
                  </Field>
                  <Field label={L.AppWorkDone} required>
                    <Textarea value={work.workDone} maxLength={255} resize="vertical" onChange={(_, d) => setWork((w) => ({ ...w, workDone: d.value }))} />
                  </Field>
                  <div className={s.row}>
                    <Field label={L.AppHours}>
                      <Input inputMode="decimal" value={work.hours} onChange={(_, d) => setWork((w) => ({ ...w, hours: d.value }))} />
                    </Field>
                    <Field label={L.AppAmount}>
                      <Input inputMode="decimal" value={work.amount} onChange={(_, d) => setWork((w) => ({ ...w, amount: d.value }))} />
                    </Field>
                  </div>
                  <Field label={L.AppMaterial}>
                    <Textarea value={work.material} maxLength={1000} resize="vertical" onChange={(_, d) => setWork((w) => ({ ...w, material: d.value }))} />
                  </Field>
                  <Text size={200}>{L.AppPhotos}</Text>
                </>
              )}
              <div className={s.row}>
                <Button appearance="primary" icon={<Camera24Regular />} className={s.big} disabled={files.length >= limits.maxFiles} onClick={() => camera.current?.click()}>
                  {L.AppTakePhoto}
                </Button>
                <Button icon={<DocumentArrowUp24Regular />} className={s.big} disabled={files.length >= limits.maxFiles} onClick={() => picker.current?.click()}>
                  {L.AppChooseFile}
                </Button>
                <input ref={camera} className={s.hidden} type="file" accept="image/*" capture="environment" onChange={(e) => (addFiles(e.target.files, true), (e.target.value = ""))} />
                <input ref={picker} className={s.hidden} type="file" multiple accept=".pdf,.isdoc,.isdocx,.xml,image/png,image/jpeg,image/webp" onChange={(e) => (addFiles(e.target.files, false), (e.target.value = ""))} />
              </div>
              {files.length > 0 && (
                <div>
                  <Text size={200}>{L.AppFiles.replace("{n}", String(files.length)).replace("{max}", String(limits.maxFiles))}</Text>
                  {files.map((f) => (
                    <div key={f.id} className={s.file}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {f.url ? <img src={f.url} alt="" className={s.thumb} /> : <DocumentArrowUp24Regular />}
                      <Text className={s.grow} truncate wrap={false}>
                        {f.file.name} · {(f.file.size / 1024 / 1024).toFixed(1)} MB
                      </Text>
                      {f.url && <Button appearance="subtle" icon={<Edit24Regular />} aria-label={L.AppEditPhoto} onClick={() => setEditing(f)} />}
                      <Button
                        appearance="subtle"
                        icon={<Delete24Regular />}
                        aria-label={L.AppRemove}
                        onClick={() => setFiles((x) => (f.url && URL.revokeObjectURL(f.url), x.filter((y) => y.id !== f.id)))}
                      />
                    </div>
                  ))}
                </div>
              )}
              {agenda === "receipt" && (
                <Field label={L.AppPaidBy}>
                  <RadioGroup layout="horizontal" value={paidBy} onChange={(_, d) => setPaidBy(d.value as "employee" | "paid")}>
                    <Radio value="employee" label={L.AppPaidByMe} />
                    <Radio value="paid" label={L.AppPaidByCompany} />
                  </RadioGroup>
                </Field>
              )}
              <Field label={L.AppNote}>
                <Textarea value={note} onChange={(_, d) => setNote(d.value)} maxLength={255} placeholder={L.AppNotePlaceholder} resize="vertical" />
              </Field>
              {msg && (
                <MessageBar intent={msg.intent}>
                  <MessageBarBody>{msg.text}</MessageBarBody>
                </MessageBar>
              )}
              <Button appearance="primary" size="large" className={s.big} disabled={busy || (!files.length && !isWork && !isRequest && !isAtt)} onClick={send}>
                {busy ? (
                  <>
                    <Spinner size="tiny" /> {L.AppSending}
                  </>
                ) : (
                  L.AppSend
                )}
              </Button>
              {isAtt && workInfo && workInfo.days.length > 0 && (
                <div>
                  <Text weight="semibold">
                    {L.AppAttMonth.replace("{days}", String(new Set(workInfo.days.map((d) => d.date)).size)).replace("{hours}", String(Math.round(workInfo.days.reduce((a, d) => a + d.hours, 0) * 100) / 100))}
                  </Text>
                  {[...workInfo.days].reverse().map((d, i) => (
                    <div key={`${d.date}-${i}`} className={s.file} onClick={() => setAtt((a) => ({ ...a, date: d.date, hours: String(d.hours) }))} style={{ cursor: "pointer" }}>
                      <Text weight="semibold">{`${Number(d.date.slice(8, 10))}. ${Number(d.date.slice(5, 7))}.`}</Text>
                      <Text>{`${d.hours} h`}</Text>
                      <Text className={s.grow} truncate wrap={false} size={200}>
                        {[d.asset, d.note].filter(Boolean).join(" · ")}
                      </Text>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </Shell>
  );
}
