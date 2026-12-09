---
title: Dokumenty – složky, typy příloh, metadata
module: dms
objects: dms.document, dms.documentValue, dms.folder, dms.folderLevel, dms.sourceField, org.attachmentType, org.attachmentTypeField
order: 45
summary: Smlouvy, zdravotní dokumenty i skeny faktur ve složkách, typy příloh s metadaty a hledání podle nich.
---
## Co modul umí

**Dokumenty** jsou jedno místo pro všechny soubory firmy: smlouvy, zdravotní dokumenty, darovací smlouvy i přílohy
dokladů (sken přijaté faktury, vystavená faktura). Přehled ukazuje, **kdy a kdo** dokument vložil, **typ** a **název
souboru**; vlevo je strom složek. Modul se zapíná ve Správě systému → Moduly (pro každou firmu zvlášť).

## Typy příloh (Organizace)

Organizace → Nastavení → **Typy příloh**: Faktura, Smlouva, Darovací smlouva, Zdravotní dokument… U typu je mřížka
**Metadata** – údaje, které se u dokumentu toho typu evidují (Smluvní strana, Platnost do, Částka…). Druh údaje hlídá
zadání: číslo, datum (`15.12.2026`, `1512`…), ano / ne, text. Typ jde vybrat i u přílohy kteréhokoli záznamu
(tlačítko Přílohy) – v DMS se pak dokument zařadí pod ten typ.

## Složky a úrovně

Dokumenty → Nastavení → **Úrovně složek** (Kategorie, Podkategorie, Složka) určují, jak hluboký strom může být.
**Složky**: kód, název a nadřazená složka; cesta (`SMLOUVY.NAJEM`) a úroveň se doplní samy. Složka může mít:

- **Výchozí typ přílohy** – nový dokument ve složce ho dostane (bez něj typ nadřazené složky),
- **Agenda** a **Podmínka** – přílohy záznamů té agendy se v DMS objeví samy v této složce. Výchozí nastavení
  založí *Faktury → Vystavené faktury* (vydané faktury), *Faktury → Přijaté faktury* a *Poskytnuté dary*
  (přijaté doklady s podmínkou `docType: donation`), *Faktury → Účtenky a pokladní lístky* (`docType: receipt`),
  *Smlouvy → s odběrateli / s dodavateli* a *Pokladní doklady*. Pravidlo s podmínkou má přednost.

Soubor přílohy zůstává u dokladu – DMS na něj jen odkazuje, otevře ho, kdo smí číst doklad. Smazat ho jde jen
v přílohách dokladu (dokument pak zmizí sám). Typ změněný v DMS se propíše k příloze dokladu a naopak.

## Údaje z dokladů

Dokumenty → Nastavení → **Pole agend pro metadata** určují, co se z dokladu přenese k jeho přílohám v DMS. Řádek =
agenda + pole dokladu (nabídka polí podle agendy) + kam:

- **Protistrana** – sloupec Protistrana v přehledu (dodavatel faktury, odběratel smlouvy, partner pokladního dokladu);
  filtr `*pojišťovna*` najde všechny dokumenty od pojišťovny,
- **Metadata podle kódu** – údaj typu přílohy se stejným kódem (PARTNER, CISLO, CASTKA, SPLATNOST, OD, DO…),
- **Údaje dokladu** – jen do textu pro hledání (vidět v části Doklad a ve sloupci Metadata).

Výchozí nastavení vyplní přijaté a vydané faktury, smlouvy s odběrateli a dodavateli, pokladní doklady a účtenky.
Údaje se obnoví i po změně dokladu (dávka, nebo hned tlačítkem **Další → Obnovit údaje z dokladu**). Ručně
přepsanou hodnotu metadat obnova nepřepíše. U vlastních dokumentů (smlouva nahraná v DMS) se Protistrana vyplní ručně.

## Vložení dokumentu

- **Nahrát soubory** v liště nebo **přetažení** souborů na seznam či na složku ve stromu: každý soubor = nový
  dokument ve vybrané složce (název = název souboru), do 10 MB.
- **Nový**: vyplňte název, složku a typ, uložte a nahrajte soubor v části Soubor.

Po výběru typu se v dokumentu objeví řádky **Metadata** – stačí doplnit hodnoty.

## Hledání

- Strom vlevo: složka ukáže své dokumenty i dokumenty podsložek, *Vše* zruší výběr.
- Sloupec **Metadata** obsahuje všechny údaje dokumentu – filtr `*novák*` najde dokument podle kteréhokoli údaje.
- **Metadata dokumentů**: seznam všech údajů napříč dokumenty – filtr podle údaje (Platnost do) a hodnoty
  (`*2027*`); odkaz ve sloupci Dokument ho otevře.
- Filtry jdou uložit jako pohled (hvězdička) – např. „Smlouvy končící v roce 2027“.

Přílohy, které vzniknou hromadně (import, zalistování dokladu ke zpracování), doplní do DMS dávka **Evidence příloh
dokladů v dokumentech** (každých 10 minut).
