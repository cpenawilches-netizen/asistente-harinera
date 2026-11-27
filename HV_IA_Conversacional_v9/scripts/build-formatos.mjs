// Genera los PDF de los formatos de inspección (public/formatos/F-HV-0X.pdf) a partir de data/formatos.json.
// Requiere Playwright con Chromium (npm i -D playwright && npx playwright install chromium).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import { formatoHtml, FORMATO_CSS } from "../lib/engine.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fm = JSON.parse(fs.readFileSync(path.join(root, "data/formatos.json"), "utf8"));
const outDir = path.join(root, "public/formatos");
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();
for (const f of fm.formatos) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>${FORMATO_CSS}
  @page { size: letter landscape; margin: 10mm; } body { margin: 0; } .fmt-scroll { overflow: visible; }
  .fmt { font-size: 10px; } .fmt-grid td.cr { width: 250px; } .fmt-grid td:last-child { min-width: 50px; } .fmt-grid td { padding: 1px 3px; } .fmt:not(.fmt-turnos) .fmt-grid td { height: 19px; }
  .fmt-plan { break-before: page; } .fmt-plan > b { font-size: 13px; }
  .pie { margin-top: 6px; font: 9px Arial, sans-serif; color: #555; display: flex; justify-content: space-between; }</style></head>
  <body>${formatoHtml(f)}<div class="pie"><span>${f.id} · ${f.nombre}</span><span>Proyecto «De reaccionar a anticipar» · Harinera del Valle, sede Bogotá · Versión ${fm.version}, ${fm.fecha}</span></div></body></html>`;
  await page.setContent(html, { waitUntil: "load" });
  await page.pdf({ path: path.join(outDir, `${f.id}.pdf`), format: "Letter", landscape: true, printBackground: true, margin: { top: "10mm", bottom: "10mm", left: "10mm", right: "10mm" } });
  console.log(`PDF: public/formatos/${f.id}.pdf`);
}
await browser.close();
