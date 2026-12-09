/**
 * První části adres, které patří aplikaci (moduly, systémové stránky). Zkratka organizace pro
 * veřejné odkazy (/<zkratka>/<portál>) nesmí být mezi nimi. Test hlídá, že seznam pokrývá všechny
 * moduly a stránky v src/app.
 */
export const RESERVED_PATHS = new Set([
  // systémové cesty
  "api", "login", "logout", "portal", "help", "settings", "profile", "system", "report", "print", "kasa", "_next", "favicon.ico", "icon.png", "logo",
  "admin", "app", "static", "public", "www", "shanon", "eshop", "pay-sim", "stanice", "sablony", "rsvp", "doklad",
  // aplikace Portál (zaměstnanci, dodavatelé) a soubory instalovatelných aplikací
  "p", "manifest.webmanifest", "portal-app.webmanifest", "icons",
  // moduly
  "sys", "gl", "gab", "tax", "ar", "ap", "bank", "cash", "inv", "pos", "whs", "int", "prt", "org", "qa", "shop", "wf", "hr", "fa", "dms", "xdar",
  "xfgt",
]);

/**
 * Druhá část adresy e-shopu (/<zkratka>/<část>/…): položka, kategorie, košík, objednávka, stránka.
 * Adresa dodavatelského portálu nesmí být jedna z nich.
 */
export const SHOP_PATHS = new Set(["p", "k", "kosik", "objednavka", "info"]);

/** Zkratka pro veřejné odkazy: malá písmena, číslice, pomlčka, 2–40 znaků, ne vyhrazené slovo. */
export const PUBLIC_SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
export const isPublicSlug = (s: string) => PUBLIC_SLUG.test(s) && !RESERVED_PATHS.has(s);

/** právní forma na konci názvu (Monstergym s.r.o. → monstergym) */
const LEGAL_FORM = /-(spol-s-r-o|s-r-o|a-s|z-s|z-u|o-p-s|v-o-s|k-s|se|spol)$/;

/**
 * Návrh zkratky pro veřejné odkazy z názvu (bez diakritiky, bez právní formy, nejvýš 40 znaků po celých slovech);
 * `n` > 1 = další varianta s číslem (obsazená zkratka).
 */
export function suggestSlug(name: string, n = 1): string {
  let s = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  while (LEGAL_FORM.test(s)) s = s.replace(LEGAL_FORM, "");
  s = s.replace(/-(spol-s-r-o|s-r-o|a-s|z-s|z-u|o-p-s|v-o-s|k-s)-/g, "-");
  const suffix = n > 1 ? `-${n}` : "";
  const max = 40 - suffix.length;
  if (s.length > max) s = s.slice(0, max).replace(/-[^-]*$/, "") || s.slice(0, max);
  s = s.replace(/-+$/, "");
  if (s.length < 2) s = `${s}firma`.slice(0, max);
  const out = `${s}${suffix}`;
  return RESERVED_PATHS.has(out) || SHOP_PATHS.has(out) ? `${out}-1` : out;
}
