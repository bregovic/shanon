"use client";

/**
 * Nákupní seznam akce na stránce pozvánky: žádanky podle obchodů (co, kolik, kdo, jen pro sebe), Koupím to,
 * odškrtávání, +1 ke společné položce, nahrání účtenky k obchodu (dialog výdaje) a zápis nové žádanky.
 * Zápis přes `/api/rsvp/…/shopping` (`rsvpShopping`).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Checkbox, Field, Input, Select, Text, makeStyles, tokens } from "@fluentui/react-components";
import { Cart24Regular, Delete16Regular, Receipt16Regular } from "@fluentui/react-icons";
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

export function ShoppingBox({ data, action, onReceipt }: { data: RsvpShopping; action: string; onReceipt: (shop: { id: string; name: string }) => void }) {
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
    const ok = await send({ op: "add", description: what, qty, unit, ...(shop === OTHER ? { shopName } : shop && shop !== ANY ? { shopId: shop } : {}), personal });
    if (ok) {
      setWhat("");
      setQty("1");
      setUnit("");
      setPersonal(false);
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
                  <Button size="small" appearance="subtle" disabled={busy} onClick={() => void send({ op: "buyer", shopId: g.id })}>
                    Nekoupím
                  </Button>
                </>
              )}
            </div>
            {list.map((r) => {
              const canTick = data.open && (g.mine || r.mine) && r.status !== "missing";
              return (
                <div key={r.id} className={s.item}>
                  <Checkbox checked={r.status === "bought"} disabled={!canTick || busy} onChange={(_, d) => void send({ op: "bought", id: r.id, on: !!d.checked })} />
                  <div className={s.grow}>
                    <Text style={r.status === "bought" ? { textDecoration: "line-through" } : undefined}>
                      {r.description}
                      {r.qty !== "1" || r.unit ? ` · ${r.qty.replace(".", ",")}${r.unit ? ` ${r.unit}` : ""}` : ""}
                    </Text>
                    <div className={s.muted}>
                      {r.who}
                      {r.personal ? " · jen pro sebe" : ""}
                      {r.status === "missing" ? " · na účtence není" : ""}
                    </div>
                  </div>
                  {data.open && !r.personal && r.status === "requested" && (
                    <Button size="small" appearance="subtle" disabled={busy} title="Chci taky" onClick={() => void send({ op: "plus", id: r.id })}>
                      +1
                    </Button>
                  )}
                  {data.open && r.mine && r.status !== "bought" && <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label="Smazat" disabled={busy} onClick={() => void send({ op: "remove", id: r.id })} />}
                </div>
              );
            })}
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
          <Checkbox checked={personal} label="Jen pro mě (zaplatím si to sám/sama)" onChange={(_, d) => setPersonal(!!d.checked)} />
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
