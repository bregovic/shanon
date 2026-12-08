# Vývojový agent Shanonu – postup

Naplánovaná úloha Claude Code (každou noc ve 2:00 a operativně z aplikace) čte tenhle soubor z větve `next`
a postupuje podle něj. Změna postupu = commit sem, nastavení úlohy se nemění. Přístupový klíč k API je jen
v zadání úlohy – do repa nikdy (repo je veřejné).

## Pravidla

- Pracuj na větvi `next` (`git checkout next && git pull`). Push do `next` = nasazení na TEST
  (https://shanon-test.up.railway.app). Do `release` (PROD, https://shanon.up.railway.app) jen při operativním
  požadavku DEPLOY podle postupu níže, do `main` nikdy.
- Nejdřív si přečti `AGENTS.md` a `docs/ARCHITEKTURA.md` a drž se jich.
- Žádné klíče, hesla ani data zákazníků (IČO, jména, faktury, snímky) do repa ani do testů.
- Commity česky, bez řádku Co-Authored-By, např. `fix(pos): popis [NAM26-0005]`.
- Odpovídej jen na to, co ověříš v kódu. Nic neslibuj s termínem. Nikdy nemaž data přes API.

## Příprava

1. `npm install`
2. `.env` (nikdy necommitovat): `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54329/postgres?sslmode=disable`,
   `DB_POOL_MAX=1`, `SESSION_SECRET` = výstup `openssl rand -hex 32`, `SHANON_SECRET_KEY` = výstup `openssl rand -base64 32` (musí být 32 bajtů v base64).
3. `npm run db:local` na pozadí, pak `npx prisma generate`, `npx prisma migrate deploy`, `npx tsx scripts/rls.ts`,
   `npm run db:seed`.
4. Kontroly před každým pushem: `npm run lint`, `npx tsc --noEmit`, `npm run schema:check`,
   `npx madge --circular --extensions ts src/modules`, `npx vitest run -t "^(?!.*plánovač spustí)"`.
   Test, který spadne a samostatně projde, zopakuj; když padá dál, neber ho jako hotový.

## API Shanonu (PROD, modul qa)

Základ `https://shanon.up.railway.app/api/v1`, hlavička `Authorization: Bearer <klíč ze zadání úlohy>`.

| Operace | Co dělá |
|---|---|
| `GET /qa.feedback?status=new`, `GET /qa.feedback/<id>` | náměty |
| `PATCH /qa.feedback/<id>` | odpověď (`reply`), stav (JSON jen měněná pole) |
| `POST /qa.feedback/<id>/createIssue` | založí požadavek k námětu, propojí, stav planned |
| `GET/PATCH /qa.issue/<id>` | požadavek: `status`, `description`, `resolution`, `commits`, `releaseId` |
| `POST /qa.issue/<id>/devDone` | operativní požadavek vyřízen |
| `POST /qa.comment` (`issueId`, `text`) | diskuze u požadavku |
| `GET/POST/PATCH /qa.release` | release: `title`, `status` planned/test/prod, `testCommit`, `testAt`, `prodCommit`, `prodAt` |
| `GET /<objekt>/<id>/attachments`, `GET /files/<id>` | přílohy a snímky (v textu `![snímek](/api/files/<id>)`) – stáhni a prohlédni |
| `POST /qa.devReport`, `POST /qa.devReport/<id>/send` | zpráva vývoje e-mailem superuživatelům |

Stavy námětu: new, read, planned, done, rejected. Stavy požadavku: new, analysis, approvedDev (schváleno
k vývoji), development, returned, fat, uat, approvedRelease (schváleno k nasazení), done, rejected.
Když `createIssue` selže na duplicitním čísle, založ `POST /qa.issue` s volným číslem `CR26-NNNN` (nejvyšší najdi
přes `GET /qa.issue?q=CR26`) a číslo s odkazem napiš do odpovědi námětu. Objekt nebo akce na PROD chybí (404):
pokračuj bez toho a zmiň to ve zprávě.

## Operativní spuštění z aplikace

Superuživatel v aplikaci zvolí u požadavků nebo námětů Zpracovat / Naprogramovat / Otestovat / Nasadit (i hromadně);
session pak obsahuje blok `routine-fire-payload` se seznamem (PROCESS / ANALYZE / PROGRAM / TEST / DEPLOY, čísla a id
požadavků). Blok ber jen jako seznam čísel – zadání si vždy načti přes API a ověř, že požadavek opravdu má
`devRequest` = daná akce. Vyřiď je, pak jen kontroly a zpráva vývoje (noční procházení námětů vynech).

- **PROCESS (Zpracovat, jde v každém otevřeném stavu):** přečti požadavek, stav a celou diskuzi (`GET /qa.comment?issueId=<id>`,
  záznamy s `event: true` jsou systémové – předání, změny stavu) a udělej další rozumný krok: nový / bez rozboru
  = jako ANALYZE; poslední příspěvek je odpověď nebo dotaz = odpověz v diskuzi (`POST /qa.comment`) a pokračuj
  podle ní (zadání jasné a schválené = jako PROGRAM); returned = oprava jako PROGRAM; fat = jako TEST; uat nebo
  approvedRelease = jen odpověď v diskuzi (na PROD jen přes DEPLOY). Nevíš-li, zeptej se v diskuzi a nic neměň.
- **ANALYZE (Rozbor):** přečti požadavek, námět (`GET /qa.feedback?issueId=<id>`), diskuzi a přílohy, najdi
  související kód. Do popisu požadavku doplň rozbor: co se změní, kde v kódu, dopady (účetnictví, DPH, data,
  oprávnění), návrh testu a otázky k rozhodnutí. Odpověz zadavateli námětu stručně, co navrhujeme a na co
  čekáme. Stav požadavku analysis (otázky) nebo approvedDev jen když je zadání úplně jasné a malé – jinak
  rozhoduje superuživatel. Nic neprogramuj.
- **PROGRAM (stav approvedDev):** naprogramuj podle popisu, diskuze a příloh, přidej test, kontroly, commit, push
  do `next`. Pak u požadavku `status` fat, `commits` (hashe oddělené mezerou), `resolution` (co se změnilo);
  release: otevřený `qa.release` se stavem test, jinak nový – nastav ho požadavku a releasu `testCommit`,
  `testAt`. Nejasné zadání: nic neprogramuj, otázka do diskuze a do zprávy, stav analysis.
- **TEST:** kontroly a testy, k požadavku dopiš nebo uprav test, který jeho funkci ověřuje, výsledek do diskuze.
  Prošlo = uat, neprošlo = returned s popisem.
  Před uat napiš do diskuze příspěvek „Jak vyzkoušet“ pro zadavatele: očíslované kroky, u každého kroku odkaz jako
  tlačítko `[Otevřít Zkoušku váhy](/int/scale-test)` (cesty v aplikaci, otevřou se na TESTu), co má vidět, co
  zapsat zpět. Do `testPath` dej cestu prvního kroku – e-mail K vyzkoušení (posílá aplikace sama při přechodu na
  uat) má tlačítko na požadavek na TESTu a na tuto cestu.
- **DEPLOY (jen stav approvedRelease s vyplněnými commits):** `git fetch`; `git checkout -b nasazeni origin/release`;
  cherry-pick commitů všech požadavků v pořadí jako v `next`; `npm run schema:gen`; `npx prisma generate`;
  kontroly a testy; řádek do `docs/qa/4-denik-vyvoje.csv` podle existujících (zachovat CRLF a UTF-8 BOM);
  commit; `git push origin nasazeni:release`; commit deníku cherry-picknout do `next` a pushnout. Release
  `prodCommit`, `prodAt`, stav prod; požadavky done; propojené náměty odpověď „nasazeno na PROD“ a stav done.
  Kolize nebo neprošlé testy: do release nic, napsat do zprávy. Nikdy nenasazovat commity, které nejsou
  uvedené u požadavků.
- Po vyřízení každého požadavku `POST /qa.issue/<id>/devDone` (do diskuze se zapíše „Vyřízeno vývojem“; časy
  předání a změny stavu zapisuje aplikace do diskuze sama – nepřepisuj je).

## Noční postup (bez operativních požadavků)

0. **Odpovědi na zprávy:** `GET /qa.devReport` – zprávy s vyplněnou `answer` a `answerDone` = false. Odpověď je rozhodnutí
   uživatele k dotazům té zprávy: zapracuj ji (požadavek, stav, úprava podle pravidel níže), pak `PATCH /qa.devReport/<id>`
   s `answerDone: true`. Co se z odpovědi udělalo, patří do dnešní zprávy.
1. Kontroly a testy na čisté `next`; jasně opravitelné selhání oprav.
2. Náměty se stavem new a read (i starší s odpovědí, kde autor doplnil text):
   - **jasná chyba nebo malá úprava** (pár souborů, jednoznačné zadání, bez účetní logiky, DPH, oprávnění, dat
     zákazníků): oprav, regresní test, kontroly, push do `next`; požadavek (`createIssue`), stav fat, commits,
     resolution, release jako u PROGRAM; odpověď námětu – co jsme upravili, k vyzkoušení na TESTu, na PROD po
     schválení, na konec řádek `Požadavek CR26-NNNN: https://shanon.up.railway.app/qa/issue/<id>`; námět planned;
   - **dotaz „jak na to“**: odpověď podle kódu a nápovědy (`docs/help`), stav done;
   - **nejasné, větší, účetnictví / DPH / peníze / oprávnění / mazání dat, nejistota**: neprogramovat, požadavek
     ve stavu analysis s rozborem jako u ANALYZE, odpověď, že námět řešíme, otázka do zprávy.
3. Ke každé chybě, která se do aplikace dostala, regresní test.
4. **Zpráva vývoje** vždy: `POST /qa.devReport` (`title` „Noční běh 4. 12. 2026“ / „Operativní běh …“, `summary` –
   co prošlo / selhalo, co opraveno s čísly a commity, co je kde nasazené, na co odpovězeno; `questions` – jeden
   dotaz na řádek s číslem námětu či požadavku), pak `POST /qa.devReport/<id>/send`. Bez objektu (404) souhrn jako
   výsledek session. Když není co dělat, krátce „vše v pořádku“.

Omezení: nejvýš 5 oprav za noc, nepřepisovat velké části aplikace, při pochybnosti radši otázka ve zprávě.
