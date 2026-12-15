"use client";

/**
 * „Mé údaje“ na stránce pozvánky: co o účastníkovi vedeme v adresáři (jméno a kontakty jen ke čtení —
 * e-mail je adresa, na kterou chodí pozvánka, opraví ho pořadatel) a jeho bankovní účty, které si
 * spravuje sám: přidat další a vybrat ten, na který mu mají chodit vrácené peníze z vyúčtování akce.
 * Zápis přes `/api/rsvp/…/profile` (`rsvpProfile`).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Input, Radio, RadioGroup, Text, makeStyles, tokens } from "@fluentui/react-components";
import type { RsvpProfile } from "@/server/event-rsvp";

const useStyles = makeStyles({
  box: { display: "flex", flexDirection: "column", gap: "12px", padding: "16px", borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground3 },
  row: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", columnGap: "10px", alignItems: "baseline" },
  label: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  add: { display: "flex", gap: "8px", alignItems: "flex-end", flexWrap: "wrap", "& .fui-Input": { minWidth: 0 } },
});

export function RsvpProfileBox({ data, action }: { data: RsvpProfile; action: string }) {
  const s = useStyles();
  const router = useRouter();
  const url = action.replace(/\/expense$/, "/profile");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(body: Record<string, string>) {
    setBusy(true);
    setMsg(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null) : null;
    setBusy(false);
    if (j?.ok) {
      setMsg({ ok: true, text: "Uloženo." });
      router.refresh();
      return true;
    }
    setMsg({ ok: false, text: j?.error ?? "Nepodařilo se uložit." });
    return false;
  }

  return (
    <div className={s.box}>
      <Text weight="semibold">Mé údaje</Text>
      <div>
        <div className={s.row}>
          <Text className={s.label}>Jméno</Text>
          <Text>{data.name || "—"}</Text>
        </div>
        <div className={s.row}>
          <Text className={s.label}>E-mail</Text>
          <Text>{data.email || "—"}</Text>
        </div>
        <div className={s.row}>
          <Text className={s.label}>Telefon</Text>
          <Text>{data.phone || "—"}</Text>
        </div>
      </div>
      <Text className={s.label}>Jméno a kontakty opraví pořadatel — napište mu to prosím do poznámky k účasti.</Text>

      {data.accounts.length > 0 && (
        <Field label="Účet pro vrácení peněz" hint="Kdo vám má z vyúčtování vrátit, uvidí QR platbu na vybraný účet.">
          <RadioGroup value={data.accounts.find((x) => x.isDefault)?.id ?? ""} disabled={busy} onChange={(_, d) => void send({ op: "default", id: d.value })}>
            {data.accounts.map((x) => (
              <Radio key={x.id} value={x.id} label={x.label} />
            ))}
          </RadioGroup>
        </Field>
      )}

      <div className={s.add}>
        <Field label={data.accounts.length ? "Přidat další účet" : "Účet pro vrácení peněz"} hint="Číslo účtu nebo IBAN.">
          <Input value={account} placeholder="123456789/0100" onChange={(_, d) => setAccount(d.value)} />
        </Field>
        <Button
          disabled={busy || !account.trim()}
          onClick={() => void send({ op: "account", account }).then((ok) => ok && setAccount(""))}
        >
          Uložit účet
        </Button>
      </div>
      {msg && <Text style={{ color: msg.ok ? tokens.colorPaletteGreenForeground1 : tokens.colorPaletteRedForeground1 }}>{msg.text}</Text>}
    </div>
  );
}
