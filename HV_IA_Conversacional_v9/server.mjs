// Servidor del Asistente de Inteligencia Operativa de Harinera del Valle (proyecto académico).
// - Sirve la interfaz web (carpeta public/) y el motor compartido (lib/engine.js).
// - Con ANTHROPIC_API_KEY configurada, responde con Claude (modo "IA conectada").
// - Sin clave, la interfaz funciona en "Modo demostración" (respuestas por reglas, sin IA generativa).
// La clave solo vive en variables de entorno del servidor; nunca se envía al navegador.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { withFormatos, publicFichas, retrieve, systemPrompt, fuentesBlock, verifyCitations, sourceInfo, CALC_TOOL, calcular, demoAnswer, NO_INFO } from "./lib/engine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(path.join(here, ".env"));

const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
const EFFORT = process.env.HV_EFFORT || "low";
const USE_FALLBACKS = (process.env.HV_FALLBACKS || "on") !== "off";
const RATE_PER_MIN = Number(process.env.HV_RATE_PER_MIN || 12);
const HAS_KEY = Boolean(process.env.ANTHROPIC_API_KEY);
const MAX_Q = 800;
const MAX_TURNS = 10;
const MAX_CORPUS_CHARS = 40000; // por debajo de esto se envían todas las fichas; por encima, solo las recuperadas

const formatos = JSON.parse(fs.readFileSync(path.join(here, "data/formatos.json"), "utf8"));
const kb = withFormatos(JSON.parse(fs.readFileSync(path.join(here, "data/knowledge.json"), "utf8")), formatos);
const data = JSON.parse(fs.readFileSync(path.join(here, "data/montacargas.json"), "utf8"));
const sim = JSON.parse(fs.readFileSync(path.join(here, "data/simulacion.json"), "utf8"));
const fichas = publicFichas(kb);
const byId = Object.fromEntries(fichas.map((f) => [f.id, f]));
const corpusChars = fichas.reduce((s, f) => s + f.texto.length, 0);

const client = HAS_KEY ? new Anthropic({ maxRetries: 2, timeout: 60_000 }) : null;

// ---------------------------------------------------------------------------
// IA con Claude: recuperación -> contexto -> herramienta de cálculo -> citas verificadas
// ---------------------------------------------------------------------------
async function aiAnswer(question, history) {
  const recent = history.filter((m) => m.role === "user").slice(-2).map((m) => m.content).join(" ");
  const selected = corpusChars <= MAX_CORPUS_CHARS ? fichas : retrieve(`${recent} ${question}`, fichas, 8);
  const allowed = new Set(selected.map((f) => f.id));
  const system = [
    { type: "text", text: systemPrompt() },
    { type: "text", text: fuentesBlock(selected), cache_control: { type: "ephemeral" } },
  ];
  const messages = [...history.map((m) => ({ role: m.role, content: m.content })), { role: "user", content: question }];
  const calculos = [];

  for (let step = 0; step < 4; step++) {
    const params = {
      model: MODEL,
      max_tokens: 4000,
      system,
      messages,
      tools: [CALC_TOOL],
      output_config: { effort: EFFORT },
    };
    const res = USE_FALLBACKS
      ? await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      : await client.messages.create(params);

    if (res.stop_reason === "refusal") {
      return { respuesta: "No puedo ayudar con esa solicitud. Puedo responder preguntas sobre Harinera del Valle con fuentes autorizadas.", ids: [], calculos };
    }
    const toolUses = res.content.filter((b) => b.type === "tool_use");
    if (res.stop_reason === "tool_use" && toolUses.length) {
      messages.push({ role: "assistant", content: res.content });
      const results = toolUses.map((tu) => {
        const input = tu.input || {};
        const r = tu.name === CALC_TOOL.name ? calcular(data, input.operacion, input.tipo === "todos" ? undefined : input.tipo) : { error: "Herramienta desconocida" };
        if (!r.error) { calculos.push({ operacion: input.operacion, tipo: input.tipo, ...r }); if (r.ficha) allowed.add(r.ficha); }
        return { type: "tool_result", tool_use_id: tu.id, content: JSON.stringify(r), is_error: Boolean(r.error) };
      });
      messages.push({ role: "user", content: results });
      continue;
    }
    const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    const v = verifyCitations(text || NO_INFO, allowed);
    const ids = [...new Set([...v.ids, ...calculos.map((c) => c.ficha).filter(Boolean)])];
    return { respuesta: v.text, ids, calculos };
  }
  return { respuesta: "No pude completar el cálculo. Intenta formular la pregunta de otra manera.", ids: [], calculos };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
const STATIC = {
  "/": ["public/index.html", "text/html; charset=utf-8"],
  "/index.html": ["public/index.html", "text/html; charset=utf-8"],
  "/styles.css": ["public/styles.css", "text/css; charset=utf-8"],
  "/app.js": ["public/app.js", "text/javascript; charset=utf-8"],
  "/lib/engine.js": ["lib/engine.js", "text/javascript; charset=utf-8"],
};
// Solo datos divulgables: fichas aprobadas y públicas + resumen estructurado. Nada de data/privado/.
const publicKB = JSON.stringify({ version: kb.version, actualizado: kb.actualizado, fichas, formatos });
const PDFS = new Set(formatos.formatos.map((f) => `/formatos/${f.id}.pdf`));
const publicData = JSON.stringify(data);

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > RATE_PER_MIN;
}

function send(res, code, body, type = "application/json; charset=utf-8") {
  res.writeHead(code, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; base-uri 'none'; form-action 'none'",
  });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, limit = 32_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too_large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function cleanHistory(h) {
  if (!Array.isArray(h)) return [];
  const out = h
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }))
    .slice(-MAX_TURNS);
  while (out.length && out[0].role !== "user") out.shift();
  // La API exige alternancia user/assistant terminando en assistant antes de la nueva pregunta.
  const alt = [];
  for (const m of out) { if (alt.length && alt[alt.length - 1].role === m.role) alt[alt.length - 1] = m; else alt.push(m); }
  if (alt.length && alt[alt.length - 1].role === "user") alt.pop();
  return alt;
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      return send(res, 200, fs.readFileSync(path.join(here, file)), type);
    }
    if (req.method === "GET" && url.pathname === "/logo.png") {
      const f = path.join(here, "public/logo.png");
      return fs.existsSync(f) ? send(res, 200, fs.readFileSync(f), "image/png") : send(res, 404, { error: "Sin logo" });
    }
    if (req.method === "GET" && PDFS.has(url.pathname)) {
      const f = path.join(here, "public", url.pathname);
      return fs.existsSync(f) ? send(res, 200, fs.readFileSync(f), "application/pdf") : send(res, 404, { error: "PDF no generado" });
    }
    if (req.method === "GET" && url.pathname === "/api/status") {
      return send(res, 200, { modo: HAS_KEY ? "ia" : "demo", modelo: HAS_KEY ? MODEL : null, fuentes: fichas.length, datos: data.origen, actualizado: kb.actualizado });
    }
    if (req.method === "GET" && url.pathname === "/api/knowledge") return send(res, 200, publicKB);
    if (req.method === "GET" && url.pathname === "/api/montacargas") return send(res, 200, publicData);
    if (req.method === "GET" && url.pathname === "/api/simulacion") return send(res, 200, JSON.stringify(sim));
    if (req.method === "GET" && url.pathname === "/healthz") return send(res, 200, { ok: true });

    if (req.method === "POST" && url.pathname === "/api/chat") {
      const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").toString().split(",")[0].trim();
      if (rateLimited(ip)) return send(res, 429, { error: "Demasiadas preguntas seguidas. Espera un minuto e intenta de nuevo." });
      let body;
      try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: "Solicitud inválida" }); }
      const question = typeof body.pregunta === "string" ? body.pregunta.trim().slice(0, MAX_Q) : "";
      if (!question) return send(res, 400, { error: "Escribe una pregunta" });
      const history = cleanHistory(body.historial);

      if (!HAS_KEY) {
        const d = demoAnswer(question, body.estadoDemo || {}, kb, data, sim);
        return send(res, 200, { respuesta: d.text, fuentes: d.ids.map((id) => byId[id]).filter(Boolean).map(sourceInfo), formatos: d.formatos, modo: "demo", estadoDemo: d.state });
      }
      try {
        const r = await aiAnswer(question, history);
        return send(res, 200, { respuesta: r.respuesta, fuentes: r.ids.map((id) => byId[id]).filter(Boolean).map(sourceInfo), calculos: r.calculos, modo: "ia" });
      } catch (err) {
        logApiError(err);
        const d = demoAnswer(question, body.estadoDemo || {}, kb, data, sim);
        return send(res, 200, { respuesta: d.text, fuentes: d.ids.map((id) => byId[id]).filter(Boolean).map(sourceInfo), formatos: d.formatos, modo: "demo-respaldo", aviso: "La IA no respondió; esta respuesta viene del modo demostración.", estadoDemo: d.state });
      }
    }
    send(res, 404, { error: "No encontrado" });
  } catch (err) {
    console.error("Error interno:", err?.message);
    send(res, 500, { error: "Error interno" });
  }
});

function logApiError(err) {
  if (err instanceof Anthropic.AuthenticationError) console.error("Claude API: clave inválida (401). Revisa ANTHROPIC_API_KEY.");
  else if (err instanceof Anthropic.RateLimitError) console.error("Claude API: límite de uso (429).");
  else if (err instanceof Anthropic.BadRequestError) console.error("Claude API: solicitud rechazada (400):", err.message);
  else if (err instanceof Anthropic.APIStatusError) console.error(`Claude API: error ${err.status}:`, err.message);
  else if (err instanceof Anthropic.APIConnectionError) console.error("Claude API: sin conexión.");
  else console.error("Error al consultar la IA:", err?.message);
}

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => {
    console.log(`Asistente HV en http://localhost:${PORT}`);
    console.log(HAS_KEY ? `Modo: IA conectada (${MODEL})` : "Modo: DEMOSTRACIÓN (sin ANTHROPIC_API_KEY). Las respuestas son por reglas, no IA generativa.");
  });
}
