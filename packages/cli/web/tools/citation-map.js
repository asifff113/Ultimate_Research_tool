// Citation map screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, ...) and registers itself in `views` and `TOOL_LOADERS`. Names start with cm. The graph is plain SVG:
// the server computed every position, this script only draws them, zooms and pans.

const CM = {
  view: "list", id: "", data: null, tab: "graph", layout: "network", size: "citations", color: "cluster",
  kinds: { cites: true, cocitation: true, coupling: true },
  f: { from: "", to: "", minCites: "", role: "all", text: "" },
  sel: "", vb: null, sort: { key: "citations", dir: -1 }, draft: null, works: [], drag: null,
};
const CM_COLORS = ["#0072B2", "#D55E00", "#009E73", "#E69F00", "#56B4E9", "#CC79A7", "#000000", "#F0E442"];
const CM_VIRIDIS = ["#440154", "#482878", "#3E4A89", "#31688E", "#26828E", "#1F9E89", "#35B779", "#6DCD59", "#B4DE2C", "#FDE725"];
const CM_EDGE = { cites: { stroke: "#8a8a8a", dash: "", opacity: 0.55, label: "cites" }, cocitation: { stroke: "#D55E00", dash: "6 3", opacity: 0.45, label: "cited together" }, coupling: { stroke: "#0072B2", dash: "2 3", opacity: 0.45, label: "share references" } };

TOOL_LOADERS["tool:citation-map"] = async () => {
  T.citationMap = await api("/api/citation-map/state");
  if (CM.view === "map" && CM.id) {
    try { CM.data = await api(`/api/citation-map/get?id=${encodeURIComponent(CM.id)}`); } catch (e) { CM.view = "list"; CM.id = ""; }
  }
};

const cmShort = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const cmAuthors = (w) => (w.authors.length ? `${w.authors[0]}${w.authors.length > 1 ? " et al." : ""}` : "unknown authors");
const cmNum = (n) => (n < 0 ? "?" : n.toLocaleString("en-US"));

// ---------- colours, sizes, filters (the same rules as the SVG export of the server) ----------

function cmValue(n) { return CM.size === "citations" ? Math.max(0, n.citations) : n.cocitation; }
function cmRadius(n, max) { return 5 + 11 * Math.sqrt(Math.max(0, cmValue(n)) / Math.max(1, max)); }
function cmRamp(t) {
  const x = Math.min(1, Math.max(0, t)) * (CM_VIRIDIS.length - 1);
  const i = Math.min(CM_VIRIDIS.length - 2, Math.floor(x));
  const a = CM_VIRIDIS[i], b = CM_VIRIDIS[i + 1], f = x - i;
  const c = (h, k) => parseInt(h.slice(1 + 2 * k, 3 + 2 * k), 16);
  return `rgb(${[0, 1, 2].map((k) => Math.round(c(a, k) + (c(b, k) - c(a, k)) * f)).join(",")})`;
}
function cmYears(map) {
  const ys = map.nodes.filter((n) => n.year !== null).map((n) => n.year);
  return ys.length ? [Math.min(...ys), Math.max(...ys)] : [0, 0];
}
function cmColor(n, years) {
  if (CM.color === "cluster") return CM_COLORS[n.cluster % CM_COLORS.length];
  if (n.year === null) return "#999999";
  return cmRamp(years[1] === years[0] ? 0.5 : (n.year - years[0]) / (years[1] - years[0]));
}
function cmPass(n) {
  const f = CM.f;
  if (n.seed) return true;
  if (f.from !== "" && (n.year === null || n.year < Number(f.from))) return false;
  if (f.to !== "" && (n.year === null || n.year > Number(f.to))) return false;
  if (f.minCites !== "" && n.citations < Number(f.minCites)) return false;
  if (f.role === "notlib" && n.inLibrary) return false;
  if (f.role !== "all" && f.role !== "notlib" && !n.roles.includes(f.role)) return false;
  if (f.text.trim() && !`${n.title} ${n.authors.join(" ")} ${n.venue}`.toLowerCase().includes(f.text.trim().toLowerCase())) return false;
  return true;
}
const cmPos = (n) => (CM.layout === "year" ? { x: n.yx, y: n.yy } : { x: n.x, y: n.y });

function cmFit(nodes) {
  if (!nodes.length) return { x: 0, y: 0, w: 400, h: 300 };
  const xs = nodes.map((n) => cmPos(n).x), ys = nodes.map((n) => cmPos(n).y);
  const x0 = Math.min(...xs) - 50, y0 = Math.min(...ys) - 50;
  return { x: x0, y: y0, w: Math.max(...xs) - x0 + 50, h: Math.max(...ys) - y0 + 50 };
}

// ---------- the graph ----------

function cmGraph(map) {
  const nodes = map.nodes.filter(cmPass);
  const shown = new Set(nodes.map((n) => n.id));
  if (!CM.vb) CM.vb = cmFit(nodes);
  const max = Math.max(1, ...map.nodes.map(cmValue));
  const years = cmYears(map);
  const at = new Map(nodes.map((n) => [n.id, cmPos(n)]));
  const edges = map.edges.filter((e) => CM.kinds[e.kind] && shown.has(e.source) && shown.has(e.target)).map((e) => {
    const a = at.get(e.source), b = at.get(e.target), st = CM_EDGE[e.kind];
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${st.stroke}" stroke-opacity="${st.opacity}" stroke-width="${e.kind === "cites" ? 1 : Math.min(4, 1 + Math.log2(e.weight) * 0.6)}" ${st.dash ? `stroke-dasharray="${st.dash}"` : ""}><title>${esc(`${st.label}: ${e.weight}`)}</title></line>`;
  }).join("");
  const biggest = new Set(nodes.filter((n) => !n.seed).sort((a, b) => cmValue(b) - cmValue(a)).slice(0, 12).map((n) => n.id));
  const dots = nodes.map((n) => {
    const p = at.get(n.id), r = cmRadius(n, max), on = CM.sel === n.id;
    const tip = `${n.title} (${cmAuthors(n)}, ${n.year ?? "n.d."}), ${n.citations < 0 ? "citations unknown" : `${n.citations} citations`}${n.seed ? ", seed" : ""}${n.inLibrary ? ", in your library" : ""}`;
    const label = n.seed || biggest.has(n.id) || on ? `<text x="${p.x}" y="${p.y + r + 11}" text-anchor="middle" font-size="10" fill="currentColor" stroke="var(--panel)" stroke-width="3" paint-order="stroke" pointer-events="none">${esc(n.label)}</text>` : "";
    return `<g style="cursor:pointer" onclick="cmSelect('${esc(n.id)}')"><circle cx="${p.x}" cy="${p.y}" r="${r}" fill="${cmColor(n, years)}" fill-opacity="0.85" stroke="${on ? "#d33" : n.seed ? "#000" : "#fff"}" stroke-width="${on ? 4 : n.seed ? 3 : 1}" ${n.inLibrary && !n.seed ? 'stroke-dasharray="3 2"' : ""}><title>${esc(tip)}</title></circle>${label}</g>`;
  }).join("");
  const v = CM.vb;
  return `<svg id="cm-svg" viewBox="${v.x} ${v.y} ${v.w} ${v.h}" style="width:100%;height:560px;border:1px solid var(--line);border-radius:10px;background:var(--panel);touch-action:none;cursor:grab" onwheel="cmWheel(event)" onpointerdown="cmDown(event)" onpointermove="cmMove(event)" onpointerup="cmUp(event)" onpointerleave="cmUp(event)" role="img" aria-label="Citation map">${edges}${dots}</svg>`;
}
function cmWheel(ev) {
  ev.preventDefault();
  const svg = $("#cm-svg"), v = CM.vb, box = svg.getBoundingClientRect();
  const k = ev.deltaY > 0 ? 1.15 : 1 / 1.15;
  const px = v.x + ((ev.clientX - box.left) / box.width) * v.w, py = v.y + ((ev.clientY - box.top) / box.height) * v.h;
  CM.vb = { x: px - (px - v.x) * k, y: py - (py - v.y) * k, w: v.w * k, h: v.h * k };
  svg.setAttribute("viewBox", `${CM.vb.x} ${CM.vb.y} ${CM.vb.w} ${CM.vb.h}`);
}
function cmDown(ev) { CM.drag = { x: ev.clientX, y: ev.clientY, moved: 0 }; }
function cmMove(ev) {
  const d = CM.drag;
  if (!d) return;
  const svg = $("#cm-svg"), box = svg.getBoundingClientRect(), v = CM.vb;
  const dx = ev.clientX - d.x, dy = ev.clientY - d.y;
  d.moved += Math.abs(dx) + Math.abs(dy);
  d.x = ev.clientX; d.y = ev.clientY;
  CM.vb = { ...v, x: v.x - (dx / box.width) * v.w, y: v.y - (dy / box.height) * v.h };
  svg.setAttribute("viewBox", `${CM.vb.x} ${CM.vb.y} ${CM.vb.w} ${CM.vb.h}`);
}
function cmUp() { setTimeout(() => { CM.drag = null; }, 0); }
function cmSelect(id) {
  if (CM.drag && CM.drag.moved > 4) return; // that was a drag, not a click
  CM.sel = CM.sel === id ? "" : id;
  render();
}
function cmZoom(k) { const v = CM.vb; CM.vb = { x: v.x + (v.w * (1 - k)) / 2, y: v.y + (v.h * (1 - k)) / 2, w: v.w * k, h: v.h * k }; render(); }
function cmReset() { CM.vb = null; render(); }

function cmDetail(map) {
  const n = map.nodes.find((x) => x.id === CM.sel) ?? map.notInLibrary.find((t) => t.work.id === CM.sel)?.work;
  if (!n) return `<div class="card"><p class="muted">Click a work to see its details. Drag to move the picture, scroll to zoom.</p></div>`;
  const full = map.nodes.find((x) => x.id === n.id);
  const lib = full ? full.inLibrary : false;
  return `<div class="card"><div class="row"><h2 style="margin:0">${esc(n.title)}</h2><div class="spacer"></div>${lib ? `<span class="badge local">in your library</span>` : `<button class="primary" data-busy onclick="cmAdd('${esc(n.id)}')">Add to library</button>`}</div>
    <p>${esc(n.authors.join(", "))}${n.authors.length >= 6 ? " …" : ""} · ${n.year ?? "n.d."} · ${esc(n.venue || "venue unknown")}</p>
    <p class="muted">${cmNum(n.citations)} citations${n.retracted ? ` · <strong style="color:var(--warn)">retracted</strong>` : ""}${full ? ` · ${full.roles.map(esc).join(", ")}` : ""}${full && !full.seed ? ` · cited with the seeds in ${full.cocitation} paper(s), shares ${full.coupling} reference(s) with them` : ""}</p>
    ${n.doi ? `<a href="https://doi.org/${esc(n.doi)}" target="_blank" rel="noopener">doi:${esc(n.doi)}</a> · ` : ""}<a href="https://openalex.org/${esc(n.id)}" target="_blank" rel="noopener">OpenAlex</a></div>`;
}
async function cmAdd(work) {
  try {
    const r = await api("/api/citation-map/add", { id: CM.id, work });
    alert(r.status === "added" ? "Added to your library." : r.status === "unchanged" ? "It was already in your library." : `Library: ${r.status}.`);
  } catch (e) { return alert(e.message); }
  await load();
}

// ---------- the other tabs ----------

function cmList(map) {
  const { key, dir } = CM.sort;
  const val = (n) => (key === "title" || key === "label" ? n[key].toLowerCase() : key === "inLibrary" ? Number(n.inLibrary) : n[key] ?? -1);
  const rows = map.nodes.filter(cmPass).sort((a, b) => (val(a) > val(b) ? dir : val(a) < val(b) ? -dir : a.id < b.id ? -1 : 1));
  const th = (k, l) => `<th style="cursor:pointer" onclick="cmSort('${k}')">${l}${CM.sort.key === k ? (dir > 0 ? " ▲" : " ▼") : ""}</th>`;
  return `<div class="card" style="padding:0"><div style="overflow-x:auto"><table><thead><tr>${th("title", "Work")}${th("year", "Year")}${th("citations", "Citations")}${th("cocitation", "Cited together")}${th("coupling", "Shared refs")}${th("cluster", "Cluster")}${th("inLibrary", "Library")}</tr></thead><tbody>
    ${rows.map((n) => `<tr style="cursor:pointer" onclick="cmSelect('${esc(n.id)}')"><td>${n.seed ? "<strong>★ </strong>" : ""}${esc(cmShort(n.title, 90))}<div class="muted" style="font-size:12px">${esc(cmAuthors(n))}</div></td><td class="n">${n.year ?? ""}</td><td class="n">${cmNum(n.citations)}</td><td class="n">${n.cocitation}</td><td class="n">${n.coupling}</td><td class="n">${n.cluster + 1}</td><td>${n.inLibrary ? "yes" : ""}</td></tr>`).join("")}</tbody></table></div></div>`;
}
function cmSort(key) { CM.sort = { key, dir: CM.sort.key === key ? -CM.sort.dir : key === "title" ? 1 : -1 }; render(); }

function cmTimeline(map) {
  const rows = map.timeline.filter((t) => t.year !== null);
  if (!rows.length) return `<div class="card"><p class="muted">No years known.</p></div>`;
  const max = Math.max(...map.timeline.map((t) => t.works));
  const w = Math.max(320, rows.length * 22 + 60), h = 220, base = h - 28, bw = Math.min(18, (w - 50) / rows.length - 4);
  const bars = rows.map((t, i) => {
    const x = 40 + i * ((w - 50) / rows.length), bh = (t.works / max) * (base - 14), sh = t.seeds ? Math.max(4, (t.seeds / t.works) * bh) : 0;
    return `<g><rect x="${x}" y="${base - bh}" width="${bw}" height="${bh}" fill="#56B4E9"><title>${t.year}: ${t.works} works (${t.references} cited by a seed, ${t.citing} citing a seed)</title></rect>${sh ? `<rect x="${x}" y="${base - bh}" width="${bw}" height="${sh}" fill="#000"><title>${t.seeds} seed(s) in ${t.year}</title></rect>` : ""}${i % Math.ceil(rows.length / 14) === 0 ? `<text x="${x + bw / 2}" y="${base + 14}" font-size="10" text-anchor="middle" fill="currentColor">${t.year}</text>` : ""}</g>`;
  }).join("");
  const unknown = map.timeline.find((t) => t.year === null);
  return `<div class="card"><h2>Works found, by year</h2><div style="overflow-x:auto"><svg viewBox="0 0 ${w} ${h}" style="width:${w}px;max-width:100%" role="img" aria-label="Works by year"><line x1="36" y1="${base}" x2="${w}" y2="${base}" stroke="var(--line)"/><text x="4" y="14" font-size="10" fill="currentColor">${max}</text>${bars}</svg></div>
    <p class="muted">Black: the seeds. Every work with details counts (seeds, what they cite, what cites them, and works cited together with them)${unknown ? `; ${unknown.works} without a year are not shown` : ""}.</p></div>`;
}

function cmTogether(map) {
  const list = map.notInLibrary;
  return `<div class="card"><h2>Often cited together with your seeds, not in your library</h2>
    <p class="muted">The count is the number of papers read for this map that cite the work and at least one seed. Only papers whose reference lists were read count, so these are lower bounds.</p>
    ${list.length ? `<table><thead><tr><th>Papers</th><th>Work</th><th>Cited together with</th><th></th></tr></thead><tbody>${list.map((t) => `<tr><td class="n">${t.count}</td><td><a href="#" onclick="cmSelect('${esc(t.work.id)}');return false">${esc(cmShort(t.work.title, 100))}</a><div class="muted" style="font-size:12px">${esc(cmAuthors(t.work))}, ${t.work.year ?? "n.d."} · ${cmNum(t.work.citations)} citations${t.inMap ? " · on the map" : ""}</div></td>
      <td class="muted" style="font-size:13px">${t.seeds.map((s) => `${esc(cmShort(s.title, 50))} (${s.count})`).join("<br>")}</td><td><button class="small" data-busy onclick="cmAdd('${esc(t.work.id)}')">Add to library</button></td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nothing: every work cited together with the seeds in at least 2 papers is already in your library, or too few papers were read.</p>`}</div>`;
}

// ---------- the map ----------

function cmControls(map) {
  const f = CM.f;
  const sel = (id, v, opts) => `<select id="${id}" style="width:auto" onchange="cmSet('${id.slice(3)}',this.value)">${opts.map(([k, l]) => `<option value="${k}" ${k === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  const years = cmYears(map);
  return `<div class="card"><div class="row">
      <label class="muted" style="display:inline;margin:0">Layout</label>${sel("cm-layout", CM.layout, [["network", "Network"], ["year", "By year"]])}
      <label class="muted" style="display:inline;margin:0">Size by</label>${sel("cm-size", CM.size, [["citations", "Citations"], ["cocitation", "Cited together with seeds"]])}
      <label class="muted" style="display:inline;margin:0">Colour by</label>${sel("cm-color", CM.color, [["cluster", "Cluster"], ["year", `Year (${years[0]}–${years[1]})`]])}
      <button class="small" onclick="cmZoom(0.7)">Zoom in</button><button class="small" onclick="cmZoom(1.4)">Zoom out</button><button class="small" onclick="cmReset()">Fit</button></div>
    <div class="row" style="margin-top:10px">
      ${Object.entries(CM_EDGE).map(([k, st]) => `<label style="display:flex;gap:5px;align-items:center;cursor:pointer"><input type="checkbox" style="width:auto" ${CM.kinds[k] ? "checked" : ""} onchange="cmKind('${k}',this.checked)"><svg width="26" height="8"><line x1="0" y1="4" x2="26" y2="4" stroke="${st.stroke}" stroke-width="2" ${st.dash ? `stroke-dasharray="${st.dash}"` : ""}/></svg>${st.label}</label>`).join("")}</div>
    <div class="row" style="margin-top:10px">
      <input id="cm-text" style="width:190px" placeholder="Words in title or author" value="${esc(f.text)}" onchange="cmSet('text',this.value)">
      <input id="cm-from" type="number" style="width:110px" placeholder="From year" value="${esc(f.from)}" onchange="cmSet('from',this.value)">
      <input id="cm-to" type="number" style="width:100px" placeholder="To year" value="${esc(f.to)}" onchange="cmSet('to',this.value)">
      <input id="cm-minCites" type="number" style="width:130px" placeholder="Min citations" value="${esc(f.minCites)}" onchange="cmSet('minCites',this.value)">
      ${sel("cm-role", f.role, [["all", "All works"], ["reference", "Cited by a seed"], ["citing", "Citing a seed"], ["together", "Cited together"], ["notlib", "Not in my library"]])}
      <span class="muted">Seeds always stay. Size: ${CM.size === "citations" ? "citations" : "papers citing it with a seed"}. Dashed outline: in your library.</span></div></div>`;
}
function cmSet(key, value) {
  if (key in CM.f) CM.f[key] = value; else CM[key] = value;
  if (key === "layout" || key in CM.f) CM.vb = null;
  render();
}
function cmKind(k, on) { CM.kinds[k] = on; render(); }

function cmMapView() {
  const d = CM.data;
  if (!d) return `<div class="card empty">Loading…</div>`;
  const def = d.definition, map = d.map;
  const id = encodeURIComponent(def.id);
  const head = `<div class="card"><div class="row"><button onclick="cmBack()">← All maps</button><h2 style="margin:0">${esc(def.title)}</h2><div class="spacer"></div>
      ${map ? `<a class="dl" href="/api/citation-map/export.nodes.csv?id=${id}">Nodes CSV</a><a class="dl" href="/api/citation-map/export.edges.csv?id=${id}">Edges CSV</a><a class="dl" href="/api/citation-map/export.together.csv?id=${id}">Together CSV</a><a class="dl" href="/api/citation-map/export.svg?id=${id}&layout=${CM.layout}&size=${CM.size}&color=${CM.color}&hide=${Object.keys(CM.kinds).filter((k) => !CM.kinds[k]).join(",")}">Save as SVG</a>` : ""}
      <button data-busy onclick="cmBuild(${map ? "true" : "false"})" title="Reads the seeds again from OpenAlex">${map ? "Refresh from OpenAlex" : "Read from OpenAlex"}</button></div>
    ${map ? `<p class="muted" style="margin-bottom:0">${esc(map.coverage.line)}</p>` : `<p class="muted">${esc(d.reason ?? "This map has not been read yet.")} Reading sends only the DOIs and OpenAlex ids of the ${plural(def.seeds.length, "seed")} to openalex.org, at most ${def.cap} references and ${def.cap} citing papers each.</p>`}</div>`;
  if (!map) return head;
  const tabs = [["graph", "Graph"], ["list", "List"], ["timeline", "Timeline"], ["together", `Not in your library (${map.notInLibrary.length})`]];
  const body = CM.tab === "graph" ? `${cmControls(map)}<div class="card" style="padding:10px">${cmGraph(map)}</div>${cmDetail(map)}` : CM.tab === "list" ? `${cmControls(map)}${cmList(map)}${cmDetail(map)}` : CM.tab === "timeline" ? cmTimeline(map) : `${cmTogether(map)}${cmDetail(map)}`;
  return `${head}<div class="seg">${tabs.map(([k, l]) => `<button class="${CM.tab === k ? "on" : ""}" onclick="cmTab('${k}')">${l}</button>`).join("")}</div>${body}`;
}
function cmTab(k) { CM.tab = k; render(); }
async function cmBuild(refresh) {
  if (refresh && !confirm("Read the seeds from OpenAlex again? This replaces what was saved on this computer.")) return;
  await startTool("/api/citation-map/build", { id: CM.id, refresh }, "Reading from OpenAlex…");
}
async function cmOpen(id) { CM.id = id; CM.view = "map"; CM.sel = ""; CM.vb = null; CM.data = null; render(); try { CM.data = await api(`/api/citation-map/get?id=${encodeURIComponent(id)}`); } catch (e) { alert(e.message); CM.view = "list"; } render(); }
async function cmList_() { CM.view = "list"; CM.id = ""; await load(); }
function cmBack() { if (CM.view === "new") { CM.view = CM.id ? "map" : "list"; render(); } else cmList_(); }
async function cmDelete(id) {
  if (!confirm("Delete this map? Nothing in your library changes.")) return;
  await api("/api/citation-map/delete", { id });
  await load();
}

// ---------- the list and the new-map form ----------

function cmListView() {
  const list = T.citationMap.maps;
  return `<div class="card"><div class="row"><h2 style="margin:0">Citation map</h2><div class="spacer"></div><button class="primary" onclick="cmNew()">New map</button></div>
    <p class="muted">Start from a few papers. The map shows what they cite and what cites them, with a timeline, and lists the papers often cited together with yours that are not in your library yet. Built from OpenAlex (CC0): every line says where it comes from and what was left out.</p>
    ${list.length ? `<table><thead><tr><th>Map</th><th>Seeds</th><th>Cap</th><th>Updated</th><th></th></tr></thead><tbody>${list.map((m) => `<tr><td><a href="#" onclick="cmOpen('${esc(m.id)}');return false">${esc(m.title)}</a></td><td class="n">${m.seeds.length}</td><td class="n">${m.cap}</td><td class="muted">${esc(m.updated.slice(0, 10))}</td><td><button class="small" onclick="cmDelete('${esc(m.id)}')">Delete</button></td></tr>`).join("")}</tbody></table>` : `<p class="muted">No maps yet.</p>`}</div>`;
}
function cmNew() { CM.draft = { title: "", seeds: "", search: "", cap: 50, picked: new Set(), text: "" }; CM.view = "new"; cmFindWorks().then(render); render(); }
async function cmFindWorks() { CM.works = (await api(`/api/citation-map/works?text=${encodeURIComponent(CM.draft?.text ?? "")}`)).works; }
function cmReadDraft() {
  const d = CM.draft;
  for (const k of ["title", "seeds", "search", "cap", "text"]) d[k] = $(`#cm-d-${k}`)?.value ?? d[k];
}
async function cmFind() { cmReadDraft(); try { await cmFindWorks(); } catch (e) { alert(e.message); } render(); }
function cmPick(id, on) { on ? CM.draft.picked.add(id) : CM.draft.picked.delete(id); }
function cmNewView() {
  const d = CM.draft;
  return `<div class="card"><div class="row"><button onclick="cmBack()">← Back</button><h2 style="margin:0">New citation map</h2></div>
    <label class="muted">Title</label><input id="cm-d-title" value="${esc(d.title)}" placeholder="e.g. Spaced practice">
    <h2 style="margin-top:18px">Seeds (1 to 20 papers)</h2>
    <label class="muted">DOIs, OpenAlex ids, arXiv ids or PMIDs, separated by spaces, commas or lines</label>
    <textarea id="cm-d-seeds" class="paste" style="min-height:90px" placeholder="10.1037/0033-2909.132.3.354&#10;W2741809807">${esc(d.seeds)}</textarea>
    <label class="muted" style="display:block;margin-top:10px">Or search OpenAlex and use the top 5 results as seeds</label><input id="cm-d-search" value="${esc(d.search)}" placeholder="Words">
    <label class="muted" style="display:block;margin-top:10px">Or pick works from your library (${T.citationMap.works} in the library; a work needs a DOI, PMID or arXiv id)</label>
    <div class="row"><input id="cm-d-text" style="flex:1;min-width:180px" placeholder="Words in title, authors, abstract" value="${esc(d.text)}"><button onclick="cmFind()">Show</button></div>
    <div style="max-height:220px;overflow:auto;margin-top:6px">${CM.works.map((w) => `<label class="row" style="gap:8px;cursor:pointer;padding:3px 0;${w.usable ? "" : "opacity:.5"}"><input type="checkbox" style="width:auto" ${d.picked.has(w.id) ? "checked" : ""} ${w.usable ? "" : "disabled"} onchange="cmPick(${w.id},this.checked)"><span>${esc(w.title)} <span class="muted">${esc(w.authors)} ${esc(w.year)}</span>${w.usable ? "" : ' <span class="badge">no DOI</span>'}</span></label>`).join("") || `<p class="muted">No works match.</p>`}</div>
    <h2 style="margin-top:18px">Cap</h2>
    <div class="row"><input id="cm-d-cap" type="number" min="1" max="200" style="width:100px" value="${esc(d.cap)}"><span class="muted">references and citing papers read per seed (the most cited citing papers first). More is slower and fills the picture.</span></div>
    <p class="hint">Reading sends only DOIs, ids and your search words to openalex.org. Nothing else leaves this computer.</p>
    <div class="row" style="margin-top:12px"><button class="primary" data-busy onclick="cmCreate()">Make the map</button></div></div>`;
}
async function cmCreate() {
  cmReadDraft();
  const d = CM.draft;
  try {
    const r = await api("/api/citation-map/create", { title: d.title, seeds: d.seeds, search: d.search, workIds: [...d.picked], cap: Number(d.cap) || 50 });
    if (r.notes.length) alert(r.notes.join("\n"));
    CM.id = r.id; CM.view = "map"; CM.data = null; CM.sel = ""; CM.vb = null;
    await startTool("/api/citation-map/build", { id: r.id }, "Reading from OpenAlex…");
  } catch (e) { return alert(e.message); }
  render();
}

views["tool:citation-map"] = () => (CM.view === "new" ? cmNewView() : CM.view === "map" ? cmMapView() : cmListView());
