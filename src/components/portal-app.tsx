"use client";
/**
 * Aplikace Portál (mobil i počítač): přihlášení zaměstnance (osobní číslo + heslo) a dodavatele (odkaz do
 * e-mailu), nastavení hesla z pozvánky, výběr firmy a agendy, fotka / soubor s úpravou, poznámka, odeslání.
 * Poslední firma a agenda se nabídnou příště (server u přihlášeného + prohlížeč).
 * Dodavatel majetku vybere u dokladu kartu majetku; agenda Výkaz práce = hodiny, materiál a fotky na kartu.
 * Zaměstnanec podá žádost (dovolená, lékař, cesta…) se zůstatkem dovolené; příloha nepovinná.
 * Docházka a práce: den, hodiny (předvyplněné podle podmínek), kde, co dělal, fotky; pod tím zapsané dny měsíce.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Checkbox,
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
  Text,
  Textarea,
  tokens,
  Link,
} from "@fluentui/react-components";
import { PeopleMoney24Regular, Location20Regular, ArrowClockwise24Regular, ArrowLeft24Regular, CalendarCancel24Regular, DocumentBulletList24Regular, CalendarLtr24Regular, Camera24Regular, ChevronLeft24Regular, ChevronRight24Regular, Clock24Regular, Delete24Regular, DocumentArrowUp24Regular, DocumentText24Regular, Edit24Regular, Receipt24Regular, SignOut24Regular, Wrench24Regular } from "@fluentui/react-icons";
import { portalRegisterAction, portalAgendasAction, portalCalendarAction, portalEventAccountAction, portalEmployeeLoginAction, portalLogoutAction, portalMyDocsAction, portalRememberAgendaAction, portalSetPasswordAction, portalVendorCodeAction, portalVendorLinkAction } from "@/app/p/actions";
import type { PortalEvent, PortalMyDoc } from "@/server/portal-app";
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
  doc: { display: "flex", flexDirection: "column", gap: "2px", padding: "10px 0 10px 12px", borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, borderLeft: "3px solid transparent" },
  docHead: { display: "flex", justifyContent: "space-between", gap: tokens.spacingHorizontalS, alignItems: "baseline" },
  docMuted: { color: tokens.colorNeutralForeground3 },
  stReceived: { borderLeftColor: tokens.colorNeutralStroke1 },
  stReview: { borderLeftColor: tokens.colorPaletteDarkOrangeBorder2 },
  stDone: { borderLeftColor: tokens.colorBrandStroke1 },
  stPaid: { borderLeftColor: tokens.colorPaletteGreenBorder2 },
  stRejected: { borderLeftColor: tokens.colorPaletteRedBorder2 },
  stCancelled: { borderLeftColor: tokens.colorNeutralStroke2 },
  tiles: { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: tokens.spacingHorizontalM },
  tile: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: tokens.spacingVerticalS,
    minHeight: "104px",
    padding: tokens.spacingVerticalM,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: "14px",
    backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    fontFamily: "inherit",
    cursor: "pointer",
    "& svg": { width: "32px", height: "32px", color: tokens.colorBrandForeground1 },
    ":hover": { backgroundColor: tokens.colorNeutralBackground2Hover },
    ":active": { backgroundColor: tokens.colorNeutralBackground2Pressed },
  },
  cal: { display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "4px" },
  calHead: { color: tokens.colorNeutralForeground3 },
  calDay: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    minHeight: "48px",
    padding: "2px",
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: "8px",
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    fontFamily: "inherit",
    cursor: "pointer",
  },
  calNum: { fontWeight: tokens.fontWeightSemibold },
  calInfo: { fontSize: tokens.fontSizeBase100, lineHeight: tokens.lineHeightBase100, whiteSpace: "nowrap", overflow: "hidden", maxWidth: "100%" },
  calWork: { backgroundColor: tokens.colorPaletteGreenBackground2 },
  calPlan: { backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground3 },
  calOff: { backgroundColor: tokens.colorPaletteMarigoldBackground2 },
  calToday: { border: `2px solid ${tokens.colorBrandStroke1}` },
  calSel: { outline: `2px solid ${tokens.colorNeutralForeground1}` },
  calDetail: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS, padding: tokens.spacingVerticalS, borderRadius: "10px", backgroundColor: tokens.colorNeutralBackground2 },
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

/** Výzva z pozvánky na akci: Portál na plochu telefonu (nainstalovaný = nic). */
function EventInstallHint({ L }: { L: PortalLabels }) {
  const [installed, setInstalled] = useState(true);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- režim zobrazení zná až prohlížeč
    setInstalled(window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
  }, []);
  if (installed) return null;
  return (
    <MessageBar intent="info" layout="multiline">
      <MessageBarBody>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
          <Text>{L.AppEventInstall}</Text>
          <InstallAppButton label={L.AppInstall} iosText={L.AppInstallIos} installedText={L.AppInstalled} appearance="primary" />
        </div>
      </MessageBarBody>
    </MessageBar>
  );
}

export function PortalLogin({ tenant, orgName, look, L, linkInvalid, initialEmail }: { tenant: string; orgName: string; look?: PortalLook; L: PortalLabels; linkInvalid?: boolean; initialTab?: "employee" | "vendor"; initialEmail?: string }) {
  const s = useStyles();
  const router = useRouter();
  const [num, setNum] = useState(initialEmail ?? "");
  // po odeslání odkazu: přihlášení kódem z téhož e-mailu (telefon otevře odkaz z pošty často v jiném prohlížeči)
  const [codeFor, setCodeFor] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const linkOnly = num.includes("@") && !pw;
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
      {msg && (
        <MessageBar intent={msg.intent}>
          <MessageBarBody>{msg.text}</MessageBarBody>
        </MessageBar>
      )}
      {initialEmail !== undefined && <EventInstallHint L={L} />}
      {/* jedno přihlášení: osobní číslo / e-mail + heslo; e-mail bez hesla = odkaz do e-mailu */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (linkOnly)
            void go(async () => {
              const r = await portalVendorLinkAction(tenant, num.trim());
              if (r.ok) setCodeFor(num.trim());
              return r;
            }, L.AppLinkSent);
          else void go(() => portalEmployeeLoginAction(tenant, num.trim(), pw));
        }}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
        <Field label={L.AppLogin} required>
          <Input value={num} onChange={(_, d) => setNum(d.value)} autoComplete="username" autoCapitalize="none" className={s.big} />
        </Field>
        <Field label={L.AppPassword} hint={num.includes("@") ? L.AppNoPasswordHint : undefined}>
          <Input type="password" value={pw} onChange={(_, d) => setPw(d.value)} autoComplete="current-password" className={s.big} />
        </Field>
        <Button appearance="primary" type="submit" disabled={busy || !num.trim() || (!pw && !num.includes("@"))} className={s.big}>
          {busy ? <Spinner size="tiny" /> : linkOnly ? L.AppSendLink : L.AppSignIn}
        </Button>
      </form>
      {codeFor && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void go(() => portalVendorCodeAction(tenant, codeFor, code));
          }}
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          <Field label={L.AppCode} hint={L.AppCodeHint}>
            <Input value={code} onChange={(_, d) => setCode(d.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" className={s.big} />
          </Field>
          <Button appearance="primary" type="submit" disabled={busy || code.length !== 6} className={s.big}>
            {L.AppCodeSignIn}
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
type WorkInfo = import("@/server/portal-app").PortalWork;
/** Adresa místa práce s odkazem na mapu (navigace v telefonu). */
function Place({ address, label }: { address: string; label?: string }) {
  return (
    <Link href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <Location20Regular />
      {label ? `${label} · ${address}` : address}
    </Link>
  );
}

// den podle místního času zařízení (ne UTC — po půlnoci by „dnes“ byl včerejšek)
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const nowTime = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const dm = (d: string) => `${Number(d.slice(8, 10))}. ${Number(d.slice(5, 7))}.`;
const shiftMonth = (m: string, by: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
type Picked = { id: number; file: File; url: string | null };
type PayMethod = { id: string; label: string };
const ICONS: Record<string, React.ReactElement> = {
  attendance: <Clock24Regular />,
  receipt: <Receipt24Regular />,
  eventExpense: <PeopleMoney24Regular />,
  mydocs: <DocumentBulletList24Regular />,
  absence: <CalendarCancel24Regular />,
  request: <CalendarCancel24Regular />,
  calendar: <CalendarLtr24Regular />,
  workReport: <Wrench24Regular />,
};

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
  payMethods: PayMethod[];
  events: PortalEvent[];
  lastAgenda: string | null;
  /** pozvánka na akci: rovnou Výdaj akce s touto akcí */
  eventId?: string | null;
  L: PortalLabels;
}) {
  const s = useStyles();
  const router = useRouter();
  const L = p.L;
  const [companyId, setCompanyId] = useState(p.companyId);
  const [agendas, setAgendas] = useState(p.agendas);
  const [limits, setLimits] = useState(p.limits);
  const [assets, setAssets] = useState(p.assets);
  const [payMethods, setPayMethods] = useState(p.payMethods);
  const [assetId, setAssetId] = useState("");
  const [requests, setRequests] = useState(p.requests);
  const [workInfo, setWorkInfo] = useState(p.work);
  const [cal, setCal] = useState<WorkInfo | null>(p.work);
  const [calDay, setCalDay] = useState<string | null>(null);
  const firstAsset = (w: WorkInfo | null) => (w?.assets.length === 1 ? w.assets[0].id : "");
  const [att, setAtt] = useState({ date: today(), start: "", end: "", what: "", assetId: firstAsset(p.work) });
  const [req, setReq] = useState({ requestKind: "vacation", dateFrom: "", dateTo: "", hoursPerDay: "" });
  const [work, setWork] = useState({ workDate: today(), workDone: "", hours: "", material: "", amount: "" });
  // obrazovka: null = dlaždice, jinak agenda nebo kalendář
  const [agenda, setAgenda] = useState<string | null>(p.eventId && p.events.some((e) => e.id === p.eventId) ? "eventExpense" : null);
  // výdaj akce: akce, částka, za všechny / jen za vybrané účastníky (jako Settle Up)
  const [events, setEvents] = useState(p.events);
  const [exp, setExp] = useState({ eventId: p.eventId && p.events.some((e) => e.id === p.eventId) ? p.eventId : (p.events[0]?.id ?? ""), amount: "", forAll: true, who: [] as string[], car: false, km: "", consumption: "" });
  const [files, setFiles] = useState<Picked[]>([]);
  const [editing, setEditing] = useState<Picked | null>(null);
  const [note, setNote] = useState("");
  // platba dokladu zaměstnance: me = proplatit, later = zaplatí firma, jinak id způsobu úhrady (firemní karta…); prohlížeč si pamatuje poslední
  const payKey = (cid: string) => `shanon.portal.pay.${p.tenant}.${cid}`;
  const [pay, setPay] = useState<string>("me");
  useEffect(() => {
    const v = window.localStorage.getItem(payKey(companyId));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hodnota z prohlížeče až po načtení (server ji nezná)
    if (v && (v === "me" || v === "later" || payMethods.some((m) => m.id === v))) setPay(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, payMethods]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ intent: "error" | "success"; text: string } | null>(null);
  const [refund, setRefund] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  // Moje doklady: načtou se při otevření obrazovky (a tlačítkem Obnovit)
  const [myDocs, setMyDocs] = useState<PortalMyDoc[] | null>(null);
  const loadMyDocs = async (cid = companyId) => {
    setMyDocs(null);
    const r = await portalMyDocsAction(p.tenant, cid);
    if (r.ok && r.data) setMyDocs(r.data);
    else setMsg({ intent: "error", text: (!r.ok && r.message) || L.AppError });
  };

  const open = (id: string | null) => {
    setAgenda(id);
    setMsg(null);
    setSent(null);
    if (id === "mydocs") return void loadMyDocs();
    if (id === "attendance") setAtt((a) => ({ ...a, start: a.start || (workInfo?.rateUnit === "hour" ? nowTime() : "") }));
    if (id && id !== "calendar") void portalRememberAgendaAction(p.tenant, companyId, id);
  };

  const addFiles = (list: FileList | null, fromCamera: boolean) => {
    if (!list?.length) return;
    const add = [...list].slice(0, Math.max(0, limits.maxFiles - files.length)).map((f) => ({ id: ++seq.current, file: f, url: f.type.startsWith("image/") ? URL.createObjectURL(f) : null }));
    setFiles((x) => [...x, ...add]);
    // fotka z fotoaparátu: rovnou úprava (oříznutí, narovnání)
    if (fromCamera && add[0]?.url) setEditing(add[0]);
  };

  const hourly = workInfo?.rateUnit === "hour";
  const isWork = agenda === "workReport";
  const isRequest = agenda === "request";
  const isAbsence = agenda === "absence";
  const isAtt = agenda === "attendance";
  const isEmpDoc = agenda === "receipt";
  const isExp = agenda === "eventExpense";
  const expEvent = events.find((e) => e.id === exp.eventId) ?? null;
  const isCar = isExp && exp.car && !!expEvent?.carRate;
  const noFiles = isWork || isRequest || isAtt || isAbsence || isCar;
  const dec = (v: string) => Number(v.replace(",", ".").replace(/\s/g, ""));
  // orientační náhrada za jízdu (částku počítá server): km × sazba + km × spotřeba / 100 × cena paliva
  const carAmount = isCar && dec(exp.km) > 0 ? Math.round(100 * (dec(exp.km) * expEvent!.carRate! + ((dec(exp.km) * (dec(exp.consumption) || 0)) / 100) * (expEvent!.fuelPrice ?? 0))) / 100 : null;
  const refreshWork = async () => {
    const r2 = await portalAgendasAction(p.tenant, companyId);
    if (r2.ok) {
      setWorkInfo(r2.data.work);
      setCal(r2.data.work);
    }
  };
  const send = async () => {
    if (!agenda || (!files.length && !noFiles)) return;
    if (isAtt && (!att.date || (hourly && (!att.start || !att.end)))) return setMsg({ intent: "error", text: L.AppAttMissing });
    if ((isRequest || isAbsence) && !req.dateFrom) return setMsg({ intent: "error", text: L.AppRequestMissing });
    if (isWork && (!assetId || !work.workDone.trim())) return setMsg({ intent: "error", text: L.AppWorkMissing });
    if (isCar && (!note.trim() || !(dec(exp.km) > 0))) return setMsg({ intent: "error", text: L.AppCarMissing });
    if (isExp && !isCar && (!expEvent || !(dec(exp.amount) > 0))) return setMsg({ intent: "error", text: L.AppExpenseMissing });
    if (isExp && !exp.forAll && !exp.who.length) return setMsg({ intent: "error", text: L.AppExpenseNobody });
    setBusy(true);
    setMsg(null);
    const fd = new FormData();
    fd.set("companyId", companyId);
    // doklad zaměstnance: nezaplacený jde jako doklad pro firmu
    fd.set("agenda", isEmpDoc && pay === "later" ? "companyDoc" : agenda);
    fd.set("note", note);
    if (isEmpDoc) {
      fd.set("paymentState", pay === "me" ? "employee" : "paid");
      if (pay !== "me" && pay !== "later") fd.set("paymentMethodId", pay);
      window.localStorage.setItem(payKey(companyId), pay);
    }
    if (assetId) fd.set("assetId", assetId);
    if (isExp) {
      fd.set("eventId", exp.eventId);
      fd.set("expenseAmount", exp.amount);
      if (isCar) {
        fd.set("expenseKind", "car");
        fd.set("km", exp.km);
        fd.set("consumption", exp.consumption);
      }
      fd.set("forAll", exp.forAll ? "1" : "0");
      if (!exp.forAll) for (const id of exp.who) fd.append("forWhom", id);
    }
    if (isWork) for (const [k, v] of Object.entries(work)) fd.set(k, v);
    if (isRequest || isAbsence) for (const [k, v] of Object.entries(req)) fd.set(k, v);
    if (isAtt) {
      fd.set("workDate", att.date);
      fd.set("workDone", att.what);
      if (att.start) fd.set("start", att.start);
      if (att.end && att.start) fd.set("end", att.end);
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
        const nums = [...new Set(j.files.filter((f) => f.ok).map((f) => f.docNum ?? f.name))].join(", ");
        setSent(isCar ? `${L.AppCarSent} ${nums}` : isExp ? `${L.AppExpenseSent} ${nums}` : isAtt ? `${L.AppAttSent} ${nums}` : isAbsence ? nums : isRequest ? `${L.AppRequestSent} ${nums}` : isWork ? `${L.AppWorkSent} ${nums}` : `${L.AppSent} ${nums ? `${L.AppSentDoc} ${nums}` : ""}`);
        files.forEach((f) => f.url && URL.revokeObjectURL(f.url));
        setFiles([]);
        setNote("");
        if (isWork) setWork((w) => ({ ...w, workDone: "", hours: "", material: "", amount: "" }));
        if (isExp) setExp((x) => ({ ...x, amount: "", forAll: true, who: [], km: "" }));
        if (isRequest || isAbsence) setReq((r) => ({ ...r, dateFrom: "", dateTo: "", hoursPerDay: "" }));
        if (isAtt) setAtt((a) => ({ ...a, what: "", start: "", end: "", date: today() }));
        if (isAtt || isAbsence || isRequest) await refreshWork();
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
    setAgenda(null);
    setLimits({ maxFileMb: r.data.maxFileMb, maxFiles: r.data.maxFiles });
    setAssets(r.data.assets);
    setPayMethods(r.data.payMethods);
    setEvents(r.data.events);
    setExp((x) => ({ ...x, eventId: r.data.events[0]?.id ?? "", who: [] }));
    setRequests(r.data.requests);
    setWorkInfo(r.data.work);
    setCal(r.data.work);
    setAtt((a) => ({ ...a, assetId: firstAsset(r.data.work) }));
    setAssetId("");
  };

  const loadMonth = async (month: string) => {
    setCalDay(null);
    const r = await portalCalendarAction(p.tenant, companyId, month);
    if (r.ok && r.data) setCal(r.data);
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
  // dlaždice: doklad zaměstnance = jedna dlaždice (účtenka i doklad pro firmu podle platby), kalendář k docházce
  const tiles = [
    ...agendas.filter((a) => a.id !== "companyDoc").map((a) => ({ id: a.id, label: a.id === "receipt" ? L.AppTileDoc : a.label })),
    ...(workInfo ? [{ id: "calendar", label: L.AppTileCalendar }] : []),
    // přehled poslaných dokladů, když portál nějaké doklady přijímá
    ...(agendas.some((a) => !["attendance", "absence", "request", "workReport"].includes(a.id)) ? [{ id: "mydocs", label: L.AppTileMyDocs }] : []),
  ];
  const title = agenda ? (tiles.find((t) => t.id === agenda)?.label ?? "") : look?.title || L.AppTitle;
  const back = (
    <Button appearance="subtle" icon={<ArrowLeft24Regular />} onClick={() => open(null)} style={{ alignSelf: "flex-start" }}>
      {L.AppHome}
    </Button>
  );
  const errorBar = msg && (
    <MessageBar intent={msg.intent}>
      <MessageBarBody>{msg.text}</MessageBarBody>
    </MessageBar>
  );

  // Moje doklady: stav srozumitelně, u zamítnutého důvod
  const myDocsView = () => {
    const stLabel: Record<PortalMyDoc["state"], string> = { received: L.AppDocReceived, review: L.AppDocReview, done: L.AppDocDone, paid: L.AppDocPaid, rejected: L.AppDocRejected, cancelled: L.AppDocCancelled };
    const stClass: Record<PortalMyDoc["state"], string> = { received: s.stReceived, review: s.stReview, done: s.stDone, paid: s.stPaid, rejected: s.stRejected, cancelled: s.stCancelled };
    const money = (d: PortalMyDoc) => (d.amount === null ? "" : `${Number(d.amount).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${d.currency ?? "Kč"}`);
    const when = (at: string) => (at ? new Date(at).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" }) : "");
    return (
      <>
        <div className={s.row} style={{ justifyContent: "space-between" }}>
          <Text className={s.docMuted}>{L.AppMyDocsHint}</Text>
          <Button appearance="subtle" icon={<ArrowClockwise24Regular />} onClick={() => void loadMyDocs()} aria-label={L.AppRefresh} title={L.AppRefresh} />
        </div>
        {errorBar}
        {myDocs === null ? (
          <Spinner />
        ) : !myDocs.length ? (
          <MessageBar>
            <MessageBarBody>{L.AppMyDocsEmpty}</MessageBarBody>
          </MessageBar>
        ) : (
          <div>
            {myDocs.map((d) => (
              <div key={d.id} className={`${s.doc} ${stClass[d.state]}`}>
                <div className={s.docHead}>
                  <Text weight="semibold">{d.partner || d.fileName}</Text>
                  <Text weight="semibold">{money(d)}</Text>
                </div>
                <div className={s.docHead}>
                  <Text size={200}>{stLabel[d.state]}</Text>
                  <Text size={200} className={s.docMuted}>
                    {when(d.at)} · {d.docNum}
                  </Text>
                </div>
                {d.reason && (
                  <Text size={200}>
                    {L.AppDocReason}: {d.reason.replace(/^[^:]+:\s*/, "")}
                  </Text>
                )}
                {d.note && (
                  <Text size={200} className={s.docMuted}>
                    {d.note}
                  </Text>
                )}
              </div>
            ))}
          </div>
        )}
      </>
    );
  };

  // kalendář měsíce
  const calendar = () => {
    if (!cal) return null;
    const [y, m] = cal.month.split("-").map(Number);
    const first = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const byDay = new Map<string, WorkInfo["calendar"]>();
    for (const d of cal.calendar) byDay.set(d.date, [...(byDay.get(d.date) ?? []), d]);
    const work = cal.calendar.filter((d) => d.kind === "work" || d.kind === "overtime");
    const confirmed = work.filter((d) => !d.planned || d.date <= today());
    const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("cs-CZ", { month: "long", year: "numeric", timeZone: "UTC" });
    const sel = calDay ? (byDay.get(calDay) ?? []) : [];
    return (
      <>
        <div className={s.row} style={{ justifyContent: "space-between" }}>
          <Button appearance="subtle" icon={<ChevronLeft24Regular />} aria-label="‹" onClick={() => void loadMonth(shiftMonth(cal.month, -1))} />
          <Text weight="semibold" size={400} style={{ textTransform: "capitalize" }}>
            {monthName}
          </Text>
          <Button appearance="subtle" icon={<ChevronRight24Regular />} aria-label="›" onClick={() => void loadMonth(shiftMonth(cal.month, 1))} />
        </div>
        <div className={s.cal}>
          {L.AppWeekdays.split(",").map((w) => (
            <Text key={w} size={200} align="center" className={s.calHead}>
              {w}
            </Text>
          ))}
          {Array.from({ length: first }, (_, i) => (
            <div key={`e${i}`} />
          ))}
          {Array.from({ length: days }, (_, i) => {
            const date = `${cal.month}-${String(i + 1).padStart(2, "0")}`;
            const rows = byDay.get(date) ?? [];
            const w = rows.filter((r) => r.kind === "work" || r.kind === "overtime");
            const other = rows.find((r) => r.kind !== "work" && r.kind !== "overtime");
            const hours = Math.round(w.reduce((a, r) => a + r.hours, 0) * 100) / 100;
            const cls = [s.calDay, w.length ? (w.every((r) => r.planned) ? s.calPlan : s.calWork) : other ? s.calOff : "", date === today() ? s.calToday : "", calDay === date ? s.calSel : ""].join(" ");
            return (
              <button key={date} type="button" className={cls} onClick={() => setCalDay(calDay === date ? null : date)}>
                <span className={s.calNum}>{i + 1}</span>
                <span className={s.calInfo}>{w.length ? `${hours} h` : other ? other.label.slice(0, 6) : ""}</span>
              </button>
            );
          })}
        </div>
        {calDay && (
          <div className={s.calDetail}>
            <Text weight="semibold">{dm(calDay)}</Text>
            {sel.length ? (
              sel.map((r, i) => (
                <div key={i} style={{ display: "flex", flexDirection: "column" }}>
                  <Text>{[r.label, r.hours ? `${r.hours} h` : "", r.start ? `${r.start}${r.end ? `–${r.end}` : ""}` : "", r.asset, r.note, r.planned ? `(${L.AppCalPlanned})` : ""].filter(Boolean).join(" · ")}</Text>
                  {r.address && <Place address={r.address} />}
                </div>
              ))
            ) : (
              <Text>{L.AppCalEmpty}</Text>
            )}
            {calDay <= today() && agendas.some((a) => a.id === "attendance") && (
              <Button
                appearance="primary"
                onClick={() => {
                  const w = sel.find((r) => r.kind === "work");
                  setAtt((a) => ({ ...a, date: calDay, start: w?.start ?? "", end: w?.end ?? "", what: w?.planned ? "" : (w?.note ?? "") }));
                  setAgenda("attendance");
                }}
              >
                {L.AppCalWrite}
              </Button>
            )}
          </div>
        )}
        <Text>{L.AppCalTotal.replace("{days}", String(new Set(confirmed.map((d) => d.date)).size)).replace("{hours}", String(Math.round(confirmed.reduce((a, d) => a + d.hours, 0) * 100) / 100))}</Text>
      </>
    );
  };

  const filesBlock = (
    <>
      <div className={s.row}>
        <Button appearance="primary" icon={<Camera24Regular />} className={`${s.big} ${s.grow}`} disabled={files.length >= limits.maxFiles} onClick={() => camera.current?.click()}>
          {L.AppTakePhoto}
        </Button>
        <Button icon={<DocumentArrowUp24Regular />} className={`${s.big} ${s.grow}`} disabled={files.length >= limits.maxFiles} onClick={() => picker.current?.click()}>
          {L.AppChooseFile}
        </Button>
        <input ref={camera} className={s.hidden} type="file" accept="image/*" capture="environment" onChange={(e) => (addFiles(e.target.files, true), (e.target.value = ""))} />
        <input ref={picker} className={s.hidden} type="file" multiple accept=".pdf,.isdoc,.isdocx,.xml,image/png,image/jpeg,image/webp" onChange={(e) => (addFiles(e.target.files, false), (e.target.value = ""))} />
      </div>
      {files.map((f) => (
        <div key={f.id} className={s.file}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {f.url ? <img src={f.url} alt="" className={s.thumb} /> : <DocumentArrowUp24Regular />}
          <Text className={s.grow} truncate wrap={false}>
            {f.file.name}
          </Text>
          {f.url && <Button appearance="subtle" icon={<Edit24Regular />} aria-label={L.AppEditPhoto} onClick={() => setEditing(f)} />}
          <Button appearance="subtle" icon={<Delete24Regular />} aria-label={L.AppRemove} onClick={() => setFiles((x) => (f.url && URL.revokeObjectURL(f.url), x.filter((y) => y.id !== f.id)))} />
        </div>
      ))}
    </>
  );

  const sendButton = (
    <Button appearance="primary" size="large" className={s.big} disabled={busy || (!files.length && !noFiles)} onClick={send}>
      {busy ? (
        <>
          <Spinner size="tiny" /> {L.AppSending}
        </>
      ) : (
        L.AppSend
      )}
    </Button>
  );

  return (
    <Shell look={look} title={title} sub={p.companies.length > 1 || agenda ? undefined : company?.display} right={header}>
      {!agenda && (
        <>
          {/* jméno zvlášť – oslovení se neskloňuje */}
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Text weight="semibold" size={400}>
              {p.name}
            </Text>
            <Text>{L.AppHello}</Text>
          </div>
          {p.companies.length > 1 && (
            <Dropdown value={company?.name ?? ""} selectedOptions={[companyId]} onOptionSelect={(_, d) => d.optionValue && void changeCompany(d.optionValue)} aria-label={L.AppCompany}>
              {p.companies.map((c) => (
                <Option key={c.id} value={c.id}>
                  {c.name}
                </Option>
              ))}
            </Dropdown>
          )}
          {errorBar}
          {!tiles.length ? (
            <MessageBar>
              <MessageBarBody>{L.AppNoAgenda}</MessageBarBody>
            </MessageBar>
          ) : (
            <div className={s.tiles}>
              {tiles.map((t) => (
                <button key={t.id} type="button" className={s.tile} onClick={() => open(t.id)}>
                  {ICONS[t.id] ?? <DocumentText24Regular />}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {agenda && back}

      {p.eventId && <EventInstallHint L={L} />}
      {agenda && sent ? (
        <>
          <MessageBar intent="success">
            <MessageBarBody>{sent}</MessageBarBody>
          </MessageBar>
          {errorBar}
          <Button appearance="primary" className={s.big} onClick={() => (setSent(null), setMsg(null))}>
            {L.AppAnother}
          </Button>
        </>
      ) : agenda === "calendar" ? (
        calendar()
      ) : agenda === "mydocs" ? (
        myDocsView()
      ) : agenda ? (
        <>
          {isAtt && workInfo && (
            <>
              <Field label={L.AppWorkDate} required>
                <Input type="date" value={att.date} max={today()} onChange={(_, d) => setAtt((a) => ({ ...a, date: d.value }))} className={s.big} />
              </Field>
              <div className={s.row}>
                <Field label={L.AppArrival} required={hourly} className={s.grow}>
                  <Input type="time" value={att.start} onChange={(_, d) => setAtt((a) => ({ ...a, start: d.value }))} className={s.big} />
                </Field>
                {hourly && (
                  <Field label={L.AppDeparture} required className={s.grow}>
                    <Input type="time" value={att.end} min={att.start} onChange={(_, d) => setAtt((a) => ({ ...a, end: d.value }))} className={s.big} />
                  </Field>
                )}
              </div>
              {(() => {
                const a = workInfo.assets.find((x) => x.id === att.assetId);
                return a?.address ? <Place address={a.address} label={workInfo.assets.length > 1 ? undefined : a.label} /> : null;
              })()}
              {workInfo.assets.length > 1 && (
                <Field label={L.AppWhere}>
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
              <Field label={L.AppActivity} required={!!workInfo?.rateUnit}>
                <Input value={att.what} maxLength={200} onChange={(_, d) => setAtt((a) => ({ ...a, what: d.value }))} className={s.big} />
              </Field>
            </>
          )}
          {(isRequest || isAbsence) && (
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
                </>
              )}
              <div className={s.row}>
                <Field label={L.AppDateFrom} required className={s.grow}>
                  <Input type="date" value={req.dateFrom} onChange={(_, d) => setReq((r) => ({ ...r, dateFrom: d.value, dateTo: r.dateTo && r.dateTo >= d.value ? r.dateTo : d.value }))} className={s.big} />
                </Field>
                <Field label={L.AppDateTo} className={s.grow}>
                  <Input type="date" value={req.dateTo} min={req.dateFrom} onChange={(_, d) => setReq((r) => ({ ...r, dateTo: d.value }))} className={s.big} />
                </Field>
              </div>
              {isRequest && (
                <Field label={L.AppHoursPerDay}>
                  <Input inputMode="decimal" value={req.hoursPerDay} onChange={(_, d) => setReq((r) => ({ ...r, hoursPerDay: d.value }))} />
                </Field>
              )}
            </>
          )}
          {isExp && (
            <>
              <Field label={L.AppEvent} required>
                <Dropdown className={s.big} value={expEvent?.title ?? ""} selectedOptions={[exp.eventId]} onOptionSelect={(_, d) => d.optionValue && setExp((x) => ({ ...x, eventId: d.optionValue!, who: [] }))}>
                  {events.map((e) => (
                    <Option key={e.id} value={e.id}>
                      {e.title}
                    </Option>
                  ))}
                </Dropdown>
              </Field>
              {expEvent?.account && (
                <Field label={L.AppRefundAccount} hint={L.AppRefundAccountHint}>
                  <div style={{ display: "flex", gap: 8 }}>
                    <Input
                      className={s.big}
                      style={{ flex: 1 }}
                      placeholder="123456789/0100"
                      value={refund[expEvent.id] ?? expEvent.account.mine ?? ""}
                      onChange={(_, d) => setRefund((x) => ({ ...x, [expEvent.id]: d.value }))}
                    />
                    <Button
                      disabled={busy || !(refund[expEvent.id] ?? "").trim() || refund[expEvent.id] === expEvent.account.mine}
                      onClick={async () => {
                        const v = refund[expEvent.id] ?? "";
                        const r = await portalEventAccountAction(p.tenant, companyId, expEvent.id, v);
                        if (!r.ok) return setMsg({ intent: "error", text: r.message });
                        setEvents((list) => list.map((e) => (e.id === expEvent.id ? { ...e, account: { mine: v.replace(/\s/g, "") } } : e)));
                        setMsg({ intent: "success", text: L.AppAccountSaved });
                      }}
                    >
                      {L.AppSave}
                    </Button>
                  </div>
                </Field>
              )}
              {!!expEvent?.carRate && (
                <Field label={L.AppExpenseKind}>
                  <RadioGroup layout="horizontal" value={exp.car ? "car" : "receipt"} onChange={(_, d) => setExp((x) => ({ ...x, car: d.value === "car" }))}>
                    <Radio value="receipt" label={L.AppExpenseReceipt} />
                    <Radio value="car" label={L.AppExpenseCar} />
                  </RadioGroup>
                </Field>
              )}
              {isCar ? (
                <>
                  <Field label={L.AppCarRoute} required>
                    <Input value={note} maxLength={200} onChange={(_, d) => setNote(d.value)} className={s.big} />
                  </Field>
                  <div className={s.row}>
                    <Field label={L.AppCarKm} required className={s.grow}>
                      <Input inputMode="decimal" value={exp.km} onChange={(_, d) => setExp((x) => ({ ...x, km: d.value }))} />
                    </Field>
                    <Field label={L.AppCarConsumption} hint={L.AppCarConsumptionHint} className={s.grow}>
                      <Input inputMode="decimal" value={exp.consumption} onChange={(_, d) => setExp((x) => ({ ...x, consumption: d.value }))} />
                    </Field>
                  </div>
                  <Field label={L.AppCarAmount} hint={L.AppCarRates.replace("{rate}", String(expEvent!.carRate)).replace("{fuel}", String(expEvent!.fuelPrice ?? 0))}>
                    <Input readOnly value={carAmount !== null ? `${carAmount.toLocaleString("cs-CZ", { minimumFractionDigits: 2 })} Kč` : ""} className={s.big} />
                  </Field>
                </>
              ) : (
                <Field label={L.AppExpenseAmount} required>
                  <Input inputMode="decimal" value={exp.amount} onChange={(_, d) => setExp((x) => ({ ...x, amount: d.value }))} className={s.big} />
                </Field>
              )}
              <Field label={L.AppExpenseFor}>
                <RadioGroup value={exp.forAll ? "all" : "some"} onChange={(_, d) => setExp((x) => ({ ...x, forAll: d.value === "all" }))}>
                  <Radio value="all" label={L.AppExpenseForAll} />
                  <Radio value="some" label={L.AppExpenseForSome} />
                </RadioGroup>
              </Field>
              {!exp.forAll && expEvent && (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  {expEvent.attendees.map((a) => (
                    <Checkbox
                      key={a.id}
                      label={a.id === expEvent.me ? `${a.name} ✓` : a.name}
                      checked={exp.who.includes(a.id)}
                      onChange={(_, d) => setExp((x) => ({ ...x, who: d.checked ? [...x.who, a.id] : x.who.filter((y) => y !== a.id) }))}
                    />
                  ))}
                </div>
              )}
            </>
          )}
          {isWork && (
            <>
              {assets.length > 0 && (
                <Field label={L.AppAsset} required>
                  <Dropdown value={assets.find((a) => a.id === assetId)?.label ?? ""} selectedOptions={[assetId]} onOptionSelect={(_, d) => setAssetId(d.optionValue ?? "")}>
                    {assets.map((a) => (
                      <Option key={a.id} value={a.id}>
                        {a.label}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
              )}
              <Field label={L.AppWorkDate}>
                <Input type="date" value={work.workDate} onChange={(_, d) => setWork((w) => ({ ...w, workDate: d.value }))} />
              </Field>
              <Field label={L.AppWorkDone} required>
                <Textarea value={work.workDone} maxLength={255} resize="vertical" onChange={(_, d) => setWork((w) => ({ ...w, workDone: d.value }))} />
              </Field>
              <div className={s.row}>
                <Field label={L.AppHours} className={s.grow}>
                  <Input inputMode="decimal" value={work.hours} onChange={(_, d) => setWork((w) => ({ ...w, hours: d.value }))} />
                </Field>
                <Field label={L.AppAmount} className={s.grow}>
                  <Input inputMode="decimal" value={work.amount} onChange={(_, d) => setWork((w) => ({ ...w, amount: d.value }))} />
                </Field>
              </div>
              <Field label={L.AppMaterial}>
                <Textarea value={work.material} maxLength={1000} resize="vertical" onChange={(_, d) => setWork((w) => ({ ...w, material: d.value }))} />
              </Field>
            </>
          )}
          {!isAtt && !isAbsence && !isCar && filesBlock}
          {isEmpDoc && (
            <Field label={L.AppPayment}>
              <Dropdown
                className={s.big}
                value={pay === "me" ? L.AppPayMe : pay === "later" ? L.AppPayLater : (payMethods.find((m) => m.id === pay)?.label ?? L.AppPayMe)}
                selectedOptions={[pay]}
                onOptionSelect={(_, d) => d.optionValue && setPay(d.optionValue)}
              >
                <Option value="me">{L.AppPayMe}</Option>
                {payMethods.map((m) => (
                  <Option key={m.id} value={m.id}>
                    {m.label}
                  </Option>
                ))}
                <Option value="later">{L.AppPayLater}</Option>
              </Dropdown>
            </Field>
          )}
          {(isAbsence || isRequest) && (
            <Field label={L.AppReason}>
              <Input value={note} maxLength={255} onChange={(_, d) => setNote(d.value)} className={s.big} />
            </Field>
          )}
          {!isAtt && !isAbsence && !isRequest && !isCar && (
            <Field label={isExp ? L.AppExpenseWhat : L.AppNote}>
              <Input value={note} maxLength={255} onChange={(_, d) => setNote(d.value)} />
            </Field>
          )}
          {errorBar}
          {sendButton}
        </>
      ) : null}
    </Shell>
  );
}
