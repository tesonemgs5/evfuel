// ═══════════════════════════════════════════════════════════════
// Dal testo letto da una foto ai campi di una ricarica (riempimento automatico).
// Funzioni PURE (nessun accesso a rete o schermo), testate in tests/ocrRicarica.test.js.
//   estraiRicarica(testo)        -> { campi, trovati } dal testo letto dall'OCR
//   normalizzaCampiRicarica(obj) -> { campi, avvisi } da un JSON qualsiasi (OCR o incollato da un'AI)
//   estraiJson(testo)            -> oggetto da un testo che contiene un JSON (anche dentro ```json ... ```)
//   costruisciPromptRicarica()   -> testo da copiare e dare a un'AI insieme alla foto, che risponde con il JSON
// I campi hanno gli stessi nomi del database (data, luogo, km, km_parziali, pct_prima, pct_dopo, kwh_eff, prezzo_kwh).
// ═══════════════════════════════════════════════════════════════

export const CAMPI_RICARICA = ["data", "luogo", "km", "km_parziali", "pct_prima", "pct_dopo", "kwh_eff", "prezzo_kwh"];

const ETICHETTE = {
  data: "Data", luogo: "Dove si ricarica", km: "KM totali", km_parziali: "KM parziali",
  pct_prima: "% prima", pct_dopo: "% dopo", kwh_eff: "kWh effettivi", prezzo_kwh: "Prezzo €/kWh",
};
export const etichettaCampo = (c) => ETICHETTE[c] || c;

const MESI = { gen: 1, feb: 2, mar: 3, apr: 4, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, ott: 10, nov: 11, dic: 12 };
const RETI = ["ENEL X", "PLENITUDE", "IONITY", "TESLA SUPERCHARGER", "SUPERCHARGER", "A2A", "BE CHARGE", "EWIVA", "FASTNED", "ALLEGO",
  "EVWAY", "REPOWER", "TOTALENERGIES", "SHELL RECHARGE", "FREE TO X", "ELECTRA", "EDISON", "IREN", "HERA", "ENI LIVE", "EVA+", "DUFERCO", "WALLBOX"];

// "12.345" -> 12345 (migliaia), "23,45" -> 23.45, "1.234,5" -> 1234.5, "0.45" -> 0.45. Altrimenti NaN.
export function leggiNumero(valore) {
  if (typeof valore === "number") return Number.isFinite(valore) ? valore : NaN;
  const t = String(valore ?? "").replace(/\s+/g, "").replace(/[^0-9.,-]/g, "");
  if (!/\d/.test(t)) return NaN;
  let n = t;
  const ultimoPunto = n.lastIndexOf("."), ultimaVirgola = n.lastIndexOf(",");
  if (ultimoPunto >= 0 && ultimaVirgola >= 0) {
    n = ultimaVirgola > ultimoPunto ? n.replace(/\./g, "").replace(",", ".") : n.replace(/,/g, "");
  } else if (ultimaVirgola >= 0) {
    n = n.replace(",", ".");
  } else if (ultimoPunto >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(n)) {
    n = n.replace(/\./g, "");
  }
  const v = parseFloat(n);
  return Number.isFinite(v) ? v : NaN;
}

const pad = (n) => String(n).padStart(2, "0");
function dataIso(g, m, a) {
  let anno = Number(a);
  if (anno < 100) anno += 2000;
  const giorno = Number(g), mese = Number(m);
  if (!(anno >= 2015 && anno <= 2100 && mese >= 1 && mese <= 12 && giorno >= 1 && giorno <= 31)) return null;
  const d = new Date(Date.UTC(anno, mese - 1, giorno));
  if (d.getUTCMonth() !== mese - 1) return null; // 31/02 ecc.
  return `${anno}-${pad(mese)}-${pad(giorno)}`;
}
function leggiData(valore) {
  const t = String(valore ?? "").trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return dataIso(m[3], m[2], m[1]);
  m = /(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/.exec(t);
  if (m) return dataIso(m[1], m[2], m[3]);
  m = /(\d{1,2})\s+([a-zà]{3,9})\.?\s+(\d{2,4})/i.exec(t);
  if (m && MESI[m[2].slice(0, 3).toLowerCase()]) return dataIso(m[1], MESI[m[2].slice(0, 3).toLowerCase()], m[3]);
  return null;
}

// ── Da testo OCR a campi ──────────────────────────────────────────────────────
export function estraiRicarica(testo) {
  const t = String(testo || "").replace(/\r/g, "");
  const maiuscolo = t.toUpperCase();
  const campi = {};

  const data = leggiData(t);
  if (data) campi.data = data;

  // kWh erogati (non i kW di potenza): meglio il valore vicino a una parola come «energia»
  const kwh = [];
  for (const m of t.matchAll(/(\d{1,4}(?:[.,]\d{1,3})?)\s*kwh(?!\s*\/)/gi)) {
    const v = leggiNumero(m[1]);
    if (v >= 0.1 && v <= 300) kwh.push({ v, pos: m.index });
  }
  if (kwh.length) {
    const vicino = kwh.find((k) => /ENERGIA|EROGAT|CONSUMAT|RICARICAT|DELIVERED|CARICA/.test(maiuscolo.slice(Math.max(0, k.pos - 40), k.pos + 5)));
    campi.kwh_eff = (vicino || kwh[0]).v;
  }

  // prezzo €/kWh
  let prezzo = null;
  const p1 = /(\d{1,2}[.,]\d{2,4})\s*(?:€|EUR|EURO)?\s*\/\s*kwh/i.exec(t);
  const p2 = /(?:€|EUR|EURO)\s*\/\s*kwh\s*[:=]?\s*(\d{1,2}[.,]\d{2,4})/i.exec(t);
  if (p1) prezzo = leggiNumero(p1[1]);
  else if (p2) prezzo = leggiNumero(p2[1]);
  if (prezzo !== null && prezzo >= 0.05 && prezzo <= 3) campi.prezzo_kwh = prezzo;
  else if (campi.kwh_eff) {
    const c = /(?:TOTALE|COSTO|IMPORTO|PAGATO|SPESA)[^0-9\n]{0,24}(\d{1,3}[.,]\d{2})/.exec(maiuscolo) || /€\s*(\d{1,3}[.,]\d{2})/.exec(t);
    const costo = c ? leggiNumero(c[1]) : NaN;
    if (costo > 0) {
      const calc = Math.round((costo / campi.kwh_eff) * 1000) / 1000;
      if (calc >= 0.05 && calc <= 3) campi.prezzo_kwh = calc;
    }
  }

  // percentuali di batteria
  const freccia = /(\d{1,3})\s*%\s*(?:→|->|=>|>|—|–|-|A|TO)\s*(\d{1,3})\s*%/i.exec(t);
  const perc = [];
  for (const m of t.matchAll(/(\d{1,3})\s*%/g)) { const v = Number(m[1]); if (v >= 0 && v <= 100) perc.push(v); }
  if (freccia && Number(freccia[1]) < Number(freccia[2]) && Number(freccia[2]) <= 100) {
    campi.pct_prima = Number(freccia[1]); campi.pct_dopo = Number(freccia[2]);
  } else {
    const iniz = /(?:INIZIAL\w*|PARTENZA|INIZIO|PRIMA|START)[^0-9\n]{0,20}(\d{1,3})\s*%/.exec(maiuscolo);
    const fine = /(?:FINAL\w*|ARRIVO|FINE|DOPO|END)[^0-9\n]{0,20}(\d{1,3})\s*%/.exec(maiuscolo);
    if (iniz && fine && Number(iniz[1]) < Number(fine[1])) { campi.pct_prima = Number(iniz[1]); campi.pct_dopo = Number(fine[1]); }
    else {
      const distinti = [...new Set(perc)];
      if (distinti.length >= 2) { campi.pct_prima = Math.min(distinti[0], distinti[1]); campi.pct_dopo = Math.max(distinti[0], distinti[1]); }
    }
  }

  // chilometri
  const kmTot = [];
  for (const m of t.matchAll(/(\d{1,3}(?:[. ]\d{3})+|\d{4,7})\s*km\b/gi)) { const v = leggiNumero(m[1]); if (v >= 1000 && v <= 2000000) kmTot.push(v); }
  const odo = /(?:ODO\w*|TOTALE KM|KM TOTALI|CONTACHILOMETRI)[^0-9\n]{0,12}(\d{1,3}(?:[. ]\d{3})+|\d{4,7})/.exec(maiuscolo);
  if (odo && leggiNumero(odo[1]) >= 1000) campi.km = leggiNumero(odo[1]);
  else if (kmTot.length) campi.km = Math.max(...kmTot);
  const parz = /(?:TRIP|PARZIAL\w*|VIAGGIO|DAL?L?'?ULTIMA)[^0-9\n]{0,15}(\d{1,3}(?:[.,]\d{1,2})?)\s*km/i.exec(t);
  if (parz) { const v = leggiNumero(parz[1]); if (v > 0 && v < 2000) campi.km_parziali = v; }

  // dove si ricarica: una rete conosciuta
  const rete = RETI.find((r) => maiuscolo.includes(r));
  if (rete) campi.luogo = rete;

  return { campi, trovati: Object.keys(campi) };
}

// ── Le 3 schermate dell'app dell'auto (sempre uguali) ─────────────────────────
//  1) dettagli del veicolo  -> «Chilometraggio totale»      => km
//  2) scheda del veicolo    -> «Batteria» in %              => pct_prima
//  3) Statistiche globali   -> «Energia totale» in kWh      => kwh_eff
//                              + data del giorno nel tooltip del grafico (es. «4 Dic»)  => data
// Tutto il resto resta predefinito (luogo, prezzo, % dopo) o automatico (km parziali, differenza, costo, kWh/100km).
const KWH = "k\\s*w\\s*[hn]";
const MESI_RE = "(gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)";

// Ritorna { tipo, campi } se il testo è una delle 3 schermate, altrimenti null. `anno` = anno da usare se la schermata non lo dice.
export function estraiSchermata(testo, anno = new Date().getFullYear()) {
  const t = String(testo || "").replace(/\r/g, "");
  // Cruscotto dell'auto (foto dello schermo dietro il volante): «Dall'Ultima Ricarica» + ODO. Dà km totali (ODO) e % batteria
  // (la % grande a sinistra; la «% pwr» a destra non conta). La % dopo non si legge mai da una foto.
  if (/dall.{0,3}ultima\s*ricarica/i.test(t) || (/\bODO\b/.test(t) && /\bpwr\b/i.test(t))) {
    const campi = {};
    // km totali: «ODO 10978 km»; se l'OCR storpia qualcosa si ripiega sul numero dopo ODO, poi sul numero di 4+ cifre prima di «km»
    const odo = /ODO[^\d]{0,12}(\d{1,3}(?:[. ]\d{3})+|\d{4,7})\s*km/i.exec(t) || /\bO\s*D\s*[O0][^\d]{0,25}(\d{1,3}(?:[. ]\d{3})+|\d{4,7})(?!\d)/i.exec(t);
    let km = odo ? leggiNumero(odo[1]) : NaN;
    if (!(km >= 1000 && km <= 2000000)) {
      const grandi = [...t.matchAll(/(\d{1,3}(?:[. ]\d{3})+|\d{4,7})\s*km\b/gi)].map((m) => leggiNumero(m[1])).filter((v) => v >= 1000 && v <= 2000000);
      km = grandi.length ? Math.max(...grandi) : NaN;
    }
    if (km >= 1000 && km <= 2000000) campi.km = km;
    for (const m of t.matchAll(/(\d{1,3})\s*[%‰](?!\s*p\s*w\s*r)/gi)) {
      const v = Number(m[1]);
      if (v >= 1 && v <= 100) { campi.pct_prima = v; break; }
    }
    return { tipo: "cruscotto", campi };
  }
  if (/statistiche\s*globali|energia\s*totale/i.test(t)) {
    const campi = {};
    const prima = new RegExp(`(\\d{1,3}(?:[.,]\\d{1,3})?)\\s*${KWH}[\\s\\S]{0,14}?energia\\s*totale`, "i").exec(t);
    const dopo = new RegExp(`energia\\s*totale[\\s\\S]{0,14}?(\\d{1,3}(?:[.,]\\d{1,3})?)\\s*${KWH}`, "i").exec(t);
    // tooltip del grafico: «4 Dic» seguito dal valore in kWh (le date «2 dic 2026» del periodo hanno l'anno e non contano)
    const tip = new RegExp(`(\\d{1,2})\\s*${MESI_RE}\\w*\\.?(?!\\s*\\d{4})[^\\d]{0,8}(\\d{1,3}(?:[.,]\\d{1,3})?)\\s*${KWH}`, "i").exec(t);
    // il valore del giorno indicato nel grafico (tooltip) ha la precedenza sull'«Energia totale» del periodo
    const letto = (tip && tip[3]) || (prima && prima[1]) || (dopo && dopo[1]);
    const kwh = letto ? leggiNumero(letto) : NaN;
    if (kwh >= 0.1 && kwh <= 300) campi.kwh_eff = kwh;
    if (tip) {
      const giorno = Number(tip[1]), mese = MESI[tip[2].toLowerCase()];
      const anni = [...t.matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1]));
      const inizio = new RegExp(`(\\d{1,2})\\s*${MESI_RE}\\w*\\.?\\s*(20\\d\\d)`, "i").exec(t);
      let a = anni[0] || anno;
      if (inizio && anni.length > 1 && anni[1] > anni[0] && mese < MESI[inizio[2].toLowerCase()]) a = anni[1];
      const iso = dataIso(giorno, mese, a);
      if (iso) campi.data = iso;
    }
    return { tipo: "energia", campi };
  }
  if (/chilometr|ometra|metra[gq]/i.test(t)) {
    const campi = {};
    const m = /(?:metra\w*|chilometr\w*)\s*(?:tota\w*)?[^\d\n]{0,12}(\d{1,3}(?:[. ]\d{3})+|\d{4,7})\s*km/i.exec(t) || /(\d{1,3}(?:[. ]\d{3})+|\d{4,7})\s*km\b/i.exec(t);
    const km = m ? leggiNumero(m[1]) : NaN;
    if (km >= 1000 && km <= 2000000) campi.km = km;
    return { tipo: "km", campi };
  }
  if (/batteria|autonomia|gestione\s*del\s*veicolo/i.test(t)) {
    const campi = {};
    const m = /batter\w*[^\d]{0,12}(\d{1,3})\s*[%‰]/i.exec(t) || /(\d{1,3})\s*[%‰]/.exec(t);
    const v = m ? Number(m[1]) : NaN;
    if (v >= 0 && v <= 100) campi.pct_prima = v;
    return { tipo: "batteria", campi };
  }
  return null;
}

// Da un testo letto dall'OCR: se è una delle 3 schermate usa SOLO le sue regole, altrimenti la lettura generica.
export function estraiDaTesto(testo, anno) {
  const sch = estraiSchermata(testo, anno);
  if (sch) return { campi: sch.campi, schermata: sch.tipo };
  return { campi: estraiRicarica(testo).campi, schermata: null };
}

// ── Da un oggetto qualsiasi (OCR o JSON incollato) ai campi validati ──────────
const ALIAS = {
  data: ["data", "date", "giorno"],
  luogo: ["luogo", "dove", "stazione", "location", "place"],
  km: ["km", "km_totali", "kmtotali", "odometro", "odometer", "chilometri"],
  km_parziali: ["km_parziali", "kmparziali", "trip", "km_parziale", "parziali"],
  pct_prima: ["pct_prima", "pctprima", "prima", "soc_inizio", "soc_iniziale", "percentuale_prima", "battery_before"],
  pct_dopo: ["pct_dopo", "pctdopo", "dopo", "soc_fine", "soc_finale", "percentuale_dopo", "battery_after"],
  kwh_eff: ["kwh_eff", "kwheff", "kwh", "energia", "kwh_effettivi", "energy_kwh"],
  prezzo_kwh: ["prezzo_kwh", "prezzokwh", "prezzo", "eur_kwh", "price_per_kwh", "prezzo_eur_kwh"],
};
export function normalizzaCampiRicarica(oggetto) {
  const campi = {}, avvisi = [];
  if (!oggetto || typeof oggetto !== "object" || Array.isArray(oggetto)) return { campi, avvisi: ["Il JSON non è un oggetto con i campi della ricarica."] };
  const chiavi = Object.fromEntries(Object.keys(oggetto).map((k) => [k.toLowerCase().replace(/[\s-]/g, "_"), k]));
  const prendi = (campo) => { for (const a of ALIAS[campo]) if (a in chiavi) return oggetto[chiavi[a]]; return undefined; };
  const vuoto = (v) => v === undefined || v === null || v === "";
  const numero = (campo, min, max) => {
    const v = prendi(campo); if (vuoto(v)) return;
    const n = leggiNumero(v);
    if (Number.isNaN(n) || n < min || n > max) { avvisi.push(`${etichettaCampo(campo)}: valore non valido (${String(v).slice(0, 20)}), ignorato.`); return; }
    campi[campo] = n;
  };
  const d = prendi("data");
  if (!vuoto(d)) { const iso = leggiData(d); if (iso) campi.data = iso; else avvisi.push(`Data non riconosciuta (${String(d).slice(0, 20)}), ignorata.`); }
  const l = prendi("luogo");
  if (!vuoto(l) && String(l).trim()) campi.luogo = String(l).trim().toUpperCase().slice(0, 40);
  numero("km", 0, 2000000);
  numero("km_parziali", 0, 5000);
  numero("pct_prima", 0, 100);
  numero("pct_dopo", 0, 100);
  numero("kwh_eff", 0.1, 300);
  numero("prezzo_kwh", 0.01, 3);
  if (campi.pct_prima != null && campi.pct_dopo != null && campi.pct_dopo <= campi.pct_prima) {
    avvisi.push("% dopo non è maggiore di % prima: controlla le due percentuali.");
  }
  return { campi, avvisi };
}

// Testo che contiene un JSON (anche dentro un blocco ```json): ritorna l'oggetto o null.
export function estraiJson(testo) {
  const t = String(testo || "");
  const inizio = t.indexOf("{"), fine = t.lastIndexOf("}");
  if (inizio < 0 || fine <= inizio) return null;
  try { return JSON.parse(t.slice(inizio, fine + 1)); } catch { return null; }
}

// Unisce due letture: i valori della prima hanno la precedenza, la seconda riempie i vuoti.
export const unisciCampi = (preferiti, altri) => ({ ...(altri || {}), ...(preferiti || {}) });

// Prompt da copiare e dare a un'AI (Claude, ChatGPT...) insieme alla foto: risponde SOLO con il JSON da incollare nell'app.
export function costruisciPromptRicarica({ luogo = "", prezzo = null } = {}) {
  return [
    "Leggi la foto allegata: è la schermata (auto o colonnina) o lo scontrino di una ricarica di un'auto elettrica.",
    "Rispondi SOLO con un JSON, senza altro testo, con queste chiavi (metti null se il dato non è nella foto, non inventare):",
    "{",
    '  "data": "AAAA-MM-GG",',
    `  "luogo": "nome della rete o del posto, in maiuscolo${luogo ? ` (se non è indicato usa \"${String(luogo).toUpperCase()}\")` : ""}",`,
    '  "km": 12345,            // chilometri totali dell\'auto (contachilometri)',
    '  "km_parziali": 123.4,   // km del parziale/trip, se visibile',
    '  "pct_prima": 20,        // % di batteria all\'inizio',
    '  "kwh_eff": 23.45,       // kWh realmente erogati',
    `  "prezzo_kwh": 0.45     // €/kWh${prezzo ? ` (di solito ${prezzo})` : ""}`,
    "}",
    "Numeri con il punto decimale, senza unità di misura.",
    "Se le foto sono schermate dell'app dell'auto: «Chilometraggio totale» = km; «Batteria» in % nella scheda del veicolo = pct_prima; in «Statistiche globali» «Energia totale» (kWh) = kwh_eff e la data del giorno indicato nel grafico = data (anno incluso). Se la foto è il cruscotto dell'auto: «ODO» = km e la % grande della batteria = pct_prima. Lascia null tutto il resto, anche \"pct_dopo\" (non va mai compilato).",
  ].join("\n");
}

// ── Quadratini numerati sulla foto ────────────────────────────────────────────
// Dalle parole lette dall'OCR (con il loro riquadro) trova dove stanno i valori dei campi riconosciuti.
// Ritorna [{ campo, bbox }] nell'ordine in cui compaiono i campi: il numero del quadratino è la posizione + 1.
export function trovaCampiNelleParole(parole, campi) {
  const out = [];
  const P = Array.isArray(parole) ? parole : [];
  const num = (w) => { const m = w && /\d[\d.,]*/.exec(String(w.text || "")); return m ? leggiNumero(m[0]) : NaN; };
  const unione = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
  const aggiungi = (campo, bbox) => { if (bbox) out.push({ campo, bbox }); };

  if (campi.km != null) {
    const w = P.find((x) => !/[%‰]/.test(x.text) && num(x) === campi.km);
    if (w) aggiungi("km", w.bbox);
  }
  if (campi.pct_prima != null) {
    const v = campi.pct_prima;
    let i = P.findIndex((x, k) => num(x) === v && (/[%‰]/.test(x.text) || /^[%‰]/.test((P[k + 1] || {}).text || "")) && !/^\s*p\s*w\s*r/i.test((P[k + 2] || {}).text || ""));
    if (i < 0) i = P.findIndex((x) => num(x) === v && /[%‰]/.test(x.text));
    if (i >= 0) aggiungi("pct_prima", P[i].bbox);
  }
  if (campi.kwh_eff != null) {
    const v = campi.kwh_eff;
    const i = P.findIndex((x, k) => num(x) === v && (new RegExp(KWH, "i").test(x.text) || new RegExp("^" + KWH, "i").test((P[k + 1] || {}).text || "")));
    const j = i >= 0 ? i : P.findIndex((x) => num(x) === v);
    if (j >= 0) aggiungi("kwh_eff", P[j].bbox);
  }
  if (campi.data != null) {
    // si cerca proprio il giorno e il mese della data letta (non le date del periodo, che hanno l'anno)
    const giorno = Number(String(campi.data).slice(8, 10)), meseN = Number(String(campi.data).slice(5, 7));
    const meseDi = (t) => { const m = new RegExp("^" + MESI_RE, "i").exec(String(t || "").trim()); return m ? MESI[m[1].toLowerCase()] : null; };
    const annoDopo = (k) => /^\s*(19|20)\d\d/.test((P[k] || {}).text || "");
    for (let i = 0; i < P.length; i++) {
      const t = String(P[i].text || "");
      const unica = new RegExp("^(\\d{1,2})\\s*" + MESI_RE, "i").exec(t);
      if (unica && Number(unica[1]) === giorno && meseDi(t.slice(unica[1].length)) === meseN && !annoDopo(i + 1) && !/\d{4}/.test(t)) { aggiungi("data", P[i].bbox); break; }
      if (meseDi(t) === meseN && i > 0 && Number(String(P[i - 1].text || "").trim()) === giorno && !annoDopo(i + 1)) { aggiungi("data", unione(P[i - 1].bbox, P[i].bbox)); break; }
    }
  }
  return out;
}

// ── Statistiche globali: riquadro del grafico e «Energia totale», dalle posizioni delle parole ──
// Valori in kWh con il loro riquadro: «28.73kWh» in una parola sola, oppure «246.08» + «kWh» in due.
function valoriKwh(P) {
  const out = [];
  const txt = (w) => String((w && w.text) || "").trim();
  const reKwh = new RegExp(KWH, "i");
  for (let i = 0; i < P.length; i++) {
    const t = txt(P[i]);
    const m = /(\d[\d.,]*)\s*k\s*w\s*[hn]/i.exec(t);
    if (m) { const v = leggiNumero(m[1]); if (v >= 0) out.push({ valore: v, grezzo: m[1], bbox: P[i].bbox, intero: !/[.,]/.test(m[1]) }); continue; }
    const solo = /^\D{0,2}(\d[\d.,]*)$/.exec(t);
    const prossima = P[i + 1];
    if (solo && prossima && new RegExp("^" + KWH, "i").test(txt(prossima)) && reKwh.test(txt(prossima))) {
      const a = P[i].bbox, b = prossima.bbox;
      const stessaRiga = Math.abs((a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2) <= Math.max(a.y1 - a.y0, 1);
      const v = leggiNumero(solo[1]);
      if (stessaRiga && v >= 0) out.push({ valore: v, grezzo: solo[1], bbox: { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }, intero: !/[.,]/.test(solo[1]) });
    }
  }
  return out;
}

// Il riquadro che il grafico mostra toccando un giorno: «15 Nov» con sotto «28.73kWh», nello stesso quadratino.
// Le date del periodo («11 nov 2026») hanno l'anno; le etichette dell'asse («20 Nov», «20kWh») non hanno un valore subito sotto.
// max: kWh massimi plausibili in un giorno; se il valore li supera perché il quadratino dell'icona è stato letto come cifra («128.73» invece di «28.73»), si toglie la prima cifra.
export function trovaTooltip(parole, anno = new Date().getFullYear(), oggi = new Date(), max = 100) {
  const P = (Array.isArray(parole) ? parole : []).filter((w) => w && w.bbox);
  const txt = (k) => String((P[k] && P[k].text) || "").trim();
  const soloAnno = (k) => /^(19|20)\d\d/.test(txt(k));
  const date = [];
  for (let i = 0; i < P.length; i++) {
    const t = txt(i);
    const unica = new RegExp("^(\\d{1,2})\\s*" + MESI_RE + "\\w*\\.?$", "i").exec(t);
    if (unica && !soloAnno(i + 1)) { date.push({ giorno: Number(unica[1]), mese: MESI[unica[2].toLowerCase()], bbox: P[i].bbox }); continue; }
    const mese = new RegExp("^" + MESI_RE + "\\w*\\.?$", "i").exec(txt(i + 1));
    if (/^\d{1,2}$/.test(t) && mese && !soloAnno(i + 2)) {
      const a = P[i].bbox, b = P[i + 1].bbox;
      date.push({ giorno: Number(t), mese: MESI[mese[1].toLowerCase()], bbox: { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } });
    }
  }
  const valori = valoriKwh(P);
  let meglio = null;
  for (const d of date) {
    const h = Math.max(d.bbox.y1 - d.bbox.y0, 1), larg = Math.max(d.bbox.x1 - d.bbox.x0, 1);
    const cx = (d.bbox.x0 + d.bbox.x1) / 2;
    for (const v of valori) {
      const sotto = v.bbox.y0 - d.bbox.y1;                       // distanza verticale: il valore sta subito sotto la data
      const vx = (v.bbox.x0 + v.bbox.x1) / 2;
      if (sotto < -h * 0.5 || sotto > h * 2) continue;
      if (Math.abs(vx - cx) > Math.max(larg, v.bbox.x1 - v.bbox.x0) * 1.2) continue;
      const dist = Math.abs(sotto) + Math.abs(vx - cx);
      if (!meglio || dist < meglio.dist) meglio = { d, v, dist };
    }
  }
  if (!meglio) return null;
  const { d, v } = meglio;
  let valore = v.valore;
  if (max > 0 && valore > max && v.grezzo) {
    const senza = leggiNumero(String(v.grezzo).slice(1));
    if (senza >= 0.1 && senza <= max) valore = senza;
  }
  if (!(valore >= 0.1 && valore <= 300)) return null;
  let a = Number(anno);
  let iso = dataIso(d.giorno, d.mese, a);
  if (iso && new Date(iso + "T00:00:00Z") > new Date(oggi.getTime() + 86400000)) iso = dataIso(d.giorno, d.mese, a - 1);
  const pad2 = 2;
  const bbox = { x0: Math.min(d.bbox.x0, v.bbox.x0) - pad2, y0: Math.min(d.bbox.y0, v.bbox.y0) - pad2, x1: Math.max(d.bbox.x1, v.bbox.x1) + pad2, y1: Math.max(d.bbox.y1, v.bbox.y1) + pad2 };
  return { kwh: valore, data: iso, giorno: d.giorno, mese: d.mese, bbox };
}

// «Energia totale» del periodo: il valore in kWh sta subito sopra la scritta (non le etichette dell'asse del grafico).
export function trovaEnergiaTotale(parole) {
  const P = (Array.isArray(parole) ? parole : []).filter((w) => w && w.bbox);
  const txt = (k) => String((P[k] && P[k].text) || "").trim();
  let et = null;
  for (let i = 0; i < P.length && !et; i++) {
    if (/^energia\s*totale/i.test(txt(i))) et = P[i].bbox;
    else if (/^energia$/i.test(txt(i)) && /^tota/i.test(txt(i + 1))) et = { x0: P[i].bbox.x0, y0: Math.min(P[i].bbox.y0, P[i + 1].bbox.y0), x1: P[i + 1].bbox.x1, y1: Math.max(P[i].bbox.y1, P[i + 1].bbox.y1) };
  }
  if (!et) return null;
  const h = Math.max(et.y1 - et.y0, 1), cx = (et.x0 + et.x1) / 2;
  let meglio = null;
  for (const v of valoriKwh(P)) {
    const sopra = et.y0 - v.bbox.y1;
    if (sopra < -h * 0.5 || sopra > h * 3) continue;
    if (Math.abs((v.bbox.x0 + v.bbox.x1) / 2 - cx) > (et.x1 - et.x0)) continue;
    if (!(v.valore >= 0.1 && v.valore <= 300)) continue;
    const dist = Math.abs(sopra);
    if (!meglio || dist < meglio.dist) meglio = { v, dist };
  }
  return meglio ? { kwh: meglio.v.valore, bbox: meglio.v.bbox } : null;
}

// Quali dei campi letti mancano in una ricarica già salvata (formato dell'app: kmParziali, pctPrima, kwhEff...).
// Un campo manca se nella ricarica è vuoto (null, "", 0, non numero).
const CAMPO_IN_RICARICA = { data: "data", luogo: "luogo", km: "km", km_parziali: "kmParziali", pct_prima: "pctPrima", pct_dopo: "pctDopo", kwh_eff: "kwhEff", prezzo_kwh: "prezzoKwh" };
export function campiMancanti(ricarica, campi) {
  const out = {};
  for (const [c, v] of Object.entries(campi || {})) {
    if (v == null || !(c in CAMPO_IN_RICARICA)) continue;
    const x = (ricarica || {})[CAMPO_IN_RICARICA[c]];
    const vuoto = x == null || x === "" || (typeof x === "number" && (!Number.isFinite(x) || x === 0));
    if (vuoto) out[c] = v;
  }
  return out;
}
