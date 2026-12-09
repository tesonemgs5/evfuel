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
    '  "pct_dopo": 80,         // % di batteria alla fine',
    '  "kwh_eff": 23.45,       // kWh realmente erogati',
    `  "prezzo_kwh": 0.45     // €/kWh${prezzo ? ` (di solito ${prezzo})` : ""}`,
    "}",
    "Numeri con il punto decimale, senza unità di misura.",
  ].join("\n");
}
