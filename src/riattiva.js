// ═══════════════════════════════════════════════════════════════
// RIATTIVAZIONE SUPABASE CON UN CLIC
// Il piano gratuito mette in pausa il progetto dopo ~7 giorni con poca attivita'.
// Per riattivarlo serve il token personale Supabase (sbp_...), che NON deve stare nell'app:
// sta come segreto SUPABASE_ACCESS_TOKEN nel repository GitHub, dentro il workflow
// .github/workflows/riattiva-supabase.yml.
// L'app si limita a far partire quel workflow con un token GitHub (permesso «Actions: Read and write»
// solo su questo repository) salvato su questo dispositivo, poi controlla finche' Supabase risponde.
// ═══════════════════════════════════════════════════════════════
import { traccia, allarme } from "./diario";

export const REPO_GITHUB = "tesonemgs5/evfuel";
export const WORKFLOW_RIATTIVA = "riattiva-supabase.yml";
export const WORKFLOW_ANTIPAUSA = "anti-pausa-supabase.yml";
const CHIAVE_TOKEN_GH = "evfuel_gh_actions_token";

export function leggiTokenGh() {
  try { return localStorage.getItem(CHIAVE_TOKEN_GH) || ""; } catch { return ""; }
}
export function salvaTokenGh(t) {
  try { if (t) localStorage.setItem(CHIAVE_TOKEN_GH, t.trim()); else localStorage.removeItem(CHIAVE_TOKEN_GH); } catch { /* ignora */ }
}

export function refProgetto(supabaseUrl) {
  return String(supabaseUrl || "").replace("https://", "").replace(".supabase.co", "").replace(/\/.*$/, "");
}
export function urlDashboard(supabaseUrl) {
  return `https://supabase.com/dashboard/project/${refProgetto(supabaseUrl)}`;
}

// Una richiesta vera al database (la stessa che fa l'app). ok=true solo con risposta 2xx.
export async function sondaSupabase(supabaseUrl, chiave, { timeoutMs = 8000 } = {}) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const r = await fetch(`${supabaseUrl}/rest/v1/ricariche?select=id&limit=1`, {
      headers: { apikey: chiave, Authorization: `Bearer ${chiave}` },
      signal: ctrl ? ctrl.signal : undefined,
      cache: "no-store",
    });
    return { ok: r.ok, stato: r.status };
  } catch (e) {
    return { ok: false, stato: 0, errore: e?.name === "AbortError" ? "timeout" : (e?.message || "rete") };
  } finally {
    if (t) clearTimeout(t);
  }
}

// Fa partire un workflow GitHub a mano (workflow_dispatch).
//  - WORKFLOW_ANTIPAUSA: l'anti-pausa programmato (ping + scrittura; se Supabase non risponde prova anche il ripristino).
//  - WORKFLOW_RIATTIVA: chiama direttamente POST https://api.supabase.com/v1/projects/{ref}/restore.
export async function avviaRiattivazione(workflow = WORKFLOW_RIATTIVA) {
  const token = leggiTokenGh();
  if (!token) return { ok: false, motivo: "manca-token" };
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO_GITHUB}/actions/workflows/${workflow}/dispatches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main" }),
    });
    if (r.status === 204) { traccia("Supabase", `Workflow GitHub avviato a mano: ${workflow}`); return { ok: true }; }
    const motivo = r.status === 401 ? "token-non-valido" : r.status === 403 || r.status === 404 ? "token-senza-permesso" : `http-${r.status}`;
    allarme(`Workflow ${workflow} NON partito: ${motivo}`);
    return { ok: false, motivo };
  } catch (e) {
    allarme(`Workflow ${workflow} NON partito: ${e?.message || "rete"}`);
    return { ok: false, motivo: "rete" };
  }
}

// Controlla ogni 15 s finche' Supabase torna a rispondere (il ripristino dura qualche minuto).
export async function attendiRipresa(supabaseUrl, chiave, { ogniMs = 15000, maxMs = 15 * 60 * 1000, siFerma = () => false, alGiro = () => {} } = {}) {
  const inizio = Date.now();
  while (Date.now() - inizio < maxMs) {
    if (siFerma()) return false;
    await new Promise(r => setTimeout(r, ogniMs));
    if (siFerma()) return false;
    const s = await sondaSupabase(supabaseUrl, chiave);
    alGiro(Math.round((Date.now() - inizio) / 1000), s);
    if (s.ok) { traccia("Supabase", "Supabase torna a rispondere"); return true; }
  }
  allarme("Supabase non risponde ancora dopo 15 minuti dalla riattivazione");
  return false;
}
