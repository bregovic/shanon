"use client";
import { DimLookup } from "./dims-dialog";
import { DateInput } from "./date-input";
import { ObjectPickerField } from "./object-picker";
import { ImageTextEditor } from "./image-text-editor";

/**
 * Formulář záznamu vykreslený z popisu polí (FieldMeta). Řízený stavem —
 * hodnoty se po chybě uložení neztratí.
 */
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  SearchBox,
  Switch,
  Combobox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Input,
  makeStyles,
  MessageBar,
  MessageBarBody,
  Option,
  Textarea,
  tokens,
  Tooltip,
} from "@fluentui/react-components";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { navigateGuarded } from "./unsaved-guard";
import { Chat20Regular, Copy20Regular, Mail20Regular, Open24Regular } from "@fluentui/react-icons";
import { navigateLink } from "@/lib/maps";
import { pasteImageAction, searchRefs, shareMailDraftAction, shareMailSendAction, subjectEmailsAction, uploadFileFieldAction, uploadImageAction } from "@/app/actions";
import { displayValue, type FieldMeta, objectHref, refLink } from "@/lib/meta";

export type Values = Record<string, unknown>;

export interface FormGroup {
  label: string;
  fields: FieldMeta[];
  visibleWhen?: { field: string; in: unknown[] };
}

const shown = (w: { field: string; in: unknown[] } | undefined, values: Values) => !w || w.in.includes(values[w.field] ?? null);

const useStyles = makeStyles({
  group: { display: "flex", flexDirection: "column", gap: "12px" },
  groupTitle: {
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    paddingBottom: "6px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
    gap: "12px 24px",
  },
  wide: { gridColumn: "1 / -1" },
  // parametry: seznam řádků — název s popisem vlevo, hodnota vpravo
  list: {
    display: "flex",
    flexDirection: "column",
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    overflow: "hidden",
  },
  row: {
    display: "grid",
    gridTemplateColumns: "minmax(200px, 2fr) minmax(220px, 3fr)",
    alignItems: "center",
    gap: "8px 24px",
    padding: "10px 16px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    ":last-child": { borderBottom: "none" },
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
    "@media (max-width: 700px)": { gridTemplateColumns: "1fr" },
  },
  rowLabel: { display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 },
  rowName: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  rowHelp: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  rowReq: { color: tokens.colorPaletteRedForeground1, marginLeft: "2px" },
  search: { maxWidth: "360px" },
  none: { color: tokens.colorNeutralForeground3, padding: "8px 0" },
});

/** hledání bez diakritiky a velikosti písmen */
const fold = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function RecordForm({
  groups,
  values,
  titles,
  errors,
  readOnly,
  onChange,
  columns = 2,
  openLabel,
  record,
  fieldAction,
  rows,
}: {
  groups: FormGroup[];
  values: Values;
  titles: Record<string, string>;
  errors: Record<string, string>;
  readOnly: boolean;
  /** `also` = pole změněná spolu s tímto (ovladač, který k novému druhu nepatří → první povolený) */
  onChange: (name: string, value: unknown, title?: string, also?: Values) => void;
  /** 1 = šuplík (jeden sloupec), 2 = celá stránka */
  columns?: 1 | 2 | 4;
  /** popisek tlačítka pro proskok na odkazovaný záznam */
  openLabel: string;
  /** záznam (pro pole s obrázkem: nahrání k uloženému záznamu) */
  record?: { objectId: string; id: string | null; labels: ImageLabels };
  /** pole jako odkaz s akcí (číslo nového deníku: uložit a otevřít řádky) */
  fieldAction?: { name: string; hint: string; onClick: () => void };
  /** parametry: řádek = parametr (název + popis | hodnota), hledání nahoře */
  rows?: { search: string; none: string };
}) {
  const s = useStyles();
  const [q, setQ] = useState("");
  const all = groups.flatMap((g) => g.fields);
  // změna pole, podle kterého se řídí nabídka jiného (`optionsBy`): hodnota, která do nové nabídky nepatří, se nahradí první povolenou
  const change = (name: string, value: unknown, title?: string) => {
    const also: Values = {};
    for (const d of all) {
      if (d.optionsBy?.field !== name) continue;
      const allowed = d.optionsBy.values[String(value ?? "")];
      if (allowed && !allowed.includes(String(values[d.name] ?? ""))) also[d.name] = allowed[0] ?? null;
    }
    onChange(name, value, title, Object.keys(also).length ? also : undefined);
  };
  /** adresa s odkazem na navigaci: pole beze změny, pod ním odkaz do map */
  const withMap = (f: FieldMeta, el: React.ReactNode) =>
    f.mapLink && values[f.name] ? (
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {el}
        <a href={navigateLink(String(values[f.name]))} target="_blank" rel="noreferrer" style={{ fontSize: tokens.fontSizeBase200, alignSelf: "flex-start" }}>
          {f.mapLink}
        </a>
      </div>
    ) : (
      el
    );
  const control = (f: FieldMeta, bare: boolean) =>
    f.image ? (
      <ImageField f={f} value={values[f.name] as string | null} record={record} disabled={readOnly} onChange={onChange} />
    ) : f.file ? (
      <FileField f={f} value={values[f.name] as string | null} fileName={f.file.nameField ? (values[f.file.nameField] as string | null) : null} record={record} disabled={readOnly || !!f.readOnly} onChange={onChange} />
    ) : f.pasteImages && f.kind === "text" ? (
      <PasteImagesField f={f} value={values[f.name]} error={errors[f.name]} record={record} disabled={readOnly || !!f.readOnly} onChange={onChange} />
    ) : f.share && values[f.name] ? (
      <ShareField f={f} value={String(values[f.name])} record={record?.id ? { objectId: record.objectId, id: record.id } : null} />
    ) : f.objectPicker ? (
      <ObjectPickerField f={f} value={values[f.name]} error={errors[f.name]} disabled={readOnly || !!f.readOnly} onChange={change} />
    ) : fieldAction?.name === f.name && values[f.name] ? (
      <Field label={f.label} hint={fieldAction.hint}>
        <Button appearance="transparent" style={{ justifyContent: "flex-start", padding: "0 2px", fontWeight: 600, color: tokens.colorBrandForegroundLink }} onClick={fieldAction.onClick}>
          {String(values[f.name])} →
        </Button>
      </Field>
    ) : (
      withMap(
        f,
        <FieldInput
          f={optionsFor(f, values)}
          where={lookupWhere(f, values)}
          value={values[f.name]}
          title={titles[f.name]}
          error={errors[f.name]}
          disabled={readOnly || !!f.readOnly}
          onChange={change}
          openLabel={openLabel}
          linkId={f.linkIdField ? String(values[f.linkIdField] ?? "") : undefined}
          linkObject={f.linkObjectField ? String(values[f.linkObjectField] ?? "") : undefined}
          bare={bare}
        />,
      )
    );
  if (rows) {
    const needle = fold(q.trim());
    const match = (f: FieldMeta) => !needle || fold(`${f.label} ${f.help ?? ""}`).includes(needle);
    const visible = groups
      .filter((g) => shown(g.visibleWhen, values))
      .map((g) => ({ ...g, fields: g.fields.filter((f) => shown(f.visibleWhen, values) && (match(f) || (!!needle && fold(g.label).includes(needle)))) }))
      .filter((g) => g.fields.length);
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <SearchBox className={s.search} placeholder={rows.search} value={q} onChange={(_, d) => setQ(d.value)} />
        {!visible.length && <div className={s.none}>{rows.none}</div>}
        {visible.map((g) => (
          <section key={g.label} className={s.group}>
            {g.label && <div className={s.groupTitle}>{g.label}</div>}
            <div className={s.list}>
              {g.fields.map((f) => {
                const special = f.image || f.file || (f.pasteImages && f.kind === "text") || (f.share && values[f.name]) || f.objectPicker;
                return (
                  <div key={f.name} data-field={f.name} className={s.row}>
                    <div className={s.rowLabel}>
                      <span className={s.rowName}>
                        {f.label}
                        {f.mandatory && !readOnly && !f.readOnly && <span className={s.rowReq}>*</span>}
                      </span>
                      {f.help && <span className={s.rowHelp}>{f.help}</span>}
                    </div>
                    <div style={{ minWidth: 0 }}>{control(f, !special)}</div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      {groups.filter((g) => shown(g.visibleWhen, values) && g.fields.some((f) => shown(f.visibleWhen, values))).map((g) => (
        <section key={g.label} className={s.group}>
          {g.label && <div className={s.groupTitle}>{g.label}</div>}
          <div className={s.grid} style={columns === 1 ? { gridTemplateColumns: "1fr" } : columns === 4 ? { gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "4px 16px" } : undefined}>
            {g.fields.filter((f) => shown(f.visibleWhen, values)).map((f) => (
              <div key={f.name} data-field={f.name} className={f.kind === "text" || f.image || f.file ? s.wide : undefined}>
                {control(f, false)}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Odkaz ke sdílení: celá adresa, Kopírovat, E-mailem (dialog: víc adres, pošta firmy), Otevřít. */
function ShareField({ f, value, record }: { f: FieldMeta; value: string; record: { objectId: string; id: string } | null }) {
  const [copied, setCopied] = useState(false);
  const [mail, setMail] = useState(false);
  const url = /^https?:\/\//.test(value) ? value : `${typeof window === "undefined" ? "" : window.location.origin}${value}`;
  const fill = (x: string) => x.replace(/\{url\}/g, url);
  const sh = f.share!;
  return (
    <Field label={f.label}>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <Input readOnly value={url} style={{ flex: 1, minWidth: 220 }} onFocus={(e) => e.target.select()} />
        <Button
          icon={<Copy20Regular />}
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            });
          }}
        >
          {copied ? "✓" : sh.copyLabel}
        </Button>
        {/* odkaz tomu, kdo nemá e-mail: WhatsApp s předvyplněným textem a odkazem */}
        {sh.chatLabel && (
          <Button as="a" icon={<Chat20Regular />} href={`https://wa.me/?text=${encodeURIComponent(fill(sh.body))}`} target="_blank" rel="noopener">
            {sh.chatLabel}
          </Button>
        )}
        {record ? (
          <Button icon={<Mail20Regular />} onClick={() => setMail(true)}>
            {sh.mailLabel}
          </Button>
        ) : (
          <Button as="a" icon={<Mail20Regular />} href={`mailto:?subject=${encodeURIComponent(fill(sh.subject))}&body=${encodeURIComponent(fill(sh.body))}`}>
            {sh.mailLabel}
          </Button>
        )}
        <Button as="a" appearance="subtle" icon={<Open24Regular />} href={url} target="_blank" rel="noopener" aria-label={sh.openLabel} title={sh.openLabel} />
      </div>
      {mail && record && <ShareMailDialog field={f.name} record={record} labels={sh.dialog} onClose={() => setMail(false)} />}
    </Field>
  );
}

/** Poslat odkaz e-mailem: adresy oddělené středníkem, předmět a text předvyplněné serverem; každý adresát zvlášť. */
function ShareMailDialog({ field, record, labels: L, onClose }: { field: string; record: { objectId: string; id: string }; labels: NonNullable<FieldMeta["share"]>["dialog"]; onClose: () => void }) {
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(true);
  const [msg, setMsg] = useState<{ intent: "error" | "success" | "warning"; text: string } | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    void shareMailDraftAction(record.objectId, record.id, field).then((r) => {
      setBusy(false);
      if (!r.ok || !r.data) return setMsg({ intent: "error", text: r.ok ? "" : r.message });
      setSubject(r.data.subject);
      setBody(r.data.body);
      if (r.data.to) setTo(r.data.to);
    });
  }, [record.objectId, record.id, field]);
  const count = to.split(/[,;\s]+/).filter((x) => x.includes("@")).length;
  // rozesílací seznam: e-maily záznamu adresáře se přidají k adresátům (bez duplicit)
  const [dir, setDir] = useState<{ id: string; title: string }>({ id: "", title: "" });
  const addFrom = async (id: string, title: string) => {
    setDir({ id: "", title: "" });
    if (!id) return;
    const r = await subjectEmailsAction(id);
    if (!r.ok || !r.data) return setMsg({ intent: "error", text: r.ok ? "" : r.message });
    const have = new Set(to.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean));
    const add = r.data.emails.filter((e) => !have.has(e));
    if (add.length) setTo((cur) => [cur.trim().replace(/[;,]$/, ""), add.join("; ")].filter(Boolean).join("; "));
    const name = r.data.name || title;
    setMsg(r.data.emails.length ? { intent: "success", text: L.added.replace("{n}", String(add.length)).replace("{name}", name) } : { intent: "warning", text: L.noEmails.replace("{name}", name) });
  };
  const dirField: FieldMeta = { name: "_directory", label: L.fromDirectory, kind: "ref", mandatory: false, readOnly: false, align: "left", refObject: "gab.subject" };
  const send = async () => {
    setBusy(true);
    setMsg(null);
    const r = await shareMailSendAction(record.objectId, record.id, field, { to, subject, body });
    setBusy(false);
    if (!r.ok || !r.data) return setMsg({ intent: "error", text: r.ok ? "" : r.message });
    const d = r.data;
    const lines = [(d.test ? L.sentTest : L.sent).replace("{n}", String(d.sent.length)), ...d.failed.map((x) => `${x.email}: ${x.error}`)];
    setMsg({ intent: d.failed.length ? "warning" : "success", text: lines.join("\n") });
    if (!d.failed.length) setDone(true);
    else setTo(d.failed.map((x) => x.email).join("; "));
  };
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: "min(640px, 96vw)" }}>
        <DialogBody>
          <DialogTitle>{L.title}</DialogTitle>
          <DialogContent style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {msg && (
              <MessageBar intent={msg.intent}>
                <MessageBarBody style={{ whiteSpace: "pre-line" }}>{msg.text}</MessageBarBody>
              </MessageBar>
            )}
            {!done && (
              <>
                <Field label={L.to} hint={count ? `${L.toHint} ${L.count.replace("{n}", String(count))}` : L.toHint} required>
                  <Textarea value={to} onChange={(_, d) => setTo(d.value)} rows={2} placeholder="jana@example.cz; petr@example.cz" autoFocus />
                </Field>
                <Field label={L.fromDirectory} hint={L.fromDirectoryHint}>
                  <RefCombobox f={dirField} value={dir.id} title={dir.title} disabled={busy} openLabel="" compact onChange={(_, v, title) => void addFrom(String(v ?? ""), String(title ?? ""))} />
                </Field>
                <Field label={L.subject} required>
                  <Input value={subject} onChange={(_, d) => setSubject(d.value)} />
                </Field>
                <Field label={L.message}>
                  <Textarea value={body} onChange={(_, d) => setBody(d.value)} rows={9} resize="vertical" />
                </Field>
              </>
            )}
          </DialogContent>
          <DialogActions>
            {!done && (
              <Button as="a" appearance="subtle" href={`mailto:${encodeURIComponent(to.replace(/\s+/g, ""))}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>
                {L.mailApp}
              </Button>
            )}
            <Button onClick={onClose}>{L.close}</Button>
            {!done && (
              <Button appearance="primary" icon={<Mail20Regular />} disabled={busy || !count || !subject.trim()} onClick={() => void send()}>
                {L.send}
              </Button>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** omezení výběru hodnotami jiných polí formuláře (prázdné = bez omezení) */
export function lookupWhere(f: FieldMeta, values: Values): Record<string, string> | undefined {
  if (!f.lookupFilter) return undefined;
  const w: Record<string, string> = {};
  for (const [target, src] of Object.entries(f.lookupFilter)) if (values[src] !== null && values[src] !== undefined && values[src] !== "") w[target] = String(values[src]);
  return Object.keys(w).length ? w : undefined;
}

/** výčet s nabídkou podle jiného pole (`optionsBy`): jen povolené hodnoty (vybraná zůstane, i kdyby nepatřila) */
function optionsFor(f: FieldMeta, values: Values): FieldMeta {
  // celodenní akce: u data a času se zadává jen datum (podmínka z `FieldDef.dateOnlyWhen`)
  if (f.dateOnlyWhen && f.dateOnlyWhen.in.includes(String(values[f.dateOnlyWhen.field] ?? ""))) f = { ...f, dateOnly: true };
  if (!f.optionsBy || !f.options) return f;
  const allowed = f.optionsBy.values[String(values[f.optionsBy.field] ?? "")];
  if (!allowed) return f;
  const cur = String(values[f.name] ?? "");
  return { ...f, options: f.options.filter((o) => allowed.includes(o.value) || o.value === cur) };
}

/** pole jen ke čtení: vzhled zamčeného, ale text jde vybrat a kopírovat */
const roStyle: React.CSSProperties = { backgroundColor: tokens.colorNeutralBackgroundDisabled, color: tokens.colorNeutralForeground2 };

function FieldInput({
  f,
  where,
  value,
  title,
  error,
  disabled,
  onChange,
  openLabel,
  linkId,
  linkObject,
  bare = false,
}: {
  f: FieldMeta;
  where?: Record<string, string>;
  value: unknown;
  title?: string;
  error?: string;
  disabled: boolean;
  onChange: (name: string, value: unknown, title?: string) => void;
  openLabel: string;
  /** id záznamu pro text jako odkaz (`linkTo`) */
  linkId?: string;
  linkObject?: string;
  /** bez popisku a nápovědy (seznam parametrů je má v řádku) */
  bare?: boolean;
}) {
  const v = value === null || value === undefined ? "" : String(value);
  let control: React.ReactElement;
  // text jako odkaz (linkTo): zamčené pole = odkaz na záznam podle id z jiného pole
  const linkHref = f.linkObjectField ? (linkObject && /^[a-z]+\.[a-zA-Z]+$/.test(linkObject) ? objectHref(linkObject, linkId) : null) : f.linkHref ? refLink({ refHref: f.linkHref, refList: f.linkList }, linkId ?? "") : null;
  if (disabled && linkHref && linkId && v)
    return (
      <Field label={bare ? undefined : f.label} hint={bare ? undefined : f.help}>
        <div style={{ minHeight: 32, display: "flex", alignItems: "center" }}>
          <NextLink href={linkHref} style={{ color: tokens.colorBrandForegroundLink, textDecoration: "none", fontWeight: 600 }}>
            {v}
          </NextLink>
        </div>
      </Field>
    );
  switch (f.kind) {
    case "bool":
      if (bare)
        return (
          <Field validationMessage={error}>
            <Switch checked={value === true} disabled={disabled} onChange={(_, d) => onChange(f.name, d.checked === true)} />
          </Field>
        );
      return (
        <Field validationMessage={error} style={{ paddingTop: 22 }}>
          <Checkbox label={f.label} checked={value === true} disabled={disabled} onChange={(_, d) => onChange(f.name, d.checked === true)} />
        </Field>
      );
    case "enum": {
      const opt = f.options!.find((o) => o.value === v);
      control = (
        <Dropdown
          value={opt?.label ?? ""}
          selectedOptions={v ? [v] : []}
          disabled={disabled}
          onOptionSelect={(_, d) => onChange(f.name, d.optionValue ?? "")}
        >
          {!f.mandatory && <Option value="">—</Option>}
          {f.options!.map((o) => (
            <Option key={o.value} value={o.value}>
              {o.label}
            </Option>
          ))}
        </Dropdown>
      );
      break;
    }
    case "text":
      control = <Textarea value={v} readOnly={disabled} style={disabled ? roStyle : undefined} resize="vertical" rows={3} onChange={(_, d) => !disabled && onChange(f.name, d.value)} />;
      break;
    case "date":
      control = disabled ? <Input value={v ? displayValue(f, { [f.name]: v }, "cs") : ""} readOnly style={roStyle} /> : <DateInput value={v} disabled={false} onChange={(iso) => onChange(f.name, iso ?? "")} />;
      break;
    case "datetime":
      control = disabled ? (
        <Input value={v ? displayValue(f, { [f.name]: v }, "cs") : ""} readOnly style={roStyle} />
      ) : (
        <DateInput time={!f.dateOnly} value={v} disabled={false} onChange={(iso) => onChange(f.name, iso ?? "")} />
      );
      break;
    case "ref":
      if (disabled) {
        // zamčený odkaz: text jde označit a zkopírovat (pole jen ke čtení), na záznam se proskočí tlačítkem
        control = (
          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <Input root={{ style: { flex: 1, minWidth: 0 } }} value={title} readOnly style={roStyle} />
            {f.refHref && v && <OpenRef href={refLink(f, v)} label={openLabel} />}
          </div>
        );
        break;
      }
      control = <RefCombobox f={f} where={where} value={v} title={title ?? ""} disabled={disabled} onChange={onChange} openLabel={openLabel} />;
      break;
    default:
      // finanční dimenze: nabídka hodnot jako v dialogu dimenzí řádku
      if (f.dimId && !disabled) {
        control = <DimLookup size="medium" live dimId={f.dimId} value={v} onChange={(x) => onChange(f.name, x)} />;
        break;
      }
      control = (
        <Input
          type={f.secret ? "password" : undefined}
          autoComplete={f.secret ? "new-password" : undefined}
          // zamčené číslo zobrazit česky (12 450,00), editované nechat surové
          value={disabled && v && (f.kind === "decimal" || f.kind === "int") ? displayValue(f, { [f.name]: v }, "cs") : v}
          // jen ke čtení (ne disabled): text jde označit a zkopírovat; tajný údaj zůstane skrytý
          readOnly={disabled}
          style={disabled ? roStyle : undefined}
          maxLength={f.maxLength}
          inputMode={f.kind === "decimal" || f.kind === "int" ? "decimal" : undefined}
          input={{ style: { textAlign: f.align } }}
          onChange={(_, d) => onChange(f.name, d.value)}
        />
      );
  }
  if (bare) return <Field validationMessage={error}>{control}</Field>;
  return (
    <Field label={f.label} required={f.mandatory && !disabled} validationMessage={error} hint={f.help}>
      {control}
    </Field>
  );
}

function OpenRef({ href, label }: { href: string; label: string }) {
  const router = useRouter();
  return (
    <Tooltip content={label} relationship="label">
      {/* mimo pořadí Tabu: Tab z výběru jde rovnou na další pole */}
      <Button appearance="subtle" tabIndex={-1} icon={<Open24Regular />} onClick={() => navigateGuarded(router, href)} />
    </Tooltip>
  );
}

/** Výběr odkazovaného záznamu s hledáním na serveru. */
export function RefCombobox({
  f,
  where,
  value,
  title,
  disabled,
  onChange,
  openLabel,
  compact = false,
  onBeforeOpen,
}: {
  f: FieldMeta;
  /** omezení výběru (lookupFilter) */
  where?: Record<string, string>;
  value: string;
  title: string;
  disabled: boolean;
  onChange: (name: string, value: unknown, title?: string) => void;
  openLabel: string;
  /** mřížka řádků: malá velikost, bez tlačítka Otevřít */
  compact?: boolean;
  /** před proskokem na odkazovaný záznam (mřížka uloží rozepsaný řádek) */
  onBeforeOpen?: () => Promise<unknown> | unknown;
}) {
  const router = useRouter();
  // Ctrl+Enter / Ctrl+klik = karta odkazovaného záznamu (Esc tam vrátí zpět)
  // prázdné pole = seznam číselníku (založit chybějící hodnotu, např. skupinu odběratelů)
  const openRef = async () => {
    await onBeforeOpen?.();
    const href = value ? refLink(f, value) : f.refHref;
    if (href) navigateGuarded(router, href);
  };
  const [query, setQuery] = useState(title);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<{ id: string; title: string; subtitle: string; nameOnly?: boolean }[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // nový titulek zvenčí (výběr, načtení záznamu) přepíše text v poli
  const [prevTitle, setPrevTitle] = useState(title);
  if (title !== prevTitle) {
    setPrevTitle(title);
    setQuery(title);
  }

  useEffect(() => {
    if (!open) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      searchRefs(f.refObject!, query === title ? "" : query, where).then(setOptions);
    }, 150);
    return () => clearTimeout(timer.current);
    // where jako text, ať nový objekt se stejným obsahem nespouští hledání znovu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, open, f.refObject, title, JSON.stringify(where ?? {})]);

  return (
    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
      <Combobox
        // obal se má zúžit (primární slot Comboboxu je input, proto root)
        root={{ style: { flex: 1, minWidth: 0 } }}
        // šipka rozbalení není zastávka Tabu (Tab = další pole, nabídku otevře psaní nebo Alt+↓)
        expandIcon={{ tabIndex: -1 }}
        size={compact ? "small" : undefined}
        value={query}
        // bez nabídky prohlížeče (dřív psané texty) — u prázdného číselníku vypadala jako nesmyslné hodnoty
        autoComplete="off"
        selectedOptions={value ? [value] : []}
        disabled={disabled}
        freeform
        open={open}
        onOpenChange={(ev, d) => {
          // mřížka: ↑ / ↓ na zavřeném výběru = o řádek výš / níž (nabídku otevře Alt+↓ nebo psaní)
          const k = ev as unknown as KeyboardEvent;
          if (compact && d.open && (k.key === "ArrowDown" || k.key === "ArrowUp") && !k.altKey) return;
          setOpen(d.open);
          if (!d.open) setQuery(title);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          if (!e.target.value) onChange(f.name, null, "");
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && value) {
            e.preventDefault();
            e.stopPropagation();
            void openRef();
          }
        }}
        onClick={(e) => {
          if ((e.ctrlKey || e.metaKey) && value) {
            e.preventDefault();
            void openRef();
            return;
          }
          // klik do pole s hodnotou: text označit a ukázat celou nabídku — psaní hned hledá jinou, Esc / Tab nechá původní
          if (!disabled) {
            (e.target as HTMLInputElement).select?.();
            setOpen(true);
          }
        }}
        title={value ? openLabel : undefined}
        onOptionSelect={(_, d) => {
          if (!d.optionValue) return;
          const o = options.find((x) => x.id === d.optionValue);
          // v poli zůstane i název („ODB00001 · Masna Novák“), jako po načtení záznamu
          const shown = o ? [o.title, o.subtitle].filter(Boolean).join(" · ") : "";
          onChange(f.name, d.optionValue, shown);
          setQuery(shown);
        }}
      >
        {options.map((o) => (
          <Option key={o.id} value={o.id} text={o.nameOnly && o.subtitle ? o.subtitle : o.title}>
            {o.nameOnly && o.subtitle ? (
              // odběratel / dodavatel: jen jméno (číslo je interní; hledá se hvězdičkou)
              <span style={{ fontWeight: 600 }}>{o.subtitle}</span>
            ) : (
              <>
                <span style={{ fontWeight: 600 }}>{o.title}</span>
                {o.subtitle && <span style={{ marginLeft: 8, color: tokens.colorNeutralForeground3 }}>{o.subtitle}</span>}
              </>
            )}
          </Option>
        ))}
      </Combobox>
      {/* proskok na odkazovaný záznam (číselník, nastavení, subjekt…) */}
      {!compact && f.refHref && <OpenRef href={value ? refLink(f, value) : f.refHref} label={openLabel} />}
    </div>
  );
}

export interface ImageLabels {
  upload: string;
  remove: string;
  drop: string;
  afterSave: string;
  pasteHint: string;
  pasteAfterSave: string;
  pasteImageTip: string;
  fileDrop: string;
  fileAfterSave: string;
  fileOpen: string;
  fileNone: string;
}

/**
 * Text se snímky obrazovky (`FieldDef.pasteImages`): snímky přímo v textu (jako DevOps) – Ctrl+V / přetažení uloží
 * obrázek jako přílohu záznamu, velikost tažením za roh, dvojklik = plná velikost (`ImageTextEditor`).
 */
function PasteImagesField({
  f,
  value,
  error,
  record,
  disabled,
  onChange,
}: {
  f: FieldMeta;
  value: unknown;
  error?: string;
  record?: { objectId: string; id: string | null; labels: ImageLabels };
  disabled: boolean;
  onChange: (name: string, value: unknown) => void;
}) {
  const v = value === null || value === undefined ? "" : String(value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const L = record?.labels;
  const upload = async (files: File[]): Promise<string[] | null> => {
    if (!record?.id) {
      setErr(L?.pasteAfterSave);
      return null;
    }
    setBusy(true);
    setErr(undefined);
    const ids: string[] = [];
    for (const file of files) {
      const fd = new FormData();
      fd.set("objectId", record.objectId);
      fd.set("id", record.id);
      fd.set("field", f.name);
      fd.set("file", file);
      const r = await pasteImageAction(fd);
      if (!r.ok) {
        setErr(r.message);
        break;
      }
      ids.push(r.data);
    }
    setBusy(false);
    return ids;
  };
  return (
    <Field label={f.label} validationMessage={err ?? error} hint={busy ? "…" : (f.help ?? (disabled ? undefined : record?.id ? L?.pasteHint : L?.pasteAfterSave))}>
      <ImageTextEditor value={v} readOnly={disabled} onChange={(t) => onChange(f.name, t)} onImages={upload} imageTitle={L?.pasteImageTip} />
    </Field>
  );
}

/** Obrázek záznamu: náhled, nahrání tlačítkem nebo přetažením, odebrání. */
function ImageField({
  f,
  value,
  record,
  disabled,
  onChange,
}: {
  f: FieldMeta;
  value: string | null;
  record?: { objectId: string; id: string | null; labels: ImageLabels };
  disabled: boolean;
  onChange: (name: string, value: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const L = record?.labels;
  const can = !!record?.id && !disabled;
  const send = async (file: File | null) => {
    if (!record?.id) return;
    setBusy(true);
    setError(undefined);
    const fd = new FormData();
    fd.set("objectId", record.objectId);
    fd.set("id", record.id);
    fd.set("field", f.name);
    if (file) fd.set("file", file);
    const r = await uploadImageAction(fd);
    setBusy(false);
    if (!r.ok) setError(r.message);
    else onChange(f.name, r.data);
  };
  return (
    <Field label={f.label} validationMessage={error} hint={f.help}>
      <div
        onDragOver={(e) => {
          if (!can) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (can && e.dataTransfer.files[0]) void send(e.dataTransfer.files[0]);
        }}
        style={{
          display: "flex",
          gap: 16,
          alignItems: "center",
          padding: 12,
          border: `1px dashed ${over ? tokens.colorBrandStroke1 : tokens.colorNeutralStroke1}`,
          borderRadius: tokens.borderRadiusMedium,
          background: over ? tokens.colorBrandBackground2 : undefined,
        }}
      >
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element -- soubor za přihlášením, ne statický obrázek
          <img src={`/api/files/${value}`} alt="" width={128} height={128} style={{ objectFit: "contain", borderRadius: tokens.borderRadiusMedium, background: tokens.colorNeutralBackground3 }} />
        ) : (
          <div style={{ width: 128, height: 128, borderRadius: tokens.borderRadiusMedium, background: tokens.colorNeutralBackground3 }} />
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {can ? <span style={{ color: tokens.colorNeutralForeground3 }}>{L?.drop}</span> : <span style={{ color: tokens.colorNeutralForeground3 }}>{record?.id ? "" : L?.afterSave}</span>}
          <div style={{ display: "flex", gap: 8 }}>
            <Button disabled={!can || busy} onClick={() => input.current?.click()}>
              {L?.upload}
            </Button>
            {value && (
              <Button appearance="subtle" disabled={!can || busy} onClick={() => send(null)}>
                {L?.remove}
              </Button>
            )}
          </div>
        </div>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            e.target.value = "";
            if (file) void send(file);
          }}
        />
      </div>
    </Field>
  );
}

/**
 * Soubor záznamu (`FieldDef.file`): název s odkazem Otevřít, nahrání tlačítkem i přetažením (jen u uloženého záznamu).
 * Server zapíše i údaje souboru do polí záznamu (název, druh, velikost…) — formulář je převezme bez nového načtení.
 */
function FileField({
  f,
  value,
  fileName,
  record,
  disabled,
  onChange,
}: {
  f: FieldMeta;
  value: string | null;
  fileName: string | null;
  record?: { objectId: string; id: string | null; labels: ImageLabels };
  disabled: boolean;
  onChange: (name: string, value: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const L = record?.labels;
  const can = !!record?.id && !disabled;
  const send = async (file: File | null) => {
    if (!record?.id) return;
    setBusy(true);
    setError(undefined);
    const fd = new FormData();
    fd.set("objectId", record.objectId);
    fd.set("id", record.id);
    fd.set("field", f.name);
    if (file) fd.set("file", file);
    const r = await uploadFileFieldAction(fd);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    for (const [k, v] of Object.entries(r.data.values)) onChange(k, v);
    onChange(f.name, r.data.id);
  };
  return (
    <Field label={f.label} validationMessage={error} hint={f.help}>
      <div
        onDragOver={(e) => {
          if (!can) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (can && e.dataTransfer.files[0]) void send(e.dataTransfer.files[0]);
        }}
        style={{
          display: "flex",
          gap: 12,
          alignItems: "center",
          flexWrap: "wrap",
          padding: 10,
          border: `1px dashed ${over ? tokens.colorBrandStroke1 : tokens.colorNeutralStroke1}`,
          borderRadius: tokens.borderRadiusMedium,
          background: over ? tokens.colorBrandBackground2 : undefined,
        }}
      >
        {value ? (
          <a href={`/api/files/${value}`} target="_blank" rel="noreferrer" style={{ fontWeight: 600, color: tokens.colorBrandForegroundLink, wordBreak: "break-all" }}>
            {fileName || L?.fileOpen}
          </a>
        ) : (
          <span style={{ color: tokens.colorNeutralForeground3 }}>{L?.fileNone}</span>
        )}
        <span style={{ flex: 1 }} />
        {!disabled && <span style={{ color: tokens.colorNeutralForeground3 }}>{can ? L?.fileDrop : record?.id ? "" : L?.fileAfterSave}</span>}
        {value && (
          <Button size="small" as="a" href={`/api/files/${value}`} target="_blank">
            {L?.fileOpen}
          </Button>
        )}
        {!disabled && (
          <Button size="small" disabled={!can || busy} onClick={() => input.current?.click()}>
            {L?.upload}
          </Button>
        )}
        {!disabled && value && (
          <Button size="small" appearance="subtle" disabled={!can || busy} onClick={() => send(null)}>
            {L?.remove}
          </Button>
        )}
        <input
          ref={input}
          type="file"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            e.target.value = "";
            if (file) void send(file);
          }}
        />
      </div>
    </Field>
  );
}
