// widget.js — Ponte verso il widget Android "EVFuel".
// Funziona solo dentro l'APK (Capacitor Android): altrove non fa nulla.

import { traccia } from './diario.js';

function leggiCapacitor() {
  return (typeof window !== 'undefined') ? window.Capacitor : null;
}

export function widgetDisponibile() {
  try {
    const C = leggiCapacitor();
    return !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform()
      && typeof C.getPlatform === 'function' && C.getPlatform() === 'android'
      && (typeof C.nativePromise === 'function' || typeof C.registerPlugin === 'function'));
  } catch (e) { return false; }
}

let _plugin = null;
export async function inviaAlWidget(dati) {
  if (!widgetDisponibile()) return { ok: false, saltato: true };
  try {
    const C = leggiCapacitor();
    const opzioni = { json: JSON.stringify(dati) };
    if (typeof C.nativePromise === 'function') {
      await C.nativePromise('EvfuelWidget', 'aggiorna', opzioni);
    } else {
      if (!_plugin) _plugin = C.registerPlugin('EvfuelWidget');
      await _plugin.aggiorna(opzioni);
    }
    return { ok: true };
  } catch (e) {
    // Il widget non deve mai dare problemi all'app.
    return { ok: false, errore: (e && e.message) ? e.message : String(e) };
  }
}

// Riassume le ricariche per il widget: totali del mese corrente + ultima ricarica.
export function preparaDatiWidget(ricariche, settings) {
  const lista = [...(ricariche || [])].filter(r => r && r.data).sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const oggi = new Date();
  const meseKey = oggi.getFullYear() + '-' + String(oggi.getMonth() + 1).padStart(2, '0');
  const mesi = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  const delMese = lista.filter(r => String(r.data).slice(0, 7) === meseKey);
  const kwhDi = r => Number((r.kwhEff !== null && r.kwhEff !== undefined) ? r.kwhEff : r.kwhTeor) || 0;
  const mese = {
    label: mesi[oggi.getMonth()] + ' ' + oggi.getFullYear(),
    n: delMese.length,
    kwh: delMese.reduce((a, r) => a + kwhDi(r), 0),
    costo: delMese.reduce((a, r) => a + (Number(r.costo) || 0), 0),
  };
  const u = lista[lista.length - 1];
  const ultima = u ? {
    data: String(u.data).slice(8, 10) + '/' + String(u.data).slice(5, 7),
    luogo: u.luogo || '',
    kwh: kwhDi(u),
    costo: Number(u.costo) || 0,
    kwh100: u.kwh100 != null ? Number(u.kwh100) : null,
    prima: Math.round(Number(u.pctPrima) > 1 ? Number(u.pctPrima) : Number(u.pctPrima) * 100) || 0,
    dopo: Math.round(Number(u.pctDopo) > 1 ? Number(u.pctDopo) : Number(u.pctDopo) * 100) || 0,
  } : null;
  // dati per la mini-schermata "Verifica consumo" del widget: ultima ricarica con km (come nel pannello)
  const conKm = (ricariche || []).filter(r => r && r.km && r.km > 0);
  const base = conKm.length ? conKm.reduce((a, b) => (b.km >= a.km ? b : a)) : null;
  const consumo = base ? {
    kmBase: Number(base.km) || 0,
    pctDopo: Number(base.pctDopo) > 1 ? Number(base.pctDopo) : Number(base.pctDopo) * 100,
    batteria: Number(settings && settings.batteria) || 0,
  } : null;
  return { v: 1, mese, ultima, consumo };
}

// ── Foto condivisa da altre app (Galleria, ecc.) verso EVFuel ──
function pluginWidget() {
  const C = leggiCapacitor();
  if (!_plugin) _plugin = C.registerPlugin('EvfuelWidget');
  return _plugin;
}

function base64InFile(b64, mime, nome) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const ext = (mime || '').includes('png') ? 'png' : (mime || '').includes('webp') ? 'webp' : 'jpg';
  return new File([arr], (nome || 'condivisa') + '.' + ext, { type: mime || 'image/jpeg' });
}

// Foto in attesa (condivise dall'esterno) come elenco di File; elenco vuoto se non ce ne sono.
export async function leggiFotoCondivisa() {
  if (!widgetDisponibile()) return [];
  try {
    const r = await pluginWidget().fotoCondivisa();
    const foto = (r && r.foto) || [];
    return foto.filter((x) => x && x.base64).map((x) => base64InFile(x.base64, x.mime));
  } catch (e) { return []; }
}

// Chiama cb([File]) ogni volta che arrivano foto condivise. Restituisce la funzione per smettere di ascoltare.
export function ascoltaFotoCondivisa(cb) {
  if (!widgetDisponibile()) return () => {};
  let h = null, attivo = true;
  const controlla = async (origine) => {
    const f = await leggiFotoCondivisa();
    if (f.length) traccia('OCR', `Condivisione (${typeof origine === 'string' ? origine : 'evento'}): ${f.length} foto ricevute`);
    if (f.length && attivo) cb(f);
  };
  // l'app torna in primo piano dopo una condivisione: ricontrolla
  const alRitorno = () => { if (document.visibilityState === 'visible') controlla('ritorno'); };
  try { document.addEventListener('visibilitychange', alRitorno); } catch (e) { /* ok */ }
  try {
    Promise.resolve(pluginWidget().addListener('fotoCondivisa', controlla)).then((x) => { h = x; }).catch(() => {});
  } catch (e) { /* nessun listener */ }
  controlla('avvio');
  return () => { attivo = false; try { document.removeEventListener('visibilitychange', alRitorno); } catch (e) { /* ok */ } try { if (h && h.remove) h.remove(); } catch (e) { /* ok */ } };
}

// Foto dagli appunti di Android (anche piu' immagini): elenco di File. Lancia un errore se la lettura nativa non funziona.
export async function leggiFotoAppunti() {
  if (!widgetDisponibile()) throw new Error('non nativo');
  const r = await pluginWidget().leggiAppunti();
  return ((r && r.foto) || []).filter((x) => x && x.base64).map((x, i) => base64InFile(x.base64, x.mime, 'appunti' + (i + 1)));
}

// Galleria del telefono con selezione multipla: elenco di File (vuoto se annulli). Lancia un errore se non funziona.
export async function scegliFotoGalleria() {
  if (!widgetDisponibile()) throw new Error('non nativo');
  const r = await pluginWidget().scegliFoto();
  return ((r && r.foto) || []).filter((x) => x && x.base64).map((x, i) => base64InFile(x.base64, x.mime, 'galleria' + (i + 1)));
}
