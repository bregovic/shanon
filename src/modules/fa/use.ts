/** Účel řádku přijaté faktury pro majetek (samostatně, aby ho přijatá faktura použila bez celého modulu). */
import { defineEnum } from "@/core/edt";

/** Co řádek přijaté faktury pro majetek znamená. */
export const FaUse = defineEnum({
  id: "FaUse",
  label: "@FA:Use",
  values: [
    { value: "acquisition", label: "@FA:UseAcquisition" },
    { value: "improvement", label: "@FA:UseImprovement" },
    { value: "cost", label: "@FA:UseCost" },
  ],
});
