// Genera versiones de un solo archivo (sin servidor):
//   dist/HV_Asistente_standalone.html  -> se abre con doble clic (modo demostración)
//   dist/artifact.html                 -> para publicar como página en claude.ai
// Solo incluye fichas aprobadas y públicas. Nunca incluye data/privado/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const formatos = JSON.parse(read("data/formatos.json"));
const kb = JSON.parse(read("data/knowledge.json"));
const data = JSON.parse(read("data/montacargas.json"));
const sim = JSON.parse(read("data/simulacion.json"));
const publicKb = { version: kb.version, actualizado: kb.actualizado, fichas: kb.fichas.filter((f) => f.estado === "aprobada" && f.visibilidad === "publica"), formatos };

const engineSrc = read("lib/engine.js");
const exported = [...engineSrc.matchAll(/^export (?:async )?(?:function|const) ([A-Za-z_]\w*)/gm)].map((m) => m[1]);
const engine = `window.HVEngine = (function () {\n${engineSrc.replace(/^export /gm, "")}\nreturn { ${exported.join(", ")} };\n})();`;
const json = (o) => JSON.stringify(o).replace(/</g, "\\u003c");
const css = read("public/styles.css");
const app = read("public/app.js");
const html = read("public/index.html");

const head = html.split("<!--HV:HEAD-START-->")[1].split("<!--HV:HEAD-END-->")[0]
  .replace('<link rel="stylesheet" href="styles.css">', `<style>\n${css}\n</style>`);
const body = html.split("<!--HV:BODY-START-->")[1].split("<!--HV:BODY-END-->")[0];
const scripts = `<script>window.HV_DATA = { kb: ${json(publicKb)}, data: ${json(data)}, sim: ${json(sim)} };</script>\n<script>\n${engine}\n</script>\n<script type="module">\n${app}\n</script>`;

fs.mkdirSync(path.join(root, "dist/formatos"), { recursive: true });
for (const f of formatos.formatos) { const src = path.join(root, "public/formatos", `${f.id}.pdf`); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(root, "dist/formatos", `${f.id}.pdf`)); }
const standalone = `<!doctype html>\n<html lang="es">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n${head}\n</head>\n<body>\n${body}\n${scripts}\n</body>\n</html>\n`;
fs.writeFileSync(path.join(root, "dist/HV_Asistente_standalone.html"), standalone);
fs.writeFileSync(path.join(root, "dist/artifact.html"), `${head.trim()}\n${body}\n${scripts}\n`);
console.log(`Generado dist/ con ${publicKb.fichas.length} fichas públicas.`);
