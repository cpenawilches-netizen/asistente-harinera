// Interfaz del Asistente de Inteligencia Operativa de Harinera del Valle.
// Elige el modo automáticamente:
//   1) Servidor con clave de API  -> "IA conectada" (Claude desde el servidor)
//   2) Página publicada en claude.ai -> "IA conectada" (Claude del visitante, si lo autoriza)
//   3) Cualquier otro caso          -> "Modo demostración" (reglas locales, sin IA generativa)

const E = window.HVEngine || (await import("./lib/engine.js"));

const CARDS = [
  ["Empresa", "La empresa", "¿Qué hace Harinera del Valle?"],
  ["Empresa", "Marcas y productos", "¿Qué productos vende?"],
  ["Empresa", "Plantas y contacto", "¿Dónde está la empresa y cómo la contacto?"],
  ["Proyecto", "Nuestro proyecto", "¿De qué se trata el proyecto?"],
  ["Proyecto", "Montacargas", "¿Cómo van los montacargas?"],
  ["Proyecto", "Báscula Fairbanks", "¿Qué se inspecciona en la báscula?"],
  ["Proyecto", "Puerta corrediza", "¿Cada cuánto se le hace mantenimiento a la puerta corrediza?"],
  ["Proyecto", "Indicadores", "¿Cómo van los indicadores del piloto?"],
];
const RESEARCH = [
  ["Objetivo", "Pasar de reaccionar a anticipar: organizar, anticipar y demostrar.", "¿Cuál es el objetivo del proyecto?"],
  ["El problema", "Mantenimiento correctivo, información dispersa y paradas imprevistas.", "¿Cuál es el problema?"],
  ["Tres activos", "Montacargas de combustión, báscula Fairbanks y puerta vehicular corrediza.", "¿Cuáles son los tres activos del piloto?"],
  ["Evidencia", "128 novedades de mantenimiento de enero a octubre de 2026.", "¿Cuántas novedades hubo por mes?"],
  ["Arquitectura", "Sensores, gateway, ThingsBoard, Power BI y Power Automate.", "¿Cómo funciona la arquitectura IoT?"],
  ["Indicadores", "Disponibilidad, MTBF, MTTR, preventivos, alertas y costos.", "¿Cómo se calcula la disponibilidad?"],
  ["Plan y cronograma", "Cuatro fases en 16 semanas tentativas.", "¿Cuánto dura el proyecto?"],
  ["Conclusiones", "El valor está en la calidad del dato y en atender cada alerta.", "¿Cuáles son las conclusiones?"],
];

const $ = (id) => document.getElementById(id);
const state = { backend: "demo", sample: null, history: [], demoState: {}, busy: false, model: null };
let KB, DATA, SIM, byId;

async function loadData() {
  if (window.HV_DATA) { KB = E.withFormatos(window.HV_DATA.kb); DATA = window.HV_DATA.data; SIM = window.HV_DATA.sim; }
  else {
    const [k, d, m] = await Promise.all([fetch("/api/knowledge").then((r) => r.json()), fetch("/api/montacargas").then((r) => r.json()), fetch("/api/simulacion").then((r) => r.json()).catch(() => null)]);
    KB = E.withFormatos(k); DATA = d; SIM = m;
  }
  byId = Object.fromEntries(E.publicFichas(KB).map((f) => [f.id, f]));
}

async function detectBackend() {
  if (!window.HV_DATA) {
    try {
      const s = await fetch("/api/status", { cache: "no-store" }).then((r) => r.json());
      if (s.modo === "ia") { state.backend = "server"; state.model = s.modelo; setPill("ai", "IA conectada"); return; }
    } catch { /* sin servidor */ }
  }
  setPill("demo", "Modo demostración");
  if (window.claude?.use) {
    try {
      const sample = await window.claude.use("sample");
      if (sample) { state.sample = sample; state.backend = "artifact"; setPill("ai", "IA conectada"); }
    } catch { /* no disponible */ }
  }
}

function setPill(kind, text) {
  const p = $("mode-pill");
  p.className = `pill pill-${kind}`;
  p.textContent = text;
  p.title = kind === "ai" ? "Las respuestas las redacta un modelo de IA usando solo las fuentes autorizadas." : "Sin IA generativa: respuestas preparadas por reglas a partir de las fuentes autorizadas.";
}

// ---------------------------------------------------------------------------
async function ask(question) {
  question = question.trim();
  if (!question || state.busy) return;
  state.busy = true; $("send").disabled = true;
  addUser(question);
  const typing = addTyping();
  let r;
  const rk = E.wantsReport(question);
  try {
    if (rk) { const ra = E.reportAnswer(rk, DATA, SIM); r = { respuesta: ra.text, fuentes: ra.ids.map((id) => byId[id]).filter(Boolean).map(E.sourceInfo), report: ra.report, modo: "informe" }; }
    else if (E.incidentAnswer(question, state.demoState, DATA)) r = askDemo(question);
    else if (state.backend === "server") r = await askServer(question);
    else if (state.backend === "artifact") r = await askSample(question);
    else r = askDemo(question);
  } catch (err) {
    r = { ...askDemo(question), modo: "demo-respaldo", aviso: "La IA no respondió; esta respuesta viene del modo demostración." };
  }
  typing.remove();
  if (!r.formatos?.length && !rk) { try { const fa = E.demoAnswer(question, state.demoState, KB, DATA, SIM); if (fa.formatos) r.formatos = fa.formatos; } catch {} }
  addBot(r);
  try { localStorage.setItem("hv-novedades", JSON.stringify(state.demoState.novedades || [])); } catch {}
  state.history.push({ role: "user", content: question }, { role: "assistant", content: r.respuesta });
  state.history = state.history.slice(-10);
  state.busy = false; $("send").disabled = false;
  $("q").focus();
}

function askDemo(question) {
  const d = E.demoAnswer(question, state.demoState, KB, DATA, SIM);
  state.demoState = d.state;
  return { respuesta: d.text, fuentes: d.ids.map((id) => byId[id]).filter(Boolean).map(E.sourceInfo), report: d.report, formatos: d.formatos, modo: "demo" };
}

async function askServer(question) {
  const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pregunta: question, historial: state.history, estadoDemo: state.demoState }) });
  const j = await res.json();
  if (!res.ok) return { respuesta: j.error || "No se pudo responder.", fuentes: [], modo: "error" };
  if (j.estadoDemo) state.demoState = j.estadoDemo;
  return j;
}

async function askSample(question) {
  // En claude.ai los cálculos se hacen antes con código y se entregan como datos, en una sola ronda.
  const fichas = E.publicFichas(KB);
  const allowed = new Set(fichas.map((f) => f.id));
  const ops = ["contar_por_tipo", "listar", "horas_por_equipo", "total_horas", "equipo_max_horas", "equipo_min_horas"];
  const calc = ops.map((op) => ({ operacion: op, ...E.calcular(DATA, op) }));
  calc.push({ operacion: "total_horas (eléctricos)", ...E.calcular(DATA, "total_horas", "eléctrico") }, { operacion: "total_horas (combustión)", ...E.calcular(DATA, "total_horas", "combustión") });
  const prompt = `${E.systemPrompt().replace(/llama a calcular_montacargas/g, "usa los <calculos> ya hechos con código")}\n\n${E.fuentesBlock(fichas)}\n\n<calculos>\n${JSON.stringify(calc)}\n</calculos>\n\nResponde solo la última pregunta del usuario siguiendo las reglas. Muestra fórmula, rango y periodo cuando uses un cálculo.\n\nPregunta: ${question}`;
  const input = [...state.history, { role: "user", content: prompt }];
  try {
    const out = await state.sample(input, { cache: false, modelTier: "quick" });
    const v = E.verifyCitations((out.text || E.NO_INFO).trim(), allowed);
    return { respuesta: v.text, fuentes: v.ids.map((id) => byId[id]).filter(Boolean).map(E.sourceInfo), modo: "ia" };
  } catch (e) {
    if (e?.code === "not_granted") { state.backend = "demo"; setPill("demo", "Modo demostración"); }
    throw e;
  }
}

// ---------------------------------------------------------------------------
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function inline(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\s*\[(HV-\d{2,3}(?:, HV-\d{2,3})*)\]/g, (_, ids) => { const shown = ids.split(", ").filter((id) => !E.HIDDEN_SOURCES.has(byId[id]?.naturaleza)); return shown.length ? " " + shown.map((id) => `<span class="cite">${id}</span>`).join(" ") : ""; });
}
function renderText(text) {
  const lines = String(text).split(/\n+/);
  let html = "", inList = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(?:[•\-*]|\d+[.)])\s+(.*)$/);
    if (m) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${inline(m[1])}</li>`; }
    else { if (inList) { html += "</ul>"; inList = false; } html += `<p>${inline(line)}</p>`; }
  }
  if (inList) html += "</ul>";
  return html;
}

function scroll(el) { el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }); }

function addUser(text) {
  const el = document.createElement("div");
  el.className = "msg msg-user";
  el.innerHTML = `<div class="bubble">${esc(text)}</div>`;
  $("chat").append(el); scroll(el);
}
function addTyping() {
  const el = document.createElement("div");
  el.className = "msg msg-bot";
  el.innerHTML = `<div class="bubble typing" aria-label="Escribiendo"><i></i><i></i><i></i></div>`;
  $("chat").append(el); scroll(el);
  return el;
}
function addBot(r, welcome = false) {
  const el = document.createElement("div");
  el.className = "msg msg-bot";
  let html = `<div class="bubble">${renderText(r.respuesta)}</div>`;
  if (r.report) { el.classList.add("wide"); html += reportHtml(r.report); }
  if (r.calculos?.length) {
    html += r.calculos.map((c) => `<div class="calc">Cálculo: ${esc(c.formula || c.operacion)} · ${esc(c.hoja || "")} ${esc(c.rango || "")}</div>`).join("");
  }
  const fmts = [...new Set(r.formatos || [])].map((id) => E.formatoPorId(KB.formatos, id)).filter(Boolean);
  if (fmts.length) html += `<div class="fmt-cards">` + fmts.map((f) => `<div class="fmt-card"><span class="fmt-ico" aria-hidden="true">📋</span><div class="fmt-name"><b>${esc(f.id)}</b> ${esc(f.nombre)}<small>Formato del proyecto · ${esc(f.cuando)}</small></div><div class="fmt-actions"><button type="button" class="btn-sm" data-fmt="${esc(f.id)}">Ver formato</button><a class="btn-sm" href="formatos/${esc(f.id)}.pdf" download="${esc(f.id)}_${esc(f.equipo.replace(/\s+/g, "_"))}.pdf" target="_blank" rel="noopener">Descargar PDF</a></div></div>`).join("") + `</div>`;
  const shownSrc = (r.fuentes || []).filter((f) => !E.HIDDEN_SOURCES.has(f.naturaleza));
  if (shownSrc.length) {
    html += `<div class="srcs">` + shownSrc.map((f) => {
      const where = f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.url.replace(/^https:\/\//, ""))}</a>` : esc(f.nombre);
      return `<div><b>${esc(f.id)}</b> ${where}${f.url ? "" : ` · ${esc(f.ubicacion || "")}`}</div>`;
    }).join("") + `</div>`;
  }
  if (!welcome) {
    const label = r.modo === "informe" ? "Informe calculado con código a partir de las fuentes" : r.modo === "ia" ? "Respuesta generada por IA con fuentes autorizadas" : r.modo === "demo-respaldo" ? (r.aviso || "Respuesta del modo demostración (respaldo)") : r.modo === "error" ? "Aviso" : "Respuesta del modo demostración (sin IA generativa)";
    html += `<div class="meta">${esc(label)}</div>`;
  }
  el.innerHTML = html;
  $("chat").append(el); if (!welcome) scroll(el);
}

function welcome() {
  $("chat").innerHTML = "";
  addBot({ respuesta: "Hola. Soy el asistente de nuestro proyecto de Harinera del Valle." }, true);
}

function renderCards() {
  $("cards").innerHTML = CARDS.map(([k, t, q], i) => `<button type="button" class="card" data-i="${i}"><span class="card-k">${esc(k)}</span><span class="card-t">${esc(t)}</span><span class="card-q">${esc(q)}</span></button>`).join("");
  $("cards").addEventListener("click", (e) => { const b = e.target.closest(".card"); if (b) ask(CARDS[b.dataset.i][2]); });
}

function renderResearch() {
  $("research").innerHTML = RESEARCH.map(([t, d, q], i) => `<button type="button" class="rcard" data-i="${i}"><h3>${esc(t)}</h3><p>${esc(d)}</p><span class="ask-it">Preguntar: ${esc(q)}</span></button>`).join("");
  $("research").addEventListener("click", (e) => { const b = e.target.closest(".rcard"); if (!b) return; document.getElementById("tab-chat").click(); ask(RESEARCH[b.dataset.i][2]); });
}

function renderSources() {
  $("sources-body").innerHTML = E.publicFichas(KB).map((f) => {
    const s = f.fuente;
    const where = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.nombre)}</a><br><small>${esc(s.seccion || "")}</small>` : `${esc(s.nombre)}<br><small>${s.hoja ? `Hoja ${esc(s.hoja)}, rango ${esc(s.rango)}` : esc(s.seccion || "")}</small>`;
    return `<tr><td>${esc(f.id)}</td><td>${esc(f.titulo)}</td><td>${where}</td><td><small>${esc(s.fecha)}</small></td><td><span class="badge ${f.naturaleza ? "" : "ok"}">${({ generica: "Manual del proyecto", formato: "Formato del proyecto", simulacion: "Simulación", propuesta: "Propuesta" })[f.naturaleza] || "Aprobada"}</span></td></tr>`;
  }).join("");
}

const nf = (n) => n.toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
function reportHtml(kind) {
  const simTag = SIM?.activa ? `<span class="sim-tag">${esc(SIM.etiqueta)}</span>` : "";
  if (kind === "montacargas") {
    const r = E.reporteMontacargas(DATA, SIM);
    const max = Math.max(...r.equipos.map((e) => e.horas));
    const cls = (st) => st === "Va para mantenimiento" ? "st-due" : st === "Próximo" ? "st-warn" : "st-ok";
    let h = `<div class="report"><div class="report-head"><h3>Estado de los montacargas</h3>${r.simulado ? simTag : ""}</div>`;
    h += `<div class="kpi-row"><div class="kpi-box"><b>5</b><small>equipos en seguimiento</small></div><div class="kpi-box"><b>3 / 2</b><small>combustión / eléctricos</small></div><div class="kpi-box"><b>${nf(r.total)} h</b><small>horas en 9 semanas</small></div>${r.simulado ? `<div class="kpi-box"><b>${r.equipos.filter((e) => e.estado === "Va para mantenimiento").length}</b><small>van para mantenimiento</small></div>` : ""}</div>`;
    h += `<div class="rtable-wrap"><table class="rtable"><thead><tr><th>N.º</th><th>Equipo</th><th>Horas (9 sem.)</th><th></th><th>Prom. semanal</th><th>Preventivo cada</th>${r.simulado ? "<th>Próximo preventivo</th><th>Estado</th>" : ""}</tr></thead><tbody>`;
    h += r.equipos.map((e) => `<tr><td><b>Montacargas ${e.numero}</b></td><td>${esc(e.nombre)}<br><small>${esc(e.tipo)}</small></td><td class="num">${nf(e.horas)} h</td><td><span class="mini-track"><span class="${e.tipo === "eléctrico" ? "el" : ""}" style="width:${(e.horas / max * 100).toFixed(0)}%"></span></span></td><td class="num">${nf(e.promedio_semana)} h</td><td class="num">${nf(e.semanas_entre_preventivos)} sem.</td>${r.simulado ? `<td class="num">${e.horas_restantes} h (${nf(Math.max(e.semanas_restantes, 0))} sem.)</td><td><span class="st ${cls(e.estado)}">${esc(e.estado)}</span></td>` : ""}</tr>`).join("");
    h += `</tbody></table></div>`;
    if (r.novedades) {
      const top = Math.max(...r.novedades.meses.map((m) => m[1]));
      h += `<div><div class="report-head"><h3>Novedades de mantenimiento 2026</h3><span class="src-tag">Diapositiva 8</span></div><div class="months">${r.novedades.meses.map(([m, v]) => `<div class="mcol"><span class="mval">${v}</span><span class="mbar ${v === top ? "top" : ""}" style="height:${(v / top * 80).toFixed(0)}%"></span><span>${esc(m)}</span></div>`).join("")}</div></div>`;
    }
    h += `<div class="report-foot">Horas: hoja ${esc(r.hoja)}, ${esc(r.rango)}, ${esc(r.periodo)}. Preventivo cada ${r.ref} h según el manual del proyecto. ${r.simulado ? "Próximo preventivo y estado: simulación del piloto." : ""}</div></div>`;
    return h;
  }
  if (kind === "inspecciones" && SIM?.activa) {
    const cls = (x) => x === "Conforme" ? "st-ok" : x === "Corregido" ? "st-ok" : "st-warn";
    return `<div class="report"><div class="report-head"><h3>Última inspección · ${esc(SIM.periodo)}</h3>${simTag}</div><div class="rtable-wrap"><table class="rtable"><thead><tr><th>Equipo</th><th>Resultado</th><th>Detalle</th></tr></thead><tbody>${SIM.inspecciones.map((i) => `<tr><td><b>${esc(i.equipo)}</b></td><td><span class="st ${cls(i.resultado)}">${esc(i.resultado)}</span></td><td>${esc(i.detalle)}</td></tr>`).join("")}</tbody></table></div><div class="report-foot">${esc(SIM.nota)}</div></div>`;
  }
  if (kind === "indicadores") {
    const ind = E.indicadoresSimulados(SIM);
    if (!ind) return "";
    return `<div class="report"><div class="report-head"><h3>Indicadores · ${esc(ind.equipo)}</h3>${simTag}</div><div class="kpi-row">${ind.filas.map(([n, v, f]) => `<div class="kpi-box"><small>${esc(n)}</small><b>${esc(v)}</b><small>${esc(f)}</small></div>`).join("")}</div><div class="report-foot">Fórmulas de la presentación a gerencia (diapositiva 17). ${esc(SIM.nota)}</div></div>`;
  }
  return "";
}

function setupTabs() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const show = (tab) => {
    tabs.forEach((t) => { const on = t === tab; t.setAttribute("aria-selected", on); $(t.getAttribute("aria-controls")).hidden = !on; });
    try { localStorage.setItem("hv-tab", tab.id); } catch {}
  };
  tabs.forEach((t) => t.addEventListener("click", () => show(t)));
}

function setupFormatos() {
  const st = document.createElement("style"); st.textContent = E.FORMATO_CSS; document.head.append(st);
  const dlg = $("fmt-dlg");
  $("chat").addEventListener("click", (e) => {
    const b = e.target.closest("[data-fmt]"); if (!b) return;
    const f = E.formatoPorId(KB.formatos, b.dataset.fmt); if (!f) return;
    $("fmt-title").textContent = `${f.id} · ${f.nombre}`;
    $("fmt-body").innerHTML = E.formatoHtml(f);
    $("fmt-pdf").href = `formatos/${f.id}.pdf`;
    $("fmt-pdf").setAttribute("download", `${f.id}_${f.equipo.replace(/\s+/g, "_")}.pdf`);
    dlg.showModal();
  });
  // En claude.ai la descarga pasa por la capacidad "downloads"; en el servidor o el archivo local, el enlace normal funciona.
  document.addEventListener("click", async (e) => {
    const a = e.target.closest('a[href^="formatos/"]'); if (!a || !window.claude?.use) return;
    e.preventDefault();
    try {
      const dl = await window.claude.use("downloads");
      const blob = await fetch(a.getAttribute("href")).then((r) => r.blob());
      if (dl) await dl.save({ filename: a.getAttribute("download") || "formato.pdf", data: blob });
      else window.open(a.href, "_blank", "noopener");
    } catch { /* el visitante canceló la descarga */ }
  });
  $("fmt-close").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
}

function setupForm() {
  const q = $("q");
  const grow = () => { q.style.height = "auto"; q.style.height = Math.min(q.scrollHeight, 160) + "px"; };
  q.addEventListener("input", grow);
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("ask-form").requestSubmit(); } });
  $("ask-form").addEventListener("submit", (e) => { e.preventDefault(); const v = q.value; q.value = ""; grow(); ask(v); });
  $("reset").addEventListener("click", () => { state.history = []; state.demoState = { novedades: state.demoState.novedades || [] }; welcome(); });
}

const logo = $("logo");
logo.addEventListener("load", () => { logo.hidden = false; logo.alt = "Logo"; });
logo.addEventListener("error", () => logo.remove());

await loadData();
try { const nv = JSON.parse(localStorage.getItem("hv-novedades") || "[]"); if (Array.isArray(nv) && nv.length) state.demoState.novedades = nv.slice(-50); } catch {}
renderCards(); renderResearch(); renderSources(); setupTabs(); setupForm(); setupFormatos(); welcome();
detectBackend();
