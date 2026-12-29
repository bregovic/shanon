---
title: Kalendář a pozvánky
module: gab
objects: gab.calendar, gab.event, gab.eventAttendee, gab.eventExpense, gab.eventShop, gab.eventRequest, gab.eventTransfer, gab.holiday, gab.nameDay, gab.commChannel
order: 30
summary: Firemní kalendář v Adresáři – události s opakováním, nejbližší akce v Přehledu, pozvánka e-mailem s přílohou do kalendáře, export a import .ics.
---
## Kalendář

[Kalendář](/gab/month) ukazuje měsíc po týdnech od pondělí. Klik do prázdného místa dne založí událost na ten den
(9:00), klik na událost ji otevře. Nejbližší akce na dva týdny dopředu jsou i v Přehledu pod úkoly.
Víkendy jsou podbarvené, svátky červeně s názvem. Přepínači **Zobrazit** nad mřížkou vyberete, které kalendáře (a jestli
svátky) vidíte – volba platí v tomto prohlížeči i pro nejbližší akce v Přehledu.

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

## Státní svátky a jmeniny

[Státní svátky](/gab/holiday) (Adresář → Nastavení) jsou společné celé organizaci, podle země. Kalendář firmy bere svátky
země firmy (bez země = CZ). Nová organizace dostane české svátky; pohyblivé se zadávají počtem dní od velikonoční
neděle (Velký pátek −2, Velikonoční pondělí 1), změny zákona přes Od roku / Do roku.

[Jmeniny](/gab/nameDay) (Adresář → Nastavení) jsou číselník jméno → den, podle země. Nová organizace dostane český
kalendář jmen; chybějící jméno doplníte řádkem, nechtěné vypnete (Aktivní). Kalendář se zapnutými **Jmeninami** ukazuje
jmeniny osob z adresáře podle křestního jména.
- **Organizátor** – kdo akci pořádá (záznam adresáře).
- **Cena** – cena akce pro účastníka (nepovinné).

## Pozvánka e-mailem

Na záložce **Pozvánka** vyberte **distribuční seznam** (Adresář → Distribuční seznamy, např. Vedoucí;
odhlášení členové nic nedostanou) a / nebo vepište **další adresy** oddělené středníkem. **Poslat pozvánku** pošle každému
pozvanému vlastní e-mail poštou firmy ([Odesílání e-mailem](/help/posta)) s přílohou `pozvanka.ics` – příjemce si
událost jedním klikem přidá do Google, Outlooku i telefonu. Soubory přiložené k události (propozice, mapa, plakát)
jdou v pozvánce s ní.

Pozvánka se pošle jen těm, kdo ji ještě nemají (u účastníka **Pozvánka**: Neodesláno / Odesláno / Změna k odeslání).
Když po rozeslání změníte čas, místo nebo popis akce, všem odeslaným se stav přepne na **Změna k odeslání** a další
**Poslat pozvánku** jim pošle aktualizaci (kalendáře ji přepíšou, nepřidají druhou). Jednotlivým účastníkům ji pošlete
znovu akcí **Poslat znovu** (jde i hromadně na vybrané řádky).

Má-li akce vyplněné **místo**, je v pozvánce adresa i tlačítko **Navigovat k místu** (otevře navigaci
v mapách; stejný odkaz je i na stránce pozvánky u řádku **Kde**).

V e-mailu jsou tlačítka **Účast**, **Částečná účast** a **Neúčast** a odkazy **Přidat do kalendáře** (.ics pro Outlook,
Apple a další) a **Google kalendář**; otevírají se v nové záložce prohlížeče. Účast a Neúčast se zapíšou rovnou
a stránka poděkuje. U částečné účasti vícedenní akce vybere pozvaný den **příjezdu** a **odjezdu** (a může připsat
poznámku). Odpověď jde měnit, dokud akce neskončí.

### Za koho odpovídám

Má-li účastník **kontaktní osobu** (u dítěte rodič), jde pozvánka na adresu té kontaktní osoby – a to
**jedna zpráva se seznamem jmen**, za která odpovídá, a s tlačítkem **Zadat účast**. Na stránce pozvánky
pak u každého jména zaškrtne Přijdu / Jen část / Nepřijdu; odpověď se ukládá hned a dá se měnit.
Kontaktní osoba dostane pozvánku, i když sama účastníkem není.

Výběrem kontaktní osoby se účastníkovi doplní **její e-mail** (jde přepsat i smazat). Adresu si účastník
může mít vlastní – podle e-mailu se účastníci párují, takže sourozenci se stejnou adresou by splynuli;
proto se adresa zmocněnce doplňuje jen při výběru kontaktní osoby, ne při každém uložení.

Kontaktní osobu stačí zadat **jednou v adresáři** (Subjekt → Kontakty → **Kontaktní osoba**) – účastník akce
si ji odtud vezme sám a v přehledu účastníků je vidět ve sloupci **Kontaktní osoba**. U konkrétní akce ji jde
přepsat na řádku účastníka.

### Vzhled pozvánky

Na záložce **Vzhled pozvánky** nahrajte **logo** (nahoře na stránce i v e-mailu; doporučeno PNG s průhledným
pozadím, asi 600 × 200 px), **obrázek na pozadí** stránky (na šířku aspoň 1920 × 1080 px, JPG) a nepovinné
**pozadí pro mobil** (na výšku aspoň 1080 × 1920 px) – na telefonu se použije místo hlavního obrázku.

## Organizátor, připomínky a potvrzení termínů

**Organizátor** akce (výchozí je ten, kdo ji založil) dostává upozornění na každou odpověď. V kalendáři na záložce
**Organizátor a pozvánky** nastavíte:

- **Připomenout dní předem** – organizátor dostane úkol **Pošlete pozvánky**, když se akce blíží a pozvánky neodešly
  (nebo čeká změna k odeslání). Po rozeslání se úkol sám uzavře. 0 = nepřipomínat.
- **Termíny opakovaných akcí potvrzovat** – každý blížící se termín opakované akce se založí jako samostatná událost
  ve stavu **K potvrzení** a organizátor dostane úkol **Potvrďte termín**. Pozvánky jdou poslat až po **Potvrdit termín**.
- **E-mail pro odpovědi** – na tuto adresu přijde e-mail při každé odpovědi na pozvánku.

Připomínky vytváří denní dávka **Kalendář – připomínky organizátorům** (Systém → Dávky).

## Účastníci a skutečná účast

Každý pozvaný je na události v mřížce **Účastníci** (osoba z adresáře se najde podle e-mailu ze seznamu nebo kontaktů).
Vidíte, komu pozvánka odešla, kdo odpověděl a jak, u částečné účasti příjezd a odjezd. Opakované rozeslání účastníky
nezdvojí a odpovědi zůstanou. Kdo přišel bez pozvánky, přidejte do mřížky ručně.

**Účastník bez e-mailu** nedostane poštu, ale stránku pozvánky má taky. Otevřete jeho řádek a v poli **Odkaz na pozvánku**
dejte **Kopírovat** (nebo **WhatsApp** – otevře se rovnou s textem pozvánky a odkazem) a pošlete mu ho, jak jste zvyklí.
Odkaz vede na stejnou stránku jako tlačítko v pozvánce: zadá účast a výdaje. Odkaz je klíč, takže patří jen jemu.

**Kdo nechce e-maily**, má v adresáři (Subjekt → Kontakty) pole **Komunikace**: E-mail, WhatsApp, SMS, Pošta, Osobně…
Prázdné nebo způsob se zaškrtnutým **Odesílat e-mailem** = pozvánky i vyúčtování mu chodí. Způsob bez zaškrtnutí =
e-mail z události nedostane; po **Poslat pozvánky** a **Poslat vyúčtování** se vypíše, komu máte odkaz poslat sami.
Po odeslání odkazu mu v mřížce přepněte **Pozvánka** na Odesláno. U účastníka s kontaktní osobou rozhoduje Komunikace
té osoby. Způsoby upravíte v [Způsobech komunikace](/gab/commChannel) (Adresář → Nastavení).

Při vyúčtování akce: **Účast podle odpovědí** předvyplní **Skutečnou účast** (Byl / Byl částečně / Nebyl) podle odpovědí –
jen tam, kde ještě nic není. Pak opravte, kdo se přihlásil a nepřišel, nebo naopak.

## Výdaje akce a vyúčtování

V události v sekci **Výdaje a vyúčtování** nastavíte:

- **Dělení výdajů**: rovným dílem, nebo podle dnů účasti (příjezd–odjezd účastníka).
- **Portál pro výdaje**: *Firemní* (běžný Portál organizace) nebo *Vlastní pro akci* (Portál s logem a pozadím akce).
- **Finanční dimenze**: výchozí dimenze dokladů akce. Doklady z Portálu je dostanou na řádky přijaté faktury.
- **Výpočet jízdného**: *Podle zákona* = **Sazba za km** z vyhlášky (základní náhrada) + palivo, jako cestovní náhrady;
  *Mezi přáteli* = skutečné palivo + **Opotřebení za km** (pneumatiky, olej, servis; obvykle 1–1,50 Kč, dodávka 1,50–2 Kč).
  **Cena paliva (Kč/l)** se předvyplní řidiči, ten ji může přepsat skutečnou z účtenky. Změna výpočtu nebo sazeb přepočte
  jízdy, jejichž faktura řidiči ještě není zaúčtovaná. Výchozí výpočet, sazby a cenu paliva nové akce nastavíte
  v **Adresář → Nastavení → Parametry adresáře**; sazby a palivo nabízí akce naposledy zadané, jinak z parametrů.

**Založit účastníkům dodavatele a odběratele** připraví účastníkům karty v adresáři (profil ZAM) a přístup do Portálu.
Pozvánka pak obsahuje tlačítko **Zadat výdaj**: otevře stránku pozvánky účastníka rovnou se zápisem výdaje, bez
přihlašování. Portál zůstává pro ty, kdo ho používají (přihlášení e-mailem a kódem).

**Přímo na stránce pozvánky** (odkaz z e-mailu, bez přihlášení) účastník po potvrzení účasti zapíše **výdaj** (za co,
den, částka, měna, účtenky — i víc souborů najednou) nebo **jízdu autem** (trasa, km, spotřeba z technického průkazu,
cena paliva — předvyplní se cena z akce, jde přepsat skutečnou z účtenky). **Za koho** vybere v zaškrtávacím seznamu.
Výdaj v cizí měně se přepočte kurzem ČNB ke dni výdaje. Účtenky účastníka s dodavatelem se stanou dokladem ke zpracování
(jako z Portálu), jinak jsou přílohou výdaje. Své výdaje vidí v přehledu a dokud je organizátor nezpracuje, může je
smazat. Stránku si přidá na plochu telefonu a vrací se k ní jedním klepnutím. Výdaje jde zapisovat i po akci (do 90 dnů),
dokud organizátor nevystaví **pohledávky** vyúčtování — pak už je nebere ani stránka pozvánky, ani Portál.

Při vyúčtování se u výdaje se zpracovanou účtenkou (přijatá faktura) dělí **částka faktury**, ne ručně napsaná — proplácí
se totiž faktura.

V Portálu účastník vybere akci, zadá částku, za co a **za koho** platil: za všechny účastníky, nebo jen za vybrané.
Přiloží sken dokladu. Vznikne doklad ke zpracování, který se zalistuje na dodavatele účastníka k proplacení, a výdaj
v záložce **Výdaje** akce. Výdaje může zapsat i pořadatel ručně (bez plátce = zaplatila organizace).

Výdaj jen za někoho: v detailu akce vyberte výdaj a klikněte **Za koho…** (nebo v detailu výdaje **Vybrat…**) — seznam
účastníků akce se zaškrtnutím (Vše / Nic; kdo má Neúčast, se nenabízí); uložení doplní a odebere řádky a zruší Za všechny.

**Koeficient nákladů** u účastníka (záložka Účastníci) říká, jakou část výdajů nese: 1 = celou, student 0,75, dítě
6–15 let 0,5, do 6 let 0,25. Jídlo, pití a palivo se dělí podle koeficientů; jízdenky a vstupné označte u výdaje
**Všichni stejně** (na stránce pozvánky zaškrtávátko v dialogu) a zaplatí je každý stejně. Podíly účastníků (Zaplatil / Podíl / Rozdíl) se přepočítají
samy po každé změně výdaje, Za koho, účasti, koeficientu nebo nastavení akce — dokud nejsou vystavené pohledávky.
Nový výdaj zadaný v aplikaci: po odškrtnutí Za všechny se rovnou objeví seznam účastníků k zaškrtnutí. **Dělení** u výdaje (předvyplní se z akce): rovným dílem (jízdenka),
podle dnů účasti (strava na celou akci), nebo jen přítomní v den výdaje (nákup na jeden den). Účast vybraným najednou
nastaví **Potvrdit účast** / **Nebyl(a)** v záložce Účastníci; prázdný příjezd a odjezd se doplní z akce.

**Jízda autem (cestovní náhrada).** Když má akce sazbu za km, účastník v Portálu vybere **Jízdu autem** a zadá trasu,
ujeté km a spotřebu auta z technického průkazu. Náhrada = km × sazba za km + km × spotřeba / 100 × cena paliva.
Jízda se zapíše jako výdaj druhu *Jízda autem* a dělí se mezi účastníky jako ostatní výdaje. Řidič dostane koncept
přijaté faktury k proplacení (účet 512, bez DPH), se kterou počítá i zápočet. Pořadatel může jízdu zapsat i sám
(druh Jízda autem, plátce = řidič). Změna km přepočte částku i koncept faktury; zaúčtovanou jízdu změnit nejde.

**Rozúčtovat** spočte každému účastníkovi **Zaplatil**, **Podíl** a **Rozdíl** (kladný = dostane zpět, záporný = doplatí).
Výdaj za všechny se dělí mezi účastníky se skutečnou účastí Byl / Byl částečně; dokud účast nikdo nezadal, podle
odpovědi na pozvánku. **Vystavit pohledávky** založí každému účastníkovi s podílem koncept vydané faktury na jeho podíl.
Fakturu zkontrolujte, zaúčtujte a pošlete e-mailem s QR platbou.

**Nákupní seznam** (u akce zapnout Nákupní seznam; potřebuje výdaje na stránce pozvánky): účastníci na stránce pozvánky
zapisují, co koupit — co, kolik, jednotka, kde (obchod ze seznamu, nový obchod nebo Kdekoli; obchod není povinný)
a **Za koho**: za všechny, **Jen pro sebe** (osobní věc, zaplatí si ji sám), nebo **jmenovitě vybraní** účastníci
(pivo jen pro ty, kdo ho pijí). Za koho jde u položky opravit, dokud není spárovaná s účtenkou — mění to žadatel
nebo ten, kdo nakupuje. Žádanky se skládají do seznamů podle obchodu (v detailu akce Nákupní seznamy a Žádanky),
ke společné položce jde přidat **+1**. Kdo jde nakupovat, se u obchodu přihlásí **Koupím to**, odškrtává a nahraje
**účtenku k seznamu**. Po vytěžení se položky účtenky samy spárují s žádankami podle textu: osobní žádanka dá položce
dělení **Jen žadatel** (Rozdělit podle položek pak udělá výdaj jen za něj), co na účtence chybí, je **Na účtence není**.
Žádanka za jmenovitě vybrané dá položce dělení **Vybraní** a Rozdělit podle položek z ní udělá výdaj právě za ně.
**Bez účtenky** jde u obchodu zapsat **ceny po položkách** — vznikne výdaj nakupujícího s položkami, každá se svým
Za koho, takže vyúčtování vyjde stejně jako s účtenkou.
Párování jde zopakovat akcí **Spárovat s účtenkou** u obchodu. U skutečného dodavatele (řeznictví na objednávku) vyplňte
u obchodu Dodavatele a **Vytvořit objednávku** založí objednávku v nákupu s řádky žádanek (ceny doplňte).

**Položky účtenky** (v detailu výdaje): **Načíst položky účtenky** převezme řádky vytěžené účtenky s cenou včetně DPH
(zálohy na obaly a vratné lahve se poznají samy); bez vytěžení je jde zapsat ručně. U akce s vyúčtováním Deníkem se
účtenka ze stránky pozvánky jen vytěží (doklad „Jen vytěžit“, nezalistuje se) a položky se k výdaji načtou samy. U každé položky nastavte **Dělení**:
Všichni (zůstane ve výdaji), Jen plátce (osobní nákup), Vybraní, nebo Záloha na obal (platí a zpět dostane plátce). U Jen plátce a Záloha na obal jde ve sloupci **Za koho** vybrat jiného účastníka (zálohy na pivo za toho, kdo ho pil) — oddělí se do jeho vlastního výdaje.
**Rozdělit podle položek** oddělí položky, které nejsou za všechny, do samostatných výdajů se stejnou účtenkou (u výdaje
„vybraní“ doplňte Za koho) a původní výdaj o ně zmenší. Smazáním odděleného výdaje se rozdělení vrátí. Kdo lahve
vrátil za ostatní, zapíše vrácené zálohy jako výdaj se zápornou částkou.

**Typ vyúčtování** akce (výchozí v Adresář → Nastavení → Parametry adresáře): **Faktura** = postup výše (pohledávky,
zápočet). **Deník** = soukromé osoby bez faktur: jízdy ani nahrané účtenky nezakládají doklady, **Vyúčtovat** sestaví
jeden deník akce — každý účastník jedním řádkem se svým čistým rozdílem (kdo doplácí = odběratel Má dáti, komu se vrací
= dodavatel Dal) proti účtu vnitřního zúčtování (395, Parametry adresáře) a s vlastním variabilním symbolem. Chybějící
odběratele a dodavatele založí samo. Saldo účastníků jde na jiné pohledávky a závazky (378 / 379, Parametry adresáře),
ne mezi obchodní partnery. Deník zkontrolujte a zaúčtujte; nezaúčtovaný se dalším Vyúčtovat sestaví znovu.
Od Vyúčtovat se podíly samy nepřepočítávají a výdaje ze stránky pozvánky nejdou zapsat.

**Zrušit vyúčtování** akci zase otevře: účastníci mohou na stránce pozvánky zadávat výdaje a upravovat nákupní seznam,
nezaúčtovaný deník vyúčtování a nepotvrzené převody se smažou (potvrzené platby zůstanou). Totéž udělá smazání deníku
vyúčtování. Zaúčtovaný deník je potřeba nejdřív odúčtovat. Po doplnění výdajů akci vyúčtujte a pošlete vyúčtování znovu.

**Poslat vyúčtování** pošle každému účastníkovi s podílem e-mail: výdaje akce, jeho podíl, co zaplatil, a buď doplatek
s QR platbou na účet organizace (Parametry adresáře → Účet pro doplatky, jinak výchozí účet firmy) s jeho variabilním
symbolem, nebo částku, kterou dostane zpět. Stejné vyúčtování vidí na stránce pozvánky. Platby z výpisu se spárují
podle variabilního symbolu, vrácení zaplatíte platebním příkazem (Navrhnout úhrady).

**Placení vyúčtování** (u Deníku, výchozí v Parametrech adresáře): **Přes organizaci** = postup výše. **Vzájemně** =
peníze jdou přímo mezi účastníky: Vyúčtovat navrhne nejmenší počet převodů (záložka Vzájemné platby — kdo komu kolik).
Kdo dostává peníze, zadá číslo účtu na stránce pozvánky nebo v Portálu u výdaje akce, kdykoli už před vyúčtováním
(uloží se k jeho kartě v adresáři); kdo platí, vidí QR platbu
na jeho účet. Zaplacení potvrdí plátce nebo příjemce tlačítkem na stránce pozvánky, případně organizátor akcí
**Potvrdit platbu** u převodu. Potvrzený převod se zapíše do deníku vzájemných plateb akce jako zápočet (závazek příjemce
proti pohledávce plátce přes 395) — zaúčtujte ho po deníku vyúčtování. Další Vyúčtovat potvrzené převody ponechá
a zbytek rozdělí znovu.

## Export a import .ics

V detailu kalendáře **Exportovat .ics** stáhne všechny události (pro import do Google či Outlooku),
**Importovat .ics** načte soubor z jiného kalendáře. Opakovaný import téhož souboru události aktualizuje.
Upravené a zrušené jednotlivé výskyty opakované řady se z cizího kalendáře nepřenáší.
