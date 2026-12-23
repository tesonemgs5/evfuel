import test from "node:test"
import assert from "node:assert/strict"
import { registraConsegna, verificaConsegna, ATTESA_MS } from "../src/aggiornamentoConsegna.js"

function memoria(iniziale = {}) {
  const m = new Map(Object.entries(iniziale))
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)) },
    removeItem: k => { m.delete(k) },
  }
}
const T0 = 1_800_000_000_000

test("senza nessuna consegna non c'e' niente da dire", () => {
  assert.equal(verificaConsegna(44, { storage: memoria(), adesso: T0 }).esito, "nessuna")
})

test("build in uso uguale alla consegnata: installata, e non si dice due volte", () => {
  const s = memoria()
  registraConsegna(45, { storage: s, adesso: T0 })
  const r = verificaConsegna(45, { storage: s, adesso: T0 + 3000 })
  assert.equal(r.esito, "installata")
  assert.equal(r.target, 45)
  assert.equal(verificaConsegna(45, { storage: s, adesso: T0 + 4000 }).esito, "nessuna")
})

test("troppo presto dopo la consegna non si giudica", () => {
  const s = memoria()
  registraConsegna(45, { storage: s, adesso: T0 })
  assert.equal(verificaConsegna(44, { storage: s, adesso: T0 + 5000 }).esito, "attesa")
})

test("build ancora vecchia dopo un po': installazione fallita", () => {
  const s = memoria()
  registraConsegna(45, { storage: s, adesso: T0 })
  const r = verificaConsegna(44, { storage: s, adesso: T0 + ATTESA_MS + 1 })
  assert.equal(r.esito, "fallita")
  assert.equal(r.target, 45)
  assert.equal(r.fallimenti, 1)
})

test("i fallimenti della stessa build si contano di fila e una riuscita li azzera", () => {
  const s = memoria()
  for (let i = 1; i <= 3; i++) {
    registraConsegna(45, { storage: s, adesso: T0 })
    assert.equal(verificaConsegna(44, { storage: s, adesso: T0 + 60000 }).fallimenti, i)
  }
  registraConsegna(45, { storage: s, adesso: T0 })
  assert.equal(verificaConsegna(45, { storage: s, adesso: T0 }).esito, "installata")
  registraConsegna(45, { storage: s, adesso: T0 })
  assert.equal(verificaConsegna(44, { storage: s, adesso: T0 + 60000 }).fallimenti, 1)
})

test("una nota illeggibile si butta senza errori", () => {
  const s = memoria({ evfuel_consegna: "non e' json" })
  assert.equal(verificaConsegna(44, { storage: s, adesso: T0 }).esito, "nessuna")
})
