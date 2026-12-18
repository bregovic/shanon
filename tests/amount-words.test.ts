import { describe, expect, it } from "vitest";
import { castkaSlovy, cisloSlovy } from "../src/lib/amount-words";

describe("částka slovy", () => {
  it("skloňuje korunu podle počtu", () => {
    expect(castkaSlovy(1)).toBe("jedna koruna česká");
    expect(castkaSlovy(2)).toBe("dvě koruny české");
    expect(castkaSlovy(5)).toBe("pět korun českých");
    expect(castkaSlovy(0)).toBe("nula korun českých");
  });

  it("skládá stovky, tisíce a miliony", () => {
    expect(castkaSlovy(500)).toBe("pět set korun českých");
    expect(castkaSlovy(1000)).toBe("jeden tisíc korun českých");
    expect(castkaSlovy(2000)).toBe("dva tisíce korun českých");
    expect(castkaSlovy(11500)).toBe("jedenáct tisíc pět set korun českých");
    expect(castkaSlovy(1_250_000)).toBe("jeden milion dvě stě padesát tisíc korun českých");
  });

  it("umí haléře", () => {
    expect(castkaSlovy(1.5)).toBe("jedna koruna česká padesát haléřů");
    expect(castkaSlovy(12.02)).toBe("dvanáct korun českých dva haléře");
  });

  it("počítá s řetězcem i záporem a zaokrouhluje na haléře", () => {
    expect(castkaSlovy("300.00")).toBe("tři sta korun českých");
    expect(castkaSlovy(-21)).toBe("dvacet jedna korun českých");
    expect(castkaSlovy(0.005)).toBe("nula korun českých jeden haléř");
  });

  it("umí i holé číslo v mužském rodě", () => {
    expect(cisloSlovy(2, false)).toBe("dva");
    expect(cisloSlovy(2)).toBe("dvě");
    expect(cisloSlovy(1_000_000_000)).toBe("jedna miliarda");
  });
});
