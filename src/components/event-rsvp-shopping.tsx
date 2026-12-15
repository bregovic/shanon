"use client";

/**
 * Nákupní seznam akce na stránce pozvánky: žádanky podle obchodů (co, kolik, kdo, za koho), Koupím to,
 * odškrtávání, +1 ke společné položce, nahrání účtenky k obchodu (dialog výdaje) nebo zápis cen bez účtenky
 * a zápis nové žádanky. Za koho se kupuje, jde u položky opravit (žadatel nebo kdo nakupuje).
 * Zápis přes `/api/rsvp/…/shopping` (`rsvpShopping`).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Checkbox, Field, Input, Select, Text, makeStyles, tokens } from "@fluentui/react-components";
import { Cart24Regular, Delete16Regular, PeopleTeam16Regular, Receipt16Regular } from "@fluentui/react-icons";
import type { RsvpShopping } from "@/server/event-rsvp";

const useStyles = makeStyles({
  card: { display: "flex", flexDirection: "column", gap: "4px", padding: "8px 10px", borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground1 },
  head: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" },
  item: { display: "flex", alignItems: "center", gap: "6px", minHeight: "32px" },
  grow: { flex: "1 1 auto", minWidth: 0 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  form: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) 72px 72px", gap: "8px", alignItems: "end", "& .fui-Input, & .fui-Select": { minWidth: 0, width: "100%" } },
});

const ANY = "";
const OTHER = "__new";

/** Za koho se kupuje: za všechny / jen pro sebe / jmenovitě vybraní. */
function WhoPick({ attendees, personal, ids, disabled, onChange }: { attendees: { id: string; name: string }[]; personal: boolean; ids: string[]; disabled?: boolean; onChange: (v: { personal: boolean; ids: string[] }) => void }) {
  const mode = personal ? "me" : ids.length ? "some" : "all";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <Field label="Za koho">
        <Select value={mode} disabled={disabled} onChange={(_, d) => onChange({ personal: d.value === "me", ids: d.value === "some" ? (ids.length ? ids : attendees.slice(0, 1).map((a) => a.id)) : [] })}>
          <option value="all">Za všechny</option>
          <option value="me">Jen pro sebe (zaplatím si to sám/sama)</option>
          <option value="some">Jmenovitě…</option>
        </Select>
      </Field>
      {mode === "some" && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px" }}>
          {attendees.map((a) => (
            <Checkbox
              key={a.id}
              checked={ids.includes(a.id)}
              label={a.name}
              disabled={disabled}
              onChange={(_, d) => onChange({ personal: false, ids: d.checked ? [...ids, a.id] : ids.filter((x) => x !== a.id) })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function ShoppingBox({ data, action, attendees, onReceipt }: { data: RsvpShopping; action: string; attendees: { id: string; name: string }[]; onReceipt: (shop: { id: string; name: string }) => void }) {
  const s = useStyles();
  const router = useRouter();
  const url = action.replace(/\/expense$/, "/shopping");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [what, setWhat] = useState("");
  const [qty, setQty] = useState("1");
  const [unit, setUnit] = useState("");
  // výchozí „Kdekoli“: obchod není povinný (dopsat ho jde, až se ví, kde se nakoupí)
  const [shop, setShop] = useState(ANY);
  const [shopName, setShopName] = useState("");
  const [personal, setPersonal] = useState(false);
  const [forIds, setForIds] = useState<string[]>([]);
  // oprava Za koho u položky a zápis cen bez účtenky
  const [editFor, setEditFor] = useState<{ id: string; personal: boolean; ids: string[] } | null>(null);
  const [priceShop, setPriceShop] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const names = new Map(attendees.map((a) => [a.id, a.name]));

  async function send(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setError("");
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    setBusy(false);
    if (j?.ok) {
      router.refresh();
      return true;
    }
    setError(j?.error ?? "Nepodařilo se uložit.");
    return false;
  }

  async function add() {
    if (!what.trim()) return setError("Napište, co koupit.");
    if (shop === OTHER && !shopName.trim()) return setError("Napište, v jakém obchodě.");
    const ok = await send({ op: "add", description: what, qty, unit, ...(shop === OTHER ? { shopName } : shop && shop !== ANY ? { shopId: shop } : {}), personal, forIds });
    if (ok) {
      setWhat("");
      setQty("1");
      setUnit("");
      setPersonal(false);
      setForIds([]);
      setShopName("");
    }
  }

  const groups = [...data.shops.map((x) => ({ ...x, key: x.id })), ...(data.requests.some((r) => !r.shopId) ? [{ key: ANY, id: "", name: "Kdekoli", buyer: null, mine: false, bought: false, receipt: false }] : [])];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 12, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <Cart24Regular />
        <Text weight="semibold">Nákupní seznam</Text>
      </div>
      {!data.requests.length && <Text className={s.muted}>Zapište, co je potřeba koupit. Kdo jde nakupovat, se přihlásí u obchodu a nahraje k němu účtenku.</Text>}
      {groups.map((g) => {
        const list = data.requests.filter((r) => (r.shopId ?? ANY) === g.key);
        if (!list.length && !g.id) return null;
        return (
          <div key={g.key} className={s.card}>
            <div className={s.head}>
              <Text weight="semibold" className={s.grow}>
                {g.name}
              </Text>
              {g.bought && <Badge color="success">Nakoupeno</Badge>}
              {g.id && g.buyer && !g.mine && <Text className={s.muted}>Nakupuje {g.buyer}</Text>}
              {g.id && data.open && !g.buyer && (
                <Button size="small" disabled={busy} onClick={() => void send({ op: "buyer", shopId: g.id })}>
                  Koupím to
                </Button>
              )}
              {g.id && data.open && g.mine && !g.receipt && (
                <>
                  <Button size="small" appearance="primary" icon={<Receipt16Regular />} disabled={busy} onClick={() => onReceipt({ id: g.id, name: g.name })}>
                    Nahrát účtenku
                  </Button>
                  {/* bez účtenky: ceny po položkách (vznikne výdaj nakupujícího s položkami) */}
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() => (setPriceShop(priceShop === g.id ? null : g.id), setPrices({}))}
                  >
                    {priceShop === g.id ? "Zpět" : "Zapsat ceny"}
                  </Button>
                  <Button size="small" appearance="subtle" disabled={busy} onClick={() => void send({ op: "buyer", shopId: g.id })}>
                    Nekoupím
                  </Button>
                </>
              )}
            </div>
            {list.map((r) => {
              const canTick = data.open && (g.mine || r.mine) && r.status !== "missing";
              return (
                <div key={r.id}>
                <div className={s.item}>
                  <Checkbox checked={r.status === "bought"} disabled={!canTick || busy} onChange={(_, d) => void send({ op: "bought", id: r.id, on: !!d.checked })} />
                  <div className={s.grow}>
                    <Text style={r.status === "bought" ? { textDecoration: "line-through" } : undefined}>
                      {r.description}
                      {r.qty !== "1" || r.unit ? ` · ${r.qty.replace(".", ",")}${r.unit ? ` ${r.unit}` : ""}` : ""}
                    </Text>
                    <div className={s.muted}>
                      {r.who}
                      {r.personal ? " · jen pro sebe" : r.forIds.length ? ` · za ${r.forIds.map((i) => names.get(i) ?? "").filter(Boolean).join(", ")}` : ""}
                      {r.status === "missing" ? " · na účtence není" : ""}
                      {r.price ? ` · ${r.price.replace(".", ",")}` : ""}
                    </div>
                  </div>
                  {data.open && !r.personal && r.status === "requested" && (
                    <Button size="small" appearance="subtle" disabled={busy} title="Chci taky" onClick={() => void send({ op: "plus", id: r.id })}>
                      +1
                    </Button>
                  )}
                  {priceShop === g.id && r.status !== "missing" && !r.price && (
                    <Input
                      style={{ width: 90 }}
                      size="small"
                      inputMode="decimal"
                      placeholder="cena"
                      value={prices[r.id] ?? ""}
                      disabled={busy}
                      onChange={(_, d) => setPrices((x) => ({ ...x, [r.id]: d.value }))}
                    />
                  )}
                  {data.open && !r.price && (g.mine || r.mine) && (
                    <Button size="small" appearance="subtle" icon={<PeopleTeam16Regular />} aria-label="Za koho" title="Za koho se to kupuje" disabled={busy} onClick={() => setEditFor(editFor?.id === r.id ? null : { id: r.id, personal: r.personal, ids: r.forIds })} />
                  )}
                  {data.open && r.mine && r.status !== "bought" && <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label="Smazat" disabled={busy} onClick={() => void send({ op: "remove", id: r.id })} />}
                </div>
                {editFor?.id === r.id && (
                  <div style={{ padding: "4px 0 8px 28px", display: "flex", flexDirection: "column", gap: 6 }}>
                    <WhoPick attendees={attendees} personal={editFor.personal} ids={editFor.ids} disabled={busy} onChange={(v) => setEditFor({ id: r.id, ...v })} />
                    <div>
                      <Button
                        size="small"
                        appearance="primary"
                        disabled={busy}
                        onClick={() => void send({ op: "for", id: r.id, personal: editFor.personal, forIds: editFor.ids }).then((ok) => ok && setEditFor(null))}
                      >
                        Uložit
                      </Button>
                    </div>
                  </div>
                )}
                </div>
              );
            })}
            {priceShop === g.id && (
              <div style={{ paddingTop: 6 }}>
                <Button
                  size="small"
                  appearance="primary"
                  disabled={busy || !Object.values(prices).some((x) => x.trim())}
                  onClick={() =>
                    void send({ op: "prices", shopId: g.id, prices: Object.entries(prices).filter(([, v]) => v.trim()).map(([id, price]) => ({ id, price })) }).then((ok) => ok && (setPriceShop(null), setPrices({})))
                  }
                >
                  Uložit ceny
                </Button>
                <Text className={s.muted} style={{ display: "block", paddingTop: 4 }}>
                  Z cen vznikne váš výdaj za nákup — za koho se co kupovalo, si nese každá položka.
                </Text>
              </div>
            )}
          </div>
        );
      })}
      {data.open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className={s.form}>
            <Field label="Co koupit">
              <Input value={what} maxLength={255} placeholder="např. rohlíky" onChange={(_, d) => setWhat(d.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
            </Field>
            <Field label="Kolik">
              <Input value={qty} inputMode="decimal" onChange={(_, d) => setQty(d.value)} />
            </Field>
            <Field label="Jednotka">
              <Input value={unit} maxLength={10} placeholder="ks" onChange={(_, d) => setUnit(d.value)} />
            </Field>
          </div>
          <Field label="Kde">
            <Select value={shop} onChange={(_, d) => setShop(d.value)}>
              {data.shops.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
              <option value={ANY}>Kdekoli / zatím nevím</option>
              <option value={OTHER}>Jiný obchod…</option>
            </Select>
          </Field>
          {shop === OTHER && (
            <Field label="Obchod">
              <Input value={shopName} maxLength={100} placeholder="např. Tesco, řeznictví" onChange={(_, d) => setShopName(d.value)} />
            </Field>
          )}
          <WhoPick attendees={attendees} personal={personal} ids={forIds} disabled={busy} onChange={(v) => (setPersonal(v.personal), setForIds(v.ids))} />
          <div>
            <Button disabled={busy} onClick={() => void add()}>
              Přidat do seznamu
            </Button>
          </div>
        </div>
      )}
      {error && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{error}</Text>}
    </div>
  );
}
