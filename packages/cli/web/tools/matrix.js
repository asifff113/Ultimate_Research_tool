// Extraction matrix screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, toolModelPicker, ...) and registers itself in `views` and `TOOL_LOADERS`. Names start with mx.

const MX = { view: "list", id: "", data: null, detail: null, filter: "all", draft: null, works: [], search: { text: "", tag: "", collection: "" } };

TOOL_LOADERS["tool:matrix"] = async () => {
  T.matrix = await api("/api/matrix/state");
  if (MX.view === "matrix" && MX.id) {
    try { MX.data = await api(`/api/matrix/get?id=${encodeURIComponent(MX.id)}`); } catch (e) { MX.view = "list"; MX.id = ""; }
  }
};

const mxType = (t) => (T.matrix.types[t] ?? t);
const mxFlagged = (c) => !!c && c.flags.length > 0;
const mxEmpty = (c) => !c || c.status === "not found" || c.status === "dropped";
const mxShort = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The passage with the quoted words marked. */
function mxMark(text, quote) {
  const parts = quote.split(/\s*(?:\.\.\.|\[\.\.\.\])\s*/).filter((x) => x.length > 8);
  let html = esc(text);
  for (const part of parts) {
    const pattern = esc(part.replace(/[.,;:]+$/, "")).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(?:&quot;|'|‘|’|“|”)/g, "(?:&quot;|'|‘|’|“|”)").replace(/\s+/g, "\\s+").replace(/-/g, "[-‐‑–—]\\s*");
    try { html = html.replace(new RegExp(pattern, "i"), (m) => `<mark>${m}</mark>`); } catch {}
  }
  return html;
}

function mxMatches(cell) {
  if (MX.filter === "unchecked") return !!cell && cell.status === "extracted";
  if (MX.filter === "flagged") return mxFlagged(cell);
  if (MX.filter === "notfound") return mxEmpty(cell);
  return true;
}

function mxCellHtml(w, col, cell) {
  const dim = MX.filter !== "all" && !mxMatches(cell) ? "opacity:.4;" : "";
  const sel = MX.detail && MX.detail.work === w && MX.detail.col === col.id ? "outline:2px solid var(--accent);" : "";
  let body;
  if (!cell) body = `<span class="muted">not run</span>`;
  else if (cell.status === "not found") body = `<span class="muted">not found</span>`;
  else if (cell.status === "dropped") body = `<span class="muted">not found (dropped)</span>`;
  else body = esc(mxShort(cell.value, 90) || "(empty)");
  const marks = !cell ? "" : [
    mxFlagged(cell) ? `<span class="badge remote" title="${esc(cell.flags.join("; "))}">check table or figure</span>` : "",
    cell.status === "checked by you" ? `<span class="badge local">checked</span>` : "",
    cell.status === "edited by you" ? `<span class="badge revise">edited</span>` : "",
  ].join(" ");
  return `<td style="cursor:pointer;vertical-align:top;${dim}${sel}" onclick="mxOpen(${w},'${col.id}')">${body} ${marks}</td>`;
}

function mxTable() {
  const { matrix, works } = MX.data;
  const rows = matrix.works.filter((w) => MX.filter === "all" || matrix.columns.some((c) => mxMatches(matrix.rows[w]?.[c.id])));
  return `<div style="overflow-x:auto"><table><thead><tr><th>Work</th>${matrix.columns.map((c) => `<th title="${esc(c.instruction)}">${esc(c.name)}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((w) => `<tr><td style="vertical-align:top;min-width:180px"><strong>${esc(works[w]?.title ?? "(removed work)")}</strong><div class="muted" style="font-size:12px">${esc(works[w]?.authors ?? "")} ${esc(works[w]?.year ?? "")}</div></td>${matrix.columns.map((c) => mxCellHtml(w, c, matrix.rows[w]?.[c.id])).join("")}</tr>`).join("")}</tbody></table></div>
    ${rows.length ? "" : `<p class="muted">No cell matches this filter.</p>`}`;
}

function mxDetail() {
  const d = MX.detail;
  if (!d) return `<div class="card"><p class="muted">Click a cell to see its quote and the passage it comes from.</p></div>`;
  const { cell, passage } = d;
  const col = MX.data.matrix.columns.find((c) => c.id === d.col);
  const where = [cell.section, cell.page ? `page ${cell.page}` : "", cell.fromAbstract ? "title or abstract" : cell.passage].filter(Boolean).join(", ");
  return `<div class="card"><div class="row"><h2 style="margin:0">${esc(col?.name ?? d.col)}</h2><span class="muted">${esc(d.title)}</span><div class="spacer"></div><span class="badge">${esc(cell.status)}</span></div>
    ${cell.flags.map((f) => `<div class="hint" style="color:var(--warn)">${esc(f)}. Models read tables and figures worst: look at the original before you trust this value.</div>`).join("")}
    ${cell.status === "extracted" || cell.status === "checked by you" || cell.status === "edited by you" ? `<p style="font-size:18px;margin:10px 0">${esc(cell.value) || '<span class="muted">(empty)</span>'}</p>` : `<p class="muted">${esc(cell.status === "dropped" ? `Not found (dropped): ${cell.detail}` : cell.detail || "Not found.")}</p>`}
    ${cell.quote ? `<blockquote>${passage ? mxMark(passage.text, cell.quote) : esc(cell.quote)}<div class="muted">${esc(where)}${cell.fromAbstract ? " · the full text was not used" : ""}</div></blockquote>` : ""}
    ${cell.rejected ? `<details><summary class="muted">What the model said, and why it was refused</summary><p>Value: ${esc(cell.rejected.value)}</p><blockquote>${esc(cell.rejected.quote)}</blockquote></details>` : ""}
    <div class="muted" style="font-size:12px">${cell.runId ? `Run ${esc(cell.runId)} · ` : ""}${cell.source ? `source: ${esc(cell.source)} · ` : ""}${cell.license ? `licence: ${esc(cell.license)}` : "no licence recorded"}</div>
    <div class="row" style="margin-top:12px">
      ${cell.status === "checked by you" ? `<button data-busy onclick="mxCell('uncheck')">Take the tick back</button>` : cell.status === "edited by you" ? "" : `<button data-busy class="primary" onclick="mxCell('check')">Tick as checked</button>`}
      <input id="mx-edit" style="flex:1;min-width:200px" placeholder="Type the right value" value="">
      <button data-busy onclick="mxEdit()">Use my value</button>
      <button data-busy onclick="mxCell('clear')" title="Remove this cell so the next run extracts it again">Give back to the model</button></div>
    ${cell.history.length > 1 ? `<details style="margin-top:10px"><summary class="muted">History (${cell.history.length})</summary><ul>${cell.history.map((h) => `<li class="muted">${esc(h.time.slice(0, 16).replace("T", " "))} · ${esc(h.by)} · ${esc(h.action)}${h.value ? `: ${esc(mxShort(h.value, 60))}` : ""}</li>`).join("")}</ul></details>` : ""}</div>`;
}

function mxMatrixView() {
  const m = MX.data?.matrix;
  if (!m) return `<div class="card empty">Loading…</div>`;
  const f = formFor("mx");
  const counts = { extracted: 0, notfound: 0, yours: 0, flagged: 0 };
  for (const w of m.works) for (const c of m.columns) {
    const x = m.rows[w]?.[c.id];
    if (!x) continue;
    if (x.status === "extracted") counts.extracted++;
    else if (mxEmpty(x)) counts.notfound++;
    else counts.yours++;
    if (mxFlagged(x)) counts.flagged++;
  }
  return `<div class="card"><div class="row"><button onclick="mxList()">← All matrices</button><h2 style="margin:0">${esc(m.title)}</h2><div class="spacer"></div>
      <a class="dl" href="/api/matrix/export.csv?id=${encodeURIComponent(m.id)}">Export CSV</a><a class="dl" href="/api/matrix/export.md?id=${encodeURIComponent(m.id)}">Export Markdown</a><button onclick="mxEditMatrix()">Edit columns and works</button></div>
    <p class="muted">${plural(m.works.length, "work")}, ${plural(m.columns.length, "column")}. ${counts.extracted} to check, ${counts.yours} checked or edited by you, ${counts.notfound} not found${counts.flagged ? `, <strong>${counts.flagged} from a table or figure</strong>` : ""}. Every value has the quote that shows it; a value the model could not quote is not shown.${m.model ? ` Last run: ${esc(m.model)}.` : ""}</p>
    ${toolModelPicker("mx")}
    <p class="hint">${f.model && f.model.provider && !/^(ollama|lmstudio|jan|llamacpp|vllm)$/.test(f.model.provider) ? "A remote model receives passages of your papers." : "Passages of your papers go to the model you choose; with a local model nothing leaves this computer."}</p>
    <div class="row" style="margin-top:8px"><button data-busy class="primary" onclick="mxRun(false)">Run (fill what is missing)</button><button data-busy onclick="mxRun(true)" title="Extracts every cell again except the ones you ticked or edited">Run again (all but yours)</button></div></div>
    <div class="card"><div class="seg">${[["all", "All"], ["unchecked", "Unchecked"], ["flagged", "Flagged"], ["notfound", "Not found"]].map(([k, l]) => `<button class="${MX.filter === k ? "on" : ""}" onclick="mxFilter('${k}')">${l}</button>`).join("")}</div>
    ${mxTable()}</div>${mxDetail()}`;
}

// ---------- the list ----------

function mxListView() {
  const list = T.matrix.matrices;
  return `<div class="card"><div class="row"><h2 style="margin:0">Extraction matrix</h2><div class="spacer"></div><button class="primary" onclick="mxNew()">New matrix</button></div>
    <p class="muted">The same facts from every paper, in one table. Each cell has the value, the exact words it was taken from, and the page. If a paper does not say, the cell says "not found". Values read from tables and figures are flagged, because that is where models go wrong most.</p>
    ${list.length ? `<table><thead><tr><th>Matrix</th><th>Works</th><th>Columns</th><th>Updated</th><th></th></tr></thead><tbody>${list.map((m) => `<tr><td><a href="#" onclick="mxOpenMatrix('${m.id}');return false">${esc(m.title)}</a></td><td class="n">${m.works}</td><td class="n">${m.columns}</td><td class="muted">${esc(m.updated.slice(0, 10))}</td><td><button class="small" onclick="mxDelete('${m.id}')">Delete</button></td></tr>`).join("")}</tbody></table>` : `<p class="muted">No matrices yet.</p>`}</div>`;
}

// ---------- making or editing a matrix ----------

function mxNew() {
  MX.draft = { id: "", title: "", picked: new Set(), columns: ["design", "n", "outcome"].map((id) => mxPresetColumn(id)) };
  MX.works = [];
  MX.view = "edit";
  mxSearch().then(render);
  render();
}
function mxPresetColumn(id) {
  const p = T.matrix.presets.find((x) => x.id === id);
  return { id: "", preset: id, name: p.name, instruction: p.instruction, type: p.type, options: "" };
}
async function mxEditMatrix() {
  const m = MX.data.matrix;
  MX.draft = { id: m.id, title: m.title, picked: new Set(m.works), columns: m.columns.map((c) => ({ id: c.id, name: c.name, instruction: c.instruction, type: c.type, options: c.options.join(", ") })) };
  MX.view = "edit";
  await mxSearch();
  render();
}
async function mxSearch() {
  const s = MX.search;
  const q = new URLSearchParams({ text: s.text, tag: s.tag, collection: s.collection });
  MX.works = (await api(`/api/matrix/works?${q}`)).works;
}
function mxReadDraft() {
  const d = MX.draft;
  d.title = $("#mx-title")?.value ?? d.title;
  d.columns.forEach((c, i) => {
    c.name = $(`#mx-c-name-${i}`)?.value ?? c.name;
    c.instruction = $(`#mx-c-ins-${i}`)?.value ?? c.instruction;
    c.type = $(`#mx-c-type-${i}`)?.value ?? c.type;
    c.options = $(`#mx-c-opt-${i}`)?.value ?? c.options;
  });
  for (const k of Object.keys(MX.search)) MX.search[k] = $(`#mx-s-${k}`)?.value ?? MX.search[k];
}
function mxEditView() {
  const d = MX.draft;
  const t = T.matrix;
  return `<div class="card"><div class="row"><button onclick="mxBack()">← Back</button><h2 style="margin:0">${d.id ? "Edit the matrix" : "New matrix"}</h2></div>
    <label class="muted">Title</label><input id="mx-title" value="${esc(d.title)}" placeholder="e.g. Spacing and recall: included studies"></div>
    <div class="card"><h2>1. Works</h2><p class="muted">Choose the papers of your library that become rows. Papers with no stored text can only be read from their abstract.</p>
    <div class="row"><input id="mx-s-text" style="flex:1;min-width:180px" placeholder="Words in title, authors, abstract" value="${esc(MX.search.text)}">
      <select id="mx-s-tag"><option value="">Any tag</option>${t.tags.map((x) => `<option ${x.name === MX.search.tag ? "selected" : ""} value="${esc(x.name)}">${esc(x.name)} (${x.works})</option>`).join("")}</select>
      <select id="mx-s-collection"><option value="">Any collection</option>${t.collections.map((x) => `<option ${x.path === MX.search.collection ? "selected" : ""} value="${esc(x.path)}">${esc(x.path)} (${x.works})</option>`).join("")}</select>
      <button onclick="mxFind()">Show</button><button onclick="mxPickAll()">Pick all shown</button></div>
    <p class="muted">${d.picked.size} picked of ${plural(t.works, "work")} in the library.</p>
    <div style="max-height:260px;overflow:auto">${MX.works.map((w) => `<label class="row" style="gap:8px;cursor:pointer;padding:3px 0"><input type="checkbox" style="width:auto" ${d.picked.has(w.id) ? "checked" : ""} onchange="mxPick(${w.id},this.checked)"><span>${esc(w.title)} <span class="muted">${esc(w.authors)} ${esc(w.year)}</span> ${w.hasText ? "" : '<span class="badge">abstract only</span>'}</span></label>`).join("") || `<p class="muted">No works match.</p>`}</div></div>
    <div class="card"><h2>2. Columns</h2><p class="muted">Add a preset or write your own. The instruction says what to look for, in your words.</p>
    <div class="row">${t.presets.map((p) => `<button class="small" onclick="mxAddPreset('${p.id}')">+ ${esc(p.name)}</button>`).join("")}<button class="small" onclick="mxAddColumn()">+ Your own column</button></div>
    ${d.columns.map((c, i) => `<div class="row" style="margin-top:10px;align-items:flex-start"><input id="mx-c-name-${i}" style="max-width:200px" placeholder="Name" value="${esc(c.name)}"><input id="mx-c-ins-${i}" style="flex:1;min-width:220px" placeholder="What to find" value="${esc(c.instruction)}">
      <select id="mx-c-type-${i}" onchange="mxReadDraft();render()">${Object.entries(t.types).map(([k, l]) => `<option value="${k}" ${k === c.type ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
      ${c.type === "one-of" ? `<input id="mx-c-opt-${i}" style="max-width:240px" placeholder="Allowed values, separated by commas" value="${esc(c.options)}">` : ""}
      <button class="small" onclick="mxDropColumn(${i})">Remove</button></div>`).join("")}
    ${d.id ? `<p class="hint">A column you keep keeps its cells. Removing a column or a work deletes its cells.</p>` : ""}
    <div class="row" style="margin-top:14px"><button class="primary" data-busy onclick="mxSave()">${d.id ? "Save" : "Create the matrix"}</button></div></div>`;
}
function mxPick(id, on) { on ? MX.draft.picked.add(id) : MX.draft.picked.delete(id); }
function mxPickAll() { mxReadDraft(); for (const w of MX.works) MX.draft.picked.add(w.id); render(); }
async function mxFind() { mxReadDraft(); try { await mxSearch(); } catch (e) { alert(e.message); } render(); }
function mxAddPreset(id) { mxReadDraft(); MX.draft.columns.push(mxPresetColumn(id)); render(); }
function mxAddColumn() { mxReadDraft(); MX.draft.columns.push({ id: "", name: "", instruction: "", type: "text", options: "" }); render(); }
function mxDropColumn(i) { mxReadDraft(); MX.draft.columns.splice(i, 1); render(); }
async function mxSave() {
  mxReadDraft();
  const d = MX.draft;
  const columns = d.columns.map((c) => ({ ...(c.id ? { id: c.id } : {}), name: c.name, instruction: c.instruction, type: c.type, options: c.type === "one-of" ? c.options.split(",").map((x) => x.trim()).filter(Boolean) : [] }));
  try {
    const r = await api(d.id ? "/api/matrix/save" : "/api/matrix/create", { id: d.id, title: d.title, columns, workIds: [...d.picked] });
    MX.id = r.id;
  } catch (e) { return alert(e.message); }
  MX.view = "matrix";
  MX.detail = null;
  MX.data = null;
  await load();
}

// ---------- the matrix ----------

async function mxOpenMatrix(id) { MX.id = id; MX.view = "matrix"; MX.detail = null; MX.filter = "all"; MX.data = await api(`/api/matrix/get?id=${encodeURIComponent(id)}`); render(); }
async function mxList() { MX.view = "list"; MX.id = ""; MX.detail = null; await load(); }
function mxBack() { if (MX.draft?.id) { MX.view = "matrix"; render(); } else mxList(); }
function mxFilter(k) { MX.filter = k; render(); }
async function mxDelete(id) {
  if (!confirm("Delete this matrix? The works stay in your library.")) return;
  await api("/api/matrix/delete", { id });
  await load();
}
async function mxOpen(work, col) {
  try { MX.detail = { work, col, ...(await api(`/api/matrix/cell?id=${encodeURIComponent(MX.id)}&work=${work}&col=${encodeURIComponent(col)}`)) }; } catch (e) { return alert(e.message); }
  MX.detail.title = MX.detail.workTitle || (MX.data.works[work]?.title ?? "");
  render();
}
async function mxCell(action, value) {
  const d = MX.detail;
  try { MX.data = await api("/api/matrix/cell", { id: MX.id, work: d.work, col: d.col, action, value }); } catch (e) { return alert(e.message); }
  if (action === "clear") MX.detail = null; else await mxOpen(d.work, d.col);
  render();
}
function mxEdit() {
  const v = $("#mx-edit").value;
  if (!v.trim()) return alert("Type the value first.");
  mxCell("edit", v);
}
async function mxRun(redo) {
  saveToolForms();
  const f = formFor("mx");
  await startTool("/api/matrix/run", { id: MX.id, redo, model: f.model }, "Starting the run…");
}

views["tool:matrix"] = () => {
  if (!T.matrix) return `<div class="card empty">Loading…</div>`;
  if (MX.view === "edit" && MX.draft) return mxEditView();
  if (MX.view === "matrix") return mxMatrixView();
  return mxListView();
};
