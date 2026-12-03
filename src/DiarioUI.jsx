import { useState, useEffect, useRef } from "react";
import {
  FILTRI_DIARIO, voceInFiltro, categoriaVoce, iconaCategoria, leggiDiario, osservaDiario,
  azzeraDiario, svuotaTracce, testoDiario, dataOra, idDispositivo, traccia, allarme,
} from "./diario";
import {
  sondaSupabase, avviaRiattivazione, attendiRipresa, leggiTokenGh, salvaTokenGh, urlDashboard,
  WORKFLOW_ANTIPAUSA, WORKFLOW_RIATTIVA,
} from "./riattiva";

async function copiaNegliAppunti(testo) {
  try { await navigator.clipboard.writeText(testo); return true; } catch { /* ripiega */ }
  try {
    const t = document.createElement("textarea");
    t.value = testo; t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(t);
    return ok;
  } catch { return false; }
}

// ── Pannello Diario (in Impostazioni) ─────────────────────────────
export function PannelloDiario({ theme, showToast }) {
  const [voci, setVoci] = useState(() => leggiDiario());
  const [filtro, setFiltro] = useState("tutto");
  useEffect(() => osservaDiario(() => setVoci(leggiDiario())), []);
  useEffect(() => { svuotaTracce(); setVoci(leggiDiario()); }, []);

  const mostrate = voci.filter(v => voceInFiltro(v, filtro)).slice(-200).reverse();
  const btn = { padding: "8px 10px", borderRadius: 10, border: `1px solid ${theme.border}`, background: "transparent", color: theme.text, cursor: "pointer", fontWeight: 700, fontSize: "0.75rem" };

  async function copia() {
    svuotaTracce();
    const ok = await copiaNegliAppunti(testoDiario(leggiDiario().filter(v => voceInFiltro(v, filtro))));
    showToast(ok ? "📋 Diario copiato: incollalo in chat" : "❌ Copia non riuscita", ok ? "#10b981" : "#ef4444");
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontSize: "0.7rem", color: theme.text2 }}>
        Dispositivo {idDispositivo()} · {voci.length} voci. Registra pulsanti toccati, pagine, rete ed errori; mai il testo che scrivi.
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {FILTRI_DIARIO.map(([k, nome]) => (
          <button key={k} onClick={() => setFiltro(k)} style={{ ...btn, background: filtro === k ? theme.accent : "transparent", color: filtro === k ? "#000" : theme.text }}>{nome}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={copia} style={{ ...btn, flex: 1, color: theme.accent, borderColor: theme.accent }}>📋 Copia diario</button>
        <button onClick={() => { if (window.confirm("Svuotare il Diario?")) { azzeraDiario(); setVoci([]); } }} style={{ ...btn, color: "#ef4444", borderColor: "rgba(239,68,68,0.5)" }}>🗑️ Svuota</button>
      </div>
      <div style={{ maxHeight: 260, overflowY: "auto", border: `1px solid ${theme.border}`, borderRadius: 10, padding: 8, fontFamily: "monospace", fontSize: "0.68rem", color: theme.text }}>
        {mostrate.length === 0 && <div style={{ color: theme.text2 }}>Nessuna voce.</div>}
        {mostrate.map((v, i) => (
          <div key={i} style={{ padding: "3px 0", borderBottom: `1px solid ${theme.border}`, wordBreak: "break-word" }}>
            <span style={{ color: theme.text2 }}>{dataOra(v.ts)} </span>
            {iconaCategoria(categoriaVoce(v))}{v.testo}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── I DUE PULSANTI MANUALI (popup e Impostazioni → Supabase) ─────────────
//  1) Anti-pausa GitHub: fa partire a mano il workflow «Anti-pausa Supabase» (ping + scrittura; se Supabase non
//     risponde prova anche il ripristino).
//  2) Riattiva Supabase: fa partire il workflow «Riattiva Supabase» (ripristino diretto del progetto in pausa).
// Dopo ciascuno l'app controlla ogni 15 s finche' Supabase torna a rispondere.
export function PulsantiAntipausa({ theme, supabaseUrl, supabaseKey, onRipreso, showToast, chiudiDopo }) {
  const [fase, setFase] = useState("idle"); // idle | invio | attesa | ok | errore
  const [messaggio, setMessaggio] = useState("");
  const [bozzaToken, setBozzaToken] = useState("");
  const [haToken, setHaToken] = useState(() => !!leggiTokenGh());
  const fermo = useRef(false);
  useEffect(() => { fermo.current = false; return () => { fermo.current = true; }; }, []);

  async function lancia(workflow, etichetta) {
    setMessaggio("");
    if (!haToken) {
      if (!bozzaToken.trim()) { setFase("errore"); setMessaggio("Incolla prima il token GitHub (solo la prima volta)."); return; }
      salvaTokenGh(bozzaToken); setHaToken(true); setBozzaToken("");
    }
    setFase("invio");
    traccia("Supabase", `Pulsante manuale: ${etichetta}`);
    const r = await avviaRiattivazione(workflow);
    if (!r.ok) {
      setFase("errore");
      window.alert(`⚠️ ${etichetta} NON partito (${r.motivo}).`);
      if (r.motivo === "token-non-valido" || r.motivo === "token-senza-permesso" || r.motivo === "manca-token") {
        salvaTokenGh(""); setHaToken(false);
        setMessaggio(r.motivo === "token-senza-permesso"
          ? "Il token non ha il permesso «Actions: Read and write» su questo repository, oppure il workflow non esiste ancora su GitHub (applica prima il patch)."
          : "Token GitHub non valido o scaduto. Incolla un token nuovo.");
      } else {
        setMessaggio("Impossibile contattare GitHub (" + r.motivo + "). Riprova, oppure usa «Apri dashboard Supabase».");
      }
      return;
    }
    setFase("attesa"); setMessaggio(`${etichetta}: avviato. Attendo Supabase (di solito 2-5 minuti)…`);
    const tornato = await attendiRipresa(supabaseUrl, supabaseKey, {
      siFerma: () => fermo.current,
      alGiro: (sec) => setMessaggio(`${etichetta}: attendo Supabase… ${sec}s`),
    });
    if (fermo.current) return;
    if (tornato) {
      setFase("ok"); setMessaggio("✅ Supabase è di nuovo online.");
      showToast("✅ Supabase di nuovo online", "#10b981");
      onRipreso();
      if (chiudiDopo) setTimeout(chiudiDopo, 1800);
    } else {
      setFase("errore");
      window.alert("⚠️ Supabase non risponde ancora. Controlla il dashboard: potrebbe servire «Resume project» a mano.");
      setMessaggio("Supabase non risponde ancora. Controlla il dashboard (potrebbe servire «Resume project» a mano).");
    }
  }

  async function riprova() {
    traccia("Supabase", "Riprova manuale");
    setMessaggio("Controllo…");
    const s = await sondaSupabase(supabaseUrl, supabaseKey);
    if (s.ok) { setFase("ok"); setMessaggio("✅ Supabase risponde."); onRipreso(); if (chiudiDopo) setTimeout(chiudiDopo, 1200); }
    else setMessaggio(`Ancora nessuna risposta (${s.stato || s.errore}).`);
  }

  const occupato = fase === "invio" || fase === "attesa";
  const b = { padding: "12px", borderRadius: 12, border: "none", fontWeight: 800, cursor: "pointer", width: "100%", fontSize: "0.9rem", boxSizing: "border-box" };
  const contorno = { ...b, background: "transparent", border: `1px solid ${theme.border}`, color: theme.text };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {!haToken && !occupato && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <input value={bozzaToken} onChange={e => setBozzaToken(e.target.value)} placeholder="Token GitHub (solo la prima volta)" autoComplete="off"
            style={{ padding: 10, borderRadius: 10, border: `1px solid ${theme.border}`, background: "transparent", color: theme.text }} />
          <div style={{ fontSize: "0.65rem", color: theme.text2 }}>Permesso richiesto: «Actions: Read and write» solo su tesonemgs5/evfuel. Resta su questo dispositivo.</div>
        </div>
      )}
      {messaggio && <div style={{ fontSize: "0.8rem", color: fase === "errore" ? "#ef4444" : fase === "ok" ? "#10b981" : theme.text }}>{messaggio}</div>}
      <button disabled={occupato} onClick={() => lancia(WORKFLOW_ANTIPAUSA, "Anti-pausa GitHub")} style={{ ...b, background: "#f59e0b", color: "#000", opacity: occupato ? 0.6 : 1 }}>
        {occupato ? "⏳ In corso…" : "1️⃣ Anti-pausa GitHub (ping + ripristino)"}
      </button>
      <button disabled={occupato} onClick={() => lancia(WORKFLOW_RIATTIVA, "Riattiva Supabase")} style={{ ...b, background: "#10b981", color: "#000", opacity: occupato ? 0.6 : 1 }}>
        {occupato ? "⏳ In corso…" : "2️⃣ Riattiva Supabase (ripristina progetto)"}
      </button>
      <button disabled={occupato} onClick={riprova} style={contorno}>Riprova adesso</button>
      <a href={urlDashboard(supabaseUrl)} target="_blank" rel="noreferrer" style={{ ...contorno, display: "block", textAlign: "center", textDecoration: "none", color: theme.accent }}>Apri dashboard Supabase</a>
    </div>
  );
}

// ── Popup «Supabase non risponde» ─────────────────────────────────
// Si apre da solo (una volta per episodio) quando l'app e' online ma Supabase non risponde davvero,
// e si riapre toccando il banner rosso OFFLINE (apriTick).
export function AvvisoSupabase({ theme, supabaseKo, isOnline, supabaseUrl, supabaseKey, onRipreso, showToast, apriTick }) {
  const [aperto, setAperto] = useState(false);
  const giaMostrato = useRef(false);

  useEffect(() => { if (apriTick) setAperto(true); }, [apriTick]);

  useEffect(() => {
    if (!supabaseKo || !isOnline) { if (!supabaseKo) giaMostrato.current = false; return; }
    if (giaMostrato.current) return;
    let annullata = false;
    (async () => {
      const s = await sondaSupabase(supabaseUrl, supabaseKey);
      if (annullata || s.ok) return;
      giaMostrato.current = true;
      allarme(`Supabase non risponde (stato ${s.stato || s.errore}); probabile pausa per inattività`);
      setAperto(true);
    })();
    return () => { annullata = true; };
  }, [supabaseKo, isOnline, supabaseUrl, supabaseKey]);

  if (!aperto) return null;
  return (
    <div role="dialog" aria-modal="true" style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.7)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: theme.bg2, border: `1px solid ${theme.border}`, borderRadius: 18, padding: 18, maxWidth: 380, width: "100%", maxHeight: "92vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: 10, color: theme.text }}>
        <div style={{ fontSize: "1.1rem", fontWeight: 900 }}>⚠️ Supabase non risponde</div>
        <div style={{ fontSize: "0.85rem", color: theme.text2, lineHeight: 1.4 }}>
          Probabilmente il progetto è in <b>pausa per inattività</b> (piano gratuito). I tuoi dati sono al sicuro: l'app continua in locale e invierà tutto appena Supabase torna online.
        </div>
        <PulsantiAntipausa theme={theme} supabaseUrl={supabaseUrl} supabaseKey={supabaseKey} onRipreso={onRipreso} showToast={showToast} chiudiDopo={() => setAperto(false)} />
        <button onClick={() => setAperto(false)} style={{ padding: 12, borderRadius: 12, border: "none", background: "transparent", color: theme.text2, fontWeight: 600, cursor: "pointer" }}>Chiudi</button>
      </div>
    </div>
  );
}
