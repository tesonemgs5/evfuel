// Android non dice all'app se un'installazione che le ha consegnato e' riuscita ("App non
// installata" lo scrive il sistema, non l'app). Si capisce dopo, come in DartPDF: si annota la
// build consegnata e, quando l'app torna davanti, si guarda se la build in uso e' cambiata.
// Se no, l'app si svuota da sola la cache dell'aggiornamento e propone "Scarica di nuovo".
const CHIAVE = "evfuel_consegna"
const CHIAVE_FALLIMENTI = "evfuel_consegna_fallimenti"
// Dopo questo tempo dalla consegna una build ancora vecchia vale come installazione fallita
// (prima l'utente puo' essere ancora nella finestra di Android).
export const ATTESA_MS = 20000

function memoria(storage) {
  if (storage) return storage
  try { return localStorage } catch { return null }
}
function leggiJson(s, chiave) {
  try { return JSON.parse(s.getItem(chiave) || "null") } catch { return null }
}

// Annota che la build [build] e' stata consegnata all'installatore di Android.
export function registraConsegna(build, { storage, adesso = Date.now() } = {}) {
  const s = memoria(storage)
  const target = Number(build) || 0
  if (!s || !target) return
  try { s.setItem(CHIAVE, JSON.stringify({ target, at: adesso })) } catch { /* non bloccante */ }
}

// Com'e' andata l'ultima consegna. Una consegna riuscita o fallita si toglie dall'elenco: la stessa
// risposta non si da' due volte.
// esito: "nessuna" | "attesa" | "installata" | "fallita"; fallimenti = quante volte di fila
// Android non ha installato questa build.
export function verificaConsegna(buildInUso, { storage, adesso = Date.now(), attesaMs = ATTESA_MS } = {}) {
  const s = memoria(storage)
  if (!s) return { esito: "nessuna" }
  const r = leggiJson(s, CHIAVE)
  if (!r || !(r.target > 0) || !(r.at > 0)) {
    try { s.removeItem(CHIAVE) } catch { /* non bloccante */ }
    return { esito: "nessuna" }
  }
  const target = Number(r.target)
  try {
    if ((Number(buildInUso) || 0) >= target) {
      s.removeItem(CHIAVE)
      s.removeItem(CHIAVE_FALLIMENTI)
      return { esito: "installata", target, fallimenti: 0 }
    }
    if (adesso - r.at < attesaMs) return { esito: "attesa", target, fallimenti: 0 }
    s.removeItem(CHIAVE)
    const conti = leggiJson(s, CHIAVE_FALLIMENTI) || {}
    const fallimenti = (Number(conti[target]) || 0) + 1
    conti[target] = fallimenti
    s.setItem(CHIAVE_FALLIMENTI, JSON.stringify(conti))
    return { esito: "fallita", target, fallimenti }
  } catch {
    return { esito: "nessuna" }
  }
}
