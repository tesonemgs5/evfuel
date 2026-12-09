// ═══════════════════════════════════════════════════════════════
// DIARIO (scatola nera) — portato dall'app Turni (51-scatola-nera, 52-categorie-log, 44-id-dispositivo).
// Registra nel Diario cosa fa l'app e cosa tocca l'utente, in modo leggero e SOLO in locale
// (niente Supabase: il Diario deve funzionare anche quando Supabase e' in pausa).
// Registra: avvio/chiusura/secondo piano, rete, pagine, NOME del pulsante toccato, tocchi persi,
// errori JS non gestiti, allarmi Supabase.
// NON registra mai: coordinate dei tocchi, testo scritto nei campi, scorrimenti.
// Le voci si accumulano in memoria e si scrivono insieme (una scrittura ogni 4 s,
// e subito quando l'app va in secondo piano o si chiude). Massimo 1000 voci / 200 KB.
// ═══════════════════════════════════════════════════════════════

const CHIAVE_DIARIO = "evfuel_diario_v1";
const CHIAVE_DISPOSITIVO = "evfuel_id_dispositivo";
const CHIAVE_SESSIONE = "evfuel_sessione_v1";
const MAX_VOCI = 1000;
const MAX_BYTE = 200 * 1024;
const RITARDO_SCRITTURA_MS = 4000;
const LUNGHEZZA_MAX_NOME = 24;

// ── ID dispositivo (D-XXXXXX, fisso su ogni telefono/PC) ───────────────────
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // senza 0/O, 1/I
const FORMATO_ID = /^D-[A-Z0-9]{6}$/;
let idMemoria = null;
function generaId() {
  let s = "D-";
  for (let i = 0; i < 6; i++) s += ALFABETO[Math.floor(Math.random() * ALFABETO.length)];
  return s;
}
export function idDispositivo() {
  try {
    let v = localStorage.getItem(CHIAVE_DISPOSITIVO);
    if (!v || !FORMATO_ID.test(v)) { v = generaId(); localStorage.setItem(CHIAVE_DISPOSITIVO, v); }
    return v;
  } catch { /* si ripiega sulla memoria */ }
  if (!idMemoria) idMemoria = generaId();
  return idMemoria;
}

// ── Categorie e filtri ─────────────────────────────────────────
export const FILTRI_DIARIO = [
  ["tutto", "Tutto"], ["errori", "Errori"], ["allarmi", "🚨 Allarmi"], ["supabase", "Supabase"],
  ["rete", "Rete"], ["ocr", "📷 OCR"], ["tocchi", "Tocchi"], ["pagine", "Pagine"], ["ciclo", "Avvio/chiusura"],
];
const MAPPA_CATEGORIE = {
  "Allarme": "allarmi", "Errore": "errori", "Supabase": "supabase", "Connessione": "rete",
  "OCR": "ocr", "Tocco": "tocchi", "Pagina": "pagine", "Ciclo di vita": "ciclo", "Aggiornamenti": "ciclo",
};
export function categoriaVoce(v) { return MAPPA_CATEGORIE[v?.categoria] || "errori"; }
export function voceInFiltro(v, filtro) {
  if (filtro === "tutto") return true;
  const cat = categoriaVoce(v);
  if (filtro === "errori") return cat === "errori" || cat === "allarmi";
  return cat === filtro;
}
export function iconaCategoria(cat) {
  return ({ allarmi: "🚨 ", errori: "⚠️ ", supabase: "🗄️ ", rete: "📶 ", ocr: "📷 ", tocchi: "👆 ", pagine: "🧭 ", ciclo: "🔄 " })[cat] || "";
}

// ── Scrittura su localStorage (anello 1000 voci / 200 KB) ────────────
let buffer = [];
let timer = null;
let ultimoTocco = { testo: "", ts: 0 };
const ascoltatori = new Set();
export function osservaDiario(fn) { ascoltatori.add(fn); return () => ascoltatori.delete(fn); }

export function leggiDiario() {
  try {
    const raw = localStorage.getItem(CHIAVE_DIARIO);
    const lista = raw ? JSON.parse(raw) : [];
    return Array.isArray(lista) ? lista : [];
  } catch { return []; }
}

function scriviVoci(voci) {
  let lista = leggiDiario().concat(voci);
  if (lista.length > MAX_VOCI) lista = lista.slice(-MAX_VOCI);
  let testo = JSON.stringify(lista);
  while (testo.length > MAX_BYTE && lista.length > 10) {
    lista = lista.slice(Math.ceil(lista.length * 0.1));
    testo = JSON.stringify(lista);
  }
  try { localStorage.setItem(CHIAVE_DIARIO, testo); } catch { /* il diario non deve mai bloccare l'app */ }
  ascoltatori.forEach(fn => { try { fn(); } catch { /* ignora */ } });
}

export function traccia(categoria, testo, ts = Date.now()) {
  buffer.push({ ts, categoria: String(categoria || "Traccia"), testo: String(testo || ""), dev: idDispositivo() });
  if (!timer) timer = setTimeout(svuotaTracce, RITARDO_SCRITTURA_MS);
}

export function svuotaTracce() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!buffer.length) return 0;
  const voci = buffer; buffer = [];
  try { scriviVoci(voci); } catch { /* ignora */ }
  return voci.length;
}

// Allarme: scritto subito (non aspetta i 4 secondi).
export function allarme(testo) { traccia("Allarme", testo); svuotaTracce(); }

export function azzeraDiario() {
  buffer = [];
  try { localStorage.removeItem(CHIAVE_DIARIO); } catch { /* ignora */ }
  ascoltatori.forEach(fn => { try { fn(); } catch { /* ignora */ } });
}

const pad = n => String(n).padStart(2, "0");
export function dataOra(ts) {
  const d = new Date(ts);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
// Testo pronto da incollare in chat per analizzare un problema.
export function testoDiario(voci = leggiDiario()) {
  const testa = `DIARIO evfuel · dispositivo ${idDispositivo()} · ${voci.length} voci · esportato ${dataOra(Date.now())}`;
  return testa + "\n" + voci.map(v => `${dataOra(v.ts)} [${v.categoria}] ${v.testo}`).join("\n");
}

// ── Scatola nera: pulsante toccato, avvio, tocchi persi ──────────────
function defaultStile(nodo) { return typeof getComputedStyle === "function" ? getComputedStyle(nodo) : null; }

export function descriviTocco(bersaglio, { stile = defaultStile } = {}) {
  let nodo = bersaglio;
  for (let livello = 0; nodo && livello < 7; livello++, nodo = nodo.parentElement) {
    const tag = String(nodo.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || nodo.isContentEditable) return "(campo di testo)";
    const ruolo = nodo.getAttribute ? nodo.getAttribute("role") : null;
    let cliccabile = tag === "BUTTON" || tag === "A" || tag === "SUMMARY" || ruolo === "button";
    if (!cliccabile) { try { cliccabile = stile(nodo)?.cursor === "pointer"; } catch { cliccabile = false; } }
    if (!cliccabile) continue;
    const etichetta = (nodo.getAttribute && (nodo.getAttribute("aria-label") || nodo.getAttribute("title"))) || nodo.textContent || "";
    const pulita = String(etichetta).replace(/\s+/g, " ").trim().slice(0, LUNGHEZZA_MAX_NOME);
    return pulita || `(${tag.toLowerCase()} senza nome)`;
  }
  return null;
}

export function tipoAvvio(nav = (typeof performance !== "undefined" && performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null), sessione = null) {
  const tipo = nav?.type || "sconosciuto";
  const base = tipo === "reload" ? "ricarica della pagina (refresh)" : tipo === "back_forward" ? "indietro/avanti del browser" : tipo === "navigate" ? "apertura normale" : `tipo ${tipo}`;
  if (sessione === true) return `${base}, nella stessa sessione dell'app`;
  if (sessione === false) return `${base}, NUOVA sessione (l'app era stata chiusa)`;
  return base;
}

// Dito appoggiato su un pulsante, nessun click e nessuno spostamento = tocco perso.
export const SOGLIA_SPOSTAMENTO_PX = 10;
export const ATTESA_CLICK_MS = 700;
export function toccoPerso({ spostamento = 0, annullato = false, clickArrivato = false }) {
  return !clickArrivato && !annullato && spostamento < SOGLIA_SPOSTAMENTO_PX;
}

export function avviaDiario() {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  let sessioneEsistente = null;
  try { sessioneEsistente = sessionStorage.getItem(CHIAVE_SESSIONE) === "1"; sessionStorage.setItem(CHIAVE_SESSIONE, "1"); } catch { sessioneEsistente = null; }
  traccia("Ciclo di vita", `Avvio app: ${tipoAvvio(undefined, sessioneEsistente)}`);
  traccia("Connessione", navigator.onLine === false ? "Connessione assente all'avvio" : "Connessione presente all'avvio");

  const alTocco = e => {
    const nome = descriviTocco(e.target);
    if (!nome) return;
    const adesso = Date.now();
    if (nome === ultimoTocco.testo && adesso - ultimoTocco.ts < 400) return;
    ultimoTocco = { testo: nome, ts: adesso };
    traccia("Tocco", nome, adesso);
  };
  let inAttesa = null;
  const allaPressione = e => {
    const nome = descriviTocco(e.target);
    if (!nome || nome === "(campo di testo)") { inAttesa = null; return; }
    const voce = { nome, x: e.clientX, y: e.clientY, spostamento: 0, annullato: false, click: false };
    inAttesa = voce;
    setTimeout(() => {
      if (toccoPerso({ spostamento: voce.spostamento, annullato: voce.annullato, clickArrivato: voce.click })) {
        traccia("Tocco", `TOCCO PERSO (nessun click ricevuto, dito fermo): ${nome}`);
      }
      if (inAttesa === voce) inAttesa = null;
    }, ATTESA_CLICK_MS);
  };
  const alMovimento = e => {
    if (!inAttesa) return;
    inAttesa.spostamento = Math.max(inAttesa.spostamento, Math.hypot((e.clientX || 0) - inAttesa.x, (e.clientY || 0) - inAttesa.y));
  };
  const allAnnullo = () => { if (inAttesa) inAttesa.annullato = true; };
  const alClickPerso = () => { if (inAttesa) inAttesa.click = true; };
  const alVisibilita = () => {
    traccia("Ciclo di vita", document.visibilityState === "hidden" ? "App in secondo piano" : "App tornata in primo piano");
    if (document.visibilityState === "hidden") svuotaTracce();
  };
  const allaChiusura = e => { traccia("Ciclo di vita", `Pagina in chiusura${e?.persisted ? " (resta in memoria)" : ""}`); svuotaTracce(); };
  const allaRiapertura = e => traccia("Ciclo di vita", `Pagina ripristinata${e?.persisted ? " dalla memoria del browser" : ""}`);
  const online = () => traccia("Connessione", "Connessione tornata");
  const offline = () => traccia("Connessione", "Connessione assente");
  const alErrore = e => allarme(`Errore JS non gestito: ${e?.message || "sconosciuto"} (${String(e?.filename || "").split("/").pop()}:${e?.lineno || "?"})`);
  const allaPromessa = e => allarme(`Promessa rifiutata non gestita: ${String(e?.reason?.message || e?.reason || "sconosciuto").slice(0, 200)}`);

  document.addEventListener("click", alTocco, { capture: true, passive: true });
  document.addEventListener("pointerdown", allaPressione, { capture: true, passive: true });
  document.addEventListener("pointermove", alMovimento, { capture: true, passive: true });
  document.addEventListener("pointercancel", allAnnullo, { capture: true, passive: true });
  document.addEventListener("click", alClickPerso, { capture: true, passive: true });
  document.addEventListener("visibilitychange", alVisibilita);
  window.addEventListener("pagehide", allaChiusura);
  window.addEventListener("pageshow", allaRiapertura);
  window.addEventListener("online", online);
  window.addEventListener("offline", offline);
  window.addEventListener("error", alErrore);
  window.addEventListener("unhandledrejection", allaPromessa);
  return () => {
    document.removeEventListener("click", alTocco, { capture: true });
    document.removeEventListener("pointerdown", allaPressione, { capture: true });
    document.removeEventListener("pointermove", alMovimento, { capture: true });
    document.removeEventListener("pointercancel", allAnnullo, { capture: true });
    document.removeEventListener("click", alClickPerso, { capture: true });
    document.removeEventListener("visibilitychange", alVisibilita);
    window.removeEventListener("pagehide", allaChiusura);
    window.removeEventListener("pageshow", allaRiapertura);
    window.removeEventListener("online", online);
    window.removeEventListener("offline", offline);
    window.removeEventListener("error", alErrore);
    window.removeEventListener("unhandledrejection", allaPromessa);
    svuotaTracce();
  };
}
