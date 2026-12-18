/**
 * Částka slovy („pět set korun českých“) — potvrzení o daru, darovací smlouva, pokladní doklad.
 *
 * Český zápis skloňuje měnu podle počtu (1 koruna česká, 2–4 koruny české, 5 a víc korun českých)
 * a stejně tak haléře. Jednotky u koruny jsou v ženském rodě (jedna, dvě), u tisíců a milionů
 * v mužském (jeden tisíc, dva miliony), u miliard zase v ženském (jedna miliarda).
 * Bez dalších importů, ať si sem sáhne i tisková sestava.
 */

/** 1 / 2–4 / 5 a víc — tři tvary, které čeština u počítaného jména rozlišuje. */
function tvar(n: number, jedna: string, dva: string, pet: string): string {
  return n === 1 ? jedna : n >= 2 && n <= 4 ? dva : pet;
}

const ZENA = ["", "jedna", "dvě", "tři", "čtyři", "pět", "šest", "sedm", "osm", "devět"];
const MUZ = ["", "jeden", "dva", "tři", "čtyři", "pět", "šest", "sedm", "osm", "devět"];
const NACT = ["deset", "jedenáct", "dvanáct", "třináct", "čtrnáct", "patnáct", "šestnáct", "sedmnáct", "osmnáct", "devatenáct"];
const DESITKY = ["", "", "dvacet", "třicet", "čtyřicet", "padesát", "šedesát", "sedmdesát", "osmdesát", "devadesát"];
const STOVKY = ["", "sto", "dvě stě", "tři sta", "čtyři sta", "pět set", "šest set", "sedm set", "osm set", "devět set"];

/** Trojčíslí 1–999 slovy; `zensky` = jedna/dvě (koruny, miliardy), jinak jeden/dva. */
function trojice(n: number, zensky: boolean): string {
  const out: string[] = [];
  const sto = Math.floor(n / 100);
  const zbytek = n % 100;
  if (sto) out.push(STOVKY[sto]);
  if (zbytek >= 10 && zbytek < 20) out.push(NACT[zbytek - 10]);
  else {
    const des = Math.floor(zbytek / 10);
    const jed = zbytek % 10;
    if (des) out.push(DESITKY[des]);
    if (jed) out.push((zensky ? ZENA : MUZ)[jed]);
  }
  return out.join(" ");
}

/** Celé číslo 0–999 999 999 999 slovy; poslední trojčíslí v rodě podle `zensky`. */
export function cisloSlovy(cele: number, zensky = true): string {
  if (cele === 0) return "nula";
  const radu = (n: number, zen: boolean, jedna: string, dva: string, pet: string) =>
    n === 0 ? "" : `${n === 1 ? "" : `${trojice(n, zen)} `}${tvar(n, jedna, dva, pet)}`;
  const miliardy = Math.floor(cele / 1_000_000_000);
  const miliony = Math.floor((cele % 1_000_000_000) / 1_000_000);
  const tisice = Math.floor((cele % 1_000_000) / 1000);
  const zbytek = cele % 1000;
  return [
    radu(miliardy, true, "jedna miliarda", "miliardy", "miliard"),
    radu(miliony, false, "jeden milion", "miliony", "milionů"),
    radu(tisice, false, "jeden tisíc", "tisíce", "tisíc"),
    zbytek ? trojice(zbytek, zensky) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Částka slovy i s měnou: `500` → „pět set korun českých“, `1.50` → „jedna koruna česká padesát haléřů“.
 * Zatím jen koruny (jiná měna se na potvrzení o daru nevystavuje); haléře se vynechají, když jsou nulové.
 */
export function castkaSlovy(amount: number | string): string {
  const cislo = Math.abs(Math.round(Number(amount ?? 0) * 100) / 100);
  if (!Number.isFinite(cislo)) return "";
  const koruny = Math.floor(cislo);
  const halere = Math.round((cislo - koruny) * 100);
  const kc = `${cisloSlovy(koruny)} ${tvar(koruny, "koruna česká", "koruny české", "korun českých")}`;
  if (!halere) return kc;
  // haléř je mužský rod: jeden haléř, dva haléře
  return `${kc} ${cisloSlovy(halere, false)} ${tvar(halere, "haléř", "haléře", "haléřů")}`;
}
