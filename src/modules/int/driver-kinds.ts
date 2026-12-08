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
  scale: ["scaleSerial", "scaleSim"],
  api: ["rest"],
  service: ["ares", "cnb", "ecb", "vies", "dphreg"],
  crm: ["attio"],
};
