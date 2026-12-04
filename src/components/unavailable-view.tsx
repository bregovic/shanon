"use client";
/**
 * Stránka „není k dispozici“: modul vypnutý v aktuální firmě (s nabídkou přepnout na firmu, kde zapnutý je)
 * nebo neexistující adresa (404). Místo holé chyby říká, co se stalo a co udělat.
 */
import Link from "next/link";
import { Button, Text, makeStyles, tokens } from "@fluentui/react-components";
import { ArrowLeft20Regular, Building20Regular, Home20Regular } from "@fluentui/react-icons";
import { switchCompanyAction } from "@/app/actions";

const useStyles = makeStyles({
  wrap: { maxWidth: "560px", margin: "64px auto", padding: "0 24px", display: "flex", flexDirection: "column", gap: "16px" },
  code: { fontSize: "48px", fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground4, lineHeight: 1 },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold },
  list: { display: "flex", flexWrap: "wrap", gap: "8px" },
  actions: { display: "flex", gap: "8px", marginTop: "8px" },
});

export interface UnavailableProps {
  code?: string;
  title: string;
  text: string;
  /** firmy, ve kterých stránka funguje (přepnutí zůstane na stejné adrese) */
  companies?: { id: string; label: string }[];
  switchLabel?: string;
  backLabel: string;
  homeLabel: string;
}

export function UnavailableView({ code, title, text, companies, switchLabel, backLabel, homeLabel }: UnavailableProps) {
  const s = useStyles();
  return (
    <div className={s.wrap}>
      {code && <div className={s.code}>{code}</div>}
      <Text className={s.title}>{title}</Text>
      <Text>{text}</Text>
      {!!companies?.length && (
        <>
          <Text weight="semibold">{switchLabel}</Text>
          <div className={s.list}>
            {companies.map((c) => (
              <form key={c.id} action={switchCompanyAction}>
                <input type="hidden" name="companyId" value={c.id} />
                <Button type="submit" appearance={companies.length === 1 ? "primary" : "secondary"} icon={<Building20Regular />}>
                  {c.label}
                </Button>
              </form>
            ))}
          </div>
        </>
      )}
      <div className={s.actions}>
        <Button appearance="subtle" icon={<ArrowLeft20Regular />} onClick={() => history.back()}>
          {backLabel}
        </Button>
        <Link href="/">
          <Button appearance="subtle" icon={<Home20Regular />}>
            {homeLabel}
          </Button>
        </Link>
      </div>
    </div>
  );
}
