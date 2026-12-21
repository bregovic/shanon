"use client";

/**
 * Výdaje za akci na stránce pozvánky: co účastník zaplatil za ostatní — výdaj (popis, částka, měna, přílohy) nebo jízda
 * autem (trasa, km, spotřeba, cena paliva; náhradu spočte server ze sazby akce). Za koho = zaškrtávací dialog.
 * Bez přihlášení — klíč účastníka je v adrese; stránku si jde přidat na plochu telefonu (manifest pozvánky).
 */
import QRCode from "qrcode";
import type { SettlementReport } from "@/modules/gab/settle-journal";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, makeStyles, Select, Spinner, Text, tokens } from "@fluentui/react-components";
import { Attach16Regular, Cart24Regular, Delete16Regular, Dismiss16Regular, PeopleMoney24Regular, PhoneAdd24Regular, Receipt24Regular, VehicleCar24Regular } from "@fluentui/react-icons";
import type { RsvpExpenses } from "@/server/event-rsvp";
import { ShoppingBox } from "./event-rsvp-shopping";

const useStyles = makeStyles({
  box: {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    padding: "16px",
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  head: { display: "flex", alignItems: "center", gap: "10px" },
  item: {
    display: "grid",
    gridTemplateColumns: "1fr auto",
    columnGap: "10px",
    padding: "8px 0",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  muted: {
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
  },
  // Za koho: jména a rozpis podílu vedle sebe, částka vpravo a v jednom řezu (jako v přehledu výdajů)
  who: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "10px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  whoLine: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", columnGap: "10px", alignItems: "baseline" },
  whoNames: { fontWeight: tokens.fontWeightSemibold, overflow: "hidden", textOverflow: "ellipsis" },
  whoShare: { fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" },
  // pole vedle sebe na stejné lince, i když se delší popisek zalomí
  two: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: "10px", alignItems: "end", "& .fui-Input, & .fui-Select": { minWidth: 0, width: "100%" } },
  money: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) 96px", gap: "10px", alignItems: "end", "& .fui-Input, & .fui-Select": { minWidth: 0, width: "100%" } },
  form: { display: "flex", flexDirection: "column", gap: "12px" },
  people: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    "@media (max-width: 480px)": { gridTemplateColumns: "1fr" },
  },
  files: { display: "flex", flexDirection: "column", gap: "4px" },
  file: { display: "flex", alignItems: "center", gap: "6px" },
  row: { display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" },
  surface: { maxWidth: "560px", width: "calc(100vw - 24px)" },
});

const MAX_FILES = 10;
const MAX_TOTAL = 28 * 1024 * 1024;
const money = (v: number | string) =>
  Number(v).toLocaleString("cs-CZ", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
/** QR platba převodu (z řetězce SPAYD). */
function QrImg({ code, size = 200 }: { code: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    void QRCode.toDataURL(code, { margin: 1, width: size }).then(setSrc).catch(() => setSrc(null));
  }, [code, size]);
  // eslint-disable-next-line @next/next/no-img-element -- QR z data: URL
  return src ? <img src={src} alt="QR platba" width={size} height={size} /> : null;
}

/**
 * Vzájemné platby: komu pošlu (QR na jeho účet, Zaplaceno), kdo pošle mně (Přijato), moje číslo účtu pro vrácení.
 * Zápis přes `/api/rsvp/…/settle`.
 */
function TransfersBox({ r, action }: { r: SettlementReport; action: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url =action.replace(/\/expense$/, "/settle");
  async function send(body: Record<string, string>) {
    setBusy(true);
    setError("");
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (j?.ok) router.refresh();
    else setError(j?.error ?? "Nepodařilo se uložit.");
  }
  const receives = r.transfers.some((x) => !x.pay);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
      {r.transfers.map((x) => (
        <div key={x.id} style={{ display: "flex", flexDirection: "column", gap: 4, padding: 8, border: "1px solid rgba(0,0,0,.1)", borderRadius: 6 }}>
          <Text weight="semibold">
            {x.pay ? `Pošlete ${money(x.amount)} ${r.currency} · příjemce ${x.name}` : `${x.name} vám pošle ${money(x.amount)} ${r.currency}`}
          </Text>
          {x.paidAt ? (
            <Text style={{ color: tokens.colorPaletteGreenForeground1 }}>Zaplaceno {new Date(x.paidAt).toLocaleDateString("cs-CZ")}</Text>
          ) : (
            <>
              {x.pay && x.qr && (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                  <QrImg code={x.qr} />
                  <Text>Účet {x.account}</Text>
                </div>
              )}
              {x.pay && !x.account && <Text>{x.name} zatím nezadal(a) číslo účtu, domluvte se spolu.</Text>}
              <Button disabled={busy} onClick={() => void send({ op: "paid", id: x.id })}>
                {x.pay ? "Zaplatil(a) jsem" : "Peníze mi přišly"}
              </Button>
            </>
          )}
        </div>
      ))}
      {receives && !r.myAccount && <Text>Zadejte níže číslo účtu, ať vám mohou poslat peníze QR platbou.</Text>}
      {error && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{error}</Text>}
    </div>
  );
}

/** Číslo účtu pro vrácení při vzájemném placení — zadat jde kdykoli, uloží se ke kartě účastníka v adresáři. */
function AccountBox({ mine, action }: { mine: string | null; action: string }) {
  const router = useRouter();
  const [account, setAccount] = useState(mine ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save() {
    setBusy(true);
    setMsg(null);
    const res = await fetch(action.replace(/\/expense$/, "/settle"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "account", account }) }).catch(() => null);
    const j = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (j?.ok) {
      setMsg({ ok: true, text: "Účet uložen." });
      router.refresh();
    } else setMsg({ ok: false, text: j?.error ?? "Nepodařilo se uložit." });
  }
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
      <Field label="Váš účet pro vrácení peněz" hint="Akce se vyrovnává mezi účastníky: kdo vám má vrátit, uvidí QR platbu na tento účet.">
        <Input value={account} placeholder="123456789/0100" onChange={(_, d) => setAccount(d.value)} />
      </Field>
      <Button disabled={busy || !account.trim() || account === mine} onClick={() => void save()}>
        Uložit účet
      </Button>
      {msg && <Text style={{ color: msg.ok ? tokens.colorPaletteGreenForeground1 : tokens.colorPaletteRedForeground1 }}>{msg.text}</Text>}
    </div>
  );
}

/** Vyúčtování účastníka: souhrn, doplatek s QR platbou (na účet organizace, VS) nebo vzájemné převody, přehled výdajů akce. */
function SettlementBox({ r, action }: { r: SettlementReport; action: string }) {
  const [qr, setQr] = useState<string | null>(null);
  // u zastoupení (rodič za děti) se platí jednou částkou za celou skupinu, proto i QR patří skupině
  const pay = r.group?.qr ?? r.qr;
  useEffect(() => {
    if (pay) void QRCode.toDataURL(pay, { margin: 1, width: 220 }).then(setQr).catch(() => setQr(null));
  }, [pay]);
  const bal = Number(r.balance);
  const gbal = r.group ? Number(r.group.balance) : null;
  // částky pod sebou: stejně široké číslice, aby šly srovnat očima
  const row = (label: string, v: string, strong = false) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
      <Text weight={strong ? "semibold" : "regular"}>{label}</Text>
      <Text weight={strong ? "semibold" : "regular"} style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
        {money(v)} {r.currency}
      </Text>
    </div>
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <Text weight="semibold">Vyúčtování</Text>
      {row("Výdaje akce celkem", r.total)}
      {row("Váš podíl", r.share)}
      {row("Zaplatili jste", r.paid)}
      {bal < 0 && row("Doplatíte", String(-bal), true)}
      {bal > 0 && row("Dostanete zpět", String(bal), true)}
      {bal === 0 && <Text weight="semibold">Máte vyrovnáno.</Text>}
      {r.group && gbal !== null && (
        <>
          <Text>{r.group.payer ? `Platí za vás ${r.group.payer}, společně s: ${r.group.names.join(", ")}` : `Platíte za: ${r.group.names.join(", ")}`}</Text>
          {gbal < 0 && row(r.group.payer ? "Dohromady doplatí" : "Dohromady doplatíte", String(-gbal), true)}
          {gbal > 0 && row(r.group.payer ? "Dohromady dostane zpět" : "Dohromady dostanete zpět", String(gbal), true)}
          {gbal === 0 && <Text weight="semibold">Dohromady máte vyrovnáno.</Text>}
        </>
      )}
      {r.mutual && r.transfers.length > 0 && <TransfersBox r={r} action={action} />}
      {!r.mutual && (r.group ? gbal! < 0 : bal < 0) && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, marginTop: 6 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- QR z data: URL */}
          {qr && <img src={qr} alt="QR platba" width={220} height={220} />}
          {r.account && (
            <Text>
              Účet {r.account}
              {r.vs ? `, VS ${r.vs}` : ""}
            </Text>
          )}
        </div>
      )}
      {!r.mutual && (r.group ? gbal! > 0 : bal > 0) && <Text>Pošleme vám je na účet{r.vs ? ` (VS ${r.vs})` : ""}.</Text>}
      <details>
        <summary style={{ cursor: "pointer" }}>Výdaje, které se vás týkají ({r.expenses.length})</summary>
        {r.expenses.map((x, i) => (
          <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "4px 0", borderBottom: "1px solid rgba(0,0,0,.06)" }}>
            <Text>
              {dayLabel(x.date)} · {x.description}
              {x.payer ? ` (${x.payer})` : ""}
              {x.paidByMe ? " · zaplatil(a) jste ho vy" : ""}
            </Text>
            <Text>
              {money(x.amount)}
              {x.mine ? ` · váš podíl ${money(x.mine)}` : ""}
            </Text>
          </div>
        ))}
      </details>
    </div>
  );
}

const num = (v: string) => Number(v.replace(/\s/g, "").replace(",", "."));
const dayLabel = (d: string) =>
  d
    ? new Date(`${d}T12:00:00Z`).toLocaleDateString("cs-CZ", {
        weekday: "short",
        day: "numeric",
        month: "numeric",
      })
    : "";
const todayIso = () => new Date().toISOString().slice(0, 10);

type InstallPrompt = Event & { prompt: () => Promise<void> };
type Kind = "expense" | "car";

export function RsvpExpensesBox({ action, data, openExpense = false }: { action: string; data: RsvpExpenses; openExpense?: boolean }) {
  const s = useStyles();
  const router = useRouter();
  const [kind, setKind] = useState<Kind | null>(null);
  const [showShop, setShowShop] = useState(false);
  // z tlačítka Zadat výdaj v pozvánce: dialog otevřít až po načtení stránky (otevřený už při vykreslení na serveru
  // zůstal průhledný a bez odezvy) a jen jednou — `vydaj` z adresy pryč, ať se po potvrzení účasti neotevře znovu
  const wantOpen = useRef<boolean | null>(null);
  useEffect(() => {
    wantOpen.current ??= openExpense && !data.closedReason && new URLSearchParams(window.location.search).has("vydaj");
    if (!wantOpen.current) return;
    const u = new URL(window.location.href);
    u.searchParams.delete("vydaj");
    window.history.replaceState(null, "", u.toString());
    const t = setTimeout(() => setKind("expense"), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jednou po načtení
  }, []);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  // účtenka k nákupnímu seznamu obchodu
  const [shop, setShop] = useState<{ id: string; name: string } | null>(null);
  const [install, setInstall] = useState<InstallPrompt | null>(null);

  // Android / Chrome: tlačítko Přidat na plochu (iPhone: Sdílet → Přidat na plochu)
  useEffect(() => {
    const on = (e: Event) => (e.preventDefault(), setInstall(e as InstallPrompt));
    window.addEventListener("beforeinstallprompt", on);
    return () => window.removeEventListener("beforeinstallprompt", on);
  }, []);

  async function remove(id: string) {
    if (!confirm("Smazat tento výdaj?")) return;
    setError("");
    const r = await fetch(`${action}?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (r.ok) router.refresh();
    else setError("Výdaj už nejde smazat (organizátor ho zpracoval).");
  }

  return (
    <div className={s.box}>
      <div className={s.head}>
        <PeopleMoney24Regular />
        <Text weight="semibold">Výdaje za akci</Text>
      </div>
      {/* nákupní seznam až na vyžádání, ať stránka nezačíná formulářem */}
      {data.shopping && showShop && <ShoppingBox data={data.shopping} action={action} attendees={data.attendees} onReceipt={(x) => (setDone(""), setShop(x), setKind("expense"))} />}
      {data.settlement && <SettlementBox r={data.settlement} action={action} />}
      {data.account && <AccountBox mine={data.account.mine} action={action} />}
      {!data.mine.length && !data.settlement && <Text>Zaplatili jste něco za ostatní (nákup, jízdenky, palivo)? Zapište to sem i s fotkou účtenky, rozpočítá se mezi účastníky.</Text>}
      {data.closedReason && <Text className={s.muted}>{data.closedReason}</Text>}
      {!data.closedReason && (
        <div className={s.row}>
          <Button appearance="primary" icon={<Receipt24Regular />} onClick={() => (setDone(""), setKind("expense"))}>
            Zapsat výdaj
          </Button>
          {data.carRate && (
            <Button icon={<VehicleCar24Regular />} onClick={() => (setDone(""), setKind("car"))}>
              Zapsat jízdu autem
            </Button>
          )}
          {data.shopping && (
            <Button icon={<Cart24Regular />} onClick={() => setShowShop((x) => !x)}>
              {showShop ? "Skrýt nákup" : data.shopping.requests.length ? `Nákup (${data.shopping.requests.length})` : "Nákup"}
            </Button>
          )}
        </div>
      )}
      {done && <Text style={{ color: tokens.colorPaletteGreenForeground1 }}>{done}</Text>}
      {error && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{error}</Text>}

      {data.mine.length > 0 && (
        <div>
          <Text className={s.muted}>Moje výdaje</Text>
          {data.mine.map((x) => (
            <div key={x.id} className={s.item}>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  minWidth: 0,
                }}
              >
                <Text weight="semibold">{x.ride ? `${x.description} · ${x.ride}` : x.description}</Text>
                <Text className={s.muted}>
                  {dayLabel(x.date)} · {x.forAll ? "za všechny" : `za ${x.people.join(", ")}`}
                  {x.files ? ` · příloh ${x.files}` : ""}
                </Text>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                  }}
                >
                  <Text weight="semibold">
                    {money(x.amount)} {data.baseCurrency}
                  </Text>
                  {x.foreign && <Text className={s.muted}>{x.foreign}</Text>}
                </div>
                {x.removable && <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label="Smazat" onClick={() => void remove(x.id)} />}
              </div>
            </div>
          ))}
        </div>
      )}

      <div
        className={s.row}
        style={{
          borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
          paddingTop: 10,
        }}
      >
        {install && (
          <Button size="small" icon={<PhoneAdd24Regular />} onClick={() => void install.prompt().then(() => setInstall(null))}>
            Přidat na plochu
          </Button>
        )}
        <Text className={s.muted} style={{ flex: "1 1 240px" }}>
          K této stránce se vrátíte odkazem z pozvánky. Pohodlnější je přidat si ji na plochu telefonu
          {install ? "" : " (iPhone: Sdílet → Přidat na plochu, Android: menu ⋮ → Přidat na plochu)"}.
        </Text>
      </div>

      {kind && (
        <ExpenseDialog
          kind={kind}
          action={action}
          data={data}
          shop={shop}
          onClose={(ok) => {
            setKind(null);
            setShop(null);
            if (ok) {
              setDone(kind === "car" ? "Jízda je zapsaná. Děkujeme!" : "Výdaj je zapsaný. Děkujeme!");
              router.refresh();
            }
          }}
        />
      )}
    </div>
  );
}

function ExpenseDialog({ kind, action, data, shop, onClose }: { kind: Kind; action: string; data: RsvpExpenses; shop?: { id: string; name: string } | null; onClose: (ok: boolean) => void }) {
  const s = useStyles();
  const car = kind === "car";
  const inEvent = data.days.includes(todayIso());
  const [date, setDate] = useState(inEvent ? todayIso() : todayIso() < data.days[0] ? data.days[0] : (data.days.at(-1) ?? todayIso()));
  const [description, setDescription] = useState(shop ? `Nákup ${shop.name}` : "");
  const [amount, setAmount] = useState("");
  // měna akce má přednost před účetní měnou firmy (zájezd do zahraničí)
  const [currencyId, setCurrencyId] = useState(data.currencyId ?? data.currencies[0]?.id ?? "");
  const [km, setKm] = useState("");
  const [consumption, setConsumption] = useState("");
  const [fuelPrice, setFuelPrice] = useState(data.fuelPrice ? String(data.fuelPrice).replace(".", ",") : "");
  const [forAll, setForAll] = useState(!car);
  const [equalShare, setEqualShare] = useState(false);
  const [ids, setIds] = useState<string[]>([data.me]);
  const [picking, setPicking] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const cur = data.currencies.find((c) => c.id === currencyId)?.code ?? data.baseCurrency;
  const names = data.attendees.filter((a) => ids.includes(a.id)).map((a) => (a.id === data.me ? "já" : a.name));
  // orientační náhrada (přesně ji spočte server): km × sazba + km × spotřeba / 100 × cena paliva
  // rozpis podílu: kolik z částky připadá na jednoho (jen rovným dílem — vážené podíly počítá server)
  const heads = forAll ? data.attendees.length : ids.length;
  const total = car ? null : num(amount) > 0 ? num(amount) : null;
  const perHead = total !== null && heads > 0 && (equalShare || !data.weights) ? total / heads : null;
  const ride = car && num(km) > 0 ? num(km) * (data.carRate ?? 0) + (num(consumption) > 0 && num(fuelPrice) > 0 ? (num(km) * num(consumption) * num(fuelPrice)) / 100 : 0) : null;
  // dny k výběru: dny akce + dnešek (nákup před akcí)
  const days = [...new Set([...data.days, todayIso()])].sort();

  function addFiles(list: FileList | null) {
    if (!list) return;
    if (files.length + list.length > MAX_FILES) setError(`Najednou nejvýš ${MAX_FILES} souborů.`);
    setFiles([...files, ...Array.from(list)].slice(0, MAX_FILES));
    if (fileInput.current) fileInput.current.value = "";
  }

  async function submit() {
    setError("");
    if (!description.trim()) return setError(car ? "Doplňte trasu." : "Doplňte, za co jste platili.");
    if (car && !(num(km) > 0)) return setError("Zadejte ujeté kilometry.");
    if (!car && !(num(amount) > 0)) return setError("Zadejte částku.");
    if (!forAll && !ids.length) return setError("Vyberte, za koho jste platili.");
    if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) return setError("Soubory jsou dohromady moc velké, pošlete je po částech.");
    const fd = new FormData();
    fd.set("kind", kind);
    fd.set("date", date);
    fd.set("description", description);
    fd.set("forAll", forAll ? "1" : "0");
    if (shop) fd.set("shopId", shop.id);
    if (equalShare) fd.set("equalShare", "1");
    if (!forAll) for (const id of ids) fd.append("attendeeIds", id);
    if (car) {
      fd.set("km", km);
      fd.set("consumption", consumption);
      fd.set("fuelPrice", fuelPrice);
    } else {
      fd.set("amount", amount);
      fd.set("currencyId", currencyId);
      for (const f of files) fd.append("files", f, f.name);
    }
    setBusy(true);
    try {
      const r = await fetch(action, { method: "POST", body: fd });
      const j = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!r.ok || !j.ok) return setError(j.error || "Nepodařilo se uložit. Zkuste to prosím znovu.");
      onClose(true);
    } catch {
      setError("Nepodařilo se odeslat. Zkontrolujte připojení a zkuste to znovu.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && !busy && onClose(false)}>
      <DialogSurface className={s.surface}>
        <DialogBody>
          <DialogTitle>{car ? "Jízda autem" : "Výdaj za akci"}</DialogTitle>
          <DialogContent className={s.form}>
            <Field label={car ? "Trasa" : "Za co"} required>
              <Input value={description} maxLength={255} placeholder={car ? "např. Praha – Bechyně" : "např. Nákup jídla Kaufland"} onChange={(_, d) => setDescription(d.value)} />
            </Field>
            <Field label="Den">
              <Select value={date} onChange={(_, d) => setDate(d.value)}>
                {days.map((d) => (
                  <option key={d} value={d}>
                    {dayLabel(d)}
                  </option>
                ))}
              </Select>
            </Field>
            {car ? (
              <>
                <div>
                  <div className={s.two}>
                    <Field label="Ujeto km" required>
                      <Input value={km} inputMode="decimal" onChange={(_, d) => setKm(d.value)} />
                    </Field>
                    <Field label="Spotřeba l/100 km">
                      <Input value={consumption} inputMode="decimal" onChange={(_, d) => setConsumption(d.value)} />
                    </Field>
                  </div>
                  <Text className={s.muted}>Spotřeba kombinovaná z technického průkazu.</Text>
                </div>
                <div className={s.money}>
                  {/* nápověda až pod řádkem, jinak ji pole s měnou vyrovná níž než pole s cenou */}
                  <Field label={`Cena paliva (${cur}/l)`}>
                    <Input value={fuelPrice} inputMode="decimal" onChange={(_, d) => setFuelPrice(d.value)} />
                  </Field>
                  {/* tankování v zahraničí: cena v cizí měně se přepočte kurzem ČNB */}
                  <Field label="Měna">
                    <Select value={currencyId} onChange={(_, d) => setCurrencyId(d.value)}>
                      {data.currencies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Text className={s.muted}>Předvyplněná cena z akce; můžete zadat skutečnou z účtenky.</Text>
                {cur !== data.baseCurrency && <Text className={s.muted}>Cena paliva se přepočte na {data.baseCurrency} kurzem ČNB.</Text>}
                <Text className={s.muted}>
                  {data.friends ? "Palivo + opotřebení auta" : "Sazba"} {money(data.carRate ?? 0)} {data.baseCurrency}/km
                  {ride !== null ? ` · náhrada asi ${money(ride)} ${data.baseCurrency}` : ""}
                </Text>
              </>
            ) : (
              <>
                <div className={s.money}>
                  <Field label="Částka" required>
                    <Input value={amount} inputMode="decimal" onChange={(_, d) => setAmount(d.value)} contentAfter={<Text className={s.muted}>{cur}</Text>} />
                  </Field>
                  <Field label="Měna">
                    <Select value={currencyId} onChange={(_, d) => setCurrencyId(d.value)}>
                      {data.currencies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {cur !== data.baseCurrency && <Text className={s.muted}>Přepočte se na {data.baseCurrency} kurzem ČNB.</Text>}
              </>
            )}
            <Field label="Za koho">
              <div className={s.who}>
                <div className={s.whoLine}>
                  <Text className={s.whoNames}>{forAll ? `Za všechny (${data.attendees.length})` : `${names.length}: ${names.join(", ")}`}</Text>
                  {perHead !== null && (
                    <Text className={s.whoShare}>
                      {money(perHead)} {cur}/os.
                    </Text>
                  )}
                </div>
                {perHead === null && total !== null && heads > 1 && <Text className={s.muted}>Podíl spočítá vyúčtování podle vah účastníků.</Text>}
                <div className={s.row}>
                  <Button size="small" onClick={() => setPicking(true)}>
                    Vybrat…
                  </Button>
                  {!forAll && (
                    <Button size="small" appearance="subtle" onClick={() => setForAll(true)}>
                      Za všechny
                    </Button>
                  )}
                </div>
              </div>
            </Field>
            {data.weights && !car && (
              <Checkbox checked={equalShare} onChange={(_, d) => setEqualShare(!!d.checked)} label="Všichni stejně (jízdenky, vstupné), bez slevy pro studenty a děti" />
            )}
            {!car && (
              <Field label="Účtenky a doklady" hint="Fotky nebo PDF, můžete jich vybrat víc najednou.">
                <div className={s.files}>
                  {files.map((f, i) => (
                    <div key={`${f.name}-${i}`} className={s.file}>
                      <Attach16Regular />
                      <Text
                        size={200}
                        style={{
                          flexGrow: 1,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {f.name}
                      </Text>
                      <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Odebrat" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} />
                    </div>
                  ))}
                  <input ref={fileInput} type="file" multiple accept="image/*,application/pdf" hidden onChange={(e) => addFiles(e.target.files)} />
                  <div>
                    <Button size="small" icon={<Attach16Regular />} disabled={files.length >= MAX_FILES} onClick={() => fileInput.current?.click()}>
                      Přidat soubory
                    </Button>
                  </div>
                </div>
              </Field>
            )}
            {error && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{error}</Text>}
            {picking && (
              <PeopleDialog
                data={data}
                initial={forAll ? data.attendees.map((a) => a.id) : ids}
                onClose={(picked) => {
                  setPicking(false);
                  if (!picked) return;
                  const all = picked.length === data.attendees.length;
                  setForAll(all);
                  setIds(all ? [data.me] : picked);
                }}
              />
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" disabled={busy} onClick={() => onClose(false)}>
              Zrušit
            </Button>
            <Button appearance="primary" disabled={busy} icon={busy ? <Spinner size="tiny" /> : undefined} onClick={() => void submit()}>
              Uložit
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** Za koho: zaškrtávací seznam účastníků (Vše / Nic). Všichni zaškrtnutí = za všechny. */
function PeopleDialog({ data, initial, onClose }: { data: RsvpExpenses; initial: string[]; onClose: (ids: string[] | null) => void }) {
  const s = useStyles();
  const [ids, setIds] = useState<string[]>(initial);
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose(null)}>
      <DialogSurface className={s.surface}>
        <DialogBody>
          <DialogTitle>Za koho jste platili</DialogTitle>
          <DialogContent className={s.form}>
            <div className={s.row}>
              <Button size="small" onClick={() => setIds(data.attendees.map((a) => a.id))}>
                Vše
              </Button>
              <Button size="small" onClick={() => setIds([])}>
                Nic
              </Button>
              <Text className={s.muted}>
                vybráno {ids.length} z {data.attendees.length}
              </Text>
            </div>
            <div className={s.people}>
              {data.attendees.map((a) => (
                <Checkbox
                  key={a.id}
                  label={a.id === data.me ? `${a.name} (já)` : a.name}
                  checked={ids.includes(a.id)}
                  onChange={(_, d) => setIds((x) => (d.checked ? [...x, a.id] : x.filter((y) => y !== a.id)))}
                />
              ))}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={() => onClose(null)}>
              Zrušit
            </Button>
            <Button appearance="primary" disabled={!ids.length} onClick={() => onClose(ids)}>
              Hotovo
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
