---
title: Prodejní objednávka a záloha
module: ar
objects: ar.order, ar.orderLine, ar.advance, ar.taxDoc, ap.taxDoc
order: 20
summary: Objednávka → záloha → platba → daňový doklad k platbě → faktura s odpočtem zálohy.
---
## Objednávka

1. [Prodejní objednávky](/ar/order) → **Nový**, vyberte odběratele. Objednávka se uloží a dostane číslo.
2. Přidejte **řádky objednávky** (položka, množství, cena).
3. **Potvrdit** – se zapnutým Skladem se zboží zarezervuje.

## Záloha (když ji chcete)

1. Na objednávce **Vystavit zálohu** – vznikne [zálohová faktura](/ar/advance) na celou částku; částku můžete v záloze snížit.
2. **Tisk / PDF** zálohy = výzva k platbě s QR kódem. Do účetnictví zatím nic nejde.
3. Platbu spáruje **bankovní výpis** podle variabilního symbolu (viz [Banka měsíčně](/help/banka-vypisy)). Zaúčtuje se na účet záloh 324.
4. U plátce DPH vznikne s platbou **daňový doklad k přijaté platbě** (řada DZ) jako samostatný doklad v agendě [Daňové doklady k přijatým platbám](/ar/taxDoc): základ a daň z přijaté částky k datu platby, zaúčtovaný a v přiznání. Tisknete ho z dokladu.

## Daňový doklad k platbě

Doklad vzniká sám při úhradě zálohy, ale dá se vystavit i ručně: **Nový** → vyberte zálohu (partner, variabilní symbol, měnu i sazbu převezme) a zadejte přijatou částku. Základ a daň se dopočítají.

- **Zaúčtovat** pošle daň do hlavní knihy (324 / 343 u odběratelů, 343 / 314 u dodavatelů) a do přiznání. Zaúčtovaný doklad je zamčený.
- V **nulové sazbě** (přenesená daňová povinnost, osvobozené plnění) zůstane doklad **evidovaný**: daň se z přijaté platby nepřiznává, doklad slouží jen jako potvrzení platby a do přiznání nejde.
- Stejnou agendu mají i [závazky](/ap/taxDoc) – tam se eviduje daňový doklad, který k zaplacené záloze pošle dodavatel (číslo dodavatele zapište do pole Číslo dokladu dodavatele).

## Faktura

1. Na objednávce **Vytvořit fakturu** – převezme řádky a sama si doplní uhrazenou zálohu.
2. Fakturu **zaúčtujte**. Záloha se odečte i s její DPH (324 a 343 proti 311), faktura ukáže „Odečtená záloha“ a zbývá uhradit jen rozdíl.

> Faktury a zálohy objednávky najdete tlačítky v horní liště objednávky – jsou aktivní, jen když nějaké existují.

## Na co si dát pozor

- Vyfakturovanou objednávku nejde měnit. Když smažete koncept faktury, objednávka se vrátí k fakturaci.
- Záloha musí být ve stejné měně jako faktura.
- Úhradu zálohy zatím páruje jen banka (ne pokladna).
