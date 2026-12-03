"use client";

/** Katalog rozšíření: vyhledávání, popis a zapnutí po firmách (Správa systému → Rozšíření). */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Input, makeStyles, Switch, Text, tokens } from "@fluentui/react-components";
import { toggleExtensionAction } from "@/app/actions";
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
  companies: { id: string; label: string; enabled: boolean; canEnable: boolean }[];
}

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
  companies: { display: "flex", flexWrap: "wrap", gap: "4px 16px", marginTop: "4px" },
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
  labels: { search: string; none: string; enabledIn: string; companies: string; requires: string };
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

  const toggle = (ext: string, company: string, enable: boolean) =>
    start(async () => {
      const fd = new FormData();
      fd.set("extension", ext);
      fd.set("company", company);
      fd.set("enable", enable ? "1" : "0");
      await toggleExtensionAction(fd);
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
            const on = c.companies.filter((x) => x.enabled).length;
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
                  <div className={s.companies}>
                    {c.companies.map((x) => (
                      <Switch
                        key={x.id}
                        label={x.label}
                        checked={x.enabled}
                        disabled={busy || (!x.enabled && !x.canEnable)}
                        onChange={(_, d) => toggle(c.id, x.id, d.checked)}
                      />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </PageContent>
    </>
  );
}
