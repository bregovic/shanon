"use client";

/** Katalog rozšíření: vyhledávání, popis a zapnutí po firmách (Správa systému → Rozšíření). */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Dropdown, Input, makeStyles, Option, Switch, Text, tokens } from "@fluentui/react-components";
import { Add16Regular, Delete16Regular } from "@fluentui/react-icons";
import { removeExtensionCompanyAction, saveExtensionCompanyAction } from "@/app/actions";
import { ModuleIcon } from "./icons";
import { ActionBar, Crumbs, PageContent } from "./page";

export interface ExtensionCard {
  id: string;
  label: string;
  description: string;
  help: string;
  /** veřejné / jen pro tuto organizaci */
  scope: string;
  requires: string;
  keywords: string;
  /** firmy, kde rozšíření je: platnost od–do (YYYY-MM-DD, prázdné = bez omezení), Aktivní, platí dnes */
  rows: ExtensionRow[];
  /** firmy, které rozšíření mohou mít (mají potřebné moduly) */
  companies: { id: string; label: string }[];
  companyLabels: Record<string, string>;
}

export interface ExtensionRow {
  companyId: string;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
  inForce: boolean;
}

type Labels = {
  search: string;
  none: string;
  enabledIn: string;
  companies: string;
  requires: string;
  company: string;
  from: string;
  to: string;
  active: string;
  inForce: string;
  notInForce: string;
  add: string;
  pick: string;
  remove: string;
  noCompany: string;
};

const useStyles = makeStyles({
  list: { display: "flex", flexDirection: "column", gap: "12px", maxWidth: "900px" },
  card: {
    display: "flex",
    gap: "16px",
    padding: "16px 20px",
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
  },
  icon: {
    display: "grid",
    placeItems: "center",
    width: "36px",
    height: "36px",
    flexShrink: 0,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground1,
  },
  text: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "4px" },
  note: { color: tokens.colorNeutralForeground3 },
  help: { whiteSpace: "pre-line" },
  table: { borderCollapse: "collapse", fontSize: tokens.fontSizeBase200, marginTop: "4px" },
  th: { textAlign: "left", fontWeight: tokens.fontWeightSemibold, padding: "4px 8px", borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, color: tokens.colorNeutralForeground3 },
  td: { padding: "2px 8px", borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: "middle" },
  date: { width: "140px" },
  add: { display: "flex", gap: "8px", alignItems: "center", marginTop: "6px" },
  error: { color: tokens.colorPaletteRedForeground1 },
  search: { maxWidth: "400px" },
});

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function ExtensionCatalog({
  crumbs,
  cards,
  labels,
}: {
  crumbs: { label: string; href?: string }[];
  cards: ExtensionCard[];
  labels: Labels;
}) {
  const s = useStyles();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    return cards.filter((c) => {
      const hay = fold([c.label, c.description, c.help, c.keywords].join(" "));
      return words.every((w) => hay.includes(w));
    });
  }, [cards, q]);

  const [error, setError] = useState<{ ext: string; text: string } | null>(null);
  const save = (ext: string, row: Omit<ExtensionRow, "inForce">) =>
    start(async () => {
      const r = await saveExtensionCompanyAction(ext, row);
      setError(r.ok ? null : { ext, text: r.message });
      router.refresh();
    });
  const remove = (ext: string, companyId: string) =>
    start(async () => {
      const r = await removeExtensionCompanyAction(ext, companyId);
      setError(r.ok ? null : { ext, text: r.message });
      router.refresh();
    });

  return (
    <>
      <ActionBar>
        <Crumbs items={crumbs} />
      </ActionBar>
      <PageContent>
        <Input className={s.search} value={q} onChange={(_, d) => setQ(d.value)} placeholder={labels.search} aria-label={labels.search} />
        <div className={s.list}>
          {!shown.length && <Text className={s.note}>{labels.none}</Text>}
          {shown.map((c) => {
            const on = c.rows.filter((x) => x.inForce).length;
            return (
              <div key={c.id} className={s.card}>
                <div className={s.icon}>
                  <ModuleIcon name="Apps" />
                </div>
                <div className={s.text}>
                  <Text weight="semibold">
                    {c.label}{" "}
                    <Badge appearance="outline" size="small">
                      {c.scope}
                    </Badge>{" "}
                    {on > 0 && (
                      <Badge appearance="tint" color="success" size="small">
                        {labels.enabledIn} {on}
                      </Badge>
                    )}
                  </Text>
                  <Text size={300}>{c.description}</Text>
                  {c.help && (
                    <Text size={200} className={s.help}>
                      {c.help}
                    </Text>
                  )}
                  <Text size={200} className={s.note}>
                    {labels.requires}: {c.requires}
                  </Text>
                  <Text size={200} weight="semibold">
                    {labels.companies}
                  </Text>
                  <CompanyTable card={c} labels={labels} busy={busy} onSave={(row) => save(c.id, row)} onRemove={(id) => remove(c.id, id)} />
                  {error?.ext === c.id && <Text className={s.error}>{error.text}</Text>}
                </div>
              </div>
            );
          })}
        </div>
      </PageContent>
    </>
  );
}

/** Malá tabulka firem rozšíření: firma, od, do, aktivní, platí dnes; řádek se uloží při změně. */
function CompanyTable({ card, labels, busy, onSave, onRemove }: { card: ExtensionCard; labels: Labels; busy: boolean; onSave: (row: Omit<ExtensionRow, "inForce">) => void; onRemove: (companyId: string) => void }) {
  const s = useStyles();
  const [pick, setPick] = useState("");
  const free = card.companies.filter((c) => !card.rows.some((r) => r.companyId === c.id));
  const plain = (r: ExtensionRow) => ({ companyId: r.companyId, validFrom: r.validFrom, validTo: r.validTo, active: r.active });
  return (
    <>
      {card.rows.length ? (
        <table className={s.table}>
          <thead>
            <tr>
              <th className={s.th}>{labels.company}</th>
              <th className={s.th}>{labels.from}</th>
              <th className={s.th}>{labels.to}</th>
              <th className={s.th}>{labels.active}</th>
              <th className={s.th} />
              <th className={s.th} />
            </tr>
          </thead>
          <tbody>
            {card.rows.map((r) => (
              <tr key={`${r.companyId}|${r.validFrom}|${r.validTo}`}>
                <td className={s.td}>{card.companyLabels[r.companyId] ?? r.companyId}</td>
                <td className={s.td}>
                  <Input className={s.date} size="small" type="date" aria-label={labels.from} defaultValue={r.validFrom ?? ""} disabled={busy} onBlur={(e) => (e.target.value || null) !== r.validFrom && onSave({ ...plain(r), validFrom: e.target.value || null })} />
                </td>
                <td className={s.td}>
                  <Input className={s.date} size="small" type="date" aria-label={labels.to} defaultValue={r.validTo ?? ""} disabled={busy} onBlur={(e) => (e.target.value || null) !== r.validTo && onSave({ ...plain(r), validTo: e.target.value || null })} />
                </td>
                <td className={s.td}>
                  <Switch aria-label={labels.active} checked={r.active} disabled={busy} onChange={(_, d) => onSave({ ...plain(r), active: d.checked })} />
                </td>
                <td className={s.td}>
                  <Badge appearance="tint" color={r.inForce ? "success" : "subtle"} size="small">
                    {r.inForce ? labels.inForce : labels.notInForce}
                  </Badge>
                </td>
                <td className={s.td}>
                  <Button size="small" appearance="subtle" icon={<Delete16Regular />} title={labels.remove} aria-label={labels.remove} disabled={busy} onClick={() => onRemove(r.companyId)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Text size={200} className={s.note}>
          {labels.noCompany}
        </Text>
      )}
      {free.length > 0 && (
        <div className={s.add}>
          <Dropdown size="small" placeholder={labels.pick} value={free.find((c) => c.id === pick)?.label ?? ""} selectedOptions={pick ? [pick] : []} onOptionSelect={(_, d) => setPick(d.optionValue ?? "")}>
            {free.map((c) => (
              <Option key={c.id} value={c.id}>
                {c.label}
              </Option>
            ))}
          </Dropdown>
          <Button
            size="small"
            icon={<Add16Regular />}
            disabled={busy || !pick}
            onClick={() => {
              onSave({ companyId: pick, validFrom: null, validTo: null, active: true });
              setPick("");
            }}
          >
            {labels.add}
          </Button>
        </div>
      )}
    </>
  );
}
