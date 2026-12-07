/**
 * Jazyk dokladů partnera (subjekt adresáře, odběratel, dodavatel) a šablony tisku: tisk a e-mail dokladu vyberou
 * šablonu v jazyce partnera (src/server/print.ts). Prázdné = výchozí šablona bez jazyka.
 */
import { defineEnum } from "@/core/edt";

export const DocLanguage = defineEnum({
  id: "DocLanguage",
  label: "@SYS:DocLanguage",
  values: [
    { value: "cs", label: "@SYS:LangCs" },
    { value: "en", label: "@SYS:LangEn" },
  ],
});
