"use client";

/** Rozložení stránky ze staré verze: ActionBar nahoře, obsah pod ním. */
import { useRouter } from "next/navigation";
import { Breadcrumb, BreadcrumbButton, BreadcrumbDivider, BreadcrumbItem, makeStyles, tokens } from "@fluentui/react-components";
import { Fragment } from "react";

/**
 * Mobil: lišta tlačítek nezabere půl obrazovky — nedostupná tlačítka se schovají a ostatní s ikonou jsou jen ikonou
 * (popis zůstane v title / pro čtečky), text má jen hlavní tlačítko (`data-main`: Nový, Uložit). Pro ActionBar
 * i hlavičky sekcí s tlačítky (`...compactButtons` v makeStyles).
 */
export const compactButtons = {
  "& button.fui-Button:disabled": { display: "none" },
  "& button.fui-Button:has(.fui-Button__icon):not([data-main])": { fontSize: 0, columnGap: 0, minWidth: "36px", paddingLeft: "6px", paddingRight: "6px" },
} as const;

const useStyles = makeStyles({
  bar: {
    // ukotvená pod hlavičkou aplikace (56 px, app-shell): Uložit a drobečky zůstanou vidět i u dlouhého formuláře
    position: "sticky",
    top: "56px",
    zIndex: 90,
    display: "flex",
    alignItems: "center",
    gap: "8px",
    minHeight: "44px",
    padding: "6px 24px",
    flexShrink: 0,
    backgroundColor: tokens.colorNeutralBackground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    overflowX: "auto",
    scrollbarWidth: "none",
    whiteSpace: "nowrap",
    // mobil: tlačítka se zalomí pod drobečky (posun lišty do strany nikdo nečeká – Nový nebyl vidět), kompaktně
    "@media (max-width: 768px)": {
      padding: "6px 12px",
      flexWrap: "wrap",
      overflowX: "visible",
      whiteSpace: "normal",
      rowGap: "4px",
      columnGap: "4px",
      ...compactButtons,
    },
  },
  crumbs: { "@media (max-width: 768px)": { flexBasis: "100%", minWidth: 0 } },
  content: {
    flex: 1,
    padding: "24px",
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    minHeight: 0,
    "@media (max-width: 768px)": { padding: "12px", gap: "12px" },
  },
  spacer: { flex: 1, "@media (max-width: 768px)": { display: "none" } },
});

export function ActionBar({ children }: { children: React.ReactNode }) {
  return <div className={useStyles().bar}>{children}</div>;
}

export function Spacer() {
  return <div className={useStyles().spacer} />;
}

export function PageContent({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div className={useStyles().content} style={style}>
      {children}
    </div>
  );
}

/** Drobečková navigace: poslední položka je aktuální stránka. */
export function Crumbs({ items }: { items: { label: string; href?: string }[] }) {
  const router = useRouter();
  const s = useStyles();
  return (
    <Breadcrumb size="medium" className={s.crumbs}>
      {items.map((it, i) => (
        <Fragment key={i}>
          <BreadcrumbItem>
            {it.href && i < items.length - 1 ? (
              <BreadcrumbButton onClick={() => router.push(it.href!)}>{it.label}</BreadcrumbButton>
            ) : (
              <BreadcrumbButton current={i === items.length - 1}>{it.label}</BreadcrumbButton>
            )}
          </BreadcrumbItem>
          {i < items.length - 1 && <BreadcrumbDivider />}
        </Fragment>
      ))}
    </Breadcrumb>
  );
}
