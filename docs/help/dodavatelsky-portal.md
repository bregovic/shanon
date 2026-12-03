---
title: Dodavatelský portál
module: int
objects: int.portal, int.portalUpload
order: 30
summary: Veřejná stránka, kam dodavatelé nahrají faktury, zálohy a objednávky; doklady jdou rovnou ke zpracování a vytěžení.
---
## Jak to funguje

1. Dodavatel otevře odkaz na portál, vybere **co posílá** (faktura, zálohová faktura, objednávka, jiný doklad), vyplní **IČO a název**, případně e-mail a poznámku, a **přetáhne soubory** (PDF, ISDOC, XML nebo obrázek).
2. Každý soubor se zkontroluje podle obsahu (přípona musí odpovídat skutečnému souboru), uloží se do příloh v úložišti firmy a vznikne **[Doklad ke zpracování](/int/document)** se zdrojem *Dodavatelský portál* a údaji odesílatele. Dodavatel dostane číslo dokladu.
3. Ve zvonečku se ukáže upozornění. S **Vytěžit automaticky** doklad zpracuje dávka vytěžování, jinak dáte **Vytěžit** ručně.
4. **Zalistovat** (do přijatých faktur, záloh, objednávek) vždy schvaluje člověk – doklady z portálu se samy nezalistují ani při zapnutém automatickém zalistování napojení.

## Nastavení

V [Dodavatelské portály](/int/portal) založte portál:

- **Jednoduchá adresa**: v [Organizaci](/org/entity) vyplňte **Zkratku pro veřejné odkazy** (např. `kral`) a u portálu **Adresu portálu** (výchozí `doklady`). Odkaz pak je `…/kral/doklady`. Zkratka je jedinečná v celé aplikaci – obsazenou (jiným subjektem) nebo vyhrazenou (názvy modulů) aplikace odmítne. Jedna firma může mít víc portálů (`/kral/faktury`).
- Když zkratka chybí, při uložení portálu se vytvoří sama z názvu organizace bez právní formy (Monstergym s.r.o. → `monstergym`, obsazená → `monstergym-2`); prázdná Adresa portálu se doplní z názvu portálu. Obojí jde v Organizaci a u portálu přepsat.
- Starý odkaz s tajným klíčem (`/portal/…`) platí dál; **Další ▾ → Nový odkaz** vytvoří nový klíč a starý přestane platit.
- U odkazu jsou tlačítka **Kopírovat**, **E-mailem** a **Otevřít odkaz**.
- **E-mailem** otevře okno: do pole **Komu** zadejte jednu nebo víc adres oddělených středníkem, upravte předmět a text a **Odeslat**.
  Každý adresát dostane vlastní e-mail (adresy ostatních nevidí) z pošty firmy – s hlavičkou firmy a tlačítkem
  **Nahrát doklad** (u portálu smluv **Vyplnit formulář**). Odeslané e-maily najdete v Poště. Kdo chce poslat ze svého
  poštovního programu, použije **Otevřít v poštovním programu**.
- **Nadpis a text** stránky, povolené **druhy dokladů**, **povinné IČO**.
- **Limity** (ochrana před zahlcením): max. velikost souboru (nejvýš 10 MB), počet souborů najednou, počet souborů za hodinu z jedné adresy a za den celkem.

## Bezpečnost

- Stránka je bez přihlášení, ale bez platného klíče nic neukáže; vyhledávače ji neindexují.
- Odmítne se soubor, který není PDF / ISDOC / XML / obrázek podle obsahu, je moc velký nebo překročí limit. Automaty zachytí skrytá past ve formuláři.
- Každý pokus je v **Protokolu nahrání** u portálu (čas, výsledek, důvod, soubor, odesílatel). IP adresa se neukládá, jen její otisk pro limity.
