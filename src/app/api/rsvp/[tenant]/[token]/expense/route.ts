/**
 * Výdaj akce ze stránky pozvánky (veřejné, bez přihlášení; klíč účastníka v adrese) — `rsvpExpense` / `rsvpExpenseDelete`
 * v `src/server/event-rsvp.ts`. POST multipart: popis, částka, měna, za všechny / účastníci, soubory; DELETE ?id=.
 */
import { rsvpExpense, rsvpExpenseDelete } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";

/** celkem jako jinde v aplikaci (proxyClientMaxBodySize) */
const MAX_BODY = 30 * 1024 * 1024;

export async function POST(req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return Response.json({ ok: false, error: "Soubory jsou příliš velké." }, { status: 413 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ ok: false, error: "Výdaj se nepodařilo odeslat." }, { status: 400 });
  }
  const files: { name: string; type: string; data: Buffer }[] = [];
  for (const v of form.getAll("files"))
    if (v instanceof File && v.size)
      files.push({
        name: v.name,
        type: v.type,
        data: Buffer.from(await v.arrayBuffer()),
      });
  const error = await rsvpExpense(
    tenant,
    token,
    {
      kind: String(form.get("kind") ?? "expense"),
      date: (form.get("date") as string) || null,
      km: String(form.get("km") ?? ""),
      consumption: String(form.get("consumption") ?? ""),
      fuelPrice: String(form.get("fuelPrice") ?? ""),
      description: String(form.get("description") ?? ""),
      amount: String(form.get("amount") ?? ""),
      currencyId: (form.get("currencyId") as string) || null,
      forAll: form.get("forAll") === "1",
      equalShare: form.get("equalShare") === "1",
      attendeeIds: form.getAll("attendeeIds").map(String),
      shopId: (form.get("shopId") as string) || null,
    },
    files,
  );
  return Response.json({ ok: !error, error }, { status: error ? 400 : 200 });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  const ok = await rsvpExpenseDelete(tenant, token, new URL(req.url).searchParams.get("id") ?? "");
  return Response.json({ ok }, { status: ok ? 200 : 400 });
}
