// Prueba del modo IA con un servidor simulado de la API (no gasta créditos ni necesita clave real).
// Verifica: bucle de herramienta de cálculo, citas verificadas, historial y respaldo ante error.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

let mock, app, base, calls = [], scenario = "ok";

before(async () => {
  mock = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
      const body = JSON.parse(b); calls.push({ url: req.url, body });
      const reply = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (scenario === "error") return reply(400, { type: "error", error: { type: "invalid_request_error", message: "simulado" } });
      const last = body.messages[body.messages.length - 1];
      const usage = { input_tokens: 10, output_tokens: 10 };
      if (Array.isArray(last.content) && last.content[0]?.type === "tool_result") {
        const r = JSON.parse(last.content[0].content);
        return reply(200, { id: "m2", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", usage,
          content: [{ type: "text", text: `Los cinco equipos sumaron ${r.resultado} h parciales [HV-12]. Dato inventado [HV-99].` }] });
      }
      return reply(200, { id: "m1", type: "message", role: "assistant", model: body.model, stop_reason: "tool_use", usage,
        content: [{ type: "tool_use", id: "tu1", name: "calcular_montacargas", input: { operacion: "total_horas", tipo: "todos" } }] });
    });
  });
  await new Promise((r) => mock.listen(0, r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${mock.address().port}`;
  process.env.ANTHROPIC_API_KEY = "sk-ant-prueba";
  const { server } = await import("../server.mjs");
  app = server; await new Promise((r) => app.listen(0, r));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => { app.close(); mock.close(); });

const chat = (pregunta, historial = []) => fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pregunta, historial }) }).then((r) => r.json());

test("estado indica IA conectada y no expone la clave", async () => {
  const s = await fetch(`${base}/api/status`).then((r) => r.json());
  assert.equal(s.modo, "ia");
  assert.ok(!JSON.stringify(s).includes("sk-ant"));
  const html = await fetch(`${base}/`).then((r) => r.text());
  assert.ok(!html.includes("sk-ant"));
});

test("usa la herramienta, calcula con código y verifica citas", async () => {
  calls = []; scenario = "ok";
  const r = await chat("¿Cuántas horas sumaron los cinco?", [{ role: "user", content: "hola" }, { role: "assistant", content: "Hola" }]);
  assert.equal(r.modo, "ia");
  assert.match(r.respuesta, /1926\.9 h/);
  assert.ok(r.respuesta.includes("[HV-12]")); assert.ok(!r.respuesta.includes("HV-99"));
  assert.deepEqual(r.fuentes.map((f) => f.id), ["HV-12"]);
  assert.equal(r.calculos[0].formula, "481,5 + 482,4 + 630,0 + 217,0 + 116,0 = 1.926,9 h");
  assert.equal(calls.length, 2);
  const first = calls[0].body;
  assert.equal(first.tools[0].name, "calcular_montacargas");
  assert.ok(first.system[1].text.includes("<fuentes>"));
  assert.equal(first.messages.length, 3); // historial + pregunta
});

test("si la API falla, responde el modo demostración y lo dice", async () => {
  scenario = "error";
  const r = await chat("¿Cuántos montacargas hay?");
  assert.equal(r.modo, "demo-respaldo");
  assert.match(r.respuesta, /5 montacargas/);
  assert.match(r.aviso, /modo demostración/);
});

test("no sirve archivos privados ni el JSON completo", async () => {
  for (const p of ["/data/knowledge.json", "/data/privado/horometros.json", "/.env", "/server.mjs"]) {
    const res = await fetch(base + p); assert.equal(res.status, 404, p);
  }
});
