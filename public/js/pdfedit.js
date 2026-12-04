/* AVTOOLS PDF editor.
   pdf.js renders pages and finds existing text; pdf-lib writes the exported file.
   All edits are kept as objects in PDF user space (points, y up) per page, so they
   survive zoom, page rotation and reordering, and map 1:1 to pdf-lib drawing calls. */
import * as pdfjsLib from "../vendor/pdf.min.mjs";
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;
const L = window.PDFLib;

const $ = id => document.getElementById(id);
const viewer = $("viewer"), thumbsEl = $("thumbs"), topts = $("topts"), statusEl = $("status");
const DPR = () => Math.min(window.devicePixelRatio || 1, 2);
const FONTS = {
  sans: { css: 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif', base: 0.947, std: ["Helvetica", "HelveticaBold", "HelveticaOblique", "HelveticaBoldOblique"] },
  serif: { css: '"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", serif', base: 0.9375, std: ["TimesRoman", "TimesRomanBold", "TimesRomanItalic", "TimesRomanBoldItalic"] },
  mono: { css: '"Courier New", Courier, "Liberation Mono", "Nimbus Mono PS", monospace', base: 0.8665, std: ["Courier", "CourierBold", "CourierOblique", "CourierBoldOblique"] }
};
const BOXTYPES = new Set(["text", "rect", "ellipse", "hl", "white", "redact", "image"]);
const LABEL = { text: "Text", rect: "Rectangle", ellipse: "Ellipse", hl: "Highlight", white: "Whiteout", redact: "Redact box", image: "Image", line: "Line", arrow: "Arrow", draw: "Drawing" };

/* ---------------- state ---------------- */
const S = {
  srcs: [],        // {bytes, js (pdf.js doc), name, fields:[]}
  pages: [],       // {id, src, idx, view:[x0,y0,x1,y1], baseRot, rot, objs:[]}
  forms: {},       // "src:fieldName" -> value
  zoom: 1, tool: "select", sel: null, editing: null, pending: null, cur: 0, name: "document"
};
const IMG = {};                 // id -> {bytes, kind:'png'|'jpg', url, w, h}
const LINES = {};               // "src:idx" -> merged text lines (cache)
const RCACHE = new Map();       // render cache key -> canvas
const DOM = new Map();          // page id -> {wrap, pg, ov, holder, vp, rendered}
const DEF = {
  text: { font: "sans", size: 14, bold: false, italic: false, color: "#000000", fill: null, opacity: 1 },
  draw: { stroke: "#E0261B", sw: 2.5, opacity: 1 },
  line: { stroke: "#E0261B", sw: 2, opacity: 1 },
  arrow: { stroke: "#E0261B", sw: 2, opacity: 1 },
  rect: { stroke: "#E0261B", sw: 2, fill: null, opacity: 1 },
  ellipse: { stroke: "#E0261B", sw: 2, fill: null, opacity: 1 },
  hl: { color: "#FFE14D", opacity: 0.45 },
  white: { color: "#FFFFFF" },
  redact: { color: "#000000" },
  image: { opacity: 1 }
};
let nid = 1, pid = 1, imgid = 1;
const newId = () => "o" + (nid++);

/* ---------------- geometry ---------------- */
// Same maths as pdf.js PageViewport: PDF user space -> CSS pixels for a viewBox, scale and rotation.
function makeVp(view, scale, rotation) {
  const r = ((rotation % 360) + 360) % 360;
  const cx = (view[2] + view[0]) / 2, cy = (view[3] + view[1]) / 2;
  let a, b, c, d;
  if (r === 90) { a = 0; b = 1; c = 1; d = 0; }
  else if (r === 180) { a = -1; b = 0; c = 0; d = 1; }
  else if (r === 270) { a = 0; b = -1; c = -1; d = 0; }
  else { a = 1; b = 0; c = 0; d = -1; }
  let ox, oy, w, h;
  if (a === 0) { ox = Math.abs(cy - view[1]) * scale; oy = Math.abs(cx - view[0]) * scale; w = (view[3] - view[1]) * scale; h = (view[2] - view[0]) * scale; }
  else { ox = Math.abs(cx - view[0]) * scale; oy = Math.abs(cy - view[1]) * scale; w = (view[2] - view[0]) * scale; h = (view[3] - view[1]) * scale; }
  const m = [a * scale, b * scale, c * scale, d * scale, ox - a * scale * cx - c * scale * cy, oy - b * scale * cx - d * scale * cy];
  const det = m[0] * m[3] - m[1] * m[2];
  return {
    width: w, height: h, scale, rotation: r, transform: m,
    toView: (x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]],
    toPdf: (x, y) => [((x - m[4]) * m[3] - (y - m[5]) * m[2]) / det, ((y - m[5]) * m[0] - (x - m[4]) * m[1]) / det]
  };
}
const rad = d => d * Math.PI / 180;
function axes(rot) { const r = rad(rot); return { u: [Math.cos(r), Math.sin(r)], v: [-Math.sin(r), Math.cos(r)] }; }
function loc(o, lx, ly) { const { u, v } = axes(o.rot || 0); return [o.x + lx * u[0] + ly * v[0], o.y + lx * u[1] + ly * v[1]]; }
function toLocal(o, px, py) { const { u, v } = axes(o.rot || 0); const dx = px - o.x, dy = py - o.y; return [dx * u[0] + dy * u[1], dx * v[0] + dy * v[1]]; }
// CSS placement of a box object: top-left corner, size and screen rotation.
function boxCss(vp, o) {
  const tl = vp.toView(...loc(o, 0, o.h));
  const p0 = vp.toView(o.x, o.y), p1 = vp.toView(...loc(o, 1, 0));
  const ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
  return { left: tl[0], top: tl[1], w: o.w * vp.scale, h: o.h * vp.scale, ang };
}
const hex2rgb = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const rgbHex = (r, g, b) => "#" + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("");

/* ---------------- loading ---------------- */
function setStatus(t, cls) { statusEl.textContent = t || ""; statusEl.className = "status" + (cls ? " " + cls : ""); }
function busy(on, text) {
  let b = viewer.parentElement.querySelector(".busy");
  if (on) { if (!b) { b = document.createElement("div"); b.className = "busy"; viewer.parentElement.style.position = "relative"; viewer.parentElement.appendChild(b); } b.textContent = text || "Working…"; }
  else if (b) b.remove();
}
async function readFile(f) { return new Uint8Array(await f.arrayBuffer()); }

async function addPdf(bytes, name) {
  let js;
  try { js = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise; }
  catch (e) {
    if (e && e.name === "PasswordException") throw new Error(name + " is password protected. Remove the password and try again.");
    throw new Error(name + " couldn't be opened. It may be damaged or not a PDF.");
  }
  const src = S.srcs.length;
  const rec = { bytes, js, name, fields: [] };
  S.srcs.push(rec);
  const out = [];
  for (let i = 1; i <= js.numPages; i++) {
    const p = await js.getPage(i);
    out.push({ id: "p" + (pid++), src, idx: i - 1, view: p.view.slice(), baseRot: p.rotate || 0, rot: 0, objs: [] });
  }
  try { await readFields(src); } catch (e) { console.warn("form read failed", e); }
  return out;
}

async function readFields(src) {
  const rec = S.srcs[src];
  const doc = await L.PDFDocument.load(rec.bytes, { ignoreEncryption: true, updateMetadata: false });
  const form = doc.getForm(); const fields = form.getFields();
  if (!fields.length) return;
  const pages = doc.getPages(); const annotPage = new Map();
  pages.forEach((p, i) => { const an = p.node.Annots(); if (an) for (let k = 0; k < an.size(); k++) { const r = an.get(k); annotPage.set(String(r), i); } });
  for (const f of fields) {
    const name = f.getName(); const key = src + ":" + name;
    let type = null, options = null, value = null;
    if (f instanceof L.PDFTextField) { type = "text"; value = f.getText() || ""; }
    else if (f instanceof L.PDFCheckBox) { type = "check"; value = f.isChecked(); }
    else if (f instanceof L.PDFDropdown) { type = "select"; options = f.getOptions(); value = (f.getSelected() || [])[0] || ""; }
    else if (f instanceof L.PDFOptionList) { type = "select"; options = f.getOptions(); value = (f.getSelected() || [])[0] || ""; }
    else if (f instanceof L.PDFRadioGroup) { type = "radio"; options = f.getOptions(); value = f.getSelected() || ""; }
    else continue;
    S.forms[key] = value;
    const ro = f.isReadOnly(); const multi = type === "text" && f.isMultiline && f.isMultiline();
    f.acroField.getWidgets().forEach((w, wi) => {
      const ref = doc.context.getObjectRef(w.dict);
      let pi = ref ? annotPage.get(String(ref)) : undefined;
      if (pi === undefined && w.P()) { const pr = String(w.P()); pages.forEach((p, i) => { if (String(p.ref) === pr) pi = i; }); }
      if (pi === undefined) return;
      const r = w.getRectangle(); if (r.width < 2 || r.height < 2) return;
      let onVal = null;
      if (type === "radio") onVal = options[wi] !== undefined ? options[wi] : null;
      rec.fields.push({ key, name, type, options, ro, multi, pi, rect: [r.x, r.y, r.width, r.height], onVal });
    });
  }
}

async function openFiles(files, append) {
  files = [...files].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
  if (!files.length) { setStatus("Choose a PDF file.", "bad"); return; }
  busy(true, "Opening…");
  try {
    if (!append) { resetDoc(); S.name = files[0].name.replace(/\.pdf$/i, "") || "document"; }
    for (const f of files) { const pages = await addPdf(await readFile(f), f.name); S.pages.push(...pages); }
    showEditor(); history.length = 0; hIdx = -1; commit(true);
    if (!append) fitWidth(); else rebuild();
    setStatus(`${S.pages.length} page${S.pages.length === 1 ? "" : "s"} loaded.` + (S.srcs.some(s => s.fields.length) ? " This PDF has form fields you can fill in." : ""), "ok");
  } catch (e) { console.error(e); setStatus(e.message || "That file couldn't be opened.", "bad"); }
  busy(false);
}
function resetDoc() {
  S.srcs.forEach(s => { try { s.js.loadingTask.destroy(); } catch (_) { } });
  S.srcs = []; S.pages = []; S.forms = {}; S.sel = null; S.editing = null; S.pending = null; S.cur = 0;
  for (const k in LINES) delete LINES[k]; RCACHE.clear();
}
function blankPage(w = 595.28, h = 841.89) { return { id: "p" + (pid++), src: -1, idx: -1, view: [0, 0, w, h], baseRot: 0, rot: 0, objs: [] }; }
function showEditor() { $("start").hidden = true; $("editor").hidden = false; }

/* ---------------- history ---------------- */
const history = []; let hIdx = -1;
function snap() { return JSON.stringify({ pages: S.pages, forms: S.forms }); }
function commit(initial) {
  const s = snap();
  if (!initial && history[hIdx] === s) return;
  history.splice(hIdx + 1); history.push(s); if (history.length > 120) history.shift(); hIdx = history.length - 1; updUndo();
}
function restore(i) {
  const st = JSON.parse(history[i]); S.pages = st.pages; S.forms = st.forms; hIdx = i;
  S.sel = null; S.editing = null; if (S.cur >= S.pages.length) S.cur = Math.max(0, S.pages.length - 1);
  rebuild(); updUndo();
}
function updUndo() { $("undoBtn").disabled = hIdx <= 0; $("redoBtn").disabled = hIdx >= history.length - 1; }
$("undoBtn").onclick = () => { finishEdit(); if (hIdx > 0) restore(hIdx - 1); };
$("redoBtn").onclick = () => { if (hIdx < history.length - 1) restore(hIdx + 1); };

/* ---------------- viewer ---------------- */
const totRot = pg => (pg.baseRot + pg.rot) % 360;
const vpOf = pg => makeVp(pg.view, S.zoom, totRot(pg));
const icon = d => `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = {
  ccw: icon('<path d="M4 4v4h4"/><path d="M4.5 8A6.5 6.5 0 1110 16.5"/>'),
  cw: icon('<path d="M16 4v4h-4"/><path d="M15.5 8A6.5 6.5 0 1010 16.5"/>'),
  up: icon('<path d="M10 16V4M5 9l5-5 5 5"/>'), down: icon('<path d="M10 4v12M5 11l5 5 5-5"/>'),
  dup: icon('<rect x="6" y="6" width="10" height="11" rx="1.5"/><path d="M4 13V4.5A1.5 1.5 0 015.5 3H13"/>'),
  add: icon('<path d="M10 4v12M4 10h12"/>'),
  del: icon('<path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11"/>')
};

let io = null;
function rebuild() {
  if (io) io.disconnect();
  DOM.clear(); viewer.textContent = "";
  io = new IntersectionObserver(ents => ents.forEach(e => { if (e.isIntersecting) renderPage(e.target.dataset.pid); }), { root: viewer, rootMargin: "600px 0px" });
  S.pages.forEach((pg, i) => {
    const vp = vpOf(pg);
    const bar = document.createElement("div"); bar.className = "pbar";
    bar.innerHTML = `<span>Page ${i + 1} of ${S.pages.length}</span>`;
    const btn = (ic, lab, fn, dis) => { const b = document.createElement("button"); b.type = "button"; b.className = "ib"; b.innerHTML = ic; b.title = lab; b.setAttribute("aria-label", lab + ", page " + (i + 1)); b.disabled = !!dis; b.onclick = fn; bar.appendChild(b); };
    btn(IC.ccw, "Rotate left", () => rotatePage(i, -90));
    btn(IC.cw, "Rotate right", () => rotatePage(i, 90));
    btn(IC.up, "Move up", () => movePage(i, i - 1), i === 0);
    btn(IC.down, "Move down", () => movePage(i, i + 1), i === S.pages.length - 1);
    btn(IC.dup, "Duplicate page", () => dupPage(i));
    btn(IC.add, "Insert blank page after", () => insertPages(i + 1, [blankLike(pg)]));
    btn(IC.del, "Delete page", () => deletePage(i), S.pages.length === 1);
    const wrap = document.createElement("div"); wrap.className = "pg"; wrap.dataset.pid = pg.id;
    wrap.style.width = vp.width + "px"; wrap.style.height = vp.height + "px";
    const holder = document.createElement("div"); holder.style.cssText = "position:absolute;inset:0";
    const ov = document.createElement("div"); ov.className = "ov t-" + S.tool; ov.dataset.pid = pg.id;
    wrap.append(holder, ov); viewer.append(bar, wrap);
    DOM.set(pg.id, { wrap, ov, holder, vp, i });
    attachOv(ov);
    renderOverlay(pg);
    io.observe(wrap);
  });
  buildThumbs();
  renderTopts();
  $("zoomV").textContent = Math.round(S.zoom * 100) + "%";
}
function blankLike(pg) { const v = pg.view; const p = blankPage(v[2] - v[0], v[3] - v[1]); p.view = v.slice(); p.baseRot = pg.baseRot; return p; }
const pageById = id => S.pages.find(p => p.id === id);

async function renderPage(id) {
  const pg = pageById(id), d = DOM.get(id); if (!pg || !d) return;
  const key = `${pg.src}:${pg.idx}|${S.zoom}|${totRot(pg)}|${pg.view.join(",")}`;
  if (d.key === key) return; d.key = key;
  let cv = RCACHE.get(key);
  if (!cv) {
    cv = document.createElement("canvas"); cv.className = "r";
    const dpr = DPR(); let sc = S.zoom * dpr;
    const area = d.vp.width * d.vp.height * dpr * dpr; if (area > 16e6) sc *= Math.sqrt(16e6 / area);
    const vp = makeVp(pg.view, sc, totRot(pg));
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    if (pg.src >= 0) {
      try {
        const p = await S.srcs[pg.src].js.getPage(pg.idx + 1);
        const rvp = p.getViewport({ scale: sc, rotation: totRot(pg) });
        await p.render({ canvas: cv, canvasContext: ctx, viewport: rvp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
        cv._page = p;
      } catch (e) { if (e && e.name === "RenderingCancelledException") return; console.warn(e); }
    }
    RCACHE.set(key, cv);
    if (RCACHE.size > 60) RCACHE.delete(RCACHE.keys().next().value);
  }
  if (d.key !== key) return;
  d.holder.textContent = ""; d.holder.appendChild(cv); d.canvas = cv;
}

function fitWidth() {
  if (!S.pages.length) return;
  const avail = Math.max(200, viewer.clientWidth - 28);
  const p = S.pages[S.cur] || S.pages[0];
  setZoom(Math.min(3, avail / makeVp(p.view, 1, totRot(p)).width));
}
function setZoom(z) {
  finishEdit();
  const anchor = viewer.scrollTop / Math.max(1, viewer.scrollHeight);
  S.zoom = Math.max(0.25, Math.min(4, Math.round(z * 100) / 100));
  rebuild();
  viewer.scrollTop = anchor * viewer.scrollHeight;
}
$("zIn").onclick = () => setZoom(S.zoom * 1.2);
$("zOut").onclick = () => setZoom(S.zoom / 1.2);
$("zFit").onclick = fitWidth;
viewer.addEventListener("wheel", e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(S.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
viewer.addEventListener("scroll", () => {
  let best = 0, bd = 1e9; const vt = viewer.getBoundingClientRect().top;
  DOM.forEach(d => { const dd = Math.abs(d.wrap.getBoundingClientRect().top - vt); if (dd < bd) { bd = dd; best = d.i; } });
  if (best !== S.cur) { S.cur = best; markThumb(); }
}, { passive: true });

/* ---------------- thumbnails ---------------- */
let tio = null, dragFrom = -1;
function buildThumbs() {
  if (tio) tio.disconnect(); thumbsEl.textContent = "";
  tio = new IntersectionObserver(ents => ents.forEach(e => { if (e.isIntersecting) drawThumb(e.target); }), { root: null, rootMargin: "300px" });
  S.pages.forEach((pg, i) => {
    const t = document.createElement("div"); t.className = "th" + (i === S.cur ? " cur" : ""); t.dataset.i = i; t.dataset.pid = pg.id;
    t.draggable = true; t.tabIndex = 0; t.setAttribute("role", "button"); t.setAttribute("aria-label", "Go to page " + (i + 1));
    const vp = makeVp(pg.view, 1, totRot(pg)); const tw = 150, th = Math.round(tw * vp.height / vp.width);
    const c = document.createElement("canvas"); c.width = tw; c.height = th; c.style.width = tw + "px"; c.style.height = th + "px";
    const s = document.createElement("small"); s.textContent = i + 1;
    t.append(c, s); thumbsEl.appendChild(t);
    t.onclick = () => goPage(i);
    t.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goPage(i); } };
    t.ondragstart = e => { dragFrom = i; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", String(i)); } catch (_) { } };
    t.ondragover = e => { if (dragFrom < 0) return; e.preventDefault(); t.classList.add("dragover"); };
    t.ondragleave = () => t.classList.remove("dragover");
    t.ondrop = e => { e.preventDefault(); t.classList.remove("dragover"); if (dragFrom >= 0 && dragFrom !== i) movePage(dragFrom, dragFrom < i ? i - 1 : i); dragFrom = -1; };
    t.ondragend = () => { dragFrom = -1; };
    tio.observe(t);
  });
  // drop at end
  thumbsEl.ondragover = e => { if (dragFrom >= 0 && e.target === thumbsEl) e.preventDefault(); };
  thumbsEl.ondrop = e => { if (dragFrom >= 0 && e.target === thumbsEl) { e.preventDefault(); movePage(dragFrom, S.pages.length - 1); dragFrom = -1; } };
}
async function drawThumb(t) {
  if (t._done) return; t._done = true;
  const pg = pageById(t.dataset.pid); if (!pg) return;
  const c = t.querySelector("canvas"), ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  if (pg.src < 0) return;
  try {
    const p = await S.srcs[pg.src].js.getPage(pg.idx + 1);
    const base = makeVp(pg.view, 1, totRot(pg)); const sc = c.width / base.width;
    await p.render({ canvas: c, canvasContext: ctx, viewport: p.getViewport({ scale: sc, rotation: totRot(pg) }) }).promise;
  } catch (e) { }
}
function markThumb() { thumbsEl.querySelectorAll(".th").forEach((t, i) => t.classList.toggle("cur", i === S.cur)); const c = thumbsEl.children[S.cur]; if (c && thumbsEl.offsetParent) { const r = c.getBoundingClientRect(), pr = thumbsEl.getBoundingClientRect(); if (r.top < pr.top || r.bottom > pr.bottom) c.scrollIntoView({ block: "nearest" }); } }
function goPage(i) { const pg = S.pages[i]; const d = pg && DOM.get(pg.id); if (d) viewer.scrollTo({ top: d.wrap.offsetTop - 40, behavior: "smooth" }); S.cur = i; markThumb(); }
$("thumbTgl").onclick = () => { const on = !$("ws").classList.toggle("showthumbs") ? false : true; $("thumbTgl").setAttribute("aria-pressed", on); if (on) thumbsEl.querySelectorAll(".th").forEach(t => tio.observe(t)); };

/* ---------------- page operations ---------------- */
function keepScroll(fn) { const t = viewer.scrollTop; finishEdit(); select(null); fn(); commit(); rebuild(); viewer.scrollTop = t; }
function rotatePage(i, d) { keepScroll(() => { const p = S.pages[i]; p.rot = ((p.rot + d) % 360 + 360) % 360; }); }
function movePage(a, b) { if (b < 0 || b >= S.pages.length) return; keepScroll(() => { const [p] = S.pages.splice(a, 1); S.pages.splice(b, 0, p); S.cur = b; }); }
function dupPage(i) { keepScroll(() => { const c = JSON.parse(JSON.stringify(S.pages[i])); c.id = "p" + (pid++); c.objs.forEach(o => o.id = newId()); S.pages.splice(i + 1, 0, c); }); }
function deletePage(i) { if (S.pages.length < 2) return; keepScroll(() => { S.pages.splice(i, 1); }); setStatus(`Page ${i + 1} deleted. Undo brings it back.`); }
function insertPages(at, pages) { keepScroll(() => { S.pages.splice(at, 0, ...pages); }); }

/* ---------------- overlay rendering ---------------- */
function renderOverlay(pg) {
  const d = DOM.get(pg.id); if (!d) return;
  const { ov, vp } = d;
  ov.querySelectorAll(".ob,.hd,.thit,.fld").forEach(e => e.remove());
  pg.objs.forEach(o => ov.appendChild(objEl(o, vp)));
  if (S.tool === "edit") addTextHits(pg);
  addFields(pg);
  if (S.sel && S.sel.pid === pg.id) drawHandles(pg);
}
function styleText(el, o, vp) {
  const f = FONTS[o.font] || FONTS.sans;
  el.style.fontFamily = f.css; el.style.fontSize = (o.size * vp.scale) + "px";
  el.style.fontWeight = o.bold ? "700" : "400"; el.style.fontStyle = o.italic ? "italic" : "normal";
  el.style.color = o.color; el.style.opacity = o.opacity ?? 1;
  el.style.background = o.fill || "transparent";
  el.style.boxShadow = o.fill ? `0 0 0 ${Math.max(1, 0.75 * vp.scale)}px ${o.fill}` : "none";
  el.style.minWidth = ((o.minW || 0) * vp.scale) + "px"; el.style.minHeight = ((o.minH || 0) * vp.scale) + "px";
}
function objEl(o, vp) {
  let el;
  if (BOXTYPES.has(o.type)) {
    const g = boxCss(vp, o);
    el = document.createElement("div"); el.className = "ob";
    el.style.left = g.left + "px"; el.style.top = g.top + "px";
    el.style.transform = `rotate(${g.ang}rad)`;
    if (o.type === "text") {
      el.classList.add("txt"); el.textContent = o.text; styleText(el, o, vp);
      el.addEventListener("input", () => onTextInput(o, el));
      el.addEventListener("blur", () => { if (S.editing && S.editing.id === o.id) finishEdit(); });
      el.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); el.blur(); } e.stopPropagation(); });
      el.addEventListener("paste", e => { e.preventDefault(); const t = (e.clipboardData || window.clipboardData).getData("text"); document.execCommand("insertText", false, t); });
    } else {
      el.style.width = g.w + "px"; el.style.height = g.h + "px";
      if (o.type === "image") { el.classList.add("img"); const im = document.createElement("img"); im.alt = ""; im.src = IMG[o.img] ? IMG[o.img].url : ""; el.appendChild(im); el.style.opacity = o.opacity ?? 1; }
      else if (o.type === "hl") { el.classList.add("hl"); el.style.background = o.color; el.style.opacity = o.opacity; }
      else if (o.type === "white" || o.type === "redact") { el.style.background = o.color; }
      else {
        const sw = o.sw * vp.scale;
        const svg = `<svg width="${g.w}" height="${g.h}" viewBox="0 0 ${g.w} ${g.h}">` + (o.type === "rect"
          ? `<rect x="0" y="0" width="${g.w}" height="${g.h}"`
          : `<ellipse cx="${g.w / 2}" cy="${g.h / 2}" rx="${g.w / 2}" ry="${g.h / 2}"`) +
          ` fill="${o.fill || "none"}" stroke="${o.sw > 0 ? o.stroke : "none"}" stroke-width="${sw}"/></svg>`;
        el.innerHTML = svg; el.style.opacity = o.opacity ?? 1;
      }
    }
  } else {
    el = document.createElement("div"); el.className = "ob path";
    el.style.left = "0"; el.style.top = "0"; el.style.width = vp.width + "px"; el.style.height = vp.height + "px";
    let pts;
    if (o.type === "draw") { pts = []; for (let k = 0; k < o.pts.length; k += 2) pts.push(vp.toView(o.pts[k], o.pts[k + 1])); }
    else pts = [vp.toView(o.x1, o.y1), vp.toView(o.x2, o.y2)];
    const sw = Math.max(0.5, o.sw * vp.scale), P = pts.map(p => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
    let extra = "";
    if (o.type === "arrow") { const h = arrowHead(o).map(([a, b]) => vp.toView(a, b)); extra = `<polyline points="${h[0].join(",")} ${pts[1].join(",")} ${h[1].join(",")}" fill="none" stroke="${o.stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`; }
    el.innerHTML = `<svg width="${vp.width}" height="${vp.height}" style="opacity:${o.opacity ?? 1}"><polyline points="${P}" fill="none" stroke="transparent" stroke-width="${Math.max(14, sw + 10)}" stroke-linecap="round" stroke-linejoin="round" data-hit="1"/><polyline points="${P}" fill="none" stroke="${o.stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>${extra}</svg>`;
  }
  el.dataset.oid = o.id;
  if (S.sel && S.sel.id === o.id) el.classList.add("sel");
  return el;
}
function arrowHead(o) {
  const dx = o.x2 - o.x1, dy = o.y2 - o.y1, len = Math.hypot(dx, dy) || 1, hl = Math.min(len * 0.5, Math.max(9, o.sw * 4.5));
  const a = Math.atan2(dy, dx), s = 0.45;
  return [[o.x2 - hl * Math.cos(a - s), o.y2 - hl * Math.sin(a - s)], [o.x2 - hl * Math.cos(a + s), o.y2 - hl * Math.sin(a + s)]];
}
function objBounds(o) { // PDF-space bbox of any object
  let xs = [], ys = [];
  if (BOXTYPES.has(o.type)) [[0, 0], [o.w, 0], [0, o.h], [o.w, o.h]].forEach(([a, b]) => { const p = loc(o, a, b); xs.push(p[0]); ys.push(p[1]); });
  else if (o.type === "draw") for (let k = 0; k < o.pts.length; k += 2) { xs.push(o.pts[k]); ys.push(o.pts[k + 1]); }
  else { xs = [o.x1, o.x2]; ys = [o.y1, o.y2]; }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function drawHandles(pg) {
  const d = DOM.get(pg.id); if (!d) return; const { ov, vp } = d;
  ov.querySelectorAll(".hd,.selbox").forEach(e => e.remove());
  const o = pg.objs.find(x => x.id === S.sel.id); if (!o || (S.editing && S.editing.id === o.id)) return;
  const mk = (x, y, kind, cls) => { const h = document.createElement("div"); h.className = "hd " + (cls || ""); h.style.left = x + "px"; h.style.top = y + "px"; h.dataset.h = kind; ov.appendChild(h); };
  if (BOXTYPES.has(o.type) && o.type !== "text") {
    const c = { tl: [0, o.h], tr: [o.w, o.h], bl: [0, 0], br: [o.w, 0] };
    for (const k in c) { const p = vp.toView(...loc(o, ...c[k])); mk(p[0], p[1], k, (k === "tl" || k === "br") ? "nwse" : "nesw"); }
  } else if (o.type === "line" || o.type === "arrow") {
    const a = vp.toView(o.x1, o.y1), b = vp.toView(o.x2, o.y2); mk(a[0], a[1], "p1"); mk(b[0], b[1], "p2");
  } else if (o.type === "draw") {
    const bb = objBounds(o); const a = vp.toView(bb[0], bb[1]), b = vp.toView(bb[2], bb[3]);
    const box = document.createElement("div"); box.className = "rubber selbox"; box.style.borderStyle = "solid"; box.style.background = "none";
    box.style.left = Math.min(a[0], b[0]) - 4 + "px"; box.style.top = Math.min(a[1], b[1]) - 4 + "px"; box.style.width = Math.abs(b[0] - a[0]) + 8 + "px"; box.style.height = Math.abs(b[1] - a[1]) + 8 + "px";
    ov.appendChild(box);
  }
}

/* ---------------- existing text (edit tool) ---------------- */
async function getLines(pg) {
  if (pg.src < 0) return [];
  const key = pg.src + ":" + pg.idx; if (LINES[key]) return LINES[key];
  const p = await S.srcs[pg.src].js.getPage(pg.idx + 1);
  const tc = await p.getTextContent();
  const lines = [];
  let cur = null;
  for (const it of tc.items) {
    if (!it.str || !it.transform) { continue; }
    const [a, b, c, d, e, f] = it.transform;
    const size = Math.hypot(c, d) || Math.hypot(a, b); if (size < 1) continue;
    const ang = Math.atan2(b, a), ux = Math.cos(ang), uy = Math.sin(ang);
    const w = it.width || it.str.length * size * 0.5;
    if (cur && Math.abs(ang - cur.ang) < 0.01 && Math.abs(size - cur.size) < cur.size * 0.25) {
      const dx = e - cur.x0, dy = f - cur.y0;
      const along = dx * ux + dy * uy, perp = -dx * uy + dy * ux, gap = along - cur.w;
      if (Math.abs(perp) < cur.size * 0.3 && gap > -cur.size * 0.5 && gap < cur.size * 1.2) {
        if (!it.str.trim() ) { cur.w = Math.max(cur.w, along + w); if (!/\s$/.test(cur.str)) cur.str += " "; continue; }
        if (gap > cur.size * 0.18 && !/\s$/.test(cur.str) && !/^\s/.test(it.str)) cur.str += " ";
        cur.str += it.str; cur.w = Math.max(cur.w, along + w); continue;
      }
    }
    if (!it.str.trim()) { cur = null; continue; }
    cur = { x0: e, y0: f, ang, size, w, str: it.str, fontName: it.fontName, family: (tc.styles[it.fontName] || {}).fontFamily || "sans-serif" };
    lines.push(cur);
  }
  lines.forEach((l, i) => { l.key = i; l.str = l.str.replace(/\s+$/, ""); });
  LINES[key] = lines; return lines;
}
async function addTextHits(pg) {
  const lines = await getLines(pg);
  const d = DOM.get(pg.id); if (!d || S.tool !== "edit") return;
  const used = new Set(pg.objs.filter(o => o.lineKey !== undefined).map(o => o.lineKey));
  d.ov.querySelectorAll(".thit").forEach(e => e.remove());
  lines.forEach(l => {
    if (used.has(l.key)) return;
    const o = { x: 0, y: 0, rot: l.ang * 180 / Math.PI }; const { v } = axes(o.rot);
    o.x = l.x0 - 0.25 * l.size * v[0]; o.y = l.y0 - 0.25 * l.size * v[1]; o.w = l.w; o.h = l.size * 1.2;
    const g = boxCss(d.vp, o);
    const h = document.createElement("div"); h.className = "thit"; h.dataset.lk = l.key;
    h.style.left = g.left + "px"; h.style.top = g.top + "px"; h.style.width = g.w + "px"; h.style.height = g.h + "px"; h.style.transform = `rotate(${g.ang}rad)`;
    h.title = "Edit: " + l.str.slice(0, 60);
    d.ov.appendChild(h);
  });
  if (!lines.length && pg.src >= 0 && S.tool === "edit" && !d.noTextWarned) { d.noTextWarned = true; if (S.pages.every(p => p.src < 0 || (LINES[p.src + ":" + p.idx] || []).length === 0)) setStatus("No editable text found. This may be a scanned PDF. Use whiteout and add text instead."); }
}
async function fontInfo(pg, line) {
  let bold = false, italic = false, fam = /mono|courier/i.test(line.family) ? "mono" : /serif/i.test(line.family) && !/sans/i.test(line.family) ? "serif" : "sans";
  try {
    const p = await S.srcs[pg.src].js.getPage(pg.idx + 1);
    if (p.commonObjs.has(line.fontName)) {
      const fo = p.commonObjs.get(line.fontName); const n = (fo && (fo.name || fo.loadedName)) || "";
      bold = /bold|black|heavy|semibold|demi/i.test(n) || (fo && fo.bold); italic = /italic|oblique/i.test(n) || (fo && fo.italic);
      if (/courier|mono|consol/i.test(n)) fam = "mono"; else if (/times|roman|serif|georgia|garamond|minion|cambria|book/i.test(n) && !/sans/i.test(n)) fam = "serif"; else if (/arial|helvet|sans|calibri|verdana|segoe|roboto|inter|gothic/i.test(n)) fam = "sans";
    }
  } catch (_) { }
  return { bold: !!bold, italic: !!italic, fam };
}
function sampleColors(pg, box) { // background and ink colour around/inside a PDF-space box, from the rendered canvas
  const d = DOM.get(pg.id); const cv = d && d.canvas; if (!cv) return { bg: "#FFFFFF", ink: "#000000" };
  const k = cv.width / d.vp.width, ctx = cv.getContext("2d", { willReadFrequently: true });
  const corners = [[0, 0], [box.w, 0], [0, box.h], [box.w, box.h]].map(([a, b]) => d.vp.toView(...loc(box, a, b)));
  const xs = corners.map(c => c[0] * k), ys = corners.map(c => c[1] * k);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const x1 = Math.min(cv.width, Math.ceil(Math.max(...xs))), y1 = Math.min(cv.height, Math.ceil(Math.max(...ys)));
  if (x1 - x0 < 2 || y1 - y0 < 2) return { bg: "#FFFFFF", ink: "#000000" };
  const pad = Math.max(2, Math.round(2 * k));
  const ring = []; const take = (x, y) => { if (x >= 0 && y >= 0 && x < cv.width && y < cv.height) { const p = ctx.getImageData(x, y, 1, 1).data; ring.push([p[0], p[1], p[2]]); } };
  for (let i = 0; i <= 8; i++) { const x = x0 + (x1 - x0) * i / 8, y = y0 + (y1 - y0) * i / 8; take(x | 0, y0 - pad); take(x | 0, y1 + pad); take(x0 - pad, y | 0); take(x1 + pad, y | 0); }
  const med = ch => { const a = ring.map(r => r[ch]).sort((p, q) => p - q); return a[a.length >> 1]; };
  const bg = ring.length ? [med(0), med(1), med(2)] : [255, 255, 255];
  const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data; let best = 0, ink = [0, 0, 0];
  for (let i = 0; i < img.length; i += 4) { const dd = Math.abs(img[i] - bg[0]) + Math.abs(img[i + 1] - bg[1]) + Math.abs(img[i + 2] - bg[2]); if (dd > best) { best = dd; ink = [img[i], img[i + 1], img[i + 2]]; } }
  if (best < 40) ink = (bg[0] + bg[1] + bg[2]) / 3 > 128 ? [0, 0, 0] : [255, 255, 255];
  return { bg: rgbHex(...bg), ink: rgbHex(...ink) };
}
async function editLine(pg, lk) {
  const lines = await getLines(pg); const l = lines.find(x => x.key === lk); if (!l) return;
  const fi = await fontInfo(pg, l); const F = FONTS[fi.fam];
  const rot = l.ang * 180 / Math.PI, { v } = axes(rot), s = l.size, h = s * 1.2;
  const cover = { x: l.x0 - 0.25 * s * v[0], y: l.y0 - 0.25 * s * v[1], w: l.w, h, rot };
  const col = sampleColors(pg, cover);
  const top = [l.x0 + F.base * s * v[0], l.y0 + F.base * s * v[1]];
  const o = { id: newId(), type: "text", text: l.str, size: Math.round(s * 100) / 100, font: fi.fam, bold: fi.bold, italic: fi.italic, color: col.ink, fill: col.bg, opacity: 1,
    x: top[0] - h * v[0], y: top[1] - h * v[1], w: l.w, h, rot, minW: l.w, minH: h, lineKey: lk, orig: true };
  pg.objs.push(o); select({ pid: pg.id, id: o.id }); renderOverlay(pg); startEdit(pg, o, true);
}

/* ---------------- form fields ---------------- */
function addFields(pg) {
  if (pg.src < 0) return; const rec = S.srcs[pg.src]; if (!rec.fields.length) return;
  const d = DOM.get(pg.id); const { ov, vp } = d;
  rec.fields.filter(f => f.pi === pg.idx).forEach(f => {
    const box = { x: f.rect[0], y: f.rect[1], w: f.rect[2], h: f.rect[3], rot: 0 };
    const g = boxCss(vp, box); let el;
    if (f.type === "text") { el = document.createElement(f.multi ? "textarea" : "input"); if (!f.multi) el.type = "text"; el.value = S.forms[f.key] ?? ""; }
    else if (f.type === "check") { el = document.createElement("input"); el.type = "checkbox"; el.checked = !!S.forms[f.key]; }
    else if (f.type === "radio") { el = document.createElement("input"); el.type = "radio"; el.name = pg.id + ":" + f.key; el.checked = f.onVal != null && S.forms[f.key] === f.onVal; }
    else { el = document.createElement("select"); [""].concat(f.options || []).forEach(op => { const o = document.createElement("option"); o.value = op; o.textContent = op; el.appendChild(o); }); el.value = S.forms[f.key] ?? ""; }
    el.className = "fld"; el.title = f.name; el.setAttribute("aria-label", f.name); el.disabled = f.ro;
    el.style.left = g.left + "px"; el.style.top = g.top + "px"; el.style.width = g.w + "px"; el.style.height = g.h + "px"; el.style.transform = `rotate(${g.ang}rad)`; el.style.transformOrigin = "0 0";
    if (f.type === "text" || f.type === "select") el.style.fontSize = Math.max(8, Math.min(12, f.rect[3] * 0.62) * vp.scale) + "px";
    const save = () => {
      S.forms[f.key] = f.type === "check" ? el.checked : f.type === "radio" ? (el.checked ? f.onVal : S.forms[f.key]) : el.value;
      document.querySelectorAll(".fld").forEach(o => { if (o !== el && o.title === f.name && o.closest(".ov") && f.type !== "radio") { if (f.type === "check") o.checked = el.checked; else if (o.value !== el.value) o.value = el.value; } });
      commit();
    };
    el.addEventListener(f.type === "text" ? "change" : "change", save);
    el.addEventListener("pointerdown", e => e.stopPropagation());
    el.addEventListener("keydown", e => e.stopPropagation());
    ov.appendChild(el);
  });
}

/* ---------------- selection, tools ---------------- */
function findObj(sel) { if (!sel) return null; const pg = pageById(sel.pid); return pg ? { pg, o: pg.objs.find(x => x.id === sel.id) } : null; }
function select(sel) {
  const prev = S.sel; S.sel = sel;
  if (prev) { const pg = pageById(prev.pid); if (pg) { const d = DOM.get(pg.id); if (d) { d.ov.querySelectorAll(".ob.sel").forEach(e => e.classList.remove("sel")); d.ov.querySelectorAll(".hd,.selbox").forEach(e => e.remove()); } } }
  if (sel) { const pg = pageById(sel.pid); const d = pg && DOM.get(pg.id); if (d) { const el = d.ov.querySelector(`.ob[data-oid="${sel.id}"]`); if (el) el.classList.add("sel"); drawHandles(pg); } }
  renderTopts();
}
function setTool(t) {
  finishEdit();
  if (t !== "sign" && t !== "image") S.pending = null;
  S.tool = t;
  document.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", b.dataset.tool === t ? "true" : "false"));
  DOM.forEach((d, id) => { d.ov.className = "ov t-" + t; const pg = pageById(id); if (t === "edit") addTextHits(pg); else d.ov.querySelectorAll(".thit").forEach(e => e.remove()); });
  if (t !== "select") select(null); else renderTopts();
  if (t === "image" && !S.pending) $("imgIn").click();
  if (t === "sign" && !S.pending) openSig();
}
document.querySelectorAll("[data-tool]").forEach(b => b.addEventListener("click", () => setTool(b.dataset.tool)));

function startEdit(pg, o, selectAll) {
  const d = DOM.get(pg.id); const el = d && d.ov.querySelector(`.ob[data-oid="${o.id}"]`); if (!el) return;
  S.editing = { pid: pg.id, id: o.id, before: snap() };
  d.ov.querySelectorAll(".hd").forEach(e => e.remove());
  el.contentEditable = "plaintext-only"; if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
  el.spellcheck = true; el.focus();
  const r = document.createRange(); r.selectNodeContents(el); if (!selectAll) r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  renderTopts();
}
function onTextInput(o, el) {
  let t = el.innerText.replace(/\r/g, ""); if (t.endsWith("\n") && !o.text.endsWith("\n") && el.textContent.slice(-1) !== "\n") t = t.slice(0, -1);
  o.text = t; measureText(o, el);
}
function measureText(o, el) {
  const d = DOM.get(S.editing ? S.editing.pid : S.sel.pid); const z = d ? d.vp.scale : S.zoom;
  const w = Math.max(el.offsetWidth / z, o.minW || 0), h = Math.max(el.offsetHeight / z, o.minH || 0);
  if (Math.abs(h - o.h) > 0.01) { const { v } = axes(o.rot || 0); o.x += (o.h - h) * v[0]; o.y += (o.h - h) * v[1]; o.h = h; }
  o.w = w;
}
function finishEdit() {
  if (!S.editing) return; const ed = S.editing; S.editing = null;
  const pg = pageById(ed.pid); if (!pg) return;
  const o = pg.objs.find(x => x.id === ed.id); const d = DOM.get(pg.id);
  const el = d && d.ov.querySelector(`.ob[data-oid="${ed.id}"]`);
  if (el) { el.contentEditable = "false"; el.removeAttribute("contenteditable"); }
  if (o) {
    if (el) { o.text = el.innerText.replace(/\r/g, "").replace(/\n$/, ""); measureText(o, el); }
    if (!o.text.trim() && !o.orig) { pg.objs = pg.objs.filter(x => x !== o); if (S.sel && S.sel.id === o.id) S.sel = null; }
  }
  renderOverlay(pg); commit(); renderTopts();
}

/* ---------------- pointer interaction ---------------- */
let drag = null;
function ovPoint(ov, e) { const r = ov.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
function attachOv(ov) {
  ov.addEventListener("pointerdown", e => onDown(ov, e));
  ov.addEventListener("pointermove", e => onMove(ov, e));
  ov.addEventListener("pointerup", e => onUp(ov, e));
  ov.addEventListener("pointercancel", e => onUp(ov, e, true));
  ov.addEventListener("dblclick", e => {
    const t = e.target.closest(".ob.txt"); if (!t) return; const pg = pageById(ov.dataset.pid); const o = pg.objs.find(x => x.id === t.dataset.oid);
    if (o && !S.editing) { select({ pid: pg.id, id: o.id }); startEdit(pg, o, false); }
  });
}
function onDown(ov, e) {
  if (e.button > 0) return;
  const pg = pageById(ov.dataset.pid), d = DOM.get(pg.id), vp = d.vp;
  if (e.target.closest('[contenteditable="true"],[contenteditable="plaintext-only"]')) return;
  const hd = e.target.closest(".hd"), obEl = e.target.closest(".ob"), hit = e.target.closest(".thit");
  const tool = S.tool;
  if (S.editing) {
    const sameEl = obEl && S.editing.id === obEl.dataset.oid;
    if (sameEl) return;
    finishEdit();
    if ((tool === "add" || tool === "edit") && !hit && !(obEl && obEl.classList.contains("txt"))) return;
  }
  const [vx, vy] = ovPoint(ov, e), P = vp.toPdf(vx, vy);
  S.cur = d.i; markThumb();
  if (hit && tool === "edit") { e.preventDefault(); editLine(pg, +hit.dataset.lk); return; }
  if ((tool === "edit" || tool === "add") && obEl && obEl.classList.contains("txt")) {
    const o = pg.objs.find(x => x.id === obEl.dataset.oid); if (!o) return; select({ pid: pg.id, id: o.id }); startEdit(pg, o, false); e.preventDefault(); return;
  }
  if (tool === "edit") { select(null); return; }
  if (tool === "select" || hd) {
    if (hd && S.sel) {
      const r = findObj(S.sel); if (!r || !r.o) return;
      drag = { kind: "resize", h: hd.dataset.h, pg, o: r.o, start: P, orig: JSON.parse(JSON.stringify(r.o)) };
    } else if (obEl) {
      const o = pg.objs.find(x => x.id === obEl.dataset.oid);
      if (o.type === "draw" || o.type === "line" || o.type === "arrow") { if (!e.target.closest("[data-hit],polyline")) { select(null); return; } }
      select({ pid: pg.id, id: o.id });
      drag = { kind: "move", pg, o, start: P, orig: JSON.parse(JSON.stringify(o)), moved: false };
    } else { select(null); return; }
    ov.setPointerCapture(e.pointerId); e.preventDefault(); return;
  }
  e.preventDefault();
  if (tool === "add") {
    const D = DEF.text, F = FONTS[D.font], h = D.size * 1.2;
    const o = { id: newId(), type: "text", text: "", ...JSON.parse(JSON.stringify(D)), x: 0, y: 0, w: 4, h, rot: totRot(pg) };
    const { v } = axes(o.rot); // the click lands in the middle of the first line
    const tl = [P[0] + 0.6 * D.size * v[0], P[1] + 0.6 * D.size * v[1]];
    o.x = tl[0] - h * v[0]; o.y = tl[1] - h * v[1]; void F;
    pg.objs.push(o); select({ pid: pg.id, id: o.id }); renderOverlay(pg); startEdit(pg, o, false); return;
  }
  if ((tool === "image" || tool === "sign") && !S.pending) { if (tool === "image") $("imgIn").click(); else openSig(); return; }
  ov.setPointerCapture(e.pointerId);
  drag = { kind: "create", tool, pg, start: P, v0: [vx, vy], pts: [P[0], P[1]] };
  if (tool === "draw") {
    const o = { id: newId(), type: "draw", pts: drag.pts, ...JSON.parse(JSON.stringify(DEF.draw)) };
    drag.o = o; pg.objs.push(o); renderOverlay(pg);
  } else {
    const rb = document.createElement("div"); rb.className = "rubber"; rb.style.left = vx + "px"; rb.style.top = vy + "px"; ov.appendChild(rb); drag.rb = rb;
  }
}
function onMove(ov, e) {
  if (!drag) return; const d = DOM.get(drag.pg.id), vp = d.vp;
  const [vx, vy] = ovPoint(ov, e), P = vp.toPdf(vx, vy);
  const dx = P[0] - drag.start[0], dy = P[1] - drag.start[1];
  if (drag.kind === "move") {
    const o = drag.o, a = drag.orig; drag.moved = drag.moved || Math.hypot(vx - vp.toView(...drag.start)[0], vy - vp.toView(...drag.start)[1]) > 2;
    if (BOXTYPES.has(o.type)) { o.x = a.x + dx; o.y = a.y + dy; }
    else if (o.type === "draw") { o.pts = a.pts.map((p, k) => p + (k % 2 ? dy : dx)); }
    else { o.x1 = a.x1 + dx; o.y1 = a.y1 + dy; o.x2 = a.x2 + dx; o.y2 = a.y2 + dy; }
    refreshObj(drag.pg, o);
  } else if (drag.kind === "resize") {
    const o = drag.o, a = drag.orig;
    if (drag.h === "p1" || drag.h === "p2") { o[drag.h === "p1" ? "x1" : "x2"] = P[0]; o[drag.h === "p1" ? "y1" : "y2"] = P[1]; }
    else {
      const fixed = { tl: [a.w, 0], tr: [0, 0], bl: [a.w, a.h], br: [0, a.h] }[drag.h];
      const L2 = toLocal(a, P[0], P[1]);
      let minx = Math.min(fixed[0], L2[0]), maxx = Math.max(fixed[0], L2[0]), miny = Math.min(fixed[1], L2[1]), maxy = Math.max(fixed[1], L2[1]);
      if (o.type === "image" && !e.shiftKey) { // keep aspect
        const ar = a.w / a.h; let w = maxx - minx, h = maxy - miny; if (w / h > ar) w = h * ar; else h = w / ar;
        if (L2[0] < fixed[0]) minx = fixed[0] - w; else minx = fixed[0]; maxx = minx + w;
        if (L2[1] < fixed[1]) miny = fixed[1] - h; else miny = fixed[1]; maxy = miny + h;
      }
      const np = loc(a, minx, miny); o.x = np[0]; o.y = np[1]; o.w = Math.max(2, maxx - minx); o.h = Math.max(2, maxy - miny);
    }
    refreshObj(drag.pg, o);
  } else if (drag.kind === "create") {
    if (drag.tool === "draw") {
      const n = drag.pts.length, lx = drag.pts[n - 2], ly = drag.pts[n - 1];
      if (Math.hypot(P[0] - lx, P[1] - ly) * vp.scale > 1.5) { drag.pts.push(P[0], P[1]); refreshObj(drag.pg, drag.o); }
    } else {
      const rb = drag.rb, [x0, y0] = drag.v0;
      if (drag.tool === "line" || drag.tool === "arrow") {
        let ex = vx, ey = vy; if (e.shiftKey) { const ang = Math.round(Math.atan2(vy - y0, vx - x0) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(vx - x0, vy - y0); ex = x0 + len * Math.cos(ang); ey = y0 + len * Math.sin(ang); }
        drag.end = [ex, ey];
        const len = Math.hypot(ex - x0, ey - y0), ang = Math.atan2(ey - y0, ex - x0);
        rb.style.cssText = `position:absolute;left:${x0}px;top:${y0}px;width:${len}px;height:0;border:0;border-top:2px dashed #2F7CF6;transform-origin:0 0;transform:rotate(${ang}rad);pointer-events:none`;
      } else {
        let w = vx - x0, h = vy - y0; if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
        drag.end = [x0 + w, y0 + h];
        rb.style.left = Math.min(x0, x0 + w) + "px"; rb.style.top = Math.min(y0, y0 + h) + "px"; rb.style.width = Math.abs(w) + "px"; rb.style.height = Math.abs(h) + "px";
      }
    }
  }
}
function onUp(ov, e, cancel) {
  if (!drag) return; const dr = drag; drag = null;
  try { ov.releasePointerCapture(e.pointerId); } catch (_) { }
  const pg = dr.pg, vp = DOM.get(pg.id).vp;
  if (dr.kind === "move" || dr.kind === "resize") { if (dr.kind === "move" && !dr.moved) { drawHandles(pg); return; } renderOverlay(pg); commit(); renderTopts(); return; }
  if (dr.rb) dr.rb.remove();
  if (cancel) { if (dr.o) pg.objs = pg.objs.filter(x => x !== dr.o); renderOverlay(pg); return; }
  const t = dr.tool, rot = totRot(pg);
  let o = null;
  if (t === "draw") {
    if (dr.pts.length < 4) { dr.pts.push(dr.pts[0] + 0.01, dr.pts[1]); }
    dr.o.pts = simplify(dr.pts, 0.35 / vp.scale * 2); o = dr.o;
  } else if (t === "line" || t === "arrow") {
    const end = dr.end || [dr.v0[0] + 100, dr.v0[1]]; let a = vp.toPdf(...dr.v0), b = vp.toPdf(...end);
    if (Math.hypot(end[0] - dr.v0[0], end[1] - dr.v0[1]) < 6) { b = vp.toPdf(dr.v0[0] + 120 * vp.scale, dr.v0[1]); }
    o = { id: newId(), type: t, x1: a[0], y1: a[1], x2: b[0], y2: b[1], ...JSON.parse(JSON.stringify(DEF[t])) };
    pg.objs.push(o);
  } else {
    let [x0, y0] = dr.v0, [x1, y1] = dr.end || dr.v0;
    const small = Math.abs(x1 - x0) < 6 && Math.abs(y1 - y0) < 6;
    const box = viewRectToBox(vp, x0, y0, x1, y1, rot);
    if (t === "image" || t === "sign") {
      const im = IMG[S.pending.img]; const ar = im.w / im.h;
      let w = small ? (t === "sign" ? 160 : Math.min(240, im.w * 0.75)) : box.w, h = w / ar;
      if (!small && h > box.h) { h = box.h; w = h * ar; }
      const { u, v } = axes(rot); const oo = {};
      if (small) { const c = vp.toPdf(x0, y0); oo.x = c[0] - (w / 2) * u[0] - (h / 2) * v[0]; oo.y = c[1] - (w / 2) * u[1] - (h / 2) * v[1]; }
      else { const tl = loc(box, 0, box.h); oo.x = tl[0] - h * v[0]; oo.y = tl[1] - h * v[1]; }
      o = { id: newId(), type: "image", img: S.pending.img, x: oo.x, y: oo.y, w, h, rot, opacity: 1 };
      pg.objs.push(o); S.pending = null; setToolQuiet("select"); setStatus("");
    } else {
      if (small) {
        if (t === "hl") { renderOverlay(pg); return; }
        const c = vp.toPdf(x0, y0), { v } = axes(rot);
        box.w = 120; box.h = (t === "white" || t === "redact") ? 24 : 70;
        box.x = c[0] - box.h * v[0]; box.y = c[1] - box.h * v[1];
      }
      o = { id: newId(), type: t, ...box, ...JSON.parse(JSON.stringify(DEF[t])) };
      pg.objs.push(o);
    }
  }
  renderOverlay(pg); commit();
  if (o) { if (t === "draw") renderTopts(); else { setToolQuiet("select"); select({ pid: pg.id, id: o.id }); } }
}
function setToolQuiet(t) { S.tool = t; document.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", b.dataset.tool === t ? "true" : "false")); DOM.forEach(d => { d.ov.className = "ov t-" + t; d.ov.querySelectorAll(".thit").forEach(e => e.remove()); }); }
function viewRectToBox(vp, x0, y0, x1, y1, rot) {
  // screen-aligned rectangle -> box object upright on screen (rot = counter-rotation of page)
  const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(p => vp.toPdf(...p));
  const tmp = { x: 0, y: 0, rot }; const ls = pts.map(p => toLocal(tmp, ...p));
  const minx = Math.min(...ls.map(p => p[0])), maxx = Math.max(...ls.map(p => p[0])), miny = Math.min(...ls.map(p => p[1])), maxy = Math.max(...ls.map(p => p[1]));
  const A = loc(tmp, minx, miny); return { x: A[0], y: A[1], w: maxx - minx, h: maxy - miny, rot };
}
function simplify(p, tol) { // Ramer–Douglas–Peucker on flat [x,y,...]
  const n = p.length / 2; if (n < 3) return p; const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const st = [[0, n - 1]];
  while (st.length) { const [a, b] = st.pop(); let md = 0, mi = -1; const ax = p[a * 2], ay = p[a * 2 + 1], bx = p[b * 2], by = p[b * 2 + 1], L2 = (bx - ax) ** 2 + (by - ay) ** 2;
    for (let i = a + 1; i < b; i++) { const x = p[i * 2], y = p[i * 2 + 1]; let dd; if (!L2) dd = Math.hypot(x - ax, y - ay); else { const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L2)); dd = Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)); } if (dd > md) { md = dd; mi = i; } }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); } }
  const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(+p[i * 2].toFixed(2), +p[i * 2 + 1].toFixed(2)); return out;
}
function refreshObj(pg, o) {
  const d = DOM.get(pg.id); if (!d) return;
  const old = d.ov.querySelector(`.ob[data-oid="${o.id}"]`); const el = objEl(o, d.vp);
  if (old) old.replaceWith(el); else d.ov.appendChild(el);
  if (S.sel && S.sel.id === o.id) drawHandles(pg);
}

/* ---------------- properties bar ---------------- */
function renderTopts() {
  topts.textContent = "";
  const r = findObj(S.sel); const o = r && r.o;
  const type = o ? o.type : ({ add: "text", edit: null, select: null, white: "white", redact: "redact", hl: "hl", image: null, sign: null }[S.tool] ?? S.tool);
  const tgt = o || (type && DEF[type]);
  const hint = t => { const p = document.createElement("p"); p.className = "hint"; p.textContent = t; topts.appendChild(p); };
  if (!tgt) {
    hint({ select: "Click an item to select it. Drag to move, use the corner handles to resize, and double-click text to change it.",
      edit: "Click any outlined line of text to change it. The original is covered and replaced with your text.",
      image: S.pending ? "Click on a page to place the image, or drag to set its size." : "Choose an image to place.",
      sign: S.pending ? "Click on a page to place your signature, or drag to set its size." : "Draw your signature to place it." }[S.tool] || "");
    return;
  }
  const apply = (k, val) => {
    if (o) { o[k] = val; if (o.type === "text" && (k === "minW" || k === "fill") && val === null) { } refreshAfterProp(r.pg, o); commit(); }
    if (type && DEF[type] && k in DEF[type]) DEF[type][k] = val;
  };
  const lab = (t, el) => { const l = document.createElement("label"); l.append(t + " ", el); topts.appendChild(l); return el; };
  const color = (k, t) => { const i = document.createElement("input"); i.type = "color"; i.value = tgt[k] || "#000000"; i.oninput = () => { if (o) { o[k] = i.value; refreshAfterProp(r.pg, o); } else DEF[type][k] = i.value; }; i.onchange = () => apply(k, i.value); return lab(t, i); };
  const numIn = (k, t, min, max, step) => { const i = document.createElement("input"); i.type = "number"; i.className = "inp"; i.min = min; i.max = max; i.step = step; i.value = +(+tgt[k]).toFixed(2); i.onchange = () => { let v = parseFloat(i.value); if (!(v >= min)) v = min; if (v > max) v = max; apply(k, v); }; return lab(t, i); };
  const range = (k, t) => { const i = document.createElement("input"); i.type = "range"; i.min = 0.1; i.max = 1; i.step = 0.05; i.value = tgt[k] ?? 1; i.oninput = () => { if (o) { o[k] = +i.value; refreshAfterProp(r.pg, o); } else DEF[type][k] = +i.value; }; i.onchange = () => apply(k, +i.value); i.setAttribute("aria-label", t); return lab(t, i); };
  const fillTgl = (k, t, dflt) => {
    const c = document.createElement("input"); c.type = "checkbox"; c.checked = !!tgt[k]; c.style.cssText = "width:18px;height:18px;accent-color:var(--accent)";
    const i = document.createElement("input"); i.type = "color"; i.value = tgt[k] || dflt; i.disabled = !tgt[k];
    c.onchange = () => { i.disabled = !c.checked; apply(k, c.checked ? i.value : null); };
    i.oninput = () => { if (o) { o[k] = i.value; refreshAfterProp(r.pg, o); } }; i.onchange = () => apply(k, i.value);
    const l = document.createElement("label"); l.append(c, t, i); topts.appendChild(l);
  };
  const tgl = (k, t, aria) => { const b = document.createElement("button"); b.type = "button"; b.className = "tgl"; b.textContent = t; b.setAttribute("aria-label", aria); b.setAttribute("aria-pressed", !!tgt[k]); b.onmousedown = e => e.preventDefault(); b.onclick = () => { b.setAttribute("aria-pressed", !tgt[k]); apply(k, !tgt[k]); }; topts.appendChild(b); if (t === "I") b.style.fontStyle = "italic"; };
  if (type === "text") {
    const s = document.createElement("select"); s.className = "inp"; [["sans", "Sans (Helvetica)"], ["serif", "Serif (Times)"], ["mono", "Mono (Courier)"]].forEach(([v, n]) => { const op = document.createElement("option"); op.value = v; op.textContent = n; s.appendChild(op); }); s.value = tgt.font; s.onchange = () => apply("font", s.value); lab("Font", s);
    numIn("size", "Size", 4, 300, 0.5); tgl("bold", "B", "Bold"); tgl("italic", "I", "Italic"); color("color", "Colour"); fillTgl("fill", "Background", "#FFFFFF");
  } else if (type === "draw" || type === "line" || type === "arrow") { color("stroke", "Colour"); numIn("sw", "Width", 0.25, 40, 0.5); range("opacity", "Opacity"); }
  else if (type === "rect" || type === "ellipse") { color("stroke", "Border"); numIn("sw", "Width", 0, 40, 0.5); fillTgl("fill", "Fill", "#FFFFFF"); range("opacity", "Opacity"); }
  else if (type === "hl") { color("color", "Colour"); range("opacity", "Strength"); }
  else if (type === "white" || type === "redact") { color("color", "Colour"); }
  else if (type === "image") { range("opacity", "Opacity"); }
  if (o) {
    const sp = document.createElement("span"); sp.className = "tgrow"; sp.style.flex = "1 1 auto"; topts.appendChild(sp);
    const btn = (t, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn2 tb2"; b.textContent = t; b.onmousedown = e => e.preventDefault(); b.onclick = fn; topts.appendChild(b); };
    if (o.type === "text" && !(S.editing && S.editing.id === o.id)) btn("Edit text", () => startEdit(r.pg, o, false));
    btn("Front", () => zorder(1)); btn("Back", () => zorder(-1)); btn("Duplicate", dupSel); btn("Delete", delSel);
  } else if (type === "text") hint("Click on a page to start typing.");
  else if (type === "draw") hint("Draw on any page. Shift keeps lines straight on shapes.");
}
function refreshAfterProp(pg, o) {
  refreshObj(pg, o);
  if (o.type === "text") { const d = DOM.get(pg.id); const el = d && d.ov.querySelector(`.ob[data-oid="${o.id}"]`); if (el) { measureText(o, el); refreshObj(pg, o); if (S.editing && S.editing.id === o.id) startEdit(pg, o, false); } }
}
function delSel() { const r = findObj(S.sel); if (!r || !r.o) return; finishEdit(); r.pg.objs = r.pg.objs.filter(x => x.id !== r.o.id); S.sel = null; renderOverlay(r.pg); commit(); renderTopts(); }
function dupSel() {
  const r = findObj(S.sel); if (!r || !r.o) return; finishEdit();
  const c = JSON.parse(JSON.stringify(r.o)); c.id = newId(); delete c.lineKey; c.orig = false; const off = 10;
  if (BOXTYPES.has(c.type)) { c.x += off; c.y -= off; } else if (c.type === "draw") c.pts = c.pts.map((p, k) => p + (k % 2 ? -off : off)); else { c.x1 += off; c.x2 += off; c.y1 -= off; c.y2 -= off; }
  r.pg.objs.push(c); renderOverlay(r.pg); select({ pid: r.pg.id, id: c.id }); commit();
}
function zorder(dir) { const r = findObj(S.sel); if (!r || !r.o) return; const a = r.pg.objs; const i = a.indexOf(r.o); a.splice(i, 1); if (dir > 0) a.push(r.o); else a.unshift(r.o); renderOverlay(r.pg); commit(); }

/* ---------------- keyboard ---------------- */
document.addEventListener("keydown", e => {
  if ($("editor").hidden || document.querySelector("dialog[open]")) return;
  const tag = (e.target.tagName || "").toLowerCase(); if (tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) $("redoBtn").click(); else $("undoBtn").click(); return; }
  if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); $("redoBtn").click(); return; }
  if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); dupSel(); return; }
  if (mod) return;
  if ((e.key === "Delete" || e.key === "Backspace") && S.sel) { e.preventDefault(); delSel(); return; }
  if (e.key === "Escape") { if (S.sel) select(null); else setTool("select"); return; }
  if (e.key === "Enter" && S.sel) { const r = findObj(S.sel); if (r && r.o && r.o.type === "text") { e.preventDefault(); startEdit(r.pg, r.o, false); } return; }
  if (e.key.startsWith("Arrow") && S.sel) {
    const r = findObj(S.sel); if (!r || !r.o) return; e.preventDefault();
    const st = (e.shiftKey ? 10 : 1) / S.zoom, vp = DOM.get(r.pg.id).vp;
    const dv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
    const a = vp.toPdf(0, 0), b = vp.toPdf(dv[0] * S.zoom, dv[1] * S.zoom), dx = b[0] - a[0], dy = b[1] - a[1], o = r.o;
    if (BOXTYPES.has(o.type)) { o.x += dx; o.y += dy; } else if (o.type === "draw") o.pts = o.pts.map((p, k) => p + (k % 2 ? dy : dx)); else { o.x1 += dx; o.x2 += dx; o.y1 += dy; o.y2 += dy; }
    refreshObj(r.pg, o); clearTimeout(nudgeT); nudgeT = setTimeout(commit, 400); return;
  }
  const map = { v: "select", e: "edit", t: "add", d: "draw", h: "hl", r: "rect", o: "ellipse", l: "line", a: "arrow", w: "white", s: "sign" };
  const t = map[e.key.toLowerCase()]; if (t) { e.preventDefault(); setTool(t); }
});
let nudgeT = 0;

/* ---------------- images and signatures ---------------- */
async function loadImage(file) {
  const url = URL.createObjectURL(file);
  const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("That image couldn't be read.")); i.src = url; });
  let bytes, kind;
  if (/jpe?g$/i.test(file.type)) { bytes = await readFile(file); kind = "jpg"; }
  else if (/png$/i.test(file.type)) { bytes = await readFile(file); kind = "png"; }
  else { const c = document.createElement("canvas"); c.width = im.naturalWidth || 800; c.height = im.naturalHeight || 600; c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); bytes = await canvasBytes(c, "image/png"); kind = "png"; }
  const id = "i" + (imgid++); IMG[id] = { bytes, kind, url, w: im.naturalWidth || 800, h: im.naturalHeight || 600 }; return id;
}
async function canvasBytes(c, type, q) { const b = await new Promise(r => c.toBlob(r, type, q)); return new Uint8Array(await b.arrayBuffer()); }
$("imgIn").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) { if (S.tool === "image" && !S.pending) setToolQuiet("select"); renderTopts(); return; }
  try {
    const id = await loadImage(f);
    if (imgPagesMode) { imgPagesMode = false; return; }
    S.pending = { img: id }; setToolQuiet("image"); renderTopts(); setStatus("Click on a page to place the image.");
  } catch (err) { setStatus(err.message, "bad"); }
});
let imgPagesMode = false;

const sigDlg = $("sigDlg"), pad = $("sigPad"); let sigStrokes = [], sigImgFile = null;
function openSig() { sigStrokes = []; sigImgFile = null; sigDlg.showModal(); requestAnimationFrame(sizePad); }
function sizePad() { const r = pad.getBoundingClientRect(), dpr = DPR(); pad.width = r.width * dpr; pad.height = r.height * dpr; drawPad(); }
function drawPad() {
  const ctx = pad.getContext("2d"), dpr = DPR(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, pad.width, pad.height); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.strokeStyle = "#d0d4dc"; ctx.lineWidth = 1; ctx.beginPath(); const y = pad.height / dpr * 0.75; ctx.moveTo(20, y); ctx.lineTo(pad.width / dpr - 20, y); ctx.stroke();
  ctx.strokeStyle = $("sigColor").value; ctx.lineWidth = 2.6; ctx.lineCap = ctx.lineJoin = "round";
  sigStrokes.forEach(s => { ctx.beginPath(); s.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); if (s.length === 1) ctx.lineTo(s[0][0] + 0.1, s[0][1]); ctx.stroke(); });
}
let padDown = false;
pad.addEventListener("pointerdown", e => { padDown = true; pad.setPointerCapture(e.pointerId); const r = pad.getBoundingClientRect(); sigStrokes.push([[e.clientX - r.left, e.clientY - r.top]]); drawPad(); });
pad.addEventListener("pointermove", e => { if (!padDown) return; const r = pad.getBoundingClientRect(); sigStrokes[sigStrokes.length - 1].push([e.clientX - r.left, e.clientY - r.top]); drawPad(); });
pad.addEventListener("pointerup", () => { padDown = false; });
$("sigColor").oninput = drawPad;
$("sigClear").onclick = () => { sigStrokes = []; drawPad(); };
$("sigCancel").onclick = () => { sigDlg.close(); if (!S.pending) setToolQuiet("select"); renderTopts(); };
$("sigFile").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; try { const id = await loadImage(f); sigDlg.close(); S.pending = { img: id }; setToolQuiet("sign"); renderTopts(); setStatus("Click on a page to place your signature."); } catch (err) { setStatus(err.message, "bad"); } };
$("sigOk").onclick = async () => {
  if (!sigStrokes.length) { $("sigCancel").click(); return; }
  const dpr = DPR(), xs = [], ys = []; sigStrokes.forEach(s => s.forEach(p => { xs.push(p[0]); ys.push(p[1]); }));
  const m = 6, x0 = Math.min(...xs) - m, y0 = Math.min(...ys) - m, x1 = Math.max(...xs) + m, y1 = Math.max(...ys) + m;
  const k = 3, c = document.createElement("canvas"); c.width = Math.ceil((x1 - x0) * k); c.height = Math.ceil((y1 - y0) * k);
  const ctx = c.getContext("2d"); ctx.scale(k, k); ctx.translate(-x0, -y0); ctx.strokeStyle = $("sigColor").value; ctx.lineWidth = 2.6; ctx.lineCap = ctx.lineJoin = "round";
  sigStrokes.forEach(s => { ctx.beginPath(); s.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); if (s.length === 1) ctx.lineTo(s[0][0] + 0.1, s[0][1]); ctx.stroke(); });
  void dpr;
  const bytes = await canvasBytes(c, "image/png"); const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  const id = "i" + (imgid++); IMG[id] = { bytes, kind: "png", url, w: c.width, h: c.height };
  sigDlg.close(); S.pending = { img: id }; setToolQuiet("sign"); renderTopts(); setStatus("Click on a page to place your signature.");
};

/* ---------------- insert menu ---------------- */
let menu = null;
function closeMenu() { if (menu) { menu.remove(); menu = null; $("insBtn").setAttribute("aria-expanded", "false"); } }
$("insBtn").onclick = e => {
  e.stopPropagation(); if (menu) { closeMenu(); return; }
  menu = document.createElement("div"); menu.className = "menu"; menu.setAttribute("role", "menu");
  const r = $("insBtn").getBoundingClientRect(), pr = $("editor").getBoundingClientRect();
  menu.style.left = (r.left - pr.left) + "px"; menu.style.top = (r.bottom - pr.top + 6) + "px";
  const at = () => Math.min(S.pages.length, S.cur + 1);
  const item = (t, fn) => { const b = document.createElement("button"); b.type = "button"; b.setAttribute("role", "menuitem"); b.textContent = t; b.onclick = () => { closeMenu(); fn(); }; menu.appendChild(b); };
  const fileItem = (t, acc, multi, fn) => { const l = document.createElement("label"); l.setAttribute("role", "menuitem"); l.textContent = t; const i = document.createElement("input"); i.type = "file"; i.accept = acc; i.multiple = multi; i.onchange = () => { const f = [...i.files]; closeMenu(); fn(f); }; l.appendChild(i); menu.appendChild(l); };
  item("Blank page after current", () => insertPages(at(), [blankLike(S.pages[S.cur] || blankPage())]));
  fileItem("Pages from another PDF…", "application/pdf,.pdf", true, async files => {
    busy(true, "Adding pages…"); try { let pos = at(); const all = []; for (const f of files) all.push(...await addPdf(await readFile(f), f.name)); insertPages(pos, all); setStatus(`Added ${all.length} page${all.length === 1 ? "" : "s"}.`, "ok"); } catch (err) { setStatus(err.message, "bad"); } busy(false);
  });
  fileItem("Images as new pages…", "image/*", true, async files => {
    busy(true, "Adding images…"); const pages = [];
    try { for (const f of files) { const id = await loadImage(f); const im = IMG[id]; let w = im.w * 0.75, h = im.h * 0.75; const s = Math.min(1, 842 / Math.max(w, h)); w *= s; h *= s; const p = blankPage(w, h); p.objs.push({ id: newId(), type: "image", img: id, x: 0, y: 0, w, h, rot: 0, opacity: 1 }); pages.push(p); } insertPages(at(), pages); }
    catch (err) { setStatus(err.message, "bad"); } busy(false);
  });
  item("Image on this page…", () => setTool("image"));
  item("Signature…", () => setTool("sign"));
  $("editor").appendChild(menu); $("insBtn").setAttribute("aria-expanded", "true"); menu.querySelector("button,label").focus?.();
};
document.addEventListener("click", e => { if (menu && !menu.contains(e.target)) closeMenu(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });

/* ---------------- export ---------------- */
function safeText(font, s) {
  try { font.widthOfTextAtSize(s, 10); return s; } catch (_) { }
  let out = ""; for (const ch of s) { try { font.widthOfTextAtSize(ch, 10); out += ch; } catch (_) { out += ch.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e]/g, "?"); } } return out;
}
function parseRange(str, n) {
  str = (str || "").trim().toLowerCase(); if (!str || str === "all") return [...Array(n).keys()];
  const out = []; for (const part of str.split(/[,;\s]+/)) { if (!part) continue; const m = part.match(/^(\d+)(?:-(\d*))?$/); if (!m) throw new Error(`"${part}" isn't a page or range. Use something like 1-3, 5.`); const a = +m[1], b = m[2] === undefined ? a : m[2] === "" ? n : +m[2]; if (a < 1 || b > n || a > b) throw new Error(`Pages must be between 1 and ${n}.`); for (let i = a; i <= b; i++) out.push(i - 1); }
  return out;
}
async function buildPdf(sel, opts) {
  const { PDFDocument, StandardFonts, rgb, degrees, BlendMode, LineCapStyle } = L;
  const pages = sel.map(i => S.pages[i]);
  const usedSrc = [...new Set(pages.filter(p => p.src >= 0).map(p => p.src))];
  const same = usedSrc.length === 1 && pages.length === S.srcs[usedSrc[0]].js.numPages && pages.every((p, i) => p.src === usedSrc[0] && p.idx === i);
  let flattenedForced = false;
  const work = {};
  for (const s of usedSrc) {
    const d = await PDFDocument.load(S.srcs[s].bytes, { ignoreEncryption: true });
    const rec = S.srcs[s];
    if (rec.fields.length) {
      const form = d.getForm();
      for (const name of new Set(rec.fields.map(f => f.name))) {
        const f0 = rec.fields.find(f => f.name === name); const val = S.forms[s + ":" + name];
        try {
          if (f0.type === "text") form.getTextField(name).setText(val || undefined);
          else if (f0.type === "check") { const c = form.getCheckBox(name); val ? c.check() : c.uncheck(); }
          else if (f0.type === "radio") { const g = form.getRadioGroup(name); if (val) g.select(val); else g.clear(); }
          else if (f0.type === "select") { const fld = form.getField(name); if (val) fld.select(val); else fld.clear(); }
        } catch (err) { console.warn("field", name, err); }
      }
      if (opts.flattenForms || !same) { try { form.flatten(); if (!same && !opts.flattenForms) flattenedForced = true; } catch (err) { console.warn("flatten", err); } }
    }
    work[s] = d;
  }
  const out = same ? work[usedSrc[0]] : await PDFDocument.create();
  if (!same) for (const p of pages) {
    if (p.src < 0) { const np = out.addPage([p.view[2] - p.view[0], p.view[3] - p.view[1]]); np.setMediaBox(p.view[0], p.view[1], p.view[2] - p.view[0], p.view[3] - p.view[1]); }
    else { const [cp] = await out.copyPages(work[p.src], [p.idx]); out.addPage(cp); }
  }
  const fontCache = {}, imgCache = {};
  const getFont = async (fam, b, it) => { const name = (FONTS[fam] || FONTS.sans).std[(b ? 1 : 0) + (it ? 2 : 0)]; if (!fontCache[name]) fontCache[name] = await out.embedFont(StandardFonts[name]); return fontCache[name]; };
  const getImg = async id => { if (!imgCache[id]) { const im = IMG[id]; imgCache[id] = im.kind === "jpg" ? await out.embedJpg(im.bytes) : await out.embedPng(im.bytes); } return imgCache[id]; };
  const col = h => rgb(...hex2rgb(h));
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i], P = out.getPage(i);
    P.setRotation(degrees(totRot(p)));
    for (const o of p.objs) {
      const rot = degrees(o.rot || 0);
      if (o.type === "text") {
        if (o.fill) { const a = loc(o, -0.75, -0.75); P.drawRectangle({ x: a[0], y: a[1], width: o.w + 1.5, height: o.h + 1.5, color: col(o.fill), rotate: rot }); }
        if (!o.text) continue;
        const font = await getFont(o.font, o.bold, o.italic), F = FONTS[o.font] || FONTS.sans;
        o.text.split("\n").forEach((ln, k) => {
          if (!ln) return; const by = o.h - F.base * o.size - k * 1.2 * o.size; const pt = loc(o, 0, by);
          P.drawText(safeText(font, ln), { x: pt[0], y: pt[1], size: o.size, font, color: col(o.color), opacity: o.opacity ?? 1, rotate: rot });
        });
      } else if (o.type === "rect") {
        P.drawRectangle({ x: o.x, y: o.y, width: o.w, height: o.h, rotate: rot, color: o.fill ? col(o.fill) : undefined, borderColor: o.sw > 0 ? col(o.stroke) : undefined, borderWidth: o.sw > 0 ? o.sw : 0, opacity: o.opacity ?? 1, borderOpacity: o.opacity ?? 1 });
      } else if (o.type === "ellipse") {
        const c = loc(o, o.w / 2, o.h / 2);
        P.drawEllipse({ x: c[0], y: c[1], xScale: o.w / 2, yScale: o.h / 2, rotate: rot, color: o.fill ? col(o.fill) : undefined, borderColor: o.sw > 0 ? col(o.stroke) : undefined, borderWidth: o.sw > 0 ? o.sw : 0, opacity: o.opacity ?? 1, borderOpacity: o.opacity ?? 1 });
      } else if (o.type === "hl") {
        P.drawRectangle({ x: o.x, y: o.y, width: o.w, height: o.h, rotate: rot, color: col(o.color), opacity: o.opacity, blendMode: BlendMode.Multiply });
      } else if (o.type === "white" || o.type === "redact") {
        const a = loc(o, -0.25, -0.25); P.drawRectangle({ x: a[0], y: a[1], width: o.w + 0.5, height: o.h + 0.5, rotate: rot, color: col(o.color) });
      } else if (o.type === "image") {
        P.drawImage(await getImg(o.img), { x: o.x, y: o.y, width: o.w, height: o.h, rotate: rot, opacity: o.opacity ?? 1 });
      } else if (o.type === "line" || o.type === "arrow") {
        const st = { thickness: o.sw, color: col(o.stroke), opacity: o.opacity ?? 1, lineCap: LineCapStyle.Round };
        if (o.type === "arrow") {
          const h = arrowHead(o); const path = `M ${h[0][0]} ${-h[0][1]} L ${o.x2} ${-o.y2} L ${h[1][0]} ${-h[1][1]} M ${o.x1} ${-o.y1} L ${o.x2} ${-o.y2}`;
          P.drawSvgPath(path, { x: 0, y: 0, borderColor: col(o.stroke), borderWidth: o.sw, borderOpacity: o.opacity ?? 1, borderLineCap: LineCapStyle.Round });
        } else P.drawLine({ start: { x: o.x1, y: o.y1 }, end: { x: o.x2, y: o.y2 }, ...st });
      } else if (o.type === "draw") {
        let path = ""; for (let k = 0; k < o.pts.length; k += 2) path += (k ? " L " : "M ") + o.pts[k] + " " + (-o.pts[k + 1]);
        P.drawSvgPath(path, { x: 0, y: 0, borderColor: col(o.stroke), borderWidth: o.sw, borderOpacity: o.opacity ?? 1, borderLineCap: LineCapStyle.Round });
      }
    }
  }
  if (opts.title) out.setTitle(opts.title);
  out.setProducer("AVTOOLS PDF editor"); out.setModificationDate(new Date());
  let bytes = await out.save({ useObjectStreams: true });
  if (opts.raster) bytes = await rasterize(bytes, opts.dpi);
  return { bytes, flattenedForced };
}
async function rasterize(bytes, dpi) {
  const { PDFDocument } = L; const task = pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }); const js = await task.promise;
  const out = await PDFDocument.create();
  for (let i = 1; i <= js.numPages; i++) {
    busy(true, `Flattening page ${i} of ${js.numPages}…`);
    const p = await js.getPage(i); const base = p.getViewport({ scale: 1 });
    let sc = dpi / 72; const area = base.width * base.height * sc * sc; if (area > 40e6) sc *= Math.sqrt(40e6 / area);
    const vp = p.getViewport({ scale: sc }); const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await p.render({ canvas: c, canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE }).promise;
    const jpg = await out.embedJpg(await canvasBytes(c, "image/jpeg", 0.9));
    const np = out.addPage([base.width, base.height]); np.drawImage(jpg, { x: 0, y: 0, width: base.width, height: base.height });
    c.width = c.height = 0;
  }
  try { await task.destroy(); } catch (_) { } out.setProducer("AVTOOLS PDF editor");
  return out.save();
}
const expDlg = $("expDlg");
$("exportBtn").onclick = () => {
  finishEdit();
  $("expName").value = S.name + "-edited"; $("expPages").value = ""; $("expErr").textContent = "";
  $("flatFormRow").hidden = !S.srcs.some(s => s.fields.length);
  expDlg.showModal(); $("expName").focus(); $("expName").select();
};
$("expRaster").onchange = () => { $("dpiRow").hidden = !$("expRaster").checked; };
$("expCancel").onclick = () => expDlg.close();
$("expForm").addEventListener("submit", async e => {
  e.preventDefault(); let sel;
  try { sel = parseRange($("expPages").value, S.pages.length); } catch (err) { $("expErr").textContent = err.message; $("expErr").className = "status bad"; return; }
  expDlg.close(); busy(true, "Building your PDF…");
  try {
    const { bytes, flattenedForced } = await buildPdf(sel, { flattenForms: $("expFlatForm").checked, raster: $("expRaster").checked, dpi: +$("expDpi").value, title: $("expTitle").value.trim() });
    let name = ($("expName").value.trim() || "document").replace(/[\\/:*?"<>|]+/g, "-"); if (!/\.pdf$/i.test(name)) name += ".pdf";
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    setStatus(`Saved ${name} (${(bytes.length / 1048576).toFixed(bytes.length < 1048576 ? 2 : 1)} MB).` + (flattenedForced ? " Form answers were fixed into the pages because pages were rearranged." : ""), "ok");
  } catch (err) { console.error(err); setStatus("Export failed: " + (err.message || err), "bad"); }
  busy(false);
});

/* ---------------- start ---------------- */
const drop = $("drop");
["dragenter", "dragover"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach(t => drop.addEventListener(t, () => drop.classList.remove("over")));
drop.addEventListener("drop", e => { e.preventDefault(); openFiles(e.dataTransfer.files, false); });
$("openIn").onchange = e => { openFiles(e.target.files, false); e.target.value = ""; };
$("openIn2").onchange = e => { const f = e.target.files; if (!f.length) return; openFiles(f, false); e.target.value = ""; };
$("blankBtn").onclick = () => { resetDoc(); S.name = "document"; S.pages = [blankPage()]; showEditor(); history.length = 0; hIdx = -1; commit(true); fitWidth(); setTool("add"); };
// drop files onto the editor to append
viewer.addEventListener("dragover", e => { if ([...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
viewer.addEventListener("drop", e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); openFiles(e.dataTransfer.files, true); });
window.addEventListener("beforeunload", e => { if (hIdx > 0) { e.preventDefault(); e.returnValue = ""; } });
let rzT = 0; window.addEventListener("resize", () => { clearTimeout(rzT); rzT = setTimeout(() => { if (!$("editor").hidden) DOM.forEach(d => d.key = null); }, 300); });
window.__pdfEditor = { S, buildPdf, makeVp, LINES, fitWidth };
