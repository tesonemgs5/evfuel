import { useState, useRef, useEffect } from "react";
import { leggiConMotore } from "./ocrMotori.js";
import { estraiDaTesto, normalizzaCampiRicarica, estraiJson, unisciCampi, trovaCampiNelleParole, trovaTooltip, trovaEnergiaTotale, campiMancanti, costruisciPromptRicarica, etichettaCampo, CAMPI_RICARICA } from "./ocrRicarica.js";
import { traccia, testoDiario, leggiDiario } from "./diario.js";
import { widgetDisponibile, leggiFotoAppunti, scegliFotoGalleria } from "./widget.js";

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

// «Compila da foto»: legge una o più foto con l'OCR sul telefono (PaddleOCR, poi Tesseract se serve). Le schermate dell'app dell'auto
// sono sempre le stesse (vedi estraiSchermata): km totali, % prima, kWh + data. Le foto si sommano finché non premi «Applica».
// In alternativa: copi il prompt, lo dai a un'AI con la foto e incolli il JSON che risponde.
const ETICHETTA_SCHERMATA = { km: "km totali", batteria: "% prima", energia: "kWh e data", cruscotto: "cruscotto: km totali e % prima" };
// Foto con quadratini numerati sui campi letti (1, 2, 3...) e legenda sotto.
function dimensioniImmagine(url) {
  return new Promise((ok) => { const im = new Image(); im.onload = () => ok({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => ok({ w: 0, h: 0 }); im.src = url; });
}
function FotoConQuadratini({ anteprima, T, numero }) {
  const { url, w, h, marcatori, campi } = anteprima;
  const ok = w > 0 && h > 0;
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ position: "relative", width: "100%", lineHeight: 0 }}>
        <img src={url} alt={`Foto ${numero}`} style={{ width: "100%", borderRadius: 8, display: "block" }} />
        {ok && marcatori.map((m, i) => (
          <div key={m.campo} style={{ position: "absolute", left: `${(m.bbox.x0 / w) * 100}%`, top: `${(m.bbox.y0 / h) * 100}%`,
            width: `${((m.bbox.x1 - m.bbox.x0) / w) * 100}%`, height: `${((m.bbox.y1 - m.bbox.y0) / h) * 100}%`,
            border: "2px solid #22c55e", borderRadius: 3, boxSizing: "border-box" }}>
            <span style={{ position: "absolute", left: -2, top: -16, minWidth: 16, height: 16, padding: "0 3px", background: "#22c55e", color: "#04121a",
              fontSize: 11, fontWeight: 800, lineHeight: "16px", textAlign: "center", borderRadius: 3, boxSizing: "border-box" }}>{numeroMarcatore(m, i)}</span>
          </div>
        ))}
      </div>
      <div style={{ fontSize: "0.7rem", color: T.text2, marginTop: 4 }}>
        {marcatori.length
          ? marcatori.map((m, i) => <div key={m.campo}><b style={{ color: "#22c55e" }}>{numeroMarcatore(m, i)}</b> = {(m.campi || [m.campo]).filter((c) => campi[c] != null).map((c, k) => <span key={c}>{k > 0 ? " · " : ""}{etichettaCampo(c)}: <span style={{ fontFamily: "monospace" }}>{String(campi[c])}</span></span>)}</div>)
          : "Nessun campo da segnare su questa foto."}
      </div>
    </div>
  );
}

// numero del quadratino: il riquadro del grafico (giorno + kWh insieme) è sempre il 3
const numeroMarcatore = (m, i) => (m.campo === "tooltip" ? 3 : i + 1);

const fotoCompleta = (tipo, c) => tipo === "km" ? c.km != null : tipo === "batteria" ? c.pct_prima != null : tipo === "cruscotto" ? (c.km != null && c.pct_prima != null) : tipo === "energia" ? (c.kwh_eff != null && c.data != null) : false;

export default function CompilaDaFoto({ theme: T, settings, showToast, onApplica, fotoIniziali, onFotoUsata, ricariche, onAggiungiARicarica }) {
  const [aperto, setAperto] = useState(false);
  const [fase, setFase] = useState("idle"); // idle | lettura | pronto
  const [stato, setStato] = useState({});   // { paddle: 0-100 | "ok" | "errore", tesseract: ... }
  const [testi, setTesti] = useState([]);   // [{ nome, testo }]
  const [lette, setLette] = useState([]);   // una riga per foto letta
  const [campi, setCampi] = useState(null);
  const [avvisi, setAvvisi] = useState([]);
  const [incollato, setIncollato] = useState("");
  const [scelta, setScelta] = useState(null);     // { campi, tutti, passo: "chiedi" | "elenco" } mentre si decide dove mettere i dati
  const [elenco, setElenco] = useState(false); // elenco delle ricariche già inserite aperto
  const [versoNuova, setVersoNuova] = useState(false); // scelto «nuova ricarica»: i dati singoli successivi vanno lì senza richiedere
  const [applicati, setApplicati] = useState({}); // campi già applicati uno per uno
  const [anteprime, setAnteprime] = useState([]); // una per foto: { url, w, h, marcatori, campi }
  const inputRef = useRef(null);
  const [trascino, setTrascino] = useState(false); // un'immagine è sopra il riquadro
  const [esito, setEsito] = useState("");             // conferma «applicato» mostrata dentro la finestra
  const leggiRef = useRef(null);            // sempre l'ultima leggiFoto (per l'incolla da tastiera)
  const accRef = useRef({});                // campi letti finora, grezzi

  const bottone = { padding: "8px 12px", borderRadius: 10, border: `1px solid ${T.border}`, background: "transparent", color: T.text, fontSize: "0.78rem", fontWeight: 700, cursor: "pointer" };
  const primario = { ...bottone, background: T.accent, color: "#04121a", border: "none" };
  const dire = (msg, col) => { if (showToast) showToast(msg, col); };

  function mostra(grezzi) {
    // La % dopo non si legge mai dalle foto: resta quella predefinita nelle Impostazioni.
    const { campi: validi, avvisi: av } = normalizzaCampiRicarica(grezzi);
    delete validi.pct_dopo;
    setCampi(validi); setAvvisi(av); setFase("pronto");
  }

  function azzera() { setEsito(""); anteprime.forEach((a) => { try { URL.revokeObjectURL(a.url); } catch { /* ok */ } }); setAnteprime([]); setApplicati({}); setScelta(null); setElenco(false); setVersoNuova(false); accRef.current = {}; setCampi(null); setAvvisi([]); setLette([]); setTesti([]); setStato({}); setFase("idle"); }

  async function leggiFoto(elenco) {
    const files = (Array.isArray(elenco) ? elenco : [elenco]).filter(Boolean);
    if (!files.length) return;
    setFase("lettura");
    const anno = new Date().getFullYear();
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      traccia("OCR", `Foto ${i + 1}/${files.length}: ${Math.round(file.size / 1024)} KB, ${file.type || "tipo sconosciuto"}`);
      setStato({});
      let tipo = null, daSchermata = {}, generici = {};
      const listeParole = [];
      const nuoviTesti = [];
      for (const [motore, nome] of MOTORI) {
        // Il secondo motore serve solo se il primo non ha trovato tutto quello che serve.
        const finito = tipo ? fotoCompleta(tipo, daSchermata) : (generici.kwh_eff && generici.pct_prima);
        if (motore === "tesseract" && finito) { traccia("OCR", "Tesseract non serve: campi già trovati"); continue; }
        const t0 = performance.now();
        setStato((st) => ({ ...st, [motore]: 0 }));
        try {
          const r = await leggiConMotore(motore, file, (v) => setStato((st) => ({ ...st, [motore]: v })));
          const testo = r.text || "";
          if (r.words && r.words.length) listeParole.push({ parole: r.words, w: r.width || 0, h: r.height || 0 });
          nuoviTesti.push({ nome: `Foto ${i + 1} · ${nome}`, testo });
          const e = estraiDaTesto(testo, anno);
          if (e.schermata) { tipo = tipo || e.schermata; daSchermata = unisciCampi(daSchermata, e.campi); }
          else generici = unisciCampi(generici, e.campi);
          traccia("OCR", `${motore}: ${testo.length} caratteri in ${Math.round(performance.now() - t0)} ms; ${e.schermata ? "schermata " + e.schermata + "; " : ""}campi: ${nomiCampi(e.campi)}`);
          setStato((st) => ({ ...st, [motore]: "ok" }));
        } catch (err) {
          traccia("OCR", `${motore}: errore ${String(err?.message || err).slice(0, 120)}`);
          setStato((st) => ({ ...st, [motore]: "errore" }));
        }
      }
      let trovati = tipo ? daSchermata : generici;
      // Statistiche: il riquadro del grafico (giorno + kWh) vale più del testo; senza riquadro conta l'«Energia totale» sopra la sua scritta
      let marcatori = [], misura = { w: 0, h: 0 };
      if (tipo === "energia") {
        const aRif = trovati.data ? Number(String(trovati.data).slice(0, 4)) : anno;
        for (const l of listeParole) {
          const tt = trovaTooltip(l.parole, aRif, new Date(), settings && Number(settings.batteria) > 0 ? Number(settings.batteria) * 1.3 : 100);
          if (tt) {
            trovati = { ...trovati, kwh_eff: tt.kwh, ...(tt.data ? { data: tt.data } : {}) };
            marcatori = [{ campo: "tooltip", campi: tt.data ? ["data", "kwh_eff"] : ["kwh_eff"], bbox: tt.bbox }];
            misura = { w: l.w, h: l.h };
            break;
          }
        }
        if (!marcatori.length) {
          for (const l of listeParole) {
            const et = trovaEnergiaTotale(l.parole);
            if (et) { if (!trovati.data) trovati = { ...trovati, kwh_eff: et.kwh }; break; }
          }
        }
      }
      accRef.current = { ...accRef.current, ...trovati };
      // quadratini numerati: si usa la lettura delle parole che ritrova più campi
      if (!marcatori.length) for (const l of listeParole) { const m = trovaCampiNelleParole(l.parole, trovati); if (m.length > marcatori.length) { marcatori = m; misura = { w: l.w, h: l.h }; } }
      try {
        const url = URL.createObjectURL(file);
        const { w, h } = await dimensioniImmagine(url);
        // i riquadri sono nelle misure dell'immagine letta dal motore (può essere ridotta), non in quelle del file
        setAnteprime((v) => [...v, { url, w: misura.w || w, h: misura.h || h, marcatori, campi: trovati }]);
      } catch { /* l'anteprima non è essenziale */ }
      setTesti((vecchi) => [...vecchi, ...nuoviTesti]);
      setLette((v) => [...v, Object.keys(trovati).length ? `✓ ${tipo ? ETICHETTA_SCHERMATA[tipo] : nomiCampi(trovati)}` : "✗ non riconosciuta"]);
      traccia("OCR", `Foto ${i + 1}: ${tipo ? "schermata " + tipo : "generica"}; campi ${nomiCampi(trovati)}`);
    }
    mostra(accRef.current);
  }

  useEffect(() => {
    if (!fotoIniziali || !fotoIniziali.length) return;
    setAperto(true);
    traccia("OCR", `Foto ricevute dalla condivisione: ${fotoIniziali.length}`);
    leggiFoto(fotoIniziali);
    if (onFotoUsata) onFotoUsata();
    // eslint-disable-next-line
  }, [fotoIniziali]);

  function applicaJsonIncollato() {
    const ogg = estraiJson(incollato);
    if (!ogg) { traccia("OCR", "JSON incollato: non valido"); dire("⚠️ Non trovo un JSON valido nel testo incollato", "#f59e0b"); return; }
    const { campi: validi } = normalizzaCampiRicarica(ogg);
    traccia("OCR", `JSON incollato: campi ${nomiCampi(validi)}`);
    accRef.current = { ...accRef.current, ...ogg };
    mostra(accRef.current);
  }

  // Dove mettere i dati: in una ricarica nuova (il modulo qui sotto) o in una già inserita a cui manca qualcosa.
  const haRicariche = Array.isArray(ricariche) && ricariche.length > 0 && !!onAggiungiARicarica;

  // Chiude la finestra quando tutti i dati mostrati sono stati applicati.
  function chiudiSeFinito(applicatiOra) {
    const tutti = Object.keys(campi || {}).every((k) => applicatiOra[k]);
    if (tutti) setTimeout(() => { azzera(); setAperto(false); }, 1300);
  }

  function inNuova(cs, tutti) {
    traccia("OCR", `Applicati alla nuova ricarica: ${nomiCampi(cs)}`);
    onApplica(cs);
    setScelta(null);
    setVersoNuova(true);
    setEsito(`✅ Applicato al modulo: ${Object.keys(cs).map(etichettaCampo).join(", ")}`);
    const ora = { ...applicati, ...Object.fromEntries(Object.keys(cs).map((c) => [c, true])) };
    setApplicati(ora);
    dire(tutti ? "📷 Campi compilati: controlla e salva" : `📷 ${Object.keys(cs).map(etichettaCampo).join(", ")} applicato`, "#22c55e");
    chiudiSeFinito(tutti ? Object.fromEntries(Object.keys(campi || {}).map((k) => [k, true])) : ora);
  }

  function inEsistente(idx, cs) {
    traccia("OCR", `Aggiunti a una ricarica già inserita: ${nomiCampi(cs)}`);
    setScelta(null);
    onAggiungiARicarica(idx, cs);
    setEsito(`✅ Aggiunto alla ricarica: ${Object.keys(cs).map(etichettaCampo).join(", ")}`);
    setTimeout(() => setAperto(false), 1300);
  }

  // Il pannello «Dove metto i dati?» sta in fondo e resta visibile con la scelta evidenziata.
  function scegliNuova() {
    setElenco(false);
    if (scelta) inNuova(scelta.campi, scelta.tutti);
    else setVersoNuova(true);
  }

  function chiediDove(cs, tutti) {
    if (!cs || !Object.keys(cs).length) return;
    if (!haRicariche || versoNuova) { inNuova(cs, tutti); return; }
    setScelta({ campi: cs, tutti });
    setElenco(false);
    dire("👆 Scegli in basso dove mettere i dati", "#f59e0b");
  }

  // ✕: toglie un dato letto male (non verrà applicato)
  function togli(c) {
    const resto = { ...accRef.current };
    delete resto[c];
    accRef.current = resto;
    mostra(resto);
    setApplicati((v) => { const n = { ...v }; delete n[c]; return n; });
  }

  function applicaUno(c) {
    if (!campi || campi[c] == null) return;
    chiediDove({ [c]: campi[c] }, false);
  }

  function applica() {
    if (!campi || !Object.keys(campi).length) return;
    chiediDove(campi, true);
  }

  const copiaCosa = async (cosa, testo) => { const ok = await copia(testo); traccia("OCR", `Copia ${cosa}: ${ok ? "ok" : "non riuscita"}`); dire(ok ? `📋 ${cosa} copiato` : "⚠️ Copia non riuscita", ok ? "#22c55e" : "#f59e0b"); };
  const testoLetto = testi.filter((x) => x.testo).map((x) => `--- ${x.nome} ---\n${x.testo}`).join("\n\n");
  const logOcr = () => testoDiario(leggiDiario().filter((v) => v.categoria === "OCR"));

  leggiRef.current = leggiFoto;

  // Ctrl+V / incolla: se negli appunti c'è un'immagine, la legge (a finestra aperta)
  useEffect(() => {
    if (!aperto) return undefined;
    const onPaste = (e) => {
      const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
      let imgs = items.filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
      if (!imgs.length) imgs = Array.from((e.clipboardData && e.clipboardData.files) || []).filter((f) => f.type.startsWith("image/")); // file copiato da Esplora risorse
      if (!imgs.length) return;
      e.preventDefault();
      if (leggiRef.current) leggiRef.current(imgs);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [aperto]);

  // Pulsante «Incolla»: legge l'immagine dagli appunti (Android/Chrome chiede il permesso la prima volta)
  async function incollaDaAppunti() {
    // Android (app): legge direttamente gli appunti del telefono, anche più immagini
    if (widgetDisponibile()) {
      try {
        const files = await leggiFotoAppunti();
        if (!files.length) { dire("⚠️ Negli appunti non c'è un'immagine", "#f59e0b"); return; }
        traccia("OCR", `Incolla dagli appunti (nativo): ${files.length} foto`);
        leggiFoto(files);
        return;
      } catch (err) {
        traccia("OCR", `Incolla nativo: ${String((err && err.message) || err).slice(0, 80)}`);
      }
    }
    try {
      if (!navigator.clipboard || !navigator.clipboard.read) throw new Error("appunti non disponibili");
      const voci = await navigator.clipboard.read();
      const files = [];
      for (const v of voci) {
        const tipo = v.types.find((t) => t.startsWith("image/"));
        if (tipo) { const b = await v.getType(tipo); files.push(new File([b], `appunti.${tipo.split("/")[1] || "png"}`, { type: tipo })); }
      }
      if (!files.length) { dire("⚠️ Negli appunti non c'è un'immagine", "#f59e0b"); return; }
      leggiFoto(files);
    } catch (err) {
      traccia("OCR", `Incolla dagli appunti: ${String((err && err.message) || err).slice(0, 80)}`);
      dire("⚠️ Appunti non leggibili: tieni premuto nel riquadro e scegli Incolla", "#f59e0b");
    }
  }

  // «Scegli foto»: Galleria del telefono con più foto selezionabili; altrimenti il selettore del sistema
  async function scegliDaGalleria() {
    if (widgetDisponibile()) {
      try {
        const files = await scegliFotoGalleria();
        if (files.length) { traccia("OCR", `Galleria: ${files.length} foto scelte`); leggiFoto(files); }
        return;
      } catch (err) {
        traccia("OCR", `Galleria nativa: ${String((err && err.message) || err).slice(0, 80)}`);
      }
    }
    if (inputRef.current) inputRef.current.click();
  }

  function suDrop(e) {
    e.preventDefault();
    setTrascino(false);
    const imgs = Array.from((e.dataTransfer && e.dataTransfer.files) || []).filter((f) => f.type.startsWith("image/"));
    if (imgs.length) leggiFoto(imgs);
    else dire("⚠️ Trascina un'immagine", "#f59e0b");
  }

  const prompt = costruisciPromptRicarica({ luogo: settings && settings.luogo, prezzo: settings && settings.prezzo });

  return (
    <div style={{ gridColumn: "1/-1", marginBottom: 12 }}>
      <button style={{ ...primario, width: "100%", padding: "10px 12px" }} onClick={() => setAperto(true)}>📷 Compila da foto</button>
      {aperto && (
        <div onClick={() => setAperto(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", zIndex: 9000, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: T.bg, color: T.text, border: `1px solid ${T.border}`, borderRadius: 16, padding: 14, width: "100%", maxWidth: 460, maxHeight: "88vh", overflowY: "auto" }}>
            <div style={{ position: "sticky", top: -14, zIndex: 5, background: T.bg, margin: "-14px -14px 10px", padding: "14px 14px 8px", borderBottom: `1px solid ${T.border}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ fontSize: "0.8rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.1em" }}>📷 Compila da foto</div>
                <button title="Chiudi" aria-label="Chiudi" style={{ ...bottone, padding: "6px 12px", fontSize: "0.9rem" }} onClick={() => setAperto(false)}>✕</button>
              </div>
              {esito && <div style={{ marginTop: 8, padding: "8px 10px", borderRadius: 10, background: "rgba(34,197,94,0.18)", border: "1px solid #22c55e", color: T.text, fontSize: "0.8rem", fontWeight: 700 }}>{esito}</div>}
            </div>
            <input ref={inputRef} type="file" accept="image/*" multiple style={{ display: "none" }}
              onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ""; leggiFoto(f); }} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button style={primario} disabled={fase === "lettura"} onClick={scegliDaGalleria}>{fase === "lettura" ? "Lettura in corso…" : "Scegli foto"}</button>
              <button style={bottone} disabled={fase === "lettura"} onClick={incollaDaAppunti}>📋 Incolla</button>
              {lette.length > 0 && fase !== "lettura" && <button style={bottone} onClick={azzera}>Azzera</button>}
              <button style={bottone} onClick={() => copiaCosa("log OCR", logOcr() || "(nessun log OCR)")}>📋 Copia log</button>
            </div>
            <div
              onDragOver={(e) => { e.preventDefault(); if (!trascino) setTrascino(true); }}
              onDragLeave={() => setTrascino(false)}
              onDrop={suDrop}
              contentEditable suppressContentEditableWarning inputMode="none" spellCheck={false}
              onBeforeInput={(e) => e.preventDefault()}
              style={{ outline: "none", caretColor: "transparent", userSelect: "text", marginTop: 8, padding: "16px 10px", textAlign: "center", borderRadius: 12, border: `2px dashed ${trascino ? T.accent : T.border}`, background: trascino ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)", color: T.text2, fontSize: "0.78rem", fontWeight: 600 }}>
              {fase === "lettura" ? "Lettura in corso…" : "Tieni premuto qui e scegli Incolla (oppure trascina la foto / Ctrl+V)"}
            </div>
            <div style={{ marginTop: 6, fontSize: "0.68rem", color: T.text2 }}>Scegli, trascina o incolla le foto (anche insieme): cruscotto, oppure le 3 schermate dell'app: km totali, batteria, statistiche. Puoi anche condividerle con EVFuel da Galleria: si apre qui già letto.</div>

            {lette.length > 0 && (
              <div style={{ marginTop: 8, fontSize: "0.72rem", color: T.text2 }}>
                {lette.map((r, i) => <div key={i}>Foto {i + 1}: {r}</div>)}
              </div>
            )}

            {anteprime.map((a, i) => <FotoConQuadratini key={a.url} anteprima={a} T={T} numero={i + 1} />)}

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
                  <div style={{ fontSize: "0.78rem", color: T.text, display: "grid", gridTemplateColumns: "auto 1fr auto auto", gap: "4px 10px", alignItems: "center" }}>
                    {CAMPI_RICARICA.filter((c) => campi[c] != null).map((c) => (
                      <div key={c} style={{ display: "contents" }}><span style={{ color: T.text2 }}>{etichettaCampo(c)}</span><span style={{ fontFamily: "monospace" }}>{String(campi[c])}</span><button style={{ ...bottone, padding: "3px 8px", fontSize: "0.68rem" }} onClick={() => applicaUno(c)}>{applicati[c] ? "✓ Applicato" : "Applica"}</button><button title="Togli questo dato" aria-label={`Togli ${etichettaCampo(c)}`} style={{ ...bottone, padding: "3px 8px", fontSize: "0.68rem" }} onClick={() => togli(c)}>✕</button></div>
                    ))}
                  </div>
                )}
                {avvisi.map((a, i) => <div key={i} style={{ fontSize: "0.7rem", color: "#f59e0b", marginTop: 4 }}>⚠️ {a}</div>)}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  <button style={primario} disabled={Object.keys(campi).length === 0} onClick={applica}>✅ Applica tutti</button>
                  <button style={bottone} onClick={() => copiaCosa("JSON", JSON.stringify(campi, null, 2))}>📋 Copia JSON</button>
                  {testoLetto && <button style={bottone} onClick={() => copiaCosa("testo letto", testoLetto)}>📋 Copia testo letto</button>}
                </div>
              {haRicariche && fase === "pronto" && campi && Object.keys(campi).length > 0 && (
                <div style={{ marginTop: 8, border: `1px solid ${scelta ? "#f59e0b" : T.border}`, borderRadius: 12, padding: 8 }}>
                  <div style={{ fontSize: "0.72rem", fontWeight: 700, marginBottom: 6 }}>Dove metto i dati?</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button style={versoNuova ? primario : bottone} onClick={scegliNuova}>{versoNuova ? "✓ " : ""}➕ Nuova ricarica</button>
                    <button style={elenco ? primario : bottone} onClick={() => setElenco((v) => !v)}>📝 Già inserita</button>
                  </div>
                  {elenco && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8, maxHeight: "28vh", overflowY: "auto" }}>
                      {ricariche.map((r, idx) => ({ r, idx }))
                        .sort((x, y) => String(y.r.data).localeCompare(String(x.r.data)))
                        .slice(0, 20)
                        .map(({ r, idx }) => {
                          const manca = campiMancanti(r, campi);
                          const nomi = Object.keys(manca).map(etichettaCampo).join(", ");
                          const d = String(r.data || "");
                          return (
                            <button key={r.id ?? idx} disabled={!nomi} onClick={() => inEsistente(idx, manca)}
                              style={{ ...bottone, textAlign: "left", opacity: nomi ? 1 : 0.5, borderColor: nomi ? T.accent : T.border }}>
                              <div>{d.slice(8, 10)}/{d.slice(5, 7)}/{d.slice(0, 4)}{r.luogo ? ` · ${r.luogo}` : ""}{r.km ? ` · ${r.km} km` : ""}</div>
                              <div style={{ fontSize: "0.66rem", fontWeight: 500, color: T.text2 }}>{nomi ? `Aggiungo: ${nomi}` : "Ha già questi dati"}</div>
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
