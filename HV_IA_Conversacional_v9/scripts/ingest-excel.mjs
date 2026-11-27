// Acción de administrador: carga el Excel de horómetros y regenera los datos estructurados.
// Uso:  npm run ingest -- "ruta/SEGUIMIENTO HOROMETROS MONTACARGAS.xlsx"
//
// - data/montacargas.json        -> resumen divulgable (nombres, tipo, horas por semana y totales, con celdas)
// - data/privado/registro_fallas.json -> registro de novedades completo; NO se publica en la web
//
// El Excel original nunca se copia a la carpeta pública.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('Uso: npm run ingest -- "SEGUIMIENTO HOROMETROS MONTACARGAS.xlsx"');
  process.exit(1);
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);
console.log("Hojas encontradas:", wb.worksheets.map((w) => w.name).join(" | "));

const val = (cell) => {
  const v = cell?.value;
  if (v == null) return null;
  if (typeof v === "object" && "result" in v) return v.result;
  if (typeof v === "object" && "richText" in v) return v.richText.map((t) => t.text).join("");
  return v;
};
const num = (v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() && !isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null);

// --- Hoja Consolidado: equipos en B3:B7, semanas en C:K (encabezados en la fila 2) ---
const cons = wb.getWorksheet("Consolidado");
if (!cons) { console.error("No existe la hoja 'Consolidado'."); process.exit(1); }
const cols = "CDEFGHIJK".split("");
const headers = cols.map((c) => String(val(cons.getCell(`${c}2`)) ?? "").trim());
const equipos = [];
const vistos = new Set();
const avisos = [];
for (let row = 3; row <= 7; row++) {
  const nombre = String(val(cons.getCell(`B${row}`)) ?? "").trim();
  if (!nombre) { avisos.push(`Fila ${row}: sin nombre de equipo`); continue; }
  const clave = nombre.toUpperCase().replace(/\s+/g, " ");
  if (vistos.has(clave)) { avisos.push(`Fila ${row}: ${nombre} repetido; no se cuenta dos veces`); continue; }
  vistos.add(clave);
  const semanas = cols.map((c, i) => ({ semana: headers[i], celda: `${c}${row}`, horas: num(val(cons.getCell(`${c}${row}`))) }));
  const vacias = semanas.filter((s) => s.horas == null).map((s) => s.celda);
  if (vacias.length) avisos.push(`${nombre}: celdas vacías o no numéricas ${vacias.join(", ")}`);
  const horas = Math.round(semanas.reduce((s, x) => s + (x.horas || 0), 0) * 10) / 10;
  const tipo = /^ELEC/i.test(nombre) ? "eléctrico" : /^COMB/i.test(nombre) ? "combustión" : "sin clasificar";
  equipos.push({ nombre, tipo, fila: row, horas, semanas });
}

const periodo = `${headers.filter(Boolean).length} semanas: de '${headers[0]}' a '${headers[headers.length - 1]}'` + (/\b20\d\d\b/.test(headers.join(" ")) ? "" : " (sin año en los encabezados)");
const out = {
  archivo: path.basename(file),
  hoja: "Consolidado",
  rango_equipos: "B3:B7",
  rango_horas: "C3:K7",
  periodo,
  origen: "excel",
  nota_origen: `Calculado del Excel el ${new Date().toISOString().slice(0, 10)} con scripts/ingest-excel.mjs.`,
  fichas: { equipos: "HV-11", horas: "HV-12", novedades: "HV-13" },
  equipos,
  advertencias: [
    "Son los equipos que aparecen en el seguimiento, no el inventario oficial total.",
    "Las horas son sumas parciales de las semanas registradas, no lecturas acumuladas del horómetro.",
    ...(periodo.includes("sin año") ? ["Los encabezados semanales no indican año."] : []),
    "Las novedades del registro no equivalen a fallas.",
    ...avisos,
  ],
};
fs.writeFileSync(path.join(root, "data/montacargas.json"), JSON.stringify(out, null, 2));

// --- Hoja REGISTRO FALLAS (privada) ---
const reg = wb.getWorksheet("REGISTRO FALLAS");
if (reg) {
  const filas = [];
  reg.eachRow((r, i) => {
    if (i === 1) return;
    const [fecha, hora, equipo, novedad, fechaMant, horaMant] = [1, 2, 3, 4, 5, 6].map((c) => val(r.getCell(c)));
    if (!equipo && !novedad) return;
    filas.push({ fila: i, fecha, hora, equipo, novedad, fechaMant, horaMant });
  });
  fs.mkdirSync(path.join(root, "data/privado"), { recursive: true });
  fs.writeFileSync(path.join(root, "data/privado/registro_fallas.json"), JSON.stringify(filas, null, 2));
  const hoy = new Date();
  const futuras = filas.filter((f) => f.fecha instanceof Date && f.fecha > hoy).length;
  console.log(`REGISTRO FALLAS: ${filas.length} novedades (privado). Fechas posteriores a hoy: ${futuras}.`);
}

console.log(`Equipos: ${equipos.length} (${equipos.map((e) => `${e.nombre}=${e.horas} h`).join(", ")})`);
console.log(`Total: ${Math.round(equipos.reduce((s, e) => s + e.horas, 0) * 10) / 10} h. Periodo: ${periodo}`);
if (avisos.length) console.log("Avisos:\n - " + avisos.join("\n - "));
console.log("Revisa que coincidan con las fichas HV-11 y HV-12 de data/knowledge.json y ejecuta npm run build:static.");
