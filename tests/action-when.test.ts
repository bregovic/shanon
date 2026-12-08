/** Podmínka akce (`when`): hodnota, výčet hodnot, víc podmínek; kroky vývoje u požadavku jen ve správném stavu. */
import { describe, expect, it } from "vitest";
import { actionAllowed } from "@/core/object";
import { issue } from "@/modules/qa";

describe("podmínka akce", () => {
  it("rovnost, výčet, víc podmínek najednou, prázdná hodnota = null", () => {
    expect(actionAllowed(undefined, {})).toBe(true);
    expect(actionAllowed({ field: "status", equals: "draft" }, { status: "draft" })).toBe(true);
    expect(actionAllowed({ field: "issueId", equals: null }, {})).toBe(true);
    expect(actionAllowed({ field: "status", in: ["uat", "approvedRelease"] }, { status: "fat" })).toBe(false);
    expect(actionAllowed([{ field: "status", in: ["uat"] }, { field: "devRequest", equals: null }], { status: "uat", devRequest: "test" })).toBe(false);
  });

  it("požadavek: nasadit jen otestované, nic během vyřizování vývojem", () => {
    const allowed = (rec: Record<string, unknown>) => (issue.actions ?? []).filter((a) => a.group === "dev" && actionAllowed(a.when, rec)).map((a) => a.id);
    expect(allowed({ status: "new" })).toEqual(["approveDev", "devAnalyze"]);
    expect(allowed({ status: "approvedDev" })).toEqual(["devAnalyze", "devProgram"]);
    expect(allowed({ status: "fat" })).toEqual(["devTest"]);
    expect(allowed({ status: "uat" })).toEqual(["approveRelease", "devDeploy"]);
    expect(allowed({ status: "approvedRelease" })).toEqual(["devDeploy"]);
    expect(allowed({ status: "uat", devRequest: "test" })).toEqual([]);
  });

  it("Zpracovat: v každém otevřeném stavu, ne u hotového / zamítnutého ani během vyřizování", () => {
    const process = issue.actions!.find((a) => a.id === "devProcess")!;
    for (const status of ["new", "analysis", "approvedDev", "development", "returned", "fat", "uat", "approvedRelease"]) expect(actionAllowed(process.when, { status })).toBe(true);
    expect(actionAllowed(process.when, { status: "done" })).toBe(false);
    expect(actionAllowed(process.when, { status: "rejected" })).toBe(false);
    expect(actionAllowed(process.when, { status: "new", devRequest: "process" })).toBe(false);
  });
});
