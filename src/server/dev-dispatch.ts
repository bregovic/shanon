/**
 * Předání operativních požadavků vývojovému agentovi (dávka `qa.devDispatch`, mimo transakci – volá síť).
 * Superuživatel v aplikaci zvolí u požadavků Naprogramovat / Otestovat / Nasadit (i hromadně); dávka je do minuty
 * pošle jedním spuštěním naplánované úlohy Claude Code (API trigger: `SHANON_DEV_FIRE_URL` + `SHANON_DEV_FIRE_TOKEN`,
 * jen pro organizaci `SHANON_DEV_TENANT_ID`). Agent po dokončení `devRequest` vymaže a doplní stav, commity, release.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "./db";
import { inTenant, type Ctx } from "./data";

const KINDS = ["process", "analyze", "program", "test", "deploy"] as const;

export function devAgentConfigured(tenantId: string): boolean {
  return !!process.env.SHANON_DEV_FIRE_URL && !!process.env.SHANON_DEV_FIRE_TOKEN && process.env.SHANON_DEV_TENANT_ID === tenantId;
}

export async function dispatchDevRequests(ctx: Ctx, client: PrismaClient = prisma): Promise<string> {
  if (!devAgentConfigured(ctx.tenantId)) return "";
  // zabrat čekající požadavky (předáno = teď); když spuštění selže, vrátit je zpět
  const claimed = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const rows = (await api.find("qa.issue", { devDispatchedAt: null }, { take: 200, orderBy: { devRequestedAt: "asc" } })).filter((r) => KINDS.includes(r.devRequest as (typeof KINDS)[number]));
      const now = new Date().toISOString();
      for (const r of rows) await api.update("qa.issue", String(r.id), { devDispatchedAt: now });
      return rows;
    },
    client,
  );
  if (!claimed.length) return "";
  const line = (r: Record<string, unknown>) => `- ${String(r.issueNum)} (id ${String(r.id)}, stav ${String(r.status)}): ${String(r.title ?? "").slice(0, 160)}`;
  const text = [
    "Operativní požadavky ze Shanonu (zadal superuživatel v aplikaci). Podrobnosti čti přes API (GET /qa.issue/<id>).",
    ...KINDS.flatMap((k) => {
      const rs = claimed.filter((r) => r.devRequest === k);
      return rs.length ? ["", `${k.toUpperCase()}:`, ...rs.map(line)] : [];
    }),
  ].join("\n");
  try {
    const res = await fetch(process.env.SHANON_DEV_FIRE_URL!, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.SHANON_DEV_FIRE_TOKEN}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as { claude_code_session_url?: string; error?: { message?: string } };
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.error?.message ?? ""}`.trim());
    const url = body.claude_code_session_url ?? "";
    await inTenant(
      ctx,
      async (s) => {
        const api = s.sys().api();
        for (const r of claimed) await api.create("qa.comment", { issueId: r.id, event: true, text: `${s.sys().eventCtx("qa.comment").t("@QA:EventDispatched")} ${url}`.trim() });
      },
      client,
    );
    return `${claimed.map((r) => String(r.issueNum)).join(", ")} → ${url}`;
  } catch (e) {
    await inTenant(
      ctx,
      async (s) => {
        const api = s.sys().api();
        for (const r of claimed) await api.update("qa.issue", String(r.id), { devDispatchedAt: null });
      },
      client,
    );
    throw e;
  }
}
