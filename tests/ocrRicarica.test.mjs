import test from "node:test";
import assert from "node:assert/strict";
import { estraiSchermata, estraiDaTesto, leggiNumero, estraiRicarica, normalizzaCampiRicarica, estraiJson, unisciCampi, costruisciPromptRicarica, CAMPI_RICARICA } from "../src/ocrRicarica.js";

test("numeri all'italiana: migliaia, virgola, punto", () => {
  assert.equal(leggiNumero("12.345"), 12345);
  assert.equal(leggiNumero("23,45"), 23.45);
  assert.equal(leggiNumero("1.234,5"), 1234.5);
  assert.equal(leggiNumero("0.45"), 0.45);
  assert.equal(leggiNumero(" 7 "), 7);
  assert.ok(Number.isNaN(leggiNumero("abc")));
});

test("schermata completa: tutti i campi", () => {
  const { campi } = estraiRicarica("ENEL X\n12/03/2027\nEnergia erogata 23,45 kWh\n0,45 €/kWh\nTotale € 10,55\nSOC 20% → 80%\n45.321 km");
  assert.deepEqual(campi, { data: "2027-03-12", kwh_eff: 23.45, prezzo_kwh: 0.45, pct_prima: 20, pct_dopo: 80, km: 45321, luogo: "ENEL X" });
});

test("kWh erogati e non i kW di potenza", () => {
  assert.equal(estraiRicarica("Potenza 11 kW\nEnergia 23,45 kWh").campi.kwh_eff, 23.45);
  assert.equal(estraiRicarica("Potenza 22 kW").campi.kwh_eff, undefined);
});

test("il prezzo si ricava da costo / kWh se non c'è il €/kWh", () => {
  const { campi } = estraiRicarica("Energia 20,00 kWh\nTotale 9,00 €");
  assert.equal(campi.prezzo_kwh, 0.45);
});

test("percentuali: con freccia, con due valori, con uno solo", () => {
  assert.deepEqual([estraiRicarica("da 15% -> 85%").campi.pct_prima, estraiRicarica("da 15% -> 85%").campi.pct_dopo], [15, 85]);
  const due = estraiRicarica("Batteria 90%\nInizio 25%").campi;
  assert.deepEqual([due.pct_prima, due.pct_dopo], [25, 90]);
  const uno = estraiRicarica("Batteria 80%").campi;
  assert.equal(uno.pct_prima, undefined);
  assert.equal(uno.pct_dopo, undefined);
});

test("km totali (odometro) e km parziali (trip)", () => {
  const { campi } = estraiRicarica("ODO 45.321 km\nTRIP 123,4 km");
  assert.equal(campi.km, 45321);
  assert.equal(campi.km_parziali, 123.4);
});

test("date: numerica, con mese in lettere, impossibile", () => {
  assert.equal(estraiRicarica("Data 5-1-27").campi.data, "2027-01-05");
  assert.equal(estraiRicarica("12 dic 2026").campi.data, "2026-12-12");
  assert.equal(estraiRicarica("31/02/2027").campi.data, undefined);
});

test("testo senza niente di utile: nessun campo", () => {
  assert.deepEqual(estraiRicarica("ciao come stai").campi, {});
  assert.deepEqual(estraiRicarica("").campi, {});
});

test("JSON da un'AI: nomi alternativi, stringhe, valori fuori scala ignorati", () => {
  const { campi, avvisi } = normalizzaCampiRicarica({ Data: "12/03/2027", stazione: "ionity", km_totali: "45.321", SOC_inizio: "20", soc_fine: 80, kwh: "23,45", prezzo: 0.49, extra: "boh" });
  assert.deepEqual(campi, { data: "2027-03-12", luogo: "IONITY", km: 45321, pct_prima: 20, pct_dopo: 80, kwh_eff: 23.45, prezzo_kwh: 0.49 });
  assert.equal(avvisi.length, 0);
  const sporco = normalizzaCampiRicarica({ pct_prima: 150, kwh_eff: "boh", prezzo_kwh: 40, data: "mai" });
  assert.deepEqual(sporco.campi, {});
  assert.equal(sporco.avvisi.length, 4);
});

test("JSON: % dopo non maggiore di % prima = avviso; null = campo assente", () => {
  const r = normalizzaCampiRicarica({ pct_prima: 80, pct_dopo: 30, kwh_eff: null, km: "" });
  assert.equal(r.campi.kwh_eff, undefined);
  assert.equal(r.campi.km, undefined);
  assert.match(r.avvisi.join(" "), /% dopo non è maggiore/);
  assert.equal(normalizzaCampiRicarica([1, 2]).avvisi.length, 1);
});

test("estraiJson: anche dentro un blocco di codice e con testo intorno", () => {
  assert.deepEqual(estraiJson('Ecco:\n```json\n{"km": 100}\n```\nfatto'), { km: 100 });
  assert.equal(estraiJson("nessun json"), null);
  assert.equal(estraiJson("{non valido"), null);
});

test("unisciCampi: la prima lettura ha la precedenza, la seconda riempie i vuoti", () => {
  assert.deepEqual(unisciCampi({ km: 1 }, { km: 2, kwh_eff: 3 }), { km: 1, kwh_eff: 3 });
});

test("il prompt per l'AI elenca tutti i campi del modulo", () => {
  const p = costruisciPromptRicarica({ luogo: "casa", prezzo: 0.27 });
  for (const c of CAMPI_RICARICA) assert.ok(p.includes(`"${c}"`), "manca " + c);
  assert.match(p, /SOLO con un JSON/);
  assert.match(p, /CASA/);
});

test("schermata 1: Chilometraggio totale -> km (anche con OCR sporco)", () => {
  assert.deepEqual(estraiSchermata("MGS5 EV\nMarca MG\nColore SILVER\nChilometraggio totale 11933 km\nSblocca"), { tipo: "km", campi: { km: 11933 } });
  assert.deepEqual(estraiSchermata("Chaiometraqgio totals 11.921 km").campi, { km: 11921 });
});

test("schermata 2: Batteria % -> pct_prima", () => {
  assert.deepEqual(estraiSchermata("Gestione del veicolo\nMGS5 EV\nBatteria Autonomia dell...\n77% 275km"), { tipo: "batteria", campi: { pct_prima: 77 } });
  assert.deepEqual(estraiSchermata("Gestione del veicolo\nMGS5 EV\n16% 50km").campi, { pct_prima: 16 });
});

test("schermata 3: Energia totale -> kwh_eff e data del tooltip (le date del periodo non contano)", () => {
  const txt = "Statistiche globali\nDa 2 dic 2026 FINO A 9 dic 2026\n40kWh\n4 Dic\n36,49kWh\n2 Dic 4 Dic 9 Dic\n36.49 kWh\nEnergia totale";
  assert.deepEqual(estraiSchermata(txt, 2026), { tipo: "energia", campi: { kwh_eff: 36.49, data: "2026-12-04" } });
  // senza tooltip: solo i kWh, la data resta quella predefinita
  assert.deepEqual(estraiSchermata("Statistiche globali\n36.49 kWh\nEnergia totale", 2026).campi, { kwh_eff: 36.49 });
});

test("estraiDaTesto: schermata nota usa solo le sue regole, altrimenti la lettura generica", () => {
  assert.equal(estraiDaTesto("Gestione del veicolo\n77% 275km").schermata, "batteria");
  assert.deepEqual(estraiDaTesto("Gestione del veicolo\n77% 275km").campi, { pct_prima: 77 });
  const g = estraiDaTesto("ENEL X 12/03/2027 Energia erogata 23,45 kWh");
  assert.equal(g.schermata, null);
  assert.equal(g.campi.kwh_eff, 23.45);
});

test("cruscotto: km dall'ODO e % batteria grande, senza % pwr né % dopo", async () => {
  const { estraiSchermata, estraiDaTesto } = await import("../src/ocrRicarica.js");
  const testo = "READY P NORMAL 35 % 138 km Dall'Ultima Ricarica 06:01 h:min 143.5 km 23 km/h 17.1 kWh/100km ODO 10978 km Lunga Pressione Ripristina 0 % pwr";
  const r = estraiSchermata(testo, 2026);
  assert.equal(r.tipo, "cruscotto");
  assert.deepEqual(r.campi, { km: 10978, pct_prima: 35 });
  assert.equal(estraiDaTesto(testo, 2026).campi.pct_dopo, undefined);
});

test("quadratini: trova le parole dei campi sulla foto del cruscotto", async () => {
  const { trovaCampiNelleParole } = await import("../src/ocrRicarica.js");
  const b = (x) => ({ x0: x, y0: 0, x1: x + 10, y1: 10 });
  const parole = [
    { text: "35", bbox: b(0) }, { text: "%", bbox: b(20) }, { text: "ODO", bbox: b(40) },
    { text: "10978", bbox: b(60) }, { text: "km", bbox: b(80) }, { text: "0", bbox: b(100) }, { text: "%", bbox: b(110) }, { text: "pwr", bbox: b(120) },
  ];
  const r = trovaCampiNelleParole(parole, { km: 10978, pct_prima: 35 });
  assert.deepEqual(r.map((x) => [x.campo, x.bbox.x0]), [["km", 60], ["pct_prima", 0]]);
});

test("cruscotto: km anche se ODO è storpiato o manca", async () => {
  const { estraiSchermata } = await import("../src/ocrRicarica.js");
  assert.equal(estraiSchermata("Dall'Ultima Ricarica 143.5 km 138 km 0D0 10978 km 35 %", 2026).campi.km, 10978);
  assert.equal(estraiSchermata("Dall'Ultima Ricarica 143.5 km 138 km 10978km 35 %", 2026).campi.km, 10978);
  assert.equal(estraiSchermata("Dall'Ultima Ricarica ODO: 10.978 35 %", 2026).campi.km, 10978);
});

test("schermata 3: il tooltip del giorno ha la precedenza sull'Energia totale del periodo", async () => {
  const { estraiSchermata, trovaCampiNelleParole } = await import("../src/ocrRicarica.js");
  const txt = "Statistiche globali\nDA 11 nov 2026 FINO A 9 dic 2026\n15 Nov\n28.73kWh\n11 Nov 20 Nov 30 Nov 9 Dic\n246.08 kWh\nEnergia totale";
  assert.deepEqual(estraiSchermata(txt, 2026).campi, { kwh_eff: 28.73, data: "2026-11-15" });
  const b = (x) => ({ x0: x, y0: 0, x1: x + 10, y1: 10 });
  const parole = [{ text: "11", bbox: b(0) }, { text: "nov", bbox: b(12) }, { text: "2026", bbox: b(24) },
    { text: "15", bbox: b(100) }, { text: "Nov", bbox: b(112) }, { text: "28.73kWh", bbox: b(130) }, { text: "246.08", bbox: b(200) }, { text: "kWh", bbox: b(220) }];
  const r = trovaCampiNelleParole(parole, { kwh_eff: 28.73, data: "2026-11-15" });
  assert.deepEqual(r.map((x) => [x.campo, x.bbox.x0, x.bbox.x1]), [["kwh_eff", 130, 140], ["data", 100, 122]]);
});

test("campiMancanti: solo i campi vuoti della ricarica già salvata", async () => {
  const { campiMancanti } = await import("../src/ocrRicarica.js");
  const r = { data: "2026-11-15", luogo: "CASA", km: 10800, kmParziali: null, pctPrima: 20, pctDopo: 80, kwhEff: null, prezzoKwh: 0.2 };
  assert.deepEqual(campiMancanti(r, { km: 10978, kwh_eff: 28.73, data: "2026-11-15", pct_prima: 35 }), { kwh_eff: 28.73 });
  assert.deepEqual(campiMancanti(r, { km: 10978 }), {});
});
