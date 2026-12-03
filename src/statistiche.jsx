import { useState, useEffect } from "react";

// Statistiche GitHub dell'app. I dati NON stanno in questo repository: si leggono dal repository
// privato note1977/note e solo con un token di sola lettura che resta su questo dispositivo.
// Senza accesso la sezione si vede ma non mostra nessun dato.
const REPO_PRIVATO = "note1977/note";
const CHIAVE_TOKEN = "gh_stat_token";
const COLORE_STELLE = "#f59e0b";

const dataBreve = (g) => g.slice(8, 10) + "/" + g.slice(5, 7);
const dataLunga = (g) => g.slice(8, 10) + "/" + g.slice(5, 7) + "/" + g.slice(0, 4);
const tick = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

function leggiToken() {
  try { return localStorage.getItem(CHIAVE_TOKEN) || ""; } catch { return ""; }
}

export default function SezioneStatistiche({ progetto, theme, ChartLinea }) {
  const [token, setToken] = useState(leggiToken);
  const [bozza, setBozza] = useState("");
  const [stato, setStato] = useState("idle"); // idle | carico | ok | negato | errore
  const [dati, setDati] = useState(null);
  const [aperta, setAperta] = useState(true);

  useEffect(() => {
    if (!token) { setStato("idle"); setDati(null); return undefined; }
    let annullata = false;
    setStato("carico");
    fetch(`https://api.github.com/repos/${REPO_PRIVATO}/contents/${progetto}/statistiche/storico.json`, {
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    })
      .then((r) => {
        if (r.status === 401 || r.status === 403 || r.status === 404) { const e = new Error("negato"); e.negato = true; throw e; }
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then((d) => { if (!annullata) { setDati(d); setStato("ok"); } })
      .catch((e) => { if (!annullata) { setDati(null); setStato(e && e.negato ? "negato" : "errore"); } });
    return () => { annullata = true; };
  }, [token, progetto]);

  const accedi = () => {
    const t = bozza.trim();
    if (!t) return;
    try { localStorage.setItem(CHIAVE_TOKEN, t); } catch { /* ignora */ }
    setBozza("");
    setToken(t);
  };
  const esci = () => {
    try { localStorage.removeItem(CHIAVE_TOKEN); } catch { /* ignora */ }
    setToken("");
  };

  const scheda = { background: theme.bg2, border: `1px solid ${theme.border}`, borderRadius: 14, overflow: "hidden" };
  const titolo = { fontSize: "0.65rem", color: theme.text2, textTransform: "uppercase", letterSpacing: "0.1em" };
  const piccolo = { fontSize: "0.75rem", color: theme.text2, lineHeight: 1.5 };

  const g = (dati && dati.giornaliero) || {};
  const giorni = Object.keys(g).sort();
  const serieTraffico = (campo) => giorni.filter((d) => g[d][campo] != null)
    .map((d) => ({ label: dataBreve(d), titolo: dataLunga(d), y: g[d][campo] }));
  const serieStelle = Object.entries((dati && dati.stelle) || {}).sort((a, b) => a[0].localeCompare(b[0]))
    .map(([d, n]) => ({ label: dataBreve(d), titolo: dataLunga(d), y: n }));
  const ril = dati && dati.rilevazioni && dati.rilevazioni.length ? dati.rilevazioni[dati.rilevazioni.length - 1] : null;
  const fin = (ril && ril.finestra_14_giorni) || {};
  const errore = dati && dati.ultimo_errore;

  const cella = (etichetta, valore, sotto, colore) => (
    <div style={{ flex: "1 1 0", minWidth: 90, padding: "10px 8px", background: "rgba(255,255,255,0.03)", borderRadius: 10, textAlign: "center" }}>
      <div style={{ ...titolo, marginBottom: 4 }}>{etichetta}</div>
      <div style={{ fontSize: "1.3rem", fontWeight: 700, fontFamily: "monospace", color: colore || theme.text }}>{valore}</div>
      {sotto ? <div style={{ ...piccolo, fontSize: "0.65rem" }}>{sotto}</div> : null}
    </div>
  );

  const riquadroGrafico = (nome, serie, colore, unita) => (
    <div style={{ ...scheda, padding: "0 0 6px" }}>
      <ChartLinea title={nome} data={serie} initialVisible={14} labelW={34} color={colore} theme={theme}
        formatTick={tick} formatValue={(v) => v + " " + unita} />
    </div>
  );

  const tabella = (testa, righe) => (
    <div style={{ ...scheda, padding: "10px 12px" }}>
      <div style={{ ...titolo, marginBottom: 6 }}>{testa}</div>
      {righe.length === 0 && <div style={piccolo}>Nessun dato.</div>}
      {righe.map((r, i) => (
        <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "5px 0", borderTop: i ? "1px solid rgba(255,255,255,0.05)" : "none", fontSize: "0.8rem" }}>
          <span style={{ color: theme.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r[0]}</span>
          <span style={{ fontFamily: "monospace", color: theme.text2, flexShrink: 0 }}>{r[1]} · {r[2]} unici</span>
        </div>
      ))}
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ ...scheda, padding: "12px 10px" }}>
        <div onClick={() => setAperta(!aperta)} style={{ ...titolo, cursor: "pointer", display: "flex", justifyContent: "space-between" }}>
          <span>Statistiche GitHub · {progetto}</span><span>{aperta ? "▲" : "▼"}</span>
        </div>
        {aperta && (
          <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
            {stato === "idle" && (
              <>
                <div style={piccolo}>Statistiche riservate: le vede solo chi ha accesso a note1977.</div>
                <input type="password" value={bozza} onChange={(e) => setBozza(e.target.value)} placeholder="Token di sola lettura"
                  autoComplete="off" style={{ padding: "10px", borderRadius: 10, border: `1px solid ${theme.border}`, background: "transparent", color: theme.text, fontSize: "0.85rem" }} />
                <button onClick={accedi} style={{ padding: "10px", borderRadius: 10, border: `1px solid ${theme.border}`, background: "rgba(0,229,255,0.1)", color: theme.accent, fontWeight: 800, cursor: "pointer" }}>ACCEDI</button>
              </>
            )}
            {stato === "carico" && <div style={piccolo}>Caricamento…</div>}
            {(stato === "negato" || stato === "errore") && (
              <>
                <div style={{ ...piccolo, color: "#ef4444" }}>
                  {stato === "negato" ? "Accesso negato o dati non disponibili: token non valido, scaduto o senza permesso su note1977." : "Impossibile leggere le statistiche (rete o GitHub non raggiungibili)."}
                </div>
                <button onClick={esci} style={{ padding: "10px", borderRadius: 10, border: `1px solid ${theme.border}`, background: "transparent", color: theme.text2, cursor: "pointer" }}>RIMUOVI TOKEN</button>
              </>
            )}
            {stato === "ok" && (
              <>
                {errore && (
                  <div style={{ ...piccolo, color: "#f59e0b" }}>
                    ⚠️ Raccolta del {dataLunga(errore.data)} incompleta: {(errore.messaggi || []).join(" | ")}
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {cella("⭐ Stelle", ril && ril.stelle != null ? ril.stelle : "n.d.", ril && ril.fork != null ? ril.fork + " fork" : "", COLORE_STELLE)}
                  {cella("Visualizz.", fin.visualizzazioni != null ? fin.visualizzazioni : "n.d.", fin.visitatori_unici != null ? fin.visitatori_unici + " unici · 14 gg" : "")}
                  {cella("Cloni", fin.cloni != null ? fin.cloni : "n.d.", fin.clonatori_unici != null ? fin.clonatori_unici + " unici · 14 gg" : "")}
                </div>
                {ril && <div style={piccolo}>Ultima rilevazione: {dataLunga(ril.data)}</div>}
              </>
            )}
          </div>
        )}
      </div>

      {aperta && stato === "ok" && (
        <>
          {riquadroGrafico("Stelle", serieStelle, COLORE_STELLE, "stelle")}
          {riquadroGrafico("Visualizzazioni al giorno", serieTraffico("visualizzazioni"), theme.accent, "visualizzazioni")}
          {riquadroGrafico("Cloni al giorno", serieTraffico("cloni"), theme.green, "cloni")}
          {tabella("Pagine più visitate", ((ril && ril.pagine_piu_visitate) || []).slice(0, 5).map((p) => [p.percorso, p.visualizzazioni, p.visitatori_unici]))}
          {tabella("Provenienza delle visite", ((ril && ril.provenienza) || []).slice(0, 5).map((p) => [p.sito, p.visualizzazioni, p.visitatori_unici]))}
          <button onClick={esci} style={{ padding: "10px", borderRadius: 10, border: `1px solid ${theme.border}`, background: "transparent", color: theme.text2, cursor: "pointer", fontSize: "0.75rem" }}>ESCI DALLE STATISTICHE</button>
        </>
      )}
    </div>
  );
}
