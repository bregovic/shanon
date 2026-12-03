import { describe, expect, it } from "vitest";
import type { DataApi, RecordData } from "@/core/module";
import { partnerEmails } from "@/modules/gab/contacts";

// jen find nad pevnými daty (rovnost a { in })
function fakeApi(db: Record<string, RecordData[]>): DataApi {
  const match = (r: RecordData, w: Record<string, unknown>) =>
    Object.entries(w).every(([k, v]) => (v && typeof v === "object" && "in" in (v as object) ? ((v as { in: unknown[] }).in).includes(r[k]) : r[k] === v));
  return { find: async (obj: string, where: Record<string, unknown>) => (db[obj] ?? []).filter((r) => match(r, where)) } as unknown as DataApi;
}

describe("příjemci dokladu partnera", () => {
  const db = {
    "gab.contactPurpose": [
      { id: "fakt", code: "FAKTURACE", forInvoices: true },
      { id: "ucto", code: "UCTARNA", forInvoices: false },
    ],
    "gab.contact": [
      { subjectId: "s1", kind: "email", value: "fakturace@firma.cz", contactPurposeId: "fakt" },
      { subjectId: "s1", kind: "email", value: "ucetni@firma.cz", contactPurposeId: "ucto" },
      { subjectId: "s1", kind: "email", value: "jana@firma.cz", contactPurposeId: "ucto" },
    ],
  };
  const subj = { id: "s1", email: "info@firma.cz" };
  it("typ na partnerovi = všechny jeho e-maily", async () => {
    expect(await partnerEmails(fakeApi(db), { docPurposeId: "ucto" }, subj, "forInvoices")).toEqual(["ucetni@firma.cz", "jana@firma.cz"]);
  });
  it("bez typu podle účelu dokladu, pak e-mail pro doklady a subjektu", async () => {
    expect(await partnerEmails(fakeApi(db), {}, subj, "forInvoices")).toEqual(["fakturace@firma.cz"]);
    expect(await partnerEmails(fakeApi(db), { docEmail: "stara@firma.cz" }, subj, "forOrders")).toEqual(["stara@firma.cz"]);
    expect(await partnerEmails(fakeApi(db), {}, subj, "forOrders")).toEqual(["info@firma.cz"]);
  });
});
