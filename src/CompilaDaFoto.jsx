import { useState, useRef, useEffect } from "react";
import { leggiConMotore } from "./ocrMotori.js";
import { estraiRicarica, normalizzaCampiRicarica, estraiJson, unisciCampi, costruisciPromptRicarica, etichettaCampo, CAMPI_RICARICA } from "./ocrRicarica.js";
import { traccia, testoDiario, leggiDiario } from "./diario.js";

async function copia(testo) {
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

const MOTORI = [["paddle", "PaddleOCR"], ["tesseract", "Tesseract"]];
// Nel Diario si scrivono SOLO conteggi e nomi dei campi, mai i valori letti.
const nomiCampi = (campi) => Object.keys(campi).join(", ") || "nessuno";

// «Compila da foto»: legge una foto con l'OCR sul telefono (PaddleOCR, poi Tesseract se serve), ricava un JSON con i campi
// della ricarica e lo applica al modulo. In alternativa: copi il prompt, lo dai a un'AI con la foto e incolli il JSON che risponde.
export default function CompilaDaFoto({ theme: T, settings, showToast, onApplica, fotoIniziale, onFotoUsata }) {
  const [aperto, setAperto] = useState(false);
  const [fase, setFase] = useState("idle"); // idle | lettura | pronto
  const [stato, setStato] = useState({});   // { paddle: 0-100 | "ok" | "errore", tesseract: ... }
  const [testi, setTesti] = useState({});
  const [campi, setCampi] = useState(null);
  const [avvisi, setAvvisi] = useState([]);
  const [incollato, setIncollato] = useState("");
  const inputRef = useRef(null);

  const bottone = { padding: "8px 12px", borderRadius: 10, border: `1px solid ${T.border}`, background: "transparent", color: T.text, fontSize: "0.78rem", fontWeight: 700, cursor: "pointer" };
  const primario = { ...bottone, background: T.accent, color: "#04121a", border: "none" };
  const dire = (msg, col) => { if (showToast) showToast(msg, col); };

  async function leggiFoto(file) {
    if (!file) return;
    traccia("OCR", `Foto scelta: ${Math.round(file.size / 1024)} KB, ${file.type || "tipo sconosciuto"}`);
    setFase("lettura"); setCampi(null); setAvvisi([]); setStato({}); setTesti({});
    const letti = {};
    let unito = {};
    for (const [motore] of MOTORI) {
      // Tesseract serve solo se PaddleOCR non ha trovato i campi essenziali.
      if (motore === "tesseract" && unito.kwh_eff && unito.pct_prima && unito.pct_dopo) { traccia("OCR", "Tesseract non serve: campi essenziali già trovati"); continue; }
      const t0 = performance.now();
      setStato((s) => ({ ...s, [motore]: 0 }));
      try {
        const r = await leggiConMotore(motore, file, (v) => setStato((s) => ({ ...s, [motore]: v })));
        letti[motore] = r.text || "";
        const trovati = estraiRicarica(letti[motore]).campi;
        unito = unisciCampi(unito, trovati);
        traccia("OCR", `${motore}: ${letti[motore].length} caratteri in ${Math.round(performance.now() - t0)} ms; campi: ${nomiCampi(trovati)}`);
        setStato((s) => ({ ...s, [motore]: "ok" }));
      } catch (e) {
        letti[motore] = "";
        traccia("OCR", `${motore}: errore ${String(e?.message || e).slice(0, 120)}`);
        setStato((s) => ({ ...s, [motore]: "errore" }));
      }
    }
    setTesti(letti);
    const { campi: validi, avvisi: av } = normalizzaCampiRicarica(unito);
    traccia("OCR", `Risultato: campi ${nomiCampi(validi)}; avvisi ${av.length}`);
    setCampi(validi); setAvvisi(av); setFase("pronto");
  }

  useEffect(() => {
    if (!fotoIniziale) return;
    setAperto(true);
    traccia("OCR", "Foto ricevuta dalla condivisione");
    leggiFoto(fotoIniziale);
    if (onFotoUsata) onFotoUsata();
    // eslint-disable-next-line
  }, [fotoIniziale]);

  function applicaJsonIncollato() {
    const ogg = estraiJson(incollato);
    if (!ogg) { traccia("OCR", "JSON incollato: non valido"); dire("⚠️ Non trovo un JSON valido nel testo incollato", "#f59e0b"); return; }
    const { campi: validi, avvisi: av } = normalizzaCampiRicarica(ogg);
    traccia("OCR", `JSON incollato: campi ${nomiCampi(validi)}; avvisi ${av.length}`);
    setCampi(validi); setAvvisi(av); setFase("pronto");
  }

  function applica() {
    if (!campi || !Object.keys(campi).length) return;
    traccia("OCR", `Applicati al modulo: ${nomiCampi(campi)}`);
    onApplica(campi);
    setAperto(false);
    dire("📷 Campi compilati: controlla e salva", "#22c55e");
  }

  const copiaCosa = async (cosa, testo) => { const ok = await copia(testo); traccia("OCR", `Copia ${cosa}: ${ok ? "ok" : "non riuscita"}`); dire(ok ? `📋 ${cosa} copiato` : "⚠️ Copia non riuscita", ok ? "#22c55e" : "#f59e0b"); };
  const testoLetto = MOTORI.filter(([m]) => testi[m]).map(([m, n]) => `--- ${n} ---\n${testi[m]}`).join("\n\n");
  const logOcr = () => testoDiario(leggiDiario().filter((v) => v.categoria === "OCR"));

  const prompt = costruisciPromptRicarica({ luogo: settings && settings.luogo, prezzo: settings && settings.prezzo });

  return (
    <div style={{ gridColumn: "1/-1", marginBottom: 12 }}>
      <button style={{ ...primario, width: "100%", padding: "10px 12px" }} onClick={() => setAperto(true)}>📷 Compila da foto</button>
      {aperto && (
        <div onClick={() => setAperto(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", zIndex: 9000, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: T.bg, color: T.text, border: `1px solid ${T.border}`, borderRadius: 16, padding: 14, width: "100%", maxWidth: 460, maxHeight: "88vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ fontSize: "0.8rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.1em" }}>📷 Compila da foto</div>
              <button style={bottone} onClick={() => setAperto(false)}>Chiudi</button>
            </div>
            <input ref={inputRef} type="file" accept="image/*" style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; leggiFoto(f); }} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button style={primario} disabled={fase === "lettura"} onClick={() => inputRef.current && inputRef.current.click()}>{fase === "lettura" ? "Lettura in corso…" : "Scegli foto"}</button>
              <button style={bottone} onClick={() => copiaCosa("log OCR", logOcr() || "(nessun log OCR)")}>📋 Copia log</button>
            </div>
            <div style={{ marginTop: 6, fontSize: "0.68rem", color: T.text2 }}>Puoi anche condividere la foto con EVFuel da Galleria o altre app: si apre qui già letta.</div>

            {fase === "lettura" && (
              <div style={{ marginTop: 8, fontSize: "0.72rem", color: T.text2 }}>
                {MOTORI.filter(([m]) => m in stato).map(([m, n]) => (
                  <div key={m}>{n}: {stato[m] === "ok" ? "✓ letto" : stato[m] === "errore" ? "✗ non riuscito" : `${stato[m]}%`}</div>
                ))}
              </div>
            )}

            <div style={{ marginTop: 12, borderTop: `1px solid ${T.border}`, paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: "0.72rem", color: T.text2 }}>Con un'AI: copia il prompt, daglielo insieme alla foto e incolla il JSON che risponde.</div>
              <button style={bottone} onClick={() => copiaCosa("prompt", prompt)}>📋 Copia prompt per l'AI</button>
              <textarea value={incollato} onChange={(e) => setIncollato(e.target.value)} rows={4} placeholder="Incolla qui il JSON"
                style={{ width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.06)", color: T.text, border: `1px solid ${T.border}`, borderRadius: 8, padding: 8, fontFamily: "monospace", fontSize: "0.72rem" }} />
              <button style={bottone} disabled={!incollato.trim()} onClick={applicaJsonIncollato}>Leggi il JSON</button>
            </div>

            {fase === "pronto" && campi && (
              <div style={{ marginTop: 12, borderTop: `1px solid ${T.border}`, paddingTop: 10 }}>
                {Object.keys(campi).length === 0 ? (
                  <div style={{ fontSize: "0.75rem", color: "#f59e0b" }}>Non ho trovato campi. Prova con una foto più nitida, oppure usa il JSON da un'AI.</div>
                ) : (
                  <div style={{ fontSize: "0.78rem", color: T.text, display: "grid", gridTemplateColumns: "auto 1fr", gap: "2px 10px" }}>
                    {CAMPI_RICARICA.filter((c) => campi[c] != null).map((c) => (
                      <div key={c} style={{ display: "contents" }}><span style={{ color: T.text2 }}>{etichettaCampo(c)}</span><span style={{ fontFamily: "monospace" }}>{String(campi[c])}</span></div>
                    ))}
                  </div>
                )}
                {avvisi.map((a, i) => <div key={i} style={{ fontSize: "0.7rem", color: "#f59e0b", marginTop: 4 }}>⚠️ {a}</div>)}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  <button style={primario} disabled={Object.keys(campi).length === 0} onClick={applica}>✅ Applica al modulo</button>
                  <button style={bottone} onClick={() => copiaCosa("JSON", JSON.stringify(campi, null, 2))}>📋 Copia JSON</button>
                  {testoLetto && <button style={bottone} onClick={() => copiaCosa("testo letto", testoLetto)}>📋 Copia testo letto</button>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
