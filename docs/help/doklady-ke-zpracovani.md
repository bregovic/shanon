---
title: Přijaté doklady – načtení z PDF, fotky nebo ISDOC
module: int
objects: int.document, int.documentLine
order: 10
video: 03-prijata-faktura
summary: Nahrání faktur a dalších dokladů, vytěžení, kontrola, založení dodavatele a zalistování do agendy.
---
## Co umí

- **ISDOC** (`.isdoc`, `.isdocx` nebo PDF s vloženým ISDOC) se přečte přesně a zdarma, bez vytěžování.
- **PDF bez ISDOC a fotky** se vytěží přes napojení *Vytěžování dokladů* (OpenAI) v [Integraci](/int/connection). Pro zkoušení stačí zapnout [Testovací prostředí](/int/test-env).

## Postup

1. [Načíst doklady](/int/doc-import) (také z menu Dodavatelé). Zvolte **Zalistovat jako** (nebo nechte *Rozpoznat*) a nahrajte soubory – i víc najednou.
   Nahrání jen uloží soubory; vytěžení, kontrola a workflow proběhnou na pozadí, takže nemusíte čekat a můžete pracovat dál.
   Stav dokladu se po chvíli změní v seznamu Doklady ke zpracování.
2. Každý soubor se objeví v [Dokladech ke zpracování](/int/document) se stavem:
   - **Připraveno** – vše sedí, lze zalistovat (chybějící dodavatel s IČO / DIČ se při zalistování založí sám),
   - **Ke kontrole** – výhrada ve sloupci *Výhrady* (nejisté vytěžení, chybí IČO i DIČ, nesedí součty, duplicita…),
   - **Nový** s důvodem ve *Zprávě* – vytěžování je teď nedostupné (chybí napojení nebo klíč, vyčerpaný denní limit,
     výpadek služby). Doklad počká, dávka ho zkusí vytěžit znovu a původce dostane úkol; údaje jde doplnit i ručně,
   - **Chyba** – vytěžení dokladu se nepovedlo (zkuste **Vytěžit** znovu).
   - **Zamítnuto** – doklad nebude zpracován. Při zamítnutí jde zapsat důvod, uloží se do *Zprávy* dokladu.
3. Otevřete doklad, porovnejte ho s originálem vedle formuláře (tlačítko **Originál** ho skryje nebo ukáže), opravte údaje
   nebo řádky a dejte **Zkontrolovat**.
4. **Zalistovat** – chybějícího dodavatele / odběratele založí z registru (ARES podle IČO, VIES podle DIČ, jinak z vytěžených
   údajů) a vznikne koncept faktury, zálohy nebo objednávky s řádky, DPH a přiloženým souborem.
5. Když koncept ve fakturách (zálohách, objednávkách) smažete, doklad ke zpracování přejde do stavu **Smazáno**.
   Jde znovu **Vytěžit** a zalistovat.

## Automatické zpracování (workflow)

Po vytěžení převezme doklad [workflow](/wf/definition) **WF-DOKLADY**: připravený doklad (ISDOC nebo vytěžení bez
výhrad) se zalistuje sám i se založením partnera. Když údaj chybí nebo je nejistý, dostane úkol **Doplnit údaje** ten,
kdo doklad nahrál (portál → odpovědná osoba portálu, dávka → odpovědná osoba z Parametrů integrace), jinak vlastník firmy. Po doplnění
údajů dejte u úkolu **Hotovo** – doklad se znovu zkontroluje a zalistuje; nebo ho zalistujte ručně. Doklady z
dodavatelského portálu se samy nezalistují. Na vzniklou přijatou fakturu pak naváže schválení (viz [Úkoly](/help/workflow)).

> Dávka *Vytěžení a kontrola nových dokladů* běží každých 15 minut: vytěží nové doklady a předá workflow i vytěžené
> doklady, které ho ještě nemají.

## Duplicity

Doklad se zastaví *Ke kontrole* s odkazem na nalezený doklad, když

- je nahraný **stejný soubor** (i pod jiným názvem),
- stejný dodavatel už má fakturu se **stejným číslem** – pomlčky, mezery a úvodní nuly nerozhodují,
- stejný dodavatel (nebo dodavatel bez IČO a DIČ) má doklad se **stejnou částkou a datem**. U ISDOC, kde je číslo jisté, se
  dva doklady s různým číslem za duplicitu nepovažují.

Tentýž doklad **Zamítněte**. Když jde opravdu o dva nákupy, **Zalistujte** ho ručně.

## Účet a odpočet podle minula

Řádky přijaté faktury převezmou **nákladový účet** a **nárok na odpočet** z posledních zaúčtovaných faktur téhož dodavatele podle
popisu řádku (bez čísel). Neznámý popis dostane účet jen tehdy, když dodavatel účtuje všechno na jediný. Opravou a zaúčtováním
faktury se pravidlo změní pro příště.

## Na co si dát pozor

- Vytěžené údaje vždy zkontrolujte – hlavně datum zdanitelného plnění a sazby DPH.
- Napojení OCR má denní limit dokladů (u testovacího 30).
- Zahraniční registrační číslo (např. „HRB 2367“) se do IČO nepřevezme; cena za kus, která nedá částku řádku na haléře
  (balení po 10 ks), se zalistuje jako 1 × částka řádku a množství s cenou zůstane v popisu.

## Založit partnera a ověřit ho v registru

IČO / DIČ nového partnera se ověří v registru hned po vytěžení, nesoulad je vidět jako výhrada.

Chybějícího dodavatele (u vydaných dokladů odběratele) jde založit ještě před zalistováním tlačítkem **Založit partnera**
(i pro víc vybraných dokladů v seznamu):

- s IČO se ověří v **ARES** (název, sídlo, DIČ), u plátce DPH i spolehlivost a zveřejněné účty v registru plátců;
- se zahraničním DIČ ve **VIES** – když VIES název nezveřejňuje (Německo), doplní se název a adresa z dokladu;
- když registr pod IČO / DIČ vede **jinou firmu** (špatně přečtené IČO), partner se nezaloží a Shanon napíše, koho registr
  vede – opravte IČO na dokladu;
- když ho registr nenajde nebo doklad IČO ani DIČ nemá, založí se z údajů dokladu (i s adresou) a Shanon upozorní, ať ho
  zkontrolujete v [adresáři](/gab/subject). Nespolehlivého plátce DPH ohlásí taky.

Partner s DIČ z jiného státu EU dostane skupinu DPH **EU** (odběratel z EU bez DIČ **EUNP**), partner mimo EU **ZAH**.
Faktura z EU bez DPH (pořízení zboží) pak při zalistování dostane u řádků s položkou kód samovyměření podle položky
(materiál → PEUZ21): daň přiznáte na ř. 3 a uplatníte na ř. 43, částka faktury zůstane bez daně.

Doklad se pak znovu zkontroluje a napojí na nového partnera. Bez IČO i DIČ se partner dohledá podle přesného názvu,
jen když je v adresáři jediný.

## Účty řádků: materiál a služby

Vytěžení u každého řádku pozná **druh řádku** – *Materiál* (materiál, zboží, díly, elektronika, nábytek a doprava k nim) nebo
*Služba* (práce, oprava, nájem, telefon, poradenství…). Druh jde na řádku dokladu ke zpracování změnit.

V [Parametrech integrace](/int/parameters) nastavte **Položku pro materiál** (např. položka ve skupině s nákladovým účtem
501 Spotřeba materiálu) a **Položku pro služby** (skupina s účtem 518). Zalistovaná přijatá faktura dá řádkům položku podle
druhu – účet a DPH převezme ze skupiny položek, popis řádku zůstane z dokladu. Bez nastavení (nebo bez druhu) dostane řádek
účet ze skupiny dodavatele (obvykle 518).

Kdo doklady zpracovává, potřebuje v roli právo na **Doklady ke zpracování** (`int.document`) a jejich řádky
(`int.documentLine`) – jinak modul Integrace vůbec neuvidí.

## Přenesená daňová povinnost (PDP)

Faktura v režimu PDP (§ 92a – stavební a montážní práce, šrot…) uvádí sazbu, ale DPH 0 – daň přiznáváte vy.

- Vytěžení i ISDOC to poznají (text „daň odvede zákazník“, „§ 92a“, příznak v ISDOC) a zaškrtnou **Přenesená daňová
  povinnost**. Doklad se sazbou a nulovou DPH bez příznaku skončí **K kontrole** – příznak zaškrtněte, nebo opravte DPH.
- Zalistování dá faktuře skupinu DPH **PDP** a řádkům položku DPH podle sazby – kód (PPDP21, PPDP12) určí kombinace skupin.
  Faktura je bez daně, při zaúčtování se daň přizná na ř. 10 / 11 a uplatní nárok na ř. 43 / 44, v KH oddíl B.1.
- Kód předmětu plnění pro KH (výchozí 4 = stavební práce) jde změnit na řádku faktury (např. 5 = šrot).
- Když se celkem zalistovaného konceptu liší od dokladu o víc než 1 Kč, Shanon upozorní a hlášku nechá u dokladu.

## Druh dokladu a úhrada při nahrání

V **Načíst doklady** (i v aplikaci Portál) jde rovnou zvolit:

- **Druh dokladu** — faktura, účtenka, dar (nebo *Rozpoznat* podle obsahu; volba má přednost před vytěžením);
- **Úhrada** — *K zaplacení* (navrhne se do platebního příkazu), *Zaplaceno* (firemní karta, hotovost — do příkazu nepůjde),
  *Placeno zaměstnancem* (vyberete zaměstnance, doklad se zalistuje na jeho dodavatele pro proplácení). Uživateli se předvolí
  zaměstnanec se stejným e-mailem (nebo naposledy zvolený).
  Každému uživateli se předvolí jeho **poslední volba** (úhrada i zaměstnanec). Kdo ještě nevolil, dostane předvolbu
  z **[Parametrů integrace](/int/parameters)** (Integrace → Nastavení), pole **Výchozí úhrada načtených dokladů** – např.
  *Zaplaceno*; prázdné = *K úhradě*. Doklady z portálů a pošty se tímto polem neřídí.

Stav úhrady se přenese na přijatou fakturu (pole *Úhrada*) a jde tam změnit.

## Role Pokladník a Pracovník

Výchozí role organizace (Správa systému → Role): **Pokladník** smí jen pokladnu a po přihlášení se dostane rovnou do pokladny,
**Pracovník** smí jen nahrávat doklady a po přihlášení vidí rovnou *Načíst doklady*. Úvodní stránku role nastavíte v poli
**Úvodní stránka** (např. `/kasa`); správci firmy a superuživatel začínají vždy na přehledu.
