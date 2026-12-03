/**
 * Zrcadlo námětů (TEST ← PROD): nový námět z TESTu odejde na PROD a vrátí se s jeho číslem, záznamy z PRODu
 * se zkopírují se stejným id a jsou zamčené, místní záznam se stejným číslem dostane příponu -T.
 */
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createPrisma } from "@/server/db";
import { getRecord, listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { mirrorQa } from "@/server/qa-mirror";

const client = createPrisma();
const run = Date.now().toString(36);
const ENV = ["SHANON_QA_MIRROR_URL", "SHANON_QA_MIRROR_KEY", "SHANON_QA_MIRROR_TENANT_ID"] as const;
afterAll(() => ENV.forEach((k) => delete process.env[k]));

describe("zrcadlo námětů", () => {
  it("odeslání nového námětu, kopie z PRODu, zámek, střet čísel", async () => {
    const A = (await provisionTenant(client, { code: `t-mir-${run}`, name: "MIR", adminEmail: `mir-${run}@test.local`, adminPassword: "heslo-12345", modules: ["qa"], company: { code: "M", name: "Firma M" } })).ctx;
    const ctx = { ...A, userName: "Správce", users: [{ id: A.userId, name: "Správce", role: "admin" }] };

    // místní námět před zapnutím zrcadla (číslo, které má i PROD)
    const old = await saveRecord(ctx, "qa.feedback", null, { kind: "idea", title: "Starý z TESTu", feedbackNum: "NAM26-0001" }, undefined, client);
    expect(old.pushPending).toBeFalsy();

    process.env.SHANON_QA_MIRROR_URL = "https://prod.example";
    process.env.SHANON_QA_MIRROR_KEY = "shn.test";
    process.env.SHANON_QA_MIRROR_TENANT_ID = A.tenantId;
    const fresh = await saveRecord(ctx, "qa.feedback", null, { kind: "problem", title: "Nový z TESTu", text: "nejde tisk" }, undefined, client);
    expect(fresh.pushPending).toBe(true);

    // PROD: oblast, požadavek s dílčím (dílčí v seznamu dřív), komentář, námět NAM26-0001
    const feat = { id: randomUUID(), code: "POS", name: "Pokladna", status: "planned" };
    const parent = { id: randomUUID(), issueNum: "CR26-0001", type: "change", title: "Souhrn", priority: "medium", status: "uat", featureId: feat.id, devRequest: "program" };
    const child = { id: randomUUID(), issueNum: "CR26-0002", type: "bug", title: "Dílčí", priority: "high", status: "new", parentId: parent.id, scenarioId: randomUUID() };
    const comment = { id: randomUUID(), issueId: parent.id, text: "Hotovo na TESTu", author: "Claude", postedAt: "2026-12-03" };
    const prodFb = { id: randomUUID(), feedbackNum: "NAM26-0001", kind: "idea", title: "Z PRODu", status: "planned", issueId: parent.id, authorUserId: randomUUID(), author: "Uživatel", postedAt: "2026-12-01" };
    const db: Record<string, Record<string, unknown>[]> = { "qa.feature": [feat], "qa.release": [], "qa.issue": [child, parent], "qa.issueItem": [], "qa.comment": [comment], "qa.feedback": [prodFb] };
    const posted: Record<string, unknown>[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer shn.test");
      const obj = u.pathname.replace("/api/v1/", "");
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        posted.push(body);
        const rec = { ...body, id: randomUUID(), feedbackNum: "NAM26-0009", status: "new", postedAt: "2026-12-03" };
        db["qa.feedback"].push(rec);
        return new Response(JSON.stringify(rec), { status: 201 });
      }
      return new Response(JSON.stringify({ total: db[obj].length, page: 1, rows: db[obj] }));
    }) as typeof fetch;

    const msg = await mirrorQa(A, client, fake);
    expect(msg).toContain("→ PROD NAM26-0009");
    expect(posted).toEqual([{ kind: "problem", title: "Nový z TESTu", text: "nejde tisk", page: null, author: "Správce" }]);
    expect(await getRecord(ctx, "qa.feedback", String(fresh.id), client)).toBeNull();

    const fbs = (await listRecords(ctx, "qa.feedback", { pageSize: 50 }, client)).rows;
    expect(fbs.map((r) => [r.feedbackNum, r.title, !!r.mirrored]).sort()).toEqual([
      ["NAM26-0001", "Z PRODu", true],
      ["NAM26-0001-T", "Starý z TESTu", false],
      ["NAM26-0009", "Nový z TESTu", true],
    ]);
    const mf = await getRecord(ctx, "qa.feedback", prodFb.id, client);
    expect([mf?.issueId, mf?.authorUserId, mf?.author]).toEqual([parent.id, null, "Uživatel"]);
    const ch = await getRecord(ctx, "qa.issue", child.id, client);
    expect([ch?.parentId, ch?.scenarioId]).toEqual([parent.id, null]);
    expect((await getRecord(ctx, "qa.issue", parent.id, client))?.devRequest).toBeNull();
    expect((await getRecord(ctx, "qa.comment", comment.id, client))?.text).toBe("Hotovo na TESTu");

    // kopie z PRODu se na TESTu neupravuje
    await expect(saveRecord(ctx, "qa.issue", parent.id, { status: "done" }, undefined, client)).rejects.toThrow();

    // další běh: beze změn nic; změna na PRODu se přenese
    expect(await mirrorQa(A, client, fake)).toBe("");
    parent.status = "done";
    expect(await mirrorQa(A, client, fake)).toContain("1 změněných");
    expect((await getRecord(ctx, "qa.issue", parent.id, client))?.status).toBe("done");
  });
});
