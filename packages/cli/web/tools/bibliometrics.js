// Bibliometrics screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, ...) and registers itself in `views` and `TOOL_LOADERS`. Names start with bm. The map is plain SVG: the
// server computed every position, this script only draws them, zooms and pans.

const BM = {
  kind: "library", map: "coauthors", tab: "map",
  f: { collection: "", tag: "", search: "", cap: "", counting: "full", minPapers: "", minLink: "", maxNodes: "", maxAuthors: "", keywordSource: "auto", synonyms: "" },
  data: null, error: "", sel: "", vb: null, drag: null, q: { words: "", title: "" },
};
const BM_COLORS = ["#0072B2", "#D55E00", "#009E73", "#E69F00", "#56B4E9", "#CC79A7", "#000000", "#F0E442"];

TOOL_LOADERS["tool:bibliometrics"] = async () => {
  T.bibliometrics = await api("/api/bibliometrics/state");
  if (BM.kind === "search" && !T.bibliometrics.searches.some((s) => s.id === BM.f.search)) BM.f.search = T.bibliometrics.searches[0]?.id ?? "";
  if (BM.data) await bmShow(true);
};

const bmNum = (n) => (Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toString());
const bmShort = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function bmSettings() {
  const f = BM.f;
  const input = BM.kind === "search" ? { kind: "search", id: f.search } : { kind: "library", ...(f.collection ? { collection: f.collection } : {}), ...(f.tag ? { tag: f.tag } : {}) };
  const s = { input, map: BM.map, counting: f.counting, keywordSource: f.keywordSource, synonyms: f.synonyms };
  for (const k of ["cap", "minPapers", "minLink", "maxNodes", "maxAuthors"]) if (f[k] !== "" && Number.isFinite(Number(f[k]))) s[k] = Number(f[k]);
  return s;
}
function bmQuery(extra) {
  const f = BM.f, q = new URLSearchParams({ kind: BM.kind, map: BM.map, counting: f.counting, keywordSource: f.keywordSource });
  if (BM.kind === "search") q.set("search", f.search);
  for (const k of ["collection", "tag", "cap", "minPapers", "minLink", "maxNodes", "maxAuthors", "synonyms"]) if (f[k] !== "" && (k !== "collection" && k !== "tag" || BM.kind === "library")) q.set(k, f[k]);
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  return q.toString();
}
const bmLink = (what, label) => `<a class="dl" href="/api/bibliometrics/export?${esc(bmQuery({ what }))}">${label}</a>`;

async function bmShow(quiet) {
  if (BM.kind === "search" && !BM.f.search) { BM.data = null; BM.error = "Search OpenAlex first, or choose a saved search."; return quiet ? undefined : render(); }
  try {
    BM.data = await api("/api/bibliometrics/analyse", { settings: bmSettings() });
    BM.error = "";
  } catch (e) { BM.data = null; BM.error = e.message; }
  BM.sel = ""; BM.vb = null;
  if (!quiet) render();
}
async function bmRead(refresh) {
  if (refresh && !confirm("Read the papers from OpenAlex again? This replaces what was saved on this computer for them.")) return;
  await startTool("/api/bibliometrics/read", { settings: bmSettings(), refresh }, "Reading from OpenAlex…");
}
async function bmSearch() {
  if (!BM.q.words.trim()) return alert("Type the words to search for.");
  BM.kind = "search"; BM.f.search = ""; BM.data = null; // the new search is chosen when it is saved
  await startTool("/api/bibliometrics/search", { query: BM.q.words, title: BM.q.title, cap: BM.f.cap === "" ? undefined : Number(BM.f.cap) }, "Searching OpenAlex…");
}
async function bmDeleteSearch() {
  if (!BM.f.search || !confirm("Delete this saved search? What was read from OpenAlex stays on this computer.")) return;
  await api("/api/bibliometrics/delete-search", { id: BM.f.search });
  BM.f.search = ""; BM.data = null;
  await load();
}
async function bmSet(key, value) {
  if (key === "kind" || key === "map" || key === "tab") BM[key] = value; else BM.f[key] = value;
  if (key === "kind" && value === "search" && !BM.f.search) BM.f.search = T.bibliometrics.searches[0]?.id ?? "";
  if (key !== "tab" && BM.data) await bmShow(true); // the picture follows the settings; it only reads this computer's cache
  render();
}

// ---------- the map ----------

const bmPos = (n) => ({ x: n.x, y: n.y });
function bmFit(nodes) {
  if (!nodes.length) return { x: 0, y: 0, w: 400, h: 300 };
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
  const x0 = Math.min(...xs) - 60, y0 = Math.min(...ys) - 60;
  return { x: x0, y: y0, w: Math.max(...xs) - x0 + 60, h: Math.max(...ys) - y0 + 60 };
}
function bmGraph(map) {
  if (!map.nodes.length) return `<div class="card empty">Nothing to draw with these settings. Lower the minimum number of papers, or read more papers.</div>`;
  if (!BM.vb) BM.vb = bmFit(map.nodes);
  const max = Math.max(1e-9, ...map.nodes.map((n) => n.weight)), maxTie = Math.max(1e-9, ...map.edges.map((e) => e.weight));
  const at = new Map(map.nodes.map((n) => [n.id, n]));
  const edges = map.edges.map((e) => {
    const a = at.get(e.source), b = at.get(e.target);
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#8a8a8a" stroke-opacity="0.5" stroke-width="${0.6 + 3.4 * (e.weight / maxTie)}"><title>${esc(`${a.label} and ${b.label}: ${e.papers} paper${e.papers === 1 ? "" : "s"} together, weight ${bmNum(e.weight)}`)}</title></line>`;
  }).join("");
  const labelled = new Set(map.nodes.slice(0, 40).map((n) => n.id));
  const dots = map.nodes.map((n) => {
    const r = 5 + 13 * Math.sqrt(n.weight / max), on = BM.sel === n.id;
    const label = labelled.has(n.id) || on ? `<text x="${n.x}" y="${n.y + r + 11}" text-anchor="middle" font-size="10" fill="currentColor" stroke="var(--panel)" stroke-width="3" paint-order="stroke" pointer-events="none">${esc(n.label)}</text>` : "";
    return `<g style="cursor:pointer" onclick="bmSelect('${esc(n.id)}')"><circle cx="${n.x}" cy="${n.y}" r="${r}" fill="${BM_COLORS[n.cluster % BM_COLORS.length]}" fill-opacity="0.85" stroke="${on ? "#d33" : "#fff"}" stroke-width="${on ? 4 : 1}"><title>${esc(`${n.label}: ${n.papers} paper${n.papers === 1 ? "" : "s"}, weight ${bmNum(n.weight)}, ${n.citations} citations`)}</title></circle>${label}</g>`;
  }).join("");
  const v = BM.vb;
  return `<svg id="bm-svg" viewBox="${v.x} ${v.y} ${v.w} ${v.h}" style="width:100%;height:560px;border:1px solid var(--line);border-radius:10px;background:var(--panel);touch-action:none;cursor:grab" onwheel="bmWheel(event)" onpointerdown="bmDown(event)" onpointermove="bmMove(event)" onpointerup="bmUp(event)" onpointerleave="bmUp(event)" role="img" aria-label="${BM.map === "coauthors" ? "Co-authorship" : "Keyword co-occurrence"} map">${edges}${dots}</svg>`;
}
function bmWheel(ev) {
  ev.preventDefault();
  const svg = $("#bm-svg"), v = BM.vb, box = svg.getBoundingClientRect(), k = ev.deltaY > 0 ? 1.15 : 1 / 1.15;
  const px = v.x + ((ev.clientX - box.left) / box.width) * v.w, py = v.y + ((ev.clientY - box.top) / box.height) * v.h;
  BM.vb = { x: px - (px - v.x) * k, y: py - (py - v.y) * k, w: v.w * k, h: v.h * k };
  svg.setAttribute("viewBox", `${BM.vb.x} ${BM.vb.y} ${BM.vb.w} ${BM.vb.h}`);
}
function bmDown(ev) { BM.drag = { x: ev.clientX, y: ev.clientY, moved: 0 }; }
function bmMove(ev) {
  const d = BM.drag;
  if (!d) return;
  const svg = $("#bm-svg"), box = svg.getBoundingClientRect(), v = BM.vb, dx = ev.clientX - d.x, dy = ev.clientY - d.y;
  d.moved += Math.abs(dx) + Math.abs(dy); d.x = ev.clientX; d.y = ev.clientY;
  BM.vb = { ...v, x: v.x - (dx / box.width) * v.w, y: v.y - (dy / box.height) * v.h };
  svg.setAttribute("viewBox", `${BM.vb.x} ${BM.vb.y} ${BM.vb.w} ${BM.vb.h}`);
}
function bmUp() { setTimeout(() => { BM.drag = null; }, 0); }
function bmSelect(id) { if (BM.drag && BM.drag.moved > 4) return; BM.sel = BM.sel === id ? "" : id; render(); }
function bmZoom(k) { const v = BM.vb; BM.vb = { x: v.x + (v.w * (1 - k)) / 2, y: v.y + (v.h * (1 - k)) / 2, w: v.w * k, h: v.h * k }; render(); }
function bmReset() { BM.vb = null; render(); }

function bmDetail(map) {
  const n = map.nodes.find((x) => x.id === BM.sel);
  if (!n) return `<div class="card"><p class="muted">Click a ${BM.map === "coauthors" ? "person" : "keyword"} for details. Drag to move the picture, scroll to zoom. Colour is the cluster; size follows the count.</p></div>`;
  const label = new Map(map.nodes.map((x) => [x.id, x.label]));
  const ties = map.edges.filter((e) => e.source === n.id || e.target === n.id).sort((a, b) => b.weight - a.weight).slice(0, 8);
  return `<div class="card"><h2 style="margin:0">${esc(n.label)}</h2>
    <p class="muted">${n.papers} paper${n.papers === 1 ? "" : "s"} · weight ${bmNum(n.weight)} (${map.method.counting} counting) · ${n.citations} citations in all · cluster ${n.cluster + 1}${n.id.startsWith("A") && /^A\d+$/.test(n.id) ? ` · <a href="https://openalex.org/${esc(n.id)}" target="_blank" rel="noopener">OpenAlex</a>` : ""}</p>
    ${ties.length ? `<table><thead><tr><th>Ties</th><th>Weight</th><th>Papers together</th></tr></thead><tbody>${ties.map((e) => `<tr><td>${esc(label.get(e.source === n.id ? e.target : e.source))}</td><td class="n">${bmNum(e.weight)}</td><td class="n">${e.papers}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No ties at these settings.</p>`}</div>`;
}

// ---------- tables, years ----------

function bmTable(title, rows, what, counting) {
  return `<div class="card"><div class="row"><h2 style="margin:0">${title}</h2><div class="spacer"></div>${bmLink(what, "CSV")}</div>
    ${rows.length ? `<table><thead><tr><th>Name</th><th>${counting === "full" ? "Papers" : "Count"}</th>${counting === "full" ? "" : "<th>Papers</th>"}<th>Citations</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(bmShort(r.name, 70))}</td><td class="n">${bmNum(r.count)}</td>${counting === "full" ? "" : `<td class="n">${r.papers}</td>`}<td class="n">${r.citations}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">None.</p>`}</div>`;
}
function bmTables(d) {
  const t = d.tables, c = t.counting;
  return `<p class="muted">${c === "full" ? "Full counting: a paper counts once for each author, keyword, institution or country in it." : "Fractional counting: a paper's single count is shared out between its authors (or keywords, institutions, countries), so each row is a share of papers. Papers are whole papers."} Citations are OpenAlex's totals for those papers.</p>
    ${bmTable("Top authors", t.authors, "authors", c)}${bmTable("Top venues", t.venues, "venues", c)}${bmTable("Top keywords", t.keywords, "keywords", c)}${bmTable("Top institutions", t.institutions, "institutions", c)}${bmTable("Top countries", t.countries, "countries", c)}`;
}
function bmYears(d) {
  const y = d.years, rows = y.rows;
  if (!rows.length) return `<div class="card"><p class="muted">No years known.</p></div>`;
  const maxP = Math.max(1, ...rows.map((r) => r.papers)), maxC = Math.max(1, ...rows.map((r) => r.citations));
  const w = Math.max(360, rows.length * 24 + 80), h = 250, base = h - 30, top = 16, step = (w - 70) / rows.length, bw = Math.max(3, Math.min(18, step - 4));
  const bars = rows.map((r, i) => `<rect x="${50 + i * step}" y="${base - (r.papers / maxP) * (base - top)}" width="${bw}" height="${(r.papers / maxP) * (base - top)}" fill="#56B4E9"><title>${r.year}: ${r.papers} paper${r.papers === 1 ? "" : "s"}, ${r.citations} citations received</title></rect>${i % Math.ceil(rows.length / 14) === 0 ? `<text x="${50 + i * step + bw / 2}" y="${base + 14}" font-size="10" text-anchor="middle" fill="currentColor">${r.year}</text>` : ""}`).join("");
  const line = y.countYears ? `<polyline points="${rows.map((r, i) => `${50 + i * step + bw / 2},${base - (r.citations / maxC) * (base - top)}`).join(" ")}" fill="none" stroke="#D55E00" stroke-width="2"/>` : "";
  return `<div class="card"><div class="row"><h2 style="margin:0">Papers and citations by year</h2><div class="spacer"></div>${bmLink("years", "CSV")}${bmLink("years-svg", "SVG")}</div>
    <div style="overflow-x:auto"><svg viewBox="0 0 ${w} ${h}" style="width:${w}px;max-width:100%" role="img" aria-label="Papers and citations by year"><line x1="46" y1="${base}" x2="${w - 6}" y2="${base}" stroke="var(--line)"/><text x="4" y="${top + 4}" font-size="10" fill="currentColor">${maxP}</text>${bars}${line}</svg></div>
    <p class="muted"><span style="color:#56B4E9">■</span> papers published (up to ${maxP}) · <span style="color:#D55E00">━</span> citations received that year (up to ${maxC}). Citations are OpenAlex's yearly counts, which it keeps for about ten years${y.countYears ? `: here ${y.countYears[0]} to ${y.countYears[1]}, from ${y.withCounts} of ${d.coverage.found} papers` : "; none were found for these papers"}. Earlier years show nothing for citations.${y.noYear ? ` ${y.noYear} paper${y.noYear === 1 ? " has" : "s have"} no year.` : ""}</p></div>`;
}
function bmExport(d) {
  return `<div class="card"><h2>Export</h2><p class="muted">The current settings are used. Nothing is sent anywhere: these files are made on this computer.</p>
    <div class="row">${bmLink("nodes", "Nodes CSV")}${bmLink("edges", "Edges CSV")}${bmLink("graphml", "GraphML (Gephi)")}${bmLink("svg", "Map as SVG")}</div>
    <h2 style="margin-top:16px">VOSviewer</h2>
    <p class="muted">In VOSviewer choose Create, then “Create a map based on network data”, and pick the two files: the map file first, then the network file.</p>
    <div class="row">${bmLink("vos-map", "VOSviewer map file")}${bmLink("vos-network", "VOSviewer network file")}</div></div>`;
}

// ---------- controls ----------

function bmControls() {
  const f = BM.f, t = T.bibliometrics;
  const sel = (id, v, opts) => `<select style="width:auto" onchange="bmSet('${id}',this.value)">${opts.map(([k, l]) => `<option value="${esc(k)}" ${k === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  const num = (id, ph, w) => `<input type="number" min="0" step="any" style="width:${w}px" placeholder="${ph}" value="${esc(f[id])}" onchange="bmSet('${id}',this.value)">`;
  const input = BM.kind === "library"
    ? `${sel("collection", f.collection, [["", `Whole library (${t.works})`], ...t.collections.map((c) => [c.path, `${c.path} (${c.works})`])])}${sel("tag", f.tag, [["", "Any tag"], ...t.tags.map((x) => [x.name, `${x.name} (${x.works})`])])}`
    : `${sel("search", f.search, t.searches.length ? t.searches.map((s) => [s.id, `${s.title}: ${s.found} of ${s.total}`]) : [["", "No saved searches yet"]])}<button class="small" onclick="bmDeleteSearch()">Delete</button>`;
  return `<div class="card"><div class="row"><h2 style="margin:0">Bibliometrics</h2></div>
    <p class="muted">Maps of who writes with whom and which keywords go together, for your library or a search, with the counting method stated. Built from OpenAlex (CC0).</p>
    <div class="row"><span class="muted">Papers from</span>${sel("kind", BM.kind, [["library", "My library"], ["search", "A saved search"]])}${input}${num("cap", `Most papers (${t.cap.default})`, 200)}</div>
    <div class="row" style="margin-top:10px"><input style="flex:1;min-width:200px" placeholder="Or search OpenAlex for new papers: words" value="${esc(BM.q.words)}" onchange="BM.q.words=this.value"><input style="width:170px" placeholder="Name (optional)" value="${esc(BM.q.title)}" onchange="BM.q.title=this.value"><button data-busy onclick="bmSearch()">Search and save</button></div>
    <div class="row" style="margin-top:14px"><span class="muted">Map</span>${sel("map", BM.map, [["coauthors", "Co-authorship"], ["keywords", "Keyword co-occurrence"]])}
      <span class="muted">Counting</span>${sel("counting", f.counting, [["full", "Full"], ["fractional", "Fractional"]])}
      ${num("minPapers", `Min papers (${BM.map === "keywords" ? 2 : 1})`, 160)}${num("minLink", "Min tie weight", 140)}${num("maxNodes", "Most nodes (80)", 160)}${BM.map === "coauthors" ? num("maxAuthors", "Most authors per paper (25)", 240) : ""}</div>
    ${BM.map === "keywords" ? `<div class="row" style="margin-top:10px"><span class="muted">Keywords from</span>${sel("keywordSource", f.keywordSource, [["auto", "Authors' where I have them, else OpenAlex"], ["author", "Authors' only (library)"], ["openalex", "OpenAlex keywords"], ["topics", "OpenAlex topics"]])}</div>
      <label class="muted" style="display:block;margin-top:8px">Synonyms: one group a line, <code>name = variant; variant</code>. Spellings that differ only in case, accents or hyphens are merged already.</label>
      <textarea class="paste" style="min-height:70px" placeholder="machine learning = ML; machine-learning&#10;COVID-19 = covid; sars-cov-2" onchange="bmSet('synonyms',this.value)">${esc(f.synonyms)}</textarea>` : ""}
    <div class="row" style="margin-top:12px"><button class="primary" onclick="bmShow()">Show</button><button data-busy onclick="bmRead(false)" title="Reads the papers that are not on this computer yet">Read from OpenAlex</button>${BM.data ? `<button data-busy onclick="bmRead(true)" title="Reads every paper again">Refresh</button>` : ""}</div>
    <p class="hint">Reading sends only DOIs, PMIDs, arXiv ids and OpenAlex ids of the papers (or your search words) to openalex.org. Showing and exporting use what is already on this computer.</p></div>`;
}

function bmView() {
  if (!T.bibliometrics) return `<div class="card empty">Loading…</div>`;
  const d = BM.data;
  let body = "";
  if (BM.error) body = `<div class="card"><p style="color:var(--warn)">${esc(BM.error)}</p></div>`;
  else if (d) {
    const c = d.coverage, map = d.map;
    const tabs = [["map", BM.map === "coauthors" ? "Co-authorship map" : "Keyword map"], ["tables", "Top tables"], ["years", "By year"], ["export", "Export"]];
    body = `<div class="card"><p style="margin:0">${esc(c.line)}</p>${c.notRead ? `<p style="margin:8px 0 0"><strong>${c.notRead} paper${c.notRead === 1 ? " is" : "s are"} not on this computer yet.</strong> Press “Read from OpenAlex”.</p>` : ""}${c.skipped.length ? `<details><summary class="muted">${c.skipped.length} without an identifier</summary><p class="muted">${c.skipped.map(esc).join("; ")}</p></details>` : ""}</div>
      <div class="seg">${tabs.map(([k, l]) => `<button class="${BM.tab === k ? "on" : ""}" onclick="bmSet('tab','${k}')">${l}</button>`).join("")}</div>
      ${BM.tab === "map" ? `<div class="card" style="padding:10px"><div class="row" style="margin-bottom:8px"><span class="muted">${map.nodes.length} nodes, ${map.edges.length} ties, ${map.clusters.count} cluster${map.clusters.count === 1 ? "" : "s"} (modularity ${map.clusters.modularity})</span><div class="spacer"></div><button class="small" onclick="bmZoom(0.7)">Zoom in</button><button class="small" onclick="bmZoom(1.4)">Zoom out</button><button class="small" onclick="bmReset()">Fit</button></div>${bmGraph(map)}</div>${bmDetail(map)}<div class="card"><h2>How this map was made</h2><ul>${map.notes.map((n) => `<li class="muted">${esc(n)}</li>`).join("")}<li class="muted">At least ${map.method.minPapers} paper${map.method.minPapers === 1 ? "" : "s"} per node, at most ${map.method.maxNodes} nodes, ties of weight ${map.method.minLink || "any"} or more; ${map.counts.candidates} candidates, ${map.counts.drawn} drawn${map.counts.isolatedDropped ? `, ${map.counts.isolatedDropped} with no tie left out` : ""}. Clusters are found with modularity and the layout is computed here; the same papers give the same picture.</li></ul></div>`
        : BM.tab === "tables" ? bmTables(d) : BM.tab === "years" ? bmYears(d) : bmExport(d)}`;
  } else body = `<div class="card empty">Choose where the papers come from and press “Show”. If they have not been read from OpenAlex yet, press “Read from OpenAlex” first.</div>`;
  return `${bmControls()}${body}`;
}

views["tool:bibliometrics"] = bmView;
