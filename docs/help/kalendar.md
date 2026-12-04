---
title: Kalendář a pozvánky
module: gab
objects: gab.calendar, gab.event, gab.eventAttendee, gab.holiday
order: 30
summary: Firemní kalendář v Adresáři – události s opakováním, nejbližší akce v Přehledu, pozvánka e-mailem s přílohou do kalendáře, export a import .ics.
---
## Kalendář

[Kalendář](/gab/month) ukazuje měsíc po týdnech od pondělí. Klik do prázdného místa dne založí událost na ten den
(9:00), klik na událost ji otevře. Nejbližší akce na dva týdny dopředu jsou i v Přehledu pod úkoly.
Víkendy jsou podbarvené, svátky červeně s názvem.

Každá firma má **Firemní kalendář**. Další kalendáře (např. Oddíl, Tábory) založíte v [Kalendářích](/gab/calendar)
s vlastní barvou; událost bez vybraného kalendáře přijde do výchozího.

## Událost

- **Začátek / Konec** – prázdný konec = hodina; **Celý den** = celé dny bez času.
- **Opakování** – denně, týdně, měsíčně, ročně, „každých N“ (2 + Týdně = každý druhý týden) a **Opakovat do**.
  Schůzka v 9:00 zůstane v 9:00 i po změně času. Měsíční opakování 31. dne vynechá kratší měsíce.
- **Termín v dalších letech** (u měsíčního a ročního opakování):
  - *Stejné datum* – narozeniny, Štědrý den;
  - *Stejný víkend v měsíci* – podle kolikátého víkendu v měsíci je začátek (2. víkend v září zůstane
    2. víkendem); pátek nebo neděle se drží svého víkendu;
  - *Stejně ke svátku* (ročně) – stejný počet dní od nejbližšího svátku, i pohyblivého: výprava ve čtvrtek před
    Velkým pátkem bude každý rok ve čtvrtek před Velkým pátkem.
- **Upravit jeden výskyt** – u opakované události zadáte den; vznikne samostatná kopie toho výskytu, kterou upravíte
  (jiný čas, místo) nebo označíte **Zrušeno**. Řada ten den vynechá, upravené výskyty jsou v záložce Upravené výskyty.

## Svátky

[Svátky](/gab/holiday) (Adresář → Nastavení) jsou společné celé organizaci, podle země. Kalendář firmy bere svátky
země firmy (bez země = CZ). Nová organizace dostane české svátky; pohyblivé se zadávají počtem dní od velikonoční
neděle (Velký pátek −2, Velikonoční pondělí 1), změny zákona přes Od roku / Do roku.
- **Organizátor** – kdo akci pořádá (záznam adresáře).
- **Cena** – cena akce pro účastníka (nepovinné).

## Pozvánka e-mailem

Na záložce **Pozvánka** vyberte **distribuční seznam** (Adresář → Distribuční seznamy, např. Vedoucí;
odhlášení členové nic nedostanou) a / nebo vepište **další adresy** oddělené středníkem. **Poslat pozvánku** pošle každému
pozvanému vlastní e-mail poštou firmy ([Odesílání e-mailem](/help/posta)) s přílohou `pozvanka.ics` – příjemce si
událost jedním klikem přidá do Google, Outlooku i telefonu. Po změně události pošlete pozvánku znovu: kalendáře
pozvaných událost aktualizují, nepřidají druhou.

V e-mailu jsou tlačítka **Účast**, **Částečná účast** a **Neúčast** a odkazy **Přidat do kalendáře** (.ics pro Outlook,
Apple a další) a **Google kalendář**. Tlačítko odpovědi otevře stránku akce s předvybranou odpovědí – pozvaný ji potvrdí
a může připsat poznámku (u částečné účasti třeba „jen sobota“). Odpověď jde měnit, dokud akce neskončí.

## Účastníci a skutečná účast

Každý pozvaný je na události v mřížce **Účastníci** (osoba z adresáře se najde podle e-mailu ze seznamu nebo kontaktů).
Vidíte, kdo odpověděl a jak. Opakované rozeslání účastníky nezdvojí a odpovědi zůstanou. Kdo přišel bez pozvánky,
přidejte do mřížky ručně.

Při vyúčtování akce: **Účast podle odpovědí** předvyplní **Skutečnou účast** (Byl / Byl částečně / Nebyl) podle odpovědí –
jen tam, kde ještě nic není. Pak opravte, kdo se přihlásil a nepřišel, nebo naopak.

## Export a import .ics

V detailu kalendáře **Exportovat .ics** stáhne všechny události (pro import do Google či Outlooku),
**Importovat .ics** načte soubor z jiného kalendáře. Opakovaný import téhož souboru události aktualizuje.
Upravené a zrušené jednotlivé výskyty opakované řady se z cizího kalendáře nepřenáší.
