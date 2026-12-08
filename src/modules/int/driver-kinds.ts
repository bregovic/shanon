/**
 * Které ovladače patří ke kterému druhu napojení — formulář podle toho nabízí jen relevantní ovladače
 * (`FieldDef.optionsBy`), obsluha napojení (drivers.ts) jiný ovladač k druhu nepřijme. Bez importů: čte ho
 * definice objektu i obsluha (žádný kruh).
 */
export const DRIVERS: Record<string, string[]> = {
  ocr: ["openai", "openaiTest"],
  mail: ["system", "smtp", "mailTest"],
  isds: ["isds", "isdsTest"],
  eet: ["eet2", "eetSimulator"],
  printer: ["browser", "escposSerial", "escposUsb", "escposNet", "escposSdp"],
  payment: ["manual", "sumup", "simulator", "comgate", "gatewaySim"],
  scale: ["scaleSerial", "scaleUsb", "scaleSim"],
  api: ["rest", "attio"],
  service: ["ares", "cnb", "ecb", "vies", "dphreg"],
};

/** Směr napojení API: IN = data do Shanonu, OUT = ze Shanonu, both = oba. Starší napojení bez směru = oba. */
export type ApiDirection = "in" | "out" | "both";

/** Smí napojení s tímto směrem data do Shanonu (zápis), resp. ze Shanonu (čtení)? */
export function directionAllows(direction: unknown, flow: "in" | "out"): boolean {
  const d = direction === "in" || direction === "out" ? direction : "both";
  return d === "both" || d === flow;
}
