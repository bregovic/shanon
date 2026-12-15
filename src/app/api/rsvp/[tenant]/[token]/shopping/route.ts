/**
 * Nákupní seznam akce ze stránky pozvánky (veřejné, klíč účastníka v adrese) — `rsvpShopping`
 * v `src/server/event-rsvp.ts`. POST JSON `{ op, … }`: add, plus, remove, buyer, bought, for, prices.
 */
import { rsvpShopping } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Požadavek se nepodařilo přečíst." }, { status: 400 });
  }
  const str = (v: unknown, n: number) => (v == null ? undefined : String(v).slice(0, n));
  const error = await rsvpShopping(tenant, token, {
    op: String(b.op ?? ""),
    id: str(b.id, 40),
    description: str(b.description, 255),
    qty: str(b.qty, 20),
    unit: str(b.unit, 10),
    shopId: str(b.shopId, 40),
    shopName: str(b.shopName, 100),
    personal: b.personal === true,
    on: b.on === true,
    forIds: Array.isArray(b.forIds) ? b.forIds.slice(0, 200).map((x) => String(x).slice(0, 40)) : undefined,
    prices: Array.isArray(b.prices)
      ? b.prices.slice(0, 500).map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return { id: String(o.id ?? "").slice(0, 40), price: String(o.price ?? "").slice(0, 20) };
        })
      : undefined,
  });
  return Response.json({ ok: !error, error }, { status: error ? 400 : 200 });
}
