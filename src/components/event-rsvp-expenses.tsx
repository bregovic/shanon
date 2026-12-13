"use client";

/**
 * Výdaje za akci na stránce pozvánky: co účastník zaplatil za ostatní — výdaj (popis, částka, měna, přílohy) nebo jízda
 * autem (trasa, km, spotřeba, cena paliva; náhradu spočte server ze sazby akce). Za koho = zaškrtávací dialog.
 * Bez přihlášení — klíč účastníka je v adrese; stránku si jde přidat na plochu telefonu (manifest pozvánky).
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  makeStyles,
  Select,
  Spinner,
  Text,
  tokens,
} from "@fluentui/react-components";
import {
  Attach16Regular,
  Delete16Regular,
  Dismiss16Regular,
  PeopleMoney24Regular,
  PhoneAdd24Regular,
  Receipt24Regular,
  VehicleCar24Regular,
} from "@fluentui/react-icons";
import type { RsvpExpenses } from "@/server/event-rsvp";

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
  two: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" },
  money: { display: "grid", gridTemplateColumns: "1fr 110px", gap: "10px" },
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

export function RsvpExpensesBox({
  action,
  data,
}: {
  action: string;
  data: RsvpExpenses;
}) {
  const s = useStyles();
  const router = useRouter();
  const [kind, setKind] = useState<Kind | null>(null);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const [install, setInstall] = useState<InstallPrompt | null>(null);

  // Android / Chrome: tlačítko Přidat na plochu (iPhone: Sdílet → Přidat na plochu)
  useEffect(() => {
    const on = (e: Event) => (
      e.preventDefault(),
      setInstall(e as InstallPrompt)
    );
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
      {!data.mine.length && (
        <Text>
          Zaplatili jste něco za ostatní (nákup, jízdenky, palivo)? Zapište to
          sem i s fotkou účtenky, rozpočítá se mezi účastníky.
        </Text>
      )}
      <div className={s.row}>
        <Button
          appearance="primary"
          icon={<Receipt24Regular />}
          onClick={() => (setDone(""), setKind("expense"))}
        >
          Zapsat výdaj
        </Button>
        {data.carRate && (
          <Button
            icon={<VehicleCar24Regular />}
            onClick={() => (setDone(""), setKind("car"))}
          >
            Zapsat jízdu autem
          </Button>
        )}
      </div>
      {done && (
        <Text style={{ color: tokens.colorPaletteGreenForeground1 }}>
          {done}
        </Text>
      )}
      {error && (
        <Text style={{ color: tokens.colorPaletteRedForeground1 }}>
          {error}
        </Text>
      )}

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
                <Text weight="semibold">
                  {x.ride ? `${x.description} · ${x.ride}` : x.description}
                </Text>
                <Text className={s.muted}>
                  {dayLabel(x.date)} ·{" "}
                  {x.forAll ? "za všechny" : `za ${x.people.join(", ")}`}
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
                {x.removable && (
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<Delete16Regular />}
                    aria-label="Smazat"
                    onClick={() => void remove(x.id)}
                  />
                )}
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
          <Button
            size="small"
            icon={<PhoneAdd24Regular />}
            onClick={() => void install.prompt().then(() => setInstall(null))}
          >
            Přidat na plochu
          </Button>
        )}
        <Text className={s.muted} style={{ flex: "1 1 240px" }}>
          K této stránce se vrátíte odkazem z pozvánky. Pohodlnější je přidat si
          ji na plochu telefonu
          {install
            ? ""
            : " (iPhone: Sdílet → Přidat na plochu, Android: menu ⋮ → Přidat na plochu)"}
          .
        </Text>
      </div>

      {kind && (
        <ExpenseDialog
          kind={kind}
          action={action}
          data={data}
          onClose={(ok) => {
            setKind(null);
            if (ok) {
              setDone(
                kind === "car"
                  ? "Jízda je zapsaná. Děkujeme!"
                  : "Výdaj je zapsaný. Děkujeme!",
              );
              router.refresh();
            }
          }}
        />
      )}
    </div>
  );
}

function ExpenseDialog({
  kind,
  action,
  data,
  onClose,
}: {
  kind: Kind;
  action: string;
  data: RsvpExpenses;
  onClose: (ok: boolean) => void;
}) {
  const s = useStyles();
  const car = kind === "car";
  const inEvent = data.days.includes(todayIso());
  const [date, setDate] = useState(
    inEvent
      ? todayIso()
      : todayIso() < data.days[0]
        ? data.days[0]
        : (data.days.at(-1) ?? todayIso()),
  );
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [currencyId, setCurrencyId] = useState(data.currencies[0]?.id ?? "");
  const [km, setKm] = useState("");
  const [consumption, setConsumption] = useState("");
  const [fuelPrice, setFuelPrice] = useState(
    data.fuelPrice ? String(data.fuelPrice).replace(".", ",") : "",
  );
  const [forAll, setForAll] = useState(!car);
  const [ids, setIds] = useState<string[]>([data.me]);
  const [picking, setPicking] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const cur =
    data.currencies.find((c) => c.id === currencyId)?.code ?? data.baseCurrency;
  const names = data.attendees
    .filter((a) => ids.includes(a.id))
    .map((a) => (a.id === data.me ? "já" : a.name));
  // orientační náhrada (přesně ji spočte server): km × sazba + km × spotřeba / 100 × cena paliva
  const ride =
    car && num(km) > 0
      ? num(km) * (data.carRate ?? 0) +
        (num(consumption) > 0 && num(fuelPrice) > 0
          ? (num(km) * num(consumption) * num(fuelPrice)) / 100
          : 0)
      : null;
  // dny k výběru: dny akce + dnešek (nákup před akcí)
  const days = [...new Set([...data.days, todayIso()])].sort();

  function addFiles(list: FileList | null) {
    if (!list) return;
    if (files.length + list.length > MAX_FILES)
      setError(`Najednou nejvýš ${MAX_FILES} souborů.`);
    setFiles([...files, ...Array.from(list)].slice(0, MAX_FILES));
    if (fileInput.current) fileInput.current.value = "";
  }

  async function submit() {
    setError("");
    if (!description.trim())
      return setError(car ? "Doplňte trasu." : "Doplňte, za co jste platili.");
    if (car && !(num(km) > 0)) return setError("Zadejte ujeté kilometry.");
    if (!car && !(num(amount) > 0)) return setError("Zadejte částku.");
    if (!forAll && !ids.length)
      return setError("Vyberte, za koho jste platili.");
    if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL)
      return setError(
        "Soubory jsou dohromady moc velké, pošlete je po částech.",
      );
    const fd = new FormData();
    fd.set("kind", kind);
    fd.set("date", date);
    fd.set("description", description);
    fd.set("forAll", forAll ? "1" : "0");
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
      if (!r.ok || !j.ok)
        return setError(
          j.error || "Nepodařilo se uložit. Zkuste to prosím znovu.",
        );
      onClose(true);
    } catch {
      setError(
        "Nepodařilo se odeslat. Zkontrolujte připojení a zkuste to znovu.",
      );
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
              <Input
                value={description}
                maxLength={255}
                placeholder={
                  car ? "např. Praha – Bechyně" : "např. Nákup jídla Kaufland"
                }
                onChange={(_, d) => setDescription(d.value)}
              />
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
                <div className={s.two}>
                  <Field label="Ujeto km" required>
                    <Input
                      value={km}
                      inputMode="decimal"
                      onChange={(_, d) => setKm(d.value)}
                    />
                  </Field>
                  <Field
                    label="Spotřeba (l/100 km)"
                    hint="Kombinovaná z technického průkazu"
                  >
                    <Input
                      value={consumption}
                      inputMode="decimal"
                      onChange={(_, d) => setConsumption(d.value)}
                    />
                  </Field>
                </div>
                <Field
                  label="Cena paliva (Kč/l)"
                  hint="Předvyplněná cena z akce; můžete zadat skutečnou z účtenky."
                >
                  <Input
                    value={fuelPrice}
                    inputMode="decimal"
                    onChange={(_, d) => setFuelPrice(d.value)}
                  />
                </Field>
                <Text className={s.muted}>
                  Sazba {money(data.carRate ?? 0)} Kč/km
                  {ride !== null ? ` · náhrada asi ${money(ride)} Kč` : ""}
                </Text>
              </>
            ) : (
              <>
                <div className={s.money}>
                  <Field label="Částka" required>
                    <Input
                      value={amount}
                      inputMode="decimal"
                      onChange={(_, d) => setAmount(d.value)}
                      contentAfter={<Text className={s.muted}>{cur}</Text>}
                    />
                  </Field>
                  <Field label="Měna">
                    <Select
                      value={currencyId}
                      onChange={(_, d) => setCurrencyId(d.value)}
                    >
                      {data.currencies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {cur !== data.baseCurrency && (
                  <Text className={s.muted}>
                    Přepočte se na {data.baseCurrency} kurzem ČNB.
                  </Text>
                )}
              </>
            )}
            <Field label="Za koho">
              <div className={s.row}>
                <Text style={{ flex: "1 1 200px" }}>
                  {forAll
                    ? `Za všechny (${data.attendees.length})`
                    : `${names.length}: ${names.join(", ")}`}
                </Text>
                <Button size="small" onClick={() => setPicking(true)}>
                  Vybrat…
                </Button>
                {!forAll && (
                  <Button
                    size="small"
                    appearance="subtle"
                    onClick={() => setForAll(true)}
                  >
                    Za všechny
                  </Button>
                )}
              </div>
            </Field>
            {!car && (
              <Field
                label="Účtenky a doklady"
                hint="Fotky nebo PDF, můžete jich vybrat víc najednou."
              >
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
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<Dismiss16Regular />}
                        aria-label="Odebrat"
                        onClick={() =>
                          setFiles((x) => x.filter((_, j) => j !== i))
                        }
                      />
                    </div>
                  ))}
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    accept="image/*,application/pdf"
                    hidden
                    onChange={(e) => addFiles(e.target.files)}
                  />
                  <div>
                    <Button
                      size="small"
                      icon={<Attach16Regular />}
                      disabled={files.length >= MAX_FILES}
                      onClick={() => fileInput.current?.click()}
                    >
                      Přidat soubory
                    </Button>
                  </div>
                </div>
              </Field>
            )}
            {error && (
              <Text style={{ color: tokens.colorPaletteRedForeground1 }}>
                {error}
              </Text>
            )}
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
            <Button
              appearance="secondary"
              disabled={busy}
              onClick={() => onClose(false)}
            >
              Zrušit
            </Button>
            <Button
              appearance="primary"
              disabled={busy}
              icon={busy ? <Spinner size="tiny" /> : undefined}
              onClick={() => void submit()}
            >
              Uložit
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** Za koho: zaškrtávací seznam účastníků (Vše / Nic). Všichni zaškrtnutí = za všechny. */
function PeopleDialog({
  data,
  initial,
  onClose,
}: {
  data: RsvpExpenses;
  initial: string[];
  onClose: (ids: string[] | null) => void;
}) {
  const s = useStyles();
  const [ids, setIds] = useState<string[]>(initial);
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose(null)}>
      <DialogSurface className={s.surface}>
        <DialogBody>
          <DialogTitle>Za koho jste platili</DialogTitle>
          <DialogContent className={s.form}>
            <div className={s.row}>
              <Button
                size="small"
                onClick={() => setIds(data.attendees.map((a) => a.id))}
              >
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
                  onChange={(_, d) =>
                    setIds((x) =>
                      d.checked ? [...x, a.id] : x.filter((y) => y !== a.id),
                    )
                  }
                />
              ))}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={() => onClose(null)}>
              Zrušit
            </Button>
            <Button
              appearance="primary"
              disabled={!ids.length}
              onClick={() => onClose(ids)}
            >
              Hotovo
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
