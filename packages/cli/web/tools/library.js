// Library screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, ...) and registers itself in `views` and `TOOL_LOADERS`. Names here start with `lib`.

const libForm = () => (toolForm.lib ??= { mode: "works", text: "", tag: "", collection: "", year: "", hasText: "", license: "", sort: "added", showRemoved: false, offset: 0, newTag: "", newCollection: "", note: "" });
let libOpenId = null;
const LIB_PAGE = 100;

/** The filters of the form as a query string (for the list and for the exports). */
function libQuery(withPaging) {
  const f = libForm();
  const q = new URLSearchParams();
  for (const k of ["text", "tag", "collection", "year", "hasText", "license"]) if (f[k]) q.set(k, f[k]);
  if (f.mode === "fulltext") q.set("mode", "fulltext");
  if (f.showRemoved) q.set("removed", "include");
  q.set("sort", f.sort);
  if (f.sort === "title") q.set("order", "asc");
  if (withPaging) { q.set("limit", LIB_PAGE); q.set("offset", f.offset); }
  return q.toString();
}
async function libLoadList() {
  T.libraryList = await api(`/api/library/list?${libQuery(true)}`);
  T.libraryDetail = libOpenId ? await api(`/api/library/work/${libOpenId}`).catch(() => null) : null;
  if (!T.libraryDetail) libOpenId = null;
}
TOOL_LOADERS["tool:library"] = async () => {
  saveToolForms();
  T.library = await api("/api/library/state");
  await libLoadList();
};

const libLicenseBadge = (license) => license ? `<span class="badge ${/^(CC0|CC-BY|public)/.test(license) ? "local" : ""}">${esc(license)}</span>` : `<span class="badge">no licence recorded</span>`;
const libDate = (s) => esc((s || "").slice(0, 10));

function libImportReport(r) {
  if (!r) return "";
  if (r.available === false) return `<div class="card"><h2>Zotero</h2>${r.notes.map((n) => `<div class="problem">${esc(n)}</div>`).join("")}</div>`;
  return `<div class="card"><h2>Imported from ${esc(r.format)}</h2>
    <p>${plural(r.found, "record")}: <strong>${r.added}</strong> added · <strong>${r.merged}</strong> merged into works you had${r.restored ? ` · <strong>${r.restored}</strong> restored` : ""} · <strong>${r.skipped}</strong> skipped · <strong>${r.filesAttached}</strong> ${r.filesAttached === 1 ? "file" : "files"} attached</p>
    ${r.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}</div>`;
}
function libFetchReport(list) {
  if (!list) return "";
  const got = list.filter((f) => f.status === "fetched").length;
  return `<div class="card"><h2>Free full text: ${got} of ${list.length} found</h2>
    <p class="hint">Only free copies are looked for, in Europe PMC, Unpaywall and arXiv. “Not found” means not found there today, not that no copy exists.</p>
    ${list.map((f) => `<div class="work"><div class="t">${esc(f.title)}</div>
      <div style="font-size:13px">${f.status === "fetched" ? `<span class="badge local">fetched from ${esc(f.source)}</span> ${libLicenseBadge(f.license)}${f.licenseUrl ? ` <a href="${esc(f.licenseUrl)}" target="_blank" rel="noreferrer">licence</a>` : ""}${f.parseError ? ` <span class="problem">${esc(f.parseError)}</span>` : ""}` : f.status === "has text" ? `<span class="badge">already has text</span>` : `<span class="badge remote">not found</span>`}</div>
      ${f.status === "fetched" ? "" : `<div class="muted" style="font-size:12px">${f.tried.map(esc).join("<br>")}</div>`}</div>`).join("")}</div>`;
}

function libDetailCard(d) {
  const w = d.work;
  const id = w.id;
  return `<div class="card"><div class="row"><h2 style="margin:0">${w.retracted ? '<span class="badge remote">retracted</span> ' : ""}${esc(w.title)}</h2><div class="spacer"></div><button class="small" onclick="libClose()">Close</button></div>
    <p class="muted">${esc(w.authors.join(", "))} · ${esc(w.year)}${w.venue ? ` · ${esc(w.venue)}` : ""}</p>
    <p class="muted" style="font-size:13px">Key <code>${esc(w.citekey)}</code>${w.doi ? ` · <a href="https://doi.org/${esc(w.doi)}" target="_blank" rel="noreferrer">${esc(w.doi)}</a>` : ""}${w.arxiv ? ` · arXiv ${esc(w.arxiv)}` : ""}${w.pmcid ? ` · ${esc(w.pmcid)}` : ""}${w.url ? ` · <a href="${esc(w.url)}" target="_blank" rel="noreferrer">link</a>` : ""}<br>
      Came from <strong>${esc(w.source || "unknown")}</strong>${w.fetchedAt ? ` on ${libDate(w.fetchedAt)}` : ""} · licence of the record: ${libLicenseBadge(w.license)}</p>
    ${w.removed ? `<div class="problem">Removed ${libDate(w.removed)}${w.removedReason ? `: ${esc(w.removedReason)}` : ""}. Nothing was deleted. <button class="small" data-busy onclick="libRestore(${id})">Restore</button></div>` : ""}
    ${w.abstract ? `<details open><summary class="muted" style="cursor:pointer;font-size:13px">Abstract</summary><div style="font-size:14px">${esc(w.abstract)}</div></details>` : '<p class="muted">No abstract stored.</p>'}
    <h3 class="rule">Tags</h3>
    <div>${d.tags.map((t) => `<span class="tag">${esc(t)} <a href="#" onclick="libTag(${id},this.dataset.t,true);return false" data-t="${esc(t)}" title="Remove this tag">×</a></span>`).join("") || '<span class="muted">None.</span>'}</div>
    <div class="row" style="margin-top:6px"><input id="lib-newTag" style="max-width:240px" placeholder="New tag" onkeydown="if(event.key==='Enter')libTag(${id},this.value,false)"><button class="small" onclick="libTag(${id},$('#lib-newTag').value,false)">Add tag</button></div>
    <h3 class="rule">Collections</h3>
    <div>${d.collections.map((c) => `<span class="tag">${esc(c.path)} <a href="#" onclick="libCollect(${id},this.dataset.c,true);return false" data-c="${esc(c.path)}" title="Take it out of this collection">×</a></span>`).join("") || '<span class="muted">None.</span>'}</div>
    <div class="row" style="margin-top:6px"><input id="lib-newCollection" style="max-width:240px" placeholder="Collection (Parent/Child)" list="lib-collections" onkeydown="if(event.key==='Enter')libCollect(${id},this.value,false)"><button class="small" onclick="libCollect(${id},$('#lib-newCollection').value,false)">Add to collection</button></div>
    <h3 class="rule">Files</h3>
    ${d.files.map((f) => `<div class="work"><div class="t">${esc(f.name)}</div><div class="muted" style="font-size:13px">${esc(f.kind)} · ${f.parsed ? "text read" : esc(f.parseError || "text not read")} · from ${esc(f.source || "unknown")}${f.fetchedAt ? `, ${libDate(f.fetchedAt)}` : ""} · ${libLicenseBadge(f.license)}${f.licenseUrl ? ` <a href="${esc(f.licenseUrl)}" target="_blank" rel="noreferrer">licence</a>` : ""}</div></div>`).join("") || '<p class="muted">No files. Attach one, or look for a free copy.</p>'}
    <div class="row" style="margin-top:8px"><input type="file" id="lib-attach" accept=".pdf,.html,.htm,.xml,.nxml,.md,.txt,.tex" style="max-width:340px"><button class="small" data-busy onclick="libAttach(${id})">Attach file</button>
      <button class="small" data-busy onclick="libFetch([${id}])">Look for free full text</button></div>
    <p class="hint">Looking sends only this work's PMC id (to Europe PMC), DOI (to Unpaywall${T.library.unpaywallEmail ? ", with your email" : ": skipped until you save your email below"}) or arXiv id (to arXiv).</p>
    <h3 class="rule">Notes</h3>
    ${d.notes.map((n) => `<blockquote style="white-space:pre-wrap">${esc(n.text)}<div class="muted">${libDate(n.created)}</div></blockquote>`).join("")}
    <textarea id="lib-note" class="paste" style="min-height:70px" placeholder="Write a note about this work"></textarea>
    <div class="row" style="margin-top:6px"><button class="small" onclick="libNote(${id})">Add note</button></div>
    ${d.decisions.length ? `<h3 class="rule">Decisions</h3>${d.decisions.map((x) => `<div class="work"><span class="badge">${esc(x.decision)}</span> ${esc(x.stage)} · ${esc(x.reviewer)} · ${libDate(x.created)}${x.reason ? `<div>${esc(x.reason)}</div>` : ""}${x.quote ? `<blockquote>${esc(x.quote)}<div class="muted">${x.grounded === false ? "quote not found in the text" : x.grounded ? `quote found${x.page ? `, page ${x.page}` : ""}` : ""}</div></blockquote>` : ""}</div>`).join("")}` : ""}
    <details style="margin-top:10px"><summary class="muted" style="cursor:pointer;font-size:13px">History (${d.events.length})</summary>${d.events.slice().reverse().map((e) => `<div class="muted" style="font-size:12px">${esc(e.time.replace("T", " ").slice(0, 19))} · ${esc(e.action)}</div>`).join("")}</details>
    ${w.removed ? "" : `<div class="row" style="margin-top:12px"><button class="small" data-busy onclick="libRemove(${id})">Remove from the library</button><span class="muted" style="font-size:12px">Hides it; files, notes and decisions are kept.</span></div>`}</div>`;
}

function libWorkRow(w) {
  return `<div class="work" style="cursor:pointer${w.removed ? ";opacity:.6" : ""}" onclick="libOpenWork(${w.id})"><div class="t">${w.removed ? '<span class="badge remote">removed</span> ' : ""}${w.retracted ? '<span class="badge remote">retracted</span> ' : ""}${esc(w.title)}</div>
    <div class="muted" style="font-size:13px">${esc(w.authors.slice(0, 3).join(", "))}${w.authors.length > 3 ? " et al." : ""} · ${esc(w.year)}${w.venue ? ` · ${esc(w.venue)}` : ""}${w.hasText ? " · full text" : w.files ? " · file, no text" : ""}${w.licenses.length ? ` · ${w.licenses.map(esc).join(", ")}` : ""}</div>
    <div>${w.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div></div>`;
}
function libHitRow(h) {
  return `<div class="work" style="cursor:pointer" onclick="libOpenWork(${h.workId})"><div class="t">${esc(h.title)}</div>
    <div class="muted" style="font-size:13px">${esc(h.section || "text")}${h.page ? `, page ${h.page}` : ""} · ${esc(h.passage)} · ${libLicenseBadge(h.license)}${h.source ? ` · from ${esc(h.source)}` : ""}</div>
    <blockquote style="margin:6px 0">${esc(h.text)}</blockquote></div>`;
}

views["tool:library"] = () => {
  const data = T.library;
  const list = T.libraryList;
  if (!data || !list) return `<div class="card empty">Loading…</div>`;
  const f = libForm();
  const s = data.stats;
  const opts = (items, cur) => items.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? "selected" : ""}>${esc(l)}</option>`).join("");
  const q = libQuery(false);
  const head = `<div class="card"><div class="row"><h2 style="margin:0">Library</h2><div class="spacer"></div>
      <a class="dl" href="/api/library/export.bib?${q}">BibTeX</a><a class="dl" href="/api/library/export.ris?${q}">RIS</a><a class="dl" href="/api/library/export.csv?${q}">CSV</a></div>
    <p class="muted">${plural(s.works, "work")}${s.removed ? ` (${s.removed} removed)` : ""} · ${plural(s.files, "file")}, ${s.filesParsed} with readable text · ${plural(s.tags, "tag")} · ${plural(s.collections, "collection")} · ${plural(s.notes, "note")}. Everything stays on this computer, in the <code>library</code> folder of your papers folder. The exports follow the filters below.</p>
    <div class="row"><input type="file" id="lib-file" accept=".bib,.bibtex,.ris,.json" style="max-width:340px"><button data-busy class="primary" onclick="libImport()">Import file</button>
      <button data-busy onclick="startTool('/api/library/import/zotero',{},'Reading Zotero…')">Import from Zotero</button>
      <button data-busy onclick="startTool('/api/library/import/reading-list',{},'Importing the reading list…')" ${data.readingList ? "" : "disabled"}>Import the reading list (${data.readingList})</button>
      <button data-busy onclick="libFetch('all')">Look for free full text of all</button></div>
    <p class="hint">A .bib, .ris or CSL-JSON file from Zotero, Mendeley, JabRef, EndNote or Google Scholar. Zotero is read through its local connection, only while it is open and allows it (Settings, Advanced, “Allow other applications on this computer to communicate with Zotero”). Looking for free full text sends identifiers, not your files.
    ${data.unpaywallEmail ? "" : `Unpaywall needs your email to look up free copies by DOI: <input id="lib-email" placeholder="you@example.org" style="max-width:220px" autocomplete="off"> <button class="small" onclick="libSaveEmail()">Save</button> (kept in your keys file on this computer, sent only to Unpaywall).`}</p></div>`;
  const last = data.last ? (data.last.kind === "fetch" ? libFetchReport(data.last.fetched) : libImportReport(data.last.report)) : "";
  const filters = `<div class="card"><div class="seg"><button class="${f.mode === "works" ? "on" : ""}" onclick="libSet('mode','works')">Works</button><button class="${f.mode === "fulltext" ? "on" : ""}" onclick="libSet('mode','fulltext')">Full text</button></div>
    <div class="row"><input id="lib-text" style="flex:1;min-width:240px" value="${esc(f.text)}" placeholder="${f.mode === "works" ? "Words in the title, authors, venue or abstract" : "Words that must all appear in one paragraph of full text"}" onkeydown="if(event.key==='Enter')libApply()"><button class="primary" onclick="libApply()">Search</button></div>
    ${f.mode === "works" ? `<div class="row" style="margin-top:8px">
      <select id="lib-tag" style="max-width:180px"><option value="">Any tag</option>${opts(data.tags.map((t) => [t.name, `${t.name} (${t.works})`]), f.tag)}</select>
      <select id="lib-collection" style="max-width:220px"><option value="">Any collection</option>${opts(data.collections.map((c) => [c.path, `${c.path} (${c.works})`]), f.collection)}</select>
      <input id="lib-year" style="max-width:90px" placeholder="Year" value="${esc(f.year)}">
      <select id="lib-hasText" style="max-width:190px">${opts([["", "With or without full text"], ["1", "Has full text"], ["0", "No full text"]], f.hasText)}</select>
      <select id="lib-license" style="max-width:200px">${opts([["", "Any licence"], ["recorded", "Licence recorded"], ["open", "Open licence"], ["none", "No licence recorded"]], f.license)}</select>
      <select id="lib-sort" style="max-width:150px">${opts([["added", "Newest first"], ["title", "Title"], ["year", "Year"], ["citations", "Most cited"], ["updated", "Last changed"]], f.sort)}</select>
      <label class="row" style="gap:6px;font-size:13px;cursor:pointer"><input type="checkbox" id="lib-showRemoved" style="width:auto" ${f.showRemoved ? "checked" : ""}> Show removed</label>
      <button onclick="libApply()">Apply</button></div>` : `<p class="hint">Searches the paragraphs of the files you stored. Each hit shows the licence recorded for its file: only text with a licence may be quoted by the tools that answer questions.</p>`}</div>
    <datalist id="lib-collections">${data.collections.map((c) => `<option value="${esc(c.path)}">`).join("")}</datalist>`;
  const rows = list.mode === "fulltext" ? list.hits.map(libHitRow).join("") : list.works.map(libWorkRow).join("");
  const empty = s.works === 0 && list.mode === "works" ? "Your library is empty. Import a file from your reference manager, or add papers from the literature search." : list.mode === "fulltext" ? "Not in your library: no stored paragraph has all of those words (only your own files were searched, not the literature)." : "Nothing matches these filters.";
  const paging = list.mode === "works" && list.total > LIB_PAGE ? `<div class="row" style="margin-top:10px"><button class="small" ${f.offset ? "" : "disabled"} onclick="libPage(-1)">Previous</button><span class="muted">${f.offset + 1}–${Math.min(f.offset + LIB_PAGE, list.total)} of ${list.total}</span><button class="small" ${f.offset + LIB_PAGE < list.total ? "" : "disabled"} onclick="libPage(1)">Next</button></div>` : "";
  const count = list.mode === "fulltext" ? plural(list.hits.length, "paragraph") : plural(list.total, "work");
  return `${head}${last}${T.libraryDetail ? libDetailCard(T.libraryDetail) : ""}${filters}<div class="card"><h2>${count}</h2>${rows || `<p class="muted">${esc(empty)}</p>`}${paging}</div>`;
};

async function libRefresh() {
  try { await TOOL_LOADERS["tool:library"](); } catch (e) { alert(e.message); }
  const y = scrollY; render(); scrollTo(0, y);
}
async function libCall(path, body) {
  try { await api(path, body); } catch (e) { alert(e.message); return false; }
  await libRefresh();
  return true;
}
function libSet(key, value) { saveToolForms(); libForm()[key] = value; libForm().offset = 0; libRefresh(); }
function libApply() { saveToolForms(); libForm().offset = 0; libRefresh(); }
function libPage(step) { saveToolForms(); const f = libForm(); f.offset = Math.max(0, f.offset + step * LIB_PAGE); libRefresh(); }
async function libOpenWork(id) { libOpenId = id; await libRefresh(); scrollTo(0, 0); }
function libClose() { libOpenId = null; T.libraryDetail = null; render(); }

async function libImport() {
  const file = $("#lib-file").files[0];
  if (!file) return alert("Choose a .bib, .ris or .json file first.");
  const r = await fetch(`/api/library/import?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return alert(j.error ?? `HTTP ${r.status}`);
  await libRefresh();
}
async function libAttach(id) {
  const file = $("#lib-attach").files[0];
  if (!file) return alert("Choose a file first.");
  const r = await fetch(`/api/library/attach?id=${id}&name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return alert(j.error ?? `HTTP ${r.status}`);
  if (j.parseError) alert(`The file was kept, but its text could not be read: ${j.parseError}`);
  await libRefresh();
}
function libFetch(ids) { return startTool("/api/library/fetch", ids === "all" ? { all: true } : { ids }, "Looking for free full text…"); }
function libTag(id, tag, remove) { if (!remove && !tag.trim()) return; return libCall("/api/library/tag", { id, tag, remove }); }
function libCollect(id, collection, remove) { if (!remove && !collection.trim()) return; return libCall("/api/library/collection", { id, collection, remove }); }
function libNote(id) { const text = $("#lib-note").value; if (!text.trim()) return alert("Write the note first."); libForm().note = ""; return libCall("/api/library/note", { id, text }); }
function libRemove(id) { const reason = prompt("Remove this work from the library? Nothing is deleted. Why (optional)?"); if (reason === null) return; return libCall("/api/library/remove", { id, reason }); }
function libRestore(id) { return libCall("/api/library/restore", { id }); }
async function libSaveEmail() {
  const key = $("#lib-email").value.trim();
  if (!key) return;
  try { await api("/api/keys", { env: "UNPAYWALL_EMAIL", key }); } catch (e) { return alert(e.message); }
  await libRefresh();
}
