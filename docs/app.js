"use strict";

const NIVELES = {
  cerrada:     { color: "#d7191c", etiqueta: "Cerrada / suspendida / colapsada", corto: "Cerradas", peso: 100 },
  restringida: { color: "#f07c00", etiqueta: "Restringida / paso parcial",        corto: "Restringidas", peso: 30 },
  riesgo:      { color: "#e3b505", etiqueta: "Habilitada con riesgo (deslave, lluvia…)", corto: "Con riesgo", peso: 10 },
  habilitada:  { color: "#2a9d4b", etiqueta: "Habilitada",                         corto: "Habilitadas", peso: 0 },
  desconocido: { color: "#7b7b7b", etiqueta: "Sin clasificar",                     corto: "Sin clasificar", peso: 5 },
};
const ORDEN = ["cerrada", "restringida", "riesgo", "desconocido", "habilitada"];
const OSRM = "https://router.project-osrm.org/route/v1/driving/";
const HORAS_DESACTUALIZADO = 9;

const demo = new URLSearchParams(location.search).has("demo");
const estado = { datos: null, lugares: [], rutas: [], visibles: new Set(["cerrada", "restringida", "riesgo", "desconocido"]), capas: {} };

// ---------- Mapa ----------
const mapa = L.map("mapa", { zoomControl: true }).setView([-1.6, -78.6], 7);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 18,
  attribution: '&copy; colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(mapa);
const capaVias = L.layerGroup().addTo(mapa);
const capaRutas = L.layerGroup().addTo(mapa);

const leyenda = L.control({ position: "bottomright" });
leyenda.onAdd = () => {
  const d = L.DomUtil.create("div", "leyenda");
  d.innerHTML = ORDEN.map(n => `<div><i style="background:${NIVELES[n].color}"></i>${NIVELES[n].etiqueta}</div>`).join("") +
    `<div><i style="background:#1f5fbf"></i>Ruta recomendada</div>`;
  return d;
};
leyenda.addTo(mapa);

// ---------- Utilidades ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtFecha = iso => iso ? new Date(iso).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Guayaquil" }) : "—";
const fmtHoras = s => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const sinTildes = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function distKm(a, b) { // a,b: [lon, lat]
  const R = 6371, r = Math.PI / 180;
  const dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Distancia (km) de un punto a un segmento, en proyección local equirectangular.
function distPuntoSegmento(p, a, b) {
  const kx = 111.32 * Math.cos(p[1] * Math.PI / 180), ky = 110.57;
  const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 ? -(ax * dx + ay * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx, y = ay + t * dy;
  return Math.sqrt(x * x + y * y);
}

function distPuntoLinea(p, linea, bbox, radio) {
  const m = radio / 100; // grados aprox.
  if (p[0] < bbox[0] - m || p[0] > bbox[2] + m || p[1] < bbox[1] - m || p[1] > bbox[3] + m) return Infinity;
  let min = Infinity;
  for (let i = 1; i < linea.length; i++) {
    const a = linea[i - 1], b = linea[i];
    // descarte rápido por caja del segmento
    if (Math.min(a[0], b[0]) - m > p[0] || Math.max(a[0], b[0]) + m < p[0] || Math.min(a[1], b[1]) - m > p[1] || Math.max(a[1], b[1]) + m < p[1]) continue;
    const d = distPuntoSegmento(p, a, b);
    if (d < min) min = d;
  }
  return min;
}

const bboxDe = c => c.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);

function muestrear(coords, n) {
  if (coords.length <= n) return coords;
  const paso = (coords.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => coords[Math.round(i * paso)]);
}


// ---------- Consulta en vivo desde el navegador (ECU 911) ----------
// Si el despachador abre el panel desde Ecuador, su navegador consulta directamente el
// servicio oficial del ECU 911. Si no responde, se usan los datos de la última actualización automática.
const ECU911_SERVICIO = "https://ecu911.gob.ec/Services/WSVias/ViasWeb.php?estado=A&and:<>:EstadoActual-id=593&order=Provincia-descripcion&limit=200&start=0";
const ECU911_PAGINA = "https://www.ecu911.gob.ec/consulta-de-vias/";
const RX = {
  cerrada: /cerrad|cierre total|colaps|suspendid|suspension|no habilitad|inhabilitad|intransitable|bloquead|interrumpid|sin paso|destruid/,
  restringida: /parcial|restring|un carril|un solo carril|media calzada|alternad|horario|intermiten|controlad|regulad|desvio|paso limitado|solo vehiculos livianos|pesados no/,
  riesgo: /precaucion|riesgo|alerta|deslave|derrumbe|deslizamiento|hundimiento|socavon|neblina|lluvia|inundacion|material petreo|caida de material|fisura|agrietamiento|maquinaria/,
  habilitada: /habilitad|normal|expedit|libre circulacion|abierta/,
};
function clasificar(est, obs) {
  const n = t => {
    if (!t) return null;
    if (RX.cerrada.test(t) && !/parcial/.test(t)) return "cerrada";
    for (const k of ["restringida", "riesgo", "habilitada"]) if (RX[k].test(t)) return k;
    return null;
  };
  const e = sinTildes(est), o = sinTildes(obs);
  let r = n(e) || n(o) || "desconocido";
  if (r === "habilitada" && o && RX.riesgo.test(o)) r = "riesgo";
  return r;
}
function buscarLugares(texto) {
  const pats = [];
  estado.lugares.forEach(l => [l.nombre.split(" (")[0], ...l.alias].forEach(n => pats.push([n, l])));
  pats.sort((a, b) => b[0].length - a[0].length);
  const base = sinTildes(texto), ocupado = new Array(texto.length + 1).fill(false), hall = [];
  for (const [nombre, l] of pats) {
    const fuente = l.ambiguo ? texto : base, obj = l.ambiguo ? nombre : sinTildes(nombre);
    const re = new RegExp("(?<![\\p{L}\\d])" + obj.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\d])", "gu");
    let m;
    while ((m = re.exec(fuente))) {
      const fin = m.index + m[0].length;
      if (ocupado.slice(m.index, fin).some(Boolean)) continue;
      ocupado.fill(true, m.index, fin);
      hall.push([m.index, l]);
    }
  }
  hall.sort((a, b) => a[0] - b[0]);
  return [...new Set(hall.map(h => h[1]))];
}
async function tramoOSRM(a, b) {
  const clave = `tramo|${a.nombre}|${b.nombre}`;
  const cache = JSON.parse(localStorage.getItem("tramos") || "{}");
  if (cache[clave]) return cache[clave];
  const r = await fetch(`${OSRM}${a.lon},${a.lat};${b.lon},${b.lat}?overview=simplified&geometries=geojson`);
  const j = await r.json();
  const c = j.routes[0].geometry.coordinates;
  cache[clave] = c;
  try { localStorage.setItem("tramos", JSON.stringify(cache)); } catch (_) {}
  return c;
}
async function consultarEnVivo(previos) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 10000);
  const r = await fetch(ECU911_SERVICIO, { signal: ctrl.signal }); clearTimeout(t);
  const j = await r.json();
  const geomPrevia = new Map(previos.features.filter(f => f.geometry).map(f => [sinTildes(f.properties.provincia + "|" + f.properties.via), f]));
  const feats = (j.data || []).filter(o => o && o.descripcion).map((o, i) => {
    const txt = v => (v && typeof v === "object") ? (v.descripcion || v.nombre || "") : (v ?? "").toString().trim();
    const p = {
      provincia: txt(o.Provincia).toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()),
      via: txt(o.descripcion), estado_original: txt(o.EstadoActual), observaciones: txt(o.observaciones),
      alterna: (o.DetalleViaAlterna || []).map(va => txt(va && va.Via)).filter(Boolean).join("; "),
      fecha_fuente: "", fuente: "ECU 911 – Estado de vías (consulta en vivo)", fuente_url: ECU911_PAGINA,
    };
    p.nivel = clasificar(p.estado_original, p.observaciones);
    const prev = geomPrevia.get(sinTildes(p.provincia + "|" + p.via));
    p.precision = prev ? prev.properties.precision : "sin ubicar";
    return { type: "Feature", id: "vivo" + i, geometry: prev ? prev.geometry : null, properties: p };
  });
  return {
    type: "FeatureCollection",
    meta: { generado: new Date().toISOString(), en_vivo: true, fuentes: [{ nombre: "ECU 911 – Estado de vías (consulta en vivo desde este navegador)", url: ECU911_PAGINA, consultado: new Date().toISOString(), ok: true, registros: feats.length }].concat((previos.meta || {}).fuentes || []) },
    features: feats,
  };
}
// Ubica en el mapa los reportes nuevos que la actualización automática todavía no tenía.
async function ubicarFaltantes() {
  const faltan = estado.datos.features.filter(f => !f.geometry);
  for (const f of faltan) {
    const p = f.properties;
    let ls = buscarLugares(p.via);
    if (ls.length < 2 && p.observaciones) ls = ls.concat(buscarLugares(p.observaciones).filter(l => !ls.includes(l)));
    try {
      if (ls.length >= 2) { f.geometry = { type: "LineString", coordinates: await tramoOSRM(ls[0], ls[1]) }; p.precision = "tramo aproximado entre localidades"; }
      else if (ls.length === 1) { f.geometry = { type: "Point", coordinates: [ls[0].lon, ls[0].lat] }; p.precision = "punto aproximado (localidad)"; }
    } catch (_) { /* queda sin ubicar */ }
  }
  if (faltan.length) pintarVias();
}

// ---------- Carga de datos ----------
async function cargar() {
  const fuenteDatos = demo ? "data/ejemplo.json" : "data/vias.json";
  const [datos, lugares, rutas] = await Promise.all([
    fetch(fuenteDatos + "?t=" + Date.now()).then(r => r.json()),
    fetch("data/lugares.json").then(r => r.json()),
    fetch("data/rutas.json").then(r => r.json()).catch(() => []),
  ]);
  estado.datos = datos;
  estado.lugares = lugares.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  estado.rutas = rutas;
  if (!demo) {
    $("#actualizacion").textContent = "Consultando al ECU 911 en vivo…";
    try { estado.datos = await consultarEnVivo(datos); }
    catch (_) { estado.vivoFallo = true; /* se usan los datos de la actualización automática */ }
  }
  pintarCabecera();
  pintarFuentes();
  llenarFiltros();
  pintarContadores();
  pintarVias();
  prepararRutas();
  if (estado.datos.meta && estado.datos.meta.en_vivo) ubicarFaltantes();
}

function pintarCabecera() {
  const m = estado.datos.meta || {};
  const aviso = $("#aviso");
  $("#actualizacion").innerHTML = demo ? "Vista de demostración con reportes de ejemplo." : m.generado
    ? `${m.en_vivo ? "<b>En vivo</b> · ECU 911 consultado" : "Datos oficiales al"} <b>${fmtFecha(m.generado)}</b> · ${estado.datos.features.length} reportes`
    : "Aún no hay datos: la primera actualización automática está pendiente.";
  const msgs = [];
  if (demo) { aviso.classList.add("demo"); msgs.push("<b>MODO DEMOSTRACIÓN:</b> los reportes de esta vista son de ejemplo y <b>no son reales</b>. Quite «?demo» de la dirección para ver los datos oficiales."); }
  if (estado.vivoFallo) msgs.push("No se pudo consultar al ECU 911 en vivo desde este navegador. Se muestran los datos de la última actualización automática.");
  const horas = m.generado ? (Date.now() - new Date(m.generado)) / 36e5 : Infinity;
  if (!demo && (m.desactualizado || horas > HORAS_DESACTUALIZADO) && m.generado) {
    msgs.push(`<b>Atención:</b> los datos tienen ${Math.round(horas)} horas. La última consulta a las fuentes oficiales no respondió. Confirme el estado de las vías por los canales oficiales.`);
  }
  aviso.hidden = !msgs.length;
  aviso.innerHTML = msgs.join("<br>");
}

function pintarFuentes() {
  const f = (estado.datos.meta || {}).fuentes || [];
  $("#fuentes").innerHTML = (f.length ? f.map(x => `
    <div class="fuente">
      <div><b>${esc(x.nombre)}</b></div>
      <div><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.url)}</a></div>
      <div>Última consulta: ${fmtFecha(x.consultado)} · ${x.ok ? `<span class="ok">respondió</span> (${x.registros} registros)` : `<span class="err">no respondió</span>`}</div>
      ${x.error ? `<div class="muted">${esc(x.error)}</div>` : ""}
    </div>`).join("") : `<p class="muted">Todavía no se ha consultado ninguna fuente.</p>`) +
    `<p class="muted">El sistema consulta las fuentes automáticamente a las 06:00, 11:00, 15:00 y 19:00 (hora de Ecuador).</p>`;
  $("#leyenda-larga").innerHTML = ORDEN.map(n => `<div><span class="chip" style="background:${NIVELES[n].color}">${NIVELES[n].corto}</span> ${NIVELES[n].etiqueta}</div>`).join("");
}

function llenarFiltros() {
  const provs = [...new Set(estado.datos.features.map(f => f.properties.provincia).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
  $("#f-provincia").innerHTML = `<option value="">Todas las provincias</option>` + provs.map(p => `<option>${esc(p)}</option>`).join("");
}

function filtradas() {
  const prov = $("#f-provincia").value, txt = sinTildes($("#f-texto").value);
  return estado.datos.features.filter(f => {
    const p = f.properties;
    if (!estado.visibles.has(p.nivel)) return false;
    if (prov && p.provincia !== prov) return false;
    if (txt && !sinTildes(`${p.via} ${p.provincia} ${p.observaciones} ${p.estado_original}`).includes(txt)) return false;
    return true;
  }).sort((a, b) => ORDEN.indexOf(a.properties.nivel) - ORDEN.indexOf(b.properties.nivel));
}

function pintarContadores() {
  const cuenta = {};
  estado.datos.features.forEach(f => cuenta[f.properties.nivel] = (cuenta[f.properties.nivel] || 0) + 1);
  $("#contadores").innerHTML = ["cerrada", "restringida", "riesgo"].map(n => `
    <button class="contador ${estado.visibles.has(n) ? "" : "off"}" data-nivel="${n}">
      <span class="barra" style="background:${NIVELES[n].color}"></span>
      <span class="n">${cuenta[n] || 0}</span><span class="t">${NIVELES[n].corto}</span>
    </button>`).join("");
  document.querySelectorAll(".contador").forEach(b => b.onclick = () => {
    const n = b.dataset.nivel;
    estado.visibles.has(n) ? estado.visibles.delete(n) : estado.visibles.add(n);
    pintarContadores(); pintarVias();
  });
}

function popupHTML(p) {
  return `<div class="popup">
    <h4>${esc(p.via)}</h4>
    <span class="chip" style="background:${NIVELES[p.nivel].color}">${esc(NIVELES[p.nivel].corto)}</span>
    ${p.provincia ? `<span class="muted"> · ${esc(p.provincia)}</span>` : ""}
    <p><b>Estado oficial:</b> ${esc(p.estado_original || "—")}</p>
    ${p.observaciones ? `<p><b>Observaciones:</b> ${esc(p.observaciones)}</p>` : ""}
    ${p.alterna ? `<p><b>Vía alterna (fuente):</b> ${esc(p.alterna)}</p>` : ""}
    <p class="muted">Fuente: <a href="${esc(p.fuente_url)}" target="_blank" rel="noopener">${esc(p.fuente)}</a>${p.fecha_fuente ? ` · ${esc(p.fecha_fuente)}` : ""}<br>
    Ubicación: ${esc(p.precision)}</p></div>`;
}

function pintarVias() {
  capaVias.clearLayers();
  estado.capas = {};
  const mostrarHab = $("#f-habilitadas").checked;
  if (mostrarHab) estado.visibles.add("habilitada"); else estado.visibles.delete("habilitada");
  const lista = filtradas();
  // Las más graves se dibujan al final para quedar encima.
  [...lista].reverse().forEach(f => {
    if (!f.geometry) return;
    const p = f.properties, color = NIVELES[p.nivel].color;
    let capa;
    if (f.geometry.type === "LineString") {
      const ll = f.geometry.coordinates.map(c => [c[1], c[0]]);
      capa = L.featureGroup([
        L.polyline(ll, { color: "#fff", weight: 9, opacity: .9 }),
        L.polyline(ll, { color, weight: p.nivel === "habilitada" ? 4 : 6, opacity: .95, dashArray: p.nivel === "riesgo" ? "10 6" : null }),
      ]);
    } else {
      const [lon, lat] = f.geometry.coordinates;
      capa = L.circleMarker([lat, lon], { radius: 9, color: "#fff", weight: 2, fillColor: color, fillOpacity: .95 });
    }
    capa.bindPopup(popupHTML(p), { maxWidth: 320 }).addTo(capaVias);
    estado.capas[f.id] = capa;
  });
  $("#lista").innerHTML = lista.length ? lista.map(f => {
    const p = f.properties;
    return `<li data-id="${f.id}" style="border-left-color:${NIVELES[p.nivel].color}">
      <div class="via">${esc(p.via)}</div>
      <div class="det"><span class="chip" style="background:${NIVELES[p.nivel].color}">${esc(NIVELES[p.nivel].corto)}</span> ${esc(p.provincia)} · ${esc(p.estado_original)}${f.geometry ? "" : " · <i>sin ubicar en el mapa</i>"}</div>
      ${p.observaciones ? `<div class="det">${esc(p.observaciones)}</div>` : ""}
    </li>`;
  }).join("") : `<li class="muted" style="border:0">No hay reportes con estos filtros.</li>`;
  document.querySelectorAll("#lista li[data-id]").forEach(li => li.onclick = () => {
    const c = estado.capas[li.dataset.id];
    if (!c) return;
    if (c.getBounds) mapa.fitBounds(c.getBounds(), { maxZoom: 12, padding: [40, 40] }); else mapa.setView(c.getLatLng(), 12);
    c.openPopup ? c.openPopup() : c.getLayers()[1].openPopup();
  });
}

// ---------- Rutas ----------
function prepararRutas() {
  const opts = estado.lugares.map(l => `<option value="${esc(l.nombre)}">${esc(l.nombre)} (${esc(l.provincia)})</option>`).join("");
  $("#r-origen").innerHTML = opts; $("#r-destino").innerHTML = opts;
  $("#r-via").innerHTML = `<option value="">—</option>` + opts;
  $("#r-origen").value = "Guayaquil"; $("#r-destino").value = "Quito";
  $("#r-fija").innerHTML = `<option value="">— Elegir —</option>` + estado.rutas.map((r, i) => `<option value="${i}">${esc(r.nombre)}</option>`).join("");
  $("#r-fija").onchange = e => {
    const r = estado.rutas[e.target.value]; if (!r) return;
    $("#r-origen").value = r.origen; $("#r-destino").value = r.destino; $("#r-via").value = (r.pasar_por || [])[0] || "";
  };
  const sync = () => {
    $("#r-peso-val").textContent = $("#r-peso").value; $("#r-radio-val").textContent = $("#r-radio").value;
    $("#r-peso-wrap").hidden = $("#r-criterio").value !== "equilibrado";
  };
  ["#r-peso", "#r-radio", "#r-criterio"].forEach(s => $(s).oninput = sync); sync();
  $("#r-criterio").onchange = () => { sync(); if (estado.ultimas) ordenarYMostrar(estado.ultimas); };
  $("#r-evitar").onchange = () => estado.ultimas && ordenarYMostrar(estado.ultimas);
  $("#r-calcular").onclick = calcularRutas;
}

const lugar = n => estado.lugares.find(l => l.nombre === n);
const pt = l => [l.lon, l.lat];

async function osrm(puntos, alternativas) {
  const url = OSRM + puntos.map(p => `${p[0]},${p[1]}`).join(";") +
    `?overview=full&geometries=geojson&alternatives=${alternativas ? 3 : "false"}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`El servicio de rutas respondió ${r.status}`);
  const j = await r.json();
  if (j.code !== "Ok") throw new Error(j.message || j.code);
  return j.routes.map(x => ({ coords: x.geometry.coordinates, distancia: x.distance, duracion: x.duration }));
}

// Qué reportes afectan a una ruta.
function evaluar(ruta, radio) {
  const bbox = bboxDe(ruta.coords);
  const afect = [];
  for (const f of estado.datos.features) {
    const p = f.properties;
    if (!f.geometry || p.nivel === "habilitada") continue;
    let afecta = false;
    if (f.geometry.type === "Point") {
      afecta = distPuntoLinea(f.geometry.coordinates, ruta.coords, bbox, radio) <= radio;
    } else {
      // La ruta debe recorrer una parte del tramo, no solo cruzarlo.
      const m = muestrear(f.geometry.coordinates, 40);
      const cerca = m.filter(c => distPuntoLinea(c, ruta.coords, bbox, radio) <= radio).length;
      afecta = cerca / m.length >= 0.3;
    }
    if (afecta) afect.push(f);
  }
  ruta.afectaciones = afect;
  ruta.riesgo = afect.reduce((s, f) => s + NIVELES[f.properties.nivel].peso, 0);
  ruta.cerrada = afect.some(f => f.properties.nivel === "cerrada");
  return ruta;
}

async function calcularRutas() {
  const o = lugar($("#r-origen").value), d = lugar($("#r-destino").value), v = lugar($("#r-via").value);
  if (!o || !d || o === d) { $("#r-estado").textContent = "Elija un origen y un destino distintos."; return; }
  const radio = +$("#r-radio").value;
  const btn = $("#r-calcular"); btn.disabled = true;
  $("#r-estado").textContent = "Calculando rutas…"; $("#r-resultados").innerHTML = "";
  try {
    const puntos = v ? [pt(o), pt(v), pt(d)] : [pt(o), pt(d)];
    let rutas = (await osrm(puntos, !v)).map((r, i) => ({ ...r, nombre: v ? `Por ${v.nombre}` : (i === 0 ? "Ruta principal" : `Alternativa ${i}`) }));
    rutas.forEach(r => evaluar(r, radio));

    if ($("#r-desvios").checked && rutas.every(r => r.cerrada || r.riesgo >= 30)) {
      $("#r-estado").textContent = "Todas las rutas directas están afectadas. Buscando desvíos…";
      rutas = rutas.concat(await buscarDesvios(o, d, rutas, radio));
    }
    estado.ultimas = rutas;
    ordenarYMostrar(rutas);
  } catch (e) {
    $("#r-estado").textContent = "No se pudo calcular la ruta: " + e.message + ". Intente de nuevo en unos segundos.";
  } finally { btn.disabled = false; }
}

// Prueba rutas que pasan por localidades intermedias alejadas de los cierres.
async function buscarDesvios(o, d, rutas, radio) {
  const problemas = rutas.flatMap(r => r.afectaciones.filter(f => ["cerrada", "restringida"].includes(f.properties.nivel)));
  if (!problemas.length) return [];
  const centro = f => f.geometry.type === "Point" ? f.geometry.coordinates : f.geometry.coordinates[Math.floor(f.geometry.coordinates.length / 2)];
  const directa = distKm(pt(o), pt(d));
  // Las ciudades de paso deben quedar lejos del cierre y también fuera de las rutas ya bloqueadas;
  // si no, OSRM vuelve a llevar el camión por el mismo tramo cerrado.
  const bloqueadas = rutas.filter(r => r.cerrada || r.riesgo >= 30).map(r => ({ c: r.coords, b: bboxDe(r.coords) }));
  const lejosDeRutas = l => Math.min(...bloqueadas.map(r => distPuntoLinea(pt(l), r.c, r.b, 30)));
  const candidatos = estado.lugares
    .filter(l => l !== o && l !== d)
    .map(l => ({ l, rodeo: (distKm(pt(o), pt(l)) + distKm(pt(l), pt(d))) / directa, lejos: Math.min(...problemas.map(f => distKm(pt(l), centro(f)))) }))
    .filter(c => c.rodeo < 2.2 && c.lejos > 25 && lejosDeRutas(c.l) > 12)
    .sort((a, b) => a.rodeo - b.rodeo)
    .slice(0, 8);
  const nuevas = [];
  for (const c of candidatos) {
    try {
      const [r] = await osrm([pt(o), pt(c.l), pt(d)], false);
      r.nombre = `Desvío por ${c.l.nombre}`;
      evaluar(r, radio);
      // descartar desvíos casi idénticos a otra ruta
      if (![...rutas, ...nuevas].some(x => Math.abs(x.distancia - r.distancia) < 2000 && x.riesgo === r.riesgo)) nuevas.push(r);
    } catch (_) { /* se ignora ese candidato */ }
    await new Promise(res => setTimeout(res, 700)); // uso respetuoso del servicio gratuito
  }
  return nuevas;
}

function ordenarYMostrar(rutas) {
  const crit = $("#r-criterio").value, peso = +$("#r-peso").value / 100, evitar = $("#r-evitar").checked;
  const maxDur = Math.max(...rutas.map(r => r.duracion)), maxRiesgo = Math.max(1, ...rutas.map(r => r.riesgo));
  const puntaje = r => crit === "tiempo" ? r.duracion
    : crit === "distancia" ? r.distancia
    : crit === "riesgo" ? r.riesgo * 1e6 + r.duracion
    : (1 - peso) * (r.duracion / maxDur) + peso * (r.riesgo / maxRiesgo);
  rutas.forEach(r => r.descartada = evitar && r.cerrada);
  const orden = [...rutas].sort((a, b) => (a.descartada - b.descartada) || (puntaje(a) - puntaje(b)));
  const mejor = orden.find(r => !r.descartada);

  capaRutas.clearLayers();
  [...orden].reverse().forEach(r => {
    const ll = r.coords.map(c => [c[1], c[0]]);
    const esMejor = r === mejor;
    r.capa = L.polyline(ll, { color: esMejor ? "#1f5fbf" : (r.descartada ? "#888" : "#6f9be0"), weight: esMejor ? 7 : 4, opacity: esMejor ? .9 : .6, dashArray: r.descartada ? "4 8" : null })
      .bindTooltip(r.nombre).addTo(capaRutas);
  });
  if (mejor) { mejor.capa.bringToFront(); mapa.fitBounds(mejor.capa.getBounds(), { padding: [40, 40] }); }
  else if (orden[0]) mapa.fitBounds(orden[0].capa.getBounds(), { padding: [40, 40] });

  $("#r-estado").innerHTML = mejor
    ? `${rutas.length} opciones evaluadas.`
    : `<b style="color:var(--cerrada)">Todas las opciones encontradas pasan por una vía cerrada.</b> Pruebe con «Pasar por» otra ciudad o espere la reapertura.`;
  $("#r-resultados").innerHTML = orden.map((r, i) => `
    <li data-i="${i}" class="${r === mejor ? "mejor" : ""} ${r.descartada ? "descartada" : ""}">
      <div class="cab"><span>${r === mejor ? "★ " : ""}${esc(r.nombre)}</span><span>${fmtHoras(r.duracion)}</span></div>
      <div class="muted">${(r.distancia / 1000).toFixed(0)} km · ${r.afectaciones.length ? `${r.afectaciones.length} vía(s) afectada(s)` : "sin afectaciones reportadas"}${r.descartada ? " · <b>pasa por una vía cerrada</b>" : ""}</div>
      ${r.afectaciones.length ? `<ul>${r.afectaciones.map(f => `<li><span class="chip" style="background:${NIVELES[f.properties.nivel].color}">${NIVELES[f.properties.nivel].corto}</span> ${esc(f.properties.via)}</li>`).join("")}</ul>` : ""}
    </li>`).join("");
  document.querySelectorAll("#r-resultados > li").forEach(li => li.onclick = () => {
    const r = orden[li.dataset.i];
    r.capa.bringToFront(); mapa.fitBounds(r.capa.getBounds(), { padding: [40, 40] });
  });
}

// ---------- Pestañas y filtros ----------
document.querySelectorAll(".tab").forEach(t => t.onclick = () => {
  document.querySelectorAll(".tab").forEach(x => x.classList.toggle("activa", x === t));
  document.querySelectorAll(".contenido").forEach(s => s.hidden = s.id !== "tab-" + t.dataset.tab);
});
$("#f-provincia").onchange = pintarVias;
$("#f-texto").oninput = pintarVias;
$("#f-habilitadas").onchange = pintarVias;

cargar().catch(e => { $("#actualizacion").textContent = "No se pudieron cargar los datos: " + e.message; });
