# evfuel

## Contatti

Info e suggerimenti: infoesuggerimenti@gmail.com

## Compila da foto

Nel modulo «Nuova ricarica», «📷 Compila da foto» legge una foto sul telefono (PaddleOCR, poi Tesseract se mancano campi essenziali) e compila i campi: data, luogo, km totali e parziali, % prima/dopo, kWh effettivi, prezzo €/kWh. In alternativa «JSON da un'AI»: copi il prompt, lo dai a un'AI con la foto e incolli il JSON che risponde. «Copia log» copia il log OCR; il Diario ha la categoria «📷 OCR» (nel Diario finiscono solo conteggi e nomi dei campi, mai i valori letti).
Codice: `src/ocrMotori.js` (copia dei motori di Turni), `src/ocrRicarica.js` (testo → campi, test in `tests/`), `src/CompilaDaFoto.jsx`. Modelli e wasm in `public/ocr` e `public/ort` (onnxruntime-web fisso a 1.23.2: il file wasm deve coincidere con la libreria).

## Regole

Regole per l'assistente: repo privato `note1977/note`, file `skill-interiezioni-regole.md` (leggerlo prima di tutto).
