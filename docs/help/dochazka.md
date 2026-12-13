---
title: Docházka – smlouvy, automatická docházka, žádosti
module: hr
objects: hr.employment, hr.employmentTerms, hr.attendance, hr.request, hr.attendancePeriod, hr.parameters
order: 20
summary: Pracovněprávní vztahy s verzemi podmínek, docházka generovaná ze smlouvy, žádosti zaměstnanců ke schválení, zůstatek dovolené a uzávěrka měsíce.
---
## Pracovněprávní vztah

Zaměstnanci → **Pracovněprávní vztahy** → nový: zaměstnanec, druh (pracovní poměr, zkrácený úvazek, DPP, DPČ, statutární orgán), nástup, případně konec a zkušební doba, pozice a **Nadřízený** – ten schvaluje žádosti. Jeden člověk může mít víc vztahů (např. pracovní poměr + DPP).

**Podmínky (verze)** na vztahu: týdenní doba, pracovní dny (číslice dnů, Po–Pá = `12345`), začátek směny, přestávka a dovolená v týdnech. Pracovní poměr dostane při založení výchozí verzi (40 h, zkrácený 20 h, Po–Pá 8:00, přestávka 30 min, 4 týdny). Změnu úvazku nebo rozvrhu zadejte jako **novou verzi s datem platnosti** – docházka od toho dne se v otevřených měsících sama přegeneruje.

## Automatická docházka

U pracovního poměru se docházka vytváří sama ze smlouvy: každý pracovní den práce podle rozvrhu (např. 8 h, 8:00–16:30), státní svátek jako **Svátek**. Úloha běží denně a připravuje aktuální a příští měsíc; ručně jde spustit akcí **Vygenerovat docházku** na vztahu. Dny, které už nějaký záznam mají (ruční oprava, žádost), se nepřepisují.

DPP a DPČ plán nemají – skutečně odpracované hodiny zadejte do **Docházky** ručně (nebo žádostí s hodinami).

## Spolupráce mimo pracovní poměr

Pro výpomoc, OSVČ nebo lidi placené „mimo“ zvolte druh vztahu **Spolupráce**. V podmínkách vyplňte:

- **Sazba** a **Sazba za** (den / hodinu),
- **Kde (majetek)** – karta, na které se pracuje (docházka i vyúčtování ji převezmou),
- **Účet nákladu** – prázdné = 518, práce placená soukromě = 491,
- **Předvyplnit docházku** – pro toho, kdo chodí každý den: docházka se vytvoří podle pracovních dnů (svátek volno) a pracovník jen opraví, kdy nebyl nebo kolik hodin dělal. Hodinoví pracovníci si hodiny zapisují sami.

Pracovník zapisuje práci v **Portálu** tlačítkem **Docházka**: den (předvyplněný dnešek), příchod, kde a co dělal. S hodinovou sazbou zadá příchod a odchod a hodiny se spočítají; s denní sazbou je příchod nepovinný a den se počítá celý. Zápis nahradí, co v ten den už je.

Spolupracovník platený z výkazů musí u dne napsat, co dělal: z dne vznikne řádek **výkazu práce** (nefakturovatelný, místo z docházky) a vyúčtování měsíce počítá dny / hodiny z výkazů. Bez předvyplnění docházky (podmínky: Předvyplnit docházku = Ne) se den do kalendáře zapíše až z výkazu, i z výkazu zadaného v agendě Výkazy práce.

Tlačítkem **Nepřítomnost** zapíše dny od–do, kdy nepřijde: předvyplněná práce se nahradí volnem s 0 h a do vyúčtování se nezapočte. **Kalendář** ukazuje měsíc: zelené dny potvrzená práce, šedé předvyplněné, žluté nepřítomnost a svátky; klepnutím na den jde zapsat docházku.

Je-li pracovník zároveň dodavatelem (na kartě zaměstnance je **Subjekt** z adresáře, který má kartu dodavatele s IČO), nahrává v Portálu pod stejným přihlášením i své **faktury** a zálohy – jdou na jeho dodavatele, ne k proplacení.

Po **uzávěrce měsíce** akce **Vyúčtovat spolupráci** připraví každému pracovníkovi koncept přijatého dokladu `VYK-<měsíc>-<osobní číslo>` (dny s výkazem práce nebo hodiny výkazu × sazba, řádek za kartu majetku). Pracovník musí mít dodavatele (na kartě zaměstnance **Vytvořit dodavatele**, tam i jeho bankovní účet pro platbu QR kódem). Opakované vyúčtování koncept přepíše, zaúčtovaný doklad nechá. Zaúčtovaný doklad jde zaplatit bez výpisu: **QR platba** ukáže QR kód na účet pracovníka (částka, VS) k naskenování v bankovní aplikaci, **Uhradit** zapíše úhradu k zadanému datu (deník banky z účtu podle způsobu úhrady dokladu, jinak výchozího) a doklad vyrovná. Jinak ho nabídne Platební příkaz → Navrhnout úhrady. **Uhrazeno soukromě** je pro podnikatele, který doklad zaplatil z vlastních peněz (deník proti účtu 491, hned zaúčtovaný) — ne pro účtenku zaplacenou zaměstnancem nebo účastníkem akce (tu proplatíte, akci vyúčtujete). Omyl vrátí **Další → Zrušit úhradu** (správce): deník úhrady se smaže a doklad je zase k úhradě.

## Žádosti

Zaměstnanec podá žádost v **Portálu** (agenda Žádost – vidí i zbývající dovolenou) nebo ji zadá kdokoli v Zaměstnanci → **Žádosti**: dovolená, sick day, lékař, pracovní cesta, home office, náhradní volno, přesčas, volno. **Hodin za den** vyplňte jen u části dne (půlden dovolené, lékař 2 h); u přesčasu jsou povinné.

- Žádost dostane schvalovatele (nadřízený ze vztahu, jinak **Schvalovatel** v Parametrech zaměstnanců) a ten úkol ke schválení.
- **Schválit** zapíše výjimku do docházky místo plánu (u části dne zůstane zbytek jako práce, přesčas se přidá k práci) a přepočte dovolenou.
- **Zamítnout** – důvod napište do pole Komentář.
- **Stornovat** jde podaná žádost kdykoli, schválená jen před začátkem – docházka se vrátí podle plánu.
- Žádosti se nesmí překrývat. Sick day jen když ho firma má (**Sick days za rok** v Parametrech) a v rámci limitu; volitelně se schvaluje sám.

Schválené nepřítomnosti jsou v **Kalendáři** jako zdroj **Docházka** (zapíná se tlačítkem nad kalendářem). Kolegové bez práva číst žádosti vidí u nemoci, sick day a lékaře jen „Nepřítomen“.

## Dovolená

Na vztahu v oddílu Dovolená: **Nárok** (týdny × týdenní doba, poměrně podle trvání vztahu v roce), **Převod z loňska** (zadáte ručně), **Čerpáno** a **Zbývá** v hodinách a počet sick days. Přepočítá se po každé schválené či stornované žádosti, ručně akcí **Přepočítat dovolenou**.

## Uzávěrka měsíce

Zaměstnanci → **Uzávěrky docházky** → nový měsíc (např. `2026-12`) → **Uzavřít měsíc**. Uzavřít nejde, dokud jsou v měsíci nevyřízené žádosti. V uzavřeném měsíci už docházku ani žádosti měnit nejde; otevřít ho může jen správce (**Otevřít měsíc**).

Mzdy a výkazy pro úřady (JMHZ) přijdou v další etapě – docházka je pro ně připravená.
