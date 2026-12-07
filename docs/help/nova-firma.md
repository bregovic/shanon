---
title: Nová firma a virtuální společnosti
module: general
objects: sys.company, sys.virtualCompany, org.entity, sys.dataPolicy
order: 10
summary: Založení účtované firmy z IČO, výchozí nastavení, uživatelé a sdílení číselníků mezi firmami.
---
## Založení firmy

1. Správa systému → [Založit firmu podle IČO / DIČ](/system/company-lookup). Zadejte IČO (české) nebo DIČ (zahraniční) a **Najít**.
2. **Založit** – vznikne firma s údaji organizace a sídlem. Nová firma má zapnuté jen **minimum modulů** (Systém,
   Organizace, Adresář).
3. Přepněte se na ni (výběr firmy v hlavičce) a ve **Správě systému → [Moduly](/system/modules)** zapněte agendy, které
   firma potřebuje (Hlavní kniha, Odběratelé, Pokladna…). Zapnutí spustí jejich výchozí nastavení: účtový rozvrh, číselné
   řady, deníky, daňové kódy, sklad, platební metody, workflow…
4. Když firma už existuje, nabídne se **Aktualizovat z registru** (obnoví údaje a doplní bankovní účet z registru DPH).
   Celou firmu i s číselníky, položkami, partnery a uživateli jde založit jedním souborem – [Migrace firmy](/system/migrace).
5. V [Organizaci](/org/entity) doplňte kontakty a **logo** (tiskne se na fakturách a účtenkách). Po zapnutí modulů
   spusťte na organizaci **Doplnit z ARES**: obnoví jméno, sídlo, zápis v rejstříku a **činnost podle CZ-NACE**
   (převažující i další), **plátce DPH** podle registru plátců (samotné DIČ nestačí — má ho i identifikovaná osoba),
   finanční úřad do parametrů DPH a **zveřejněné bankovní účty** do modulu Banka (chybějící, opakování nic nezdvojí).
6. V [Uživatelé](/system/users) přidělte firmu uživatelům (role, správce firmy).

## Dodavatelé a položky importem

Pořadí, které funguje (každý soubor nejdřív **Zkontrolovat**, pak **Importovat**):

1. **[Adresář](/gab/subject)** – zahraniční subjekty bez IČO: sloupce *Název*, *Typ* (organization), *Země* (DE, JP…), *Poznámka* (zahraniční identifikátor).
   Šablona (Import → Stáhnout šablonu) má i sloupce **Adresa: …**, **Kontakt: …**, **Bankovní účet: …** a **Zaměstnanec: Osobní číslo**.
   Subjekt s víc adresami nebo kontakty = víc řádků se stejným názvem a údaji subjektu, v každém jedna adresa / kontakt.
   **Dodavatel** a **Odběratel** = *ano* založí kartu partnera, vyplněné **osobní číslo** zaměstnance (jméno a příjmení se rozdělí
   podle poslední mezery). Opakovaný import upraví subjekt podle IČO (DIČ) a už existující adresy, kontakty a účty nezdvojí; nic nemaže.
   Export do Excelu ze seznamu adresáře má stejné sloupce.
   Zaměstnance, dodavatele a odběratele jde založit i dodatečně: v seznamu adresáře označte záznamy a
   **Vytvořit zaměstnance / dodavatele / odběratele** (zaměstnanec dostane další osobní číslo, portál má vypnutý).
   Tlačítko Vytvořit zaměstnance je vidět jen se zapnutou Personalistikou (dodavatel s Dodavateli, odběratel s Odběrateli).
   Osoba bez IČO se při opakovaném importu nespáruje a založí znovu — duplicity označte v seznamu adresáře a **Sloučit**:
   zůstane jeden záznam, prázdné údaje se doplní z ostatních, stejné adresy a kontakty se nezdvojí, odkazy se přepojí.
2. **[Dodavatelé](/ap/vendor)** – stačí sloupec **IČO**: subjekt i sídlo se doplní z ARES (plátce DPH i se spolehlivostí a účty z registru DPH); zahraniční dodavatel sloupcem *Subjekt* (název z adresáře). Prázdná skupina = první skupina dodavatelů. Opakovaný import podle IČO dodavatele upraví, nezaloží znovu.
3. **Skupiny položek**, **kategorie**, nakonec **položky** se sloupcem *Obrázek* – při importu vyberte i složku s obrázky (páruje se podle názvu souboru). Značka výrobce patří do sloupce **Značka**, sloupec *Dodavatel* je skutečný dodavatel.

Velký soubor (stovky položek s obrázky) se po kontrole uloží po dávkách; kdyby se zápis přerušil, stačí import spustit znovu – položky se aktualizují podle čísla.

## Smazání zkušební firmy

Po zkoušce nebo předvedení jde firmu smazat i se všemi daty: **Správa systému → Firmy** → firma → **Další ▾ → Smazat firmu s daty**. Smaže se vše, co firmě patří – i zaúčtované doklady, zápisy hlavní knihy, DPH, saldo, číselníky, přílohy a soubory, číselné řady a přiřazení uživatelů. **Nejde to vrátit.**

- Smí jen superuživatel a musí opsat **kód firmy**.
- Firmu, ve které je právě přihlášený, smazat nejde – nejdřív se přepněte do jiné.
- Záznam o smazání (kdo, kdy, kolik záznamů) zůstane v historii.

## Vyčištění dat firmy na testovacím serveru

Na testovacím serveru jde z firmy smazat testovací provoz a ponechat nastavení: **Správa systému → Firmy** → firma → **Další ▾**.

1. **Náhled vyčištění dat**: zadáte datum, od kterého založená kmenová data (adresář, odběratelé, položky…) se mají smazat. Nic se nesmaže, jen se ukáže, kolik čeho by zmizelo. Počty se zapíšou do **Druhů dat**.
2. **Vyčistit data firmy**: stejné datum a opsání kódu firmy. Smažou se transakce (doklady, výpisy, deníky, zápisy hlavní knihy, DPH, importy), kmenová data založená od data a jejich přílohy. Číselné řady dokladů, které zůstaly prázdné, začnou znovu od 1.

- Nastavení (účty, dimenze, pravidla, workflow, šablony, parametry) zůstane v aktuálním stavu.
- Zaměstnanci a přístupy do portálu zůstanou (podpisy, přihlášení); uživatelé aplikace se čištěním firmy nemění.
- Kmenový záznam, na který odkazuje něco ponechaného (zaměstnanec → subjekt), zůstane.
- Hodnota dimenze partnera se smaže se svým subjektem, ostatní hodnoty dimenzí zůstanou.
- Na produkci tyto akce nejsou.

**Druhy dat** (Správa systému → Druhy dat) ukazují u každé agendy, jestli je nastavení, kmenová data, nebo transakce, a co se s ní při vyčištění stane. Obojí jde pro organizaci přepsat. Stejné rozdělení poslouží i při přechodu do ostrého provozu: přenáší se nastavení a kmenová data.

## Virtuální společnost

Když jeden provozovatel vede víc firem a chce sdílet číselníky (adresář, dodavatele, účtový rozvrh, položky…):

1. [Virtuální společnosti](/sys/virtualCompany) → **Nový**.
2. Přidejte **firmy** a **sdílené číselníky**. Sdílet lze jen číselník, který je ve firmě zatím prázdný.
3. Doklady a transakce se nesdílí nikdy – každá firma účtuje zvlášť.
4. **Osamostatnit firmu** (na firmě ve virtuální společnosti) zkopíruje sdílená data do firmy a přepojí na ně její doklady.

## Společná data (DAT)

Skrytá firma organizace s výchozí konfigurací pro firmy. Superuživatel se do ní přepne přes **Správa systému → Společná data (DAT)**
(nebo v přepínači firem) a nastaví v ní parametry modulů (účetnictví, DPH, sklad, odběratelé, dodavatelé).
Rychlejší start: na firmě v [Organizacích](/sys/company) **Další → Naplnit Společná data z této firmy** — zkopíruje do DAT
parametry a běžné číselníky, které DAT ještě nemá, a záznamy firmy na ně napojí (ostatní firmy se nemění).

- firma, která modul zapíná a jeho parametry ještě nemá, je převezme z DAT (kopie — další úpravy jen ve firmě);
- odkazy na data jednotlivých firem (např. dodavatel Finanční úřad) se nepřebírají;
- **běžné číselníky** (měrné jednotky, platební podmínky, platební metody, formáty bankovních výpisů, tiskové sestavy):
  firmy mají kopie. Nový záznam v DAT se doplní všem firmám s modulem, které ten kód ještě nemají; změna v DAT se
  propíše do kopií, které firma neupravila. Upravená kopie (příznak *Upraveno ve firmě*) a vlastní záznam firmy se
  stejným kódem mají přednost — DAT je nepřepíše. Smazání v DAT kopie ve firmách nemaže;
- účty hlavní knihy, DPH a dimenze se přes DAT nesdílí (jen celou sadou přes virtuální společnost);
- DAT nedostává výchozí nastavení (účty, řady) a nevystavují se v ní doklady.

**Kurzy** jsou společné pro celou organizaci (stahují se jednou). Vlastní kurz firmy zadáte v kurzech měny s vyplněným
**Jen pro firmu** — pro tu firmu má přednost před společným kurzem, ostatní firmy ho nevidí v přepočtu.

## Na co si dát pozor

- Nezávislé firmy (různí majitelé) do jedné virtuální společnosti nedávejte – viděly by si navzájem adresář.
- Virtuální společnost se uživatelům nepřiděluje; přidělují se skutečné firmy.
