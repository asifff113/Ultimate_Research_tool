// Literature search screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, ...) and registers itself in `views` and `TOOL_LOADERS`.

TOOL_LOADERS["tool:literature"] = async () => { T.literature = await api("/api/literature/state"); };
const litForm = () => (toolForm.lit ??= { mode: "topic", topic: "", dir: "", target: "", openalex: true, arxiv: true, group: false });
function workCard(w, i, list) {
  const links = `${w.url ? `<a href="${esc(w.url)}" target="_blank" rel="noreferrer">Open</a>` : ""}${w.openAccess ? ` · <a href="${esc(w.openAccess)}" target="_blank" rel="noreferrer">Free copy</a>` : ""}`;
  return `<div class="work"><label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="checkbox" class="${list}-pick" value="${esc(w.id)}" style="width:auto;margin-top:5px">
    <div style="flex:1"><div class="t">${w.retracted ? '<span class="badge remote">retracted</span> ' : ""}${esc(w.title)}</div>
    <div class="muted" style="font-size:13px">${esc(w.authors.slice(0, 4).join(", "))}${w.authors.length > 4 ? " et al." : ""} · ${esc(w.year)}${w.venue ? ` · ${esc(w.venue)}` : ""}${w.citations >= 0 ? ` · cited ${w.citations}×` : ""} · ${esc(w.sources.join(" + "))}${w.foundBy.some((x) => /^C\d+$/.test(x)) ? ` · for claim ${esc(w.foundBy.join(", "))}` : ""}</div>
    ${w.abstract ? `<details><summary class="muted" style="cursor:pointer;font-size:13px">Abstract</summary><div style="font-size:14px">${esc(w.abstract)}</div></details>` : ""}<div style="font-size:13px">${links}</div></div></label></div>`;
}
const paperTargets = (selected) => H.projects.map((x) => `<option value="${esc(x.dir)}" ${x.dir === selected ? "selected" : ""}>${esc(x.title)}</option>`).join("");
views["tool:literature"] = () => {
  const data = T.literature;
  if (!data) return `<div class="card empty">Loading…</div>`;
  const f = litForm();
  const s = data.search;
  const byId = new Map((s?.works ?? []).map((w) => [w.id, w]));
  const results = !s ? "" : `<div class="card"><h2>${plural(s.works.length, "work")}</h2>
    <p class="muted">Searched for ${s.queries.map((q) => `“${esc(q.words)}”${/^C\d+$/.test(q.label) ? ` (claim ${esc(q.label)})` : ""}`).join(", ")}. Grouped by ${esc(s.groupedBy)}.</p>
    ${s.notes.map((n) => `<div class="problem">${esc(n)}</div>`).join("")}
    <div class="row" style="position:sticky;top:52px;background:var(--panel);padding:8px 0;z-index:2"><button onclick="keepWorks()">Add ticked to reading list</button>
      ${H.projects.length ? `<span class="muted">or add to the references of</span><select id="lit-target" style="max-width:320px">${paperTargets(f.target || f.dir)}</select><button class="primary" onclick="addToBib('found')">Add to refs.bib</button>` : ""}</div>
    ${s.themes.map((t) => `<h3 class="rule">${esc(t.name)} <span class="muted">${t.works.length}</span></h3>${t.works.map((id) => byId.get(id)).filter(Boolean).map((w) => workCard(w, 0, "found")).join("")}`).join("")}</div>`;
  const list = data.reading.items;
  const reading = `<div class="card"><div class="row"><h2 style="margin:0">Reading list: ${list.length}</h2><div class="spacer"></div>${list.length ? '<a class="dl" href="/api/literature/reading.bib">Download .bib</a>' : ""}</div>
    ${list.length ? `<div class="row" style="margin:8px 0">${H.projects.length ? `<select id="lit-target-r" style="max-width:320px">${paperTargets(f.target || f.dir)}</select><button onclick="addToBib('read')">Add ticked to refs.bib</button>` : ""}<button onclick="dropWorks()">Remove ticked</button></div>
      ${list.map((x, i) => `<div style="opacity:${x.read ? 0.65 : 1}">${workCard(x.work, i, "read")}<div class="row" style="margin:0 0 8px 28px"><label class="row" style="gap:6px;font-size:13px;cursor:pointer"><input type="checkbox" style="width:auto" ${x.read ? "checked" : ""} onchange="noteWork(${i},{read:this.checked})"> read</label><input style="max-width:520px" placeholder="Your note" value="${esc(x.note)}" onchange="noteWork(${i},{note:this.value})"></div></div>`).join("")}` : '<p class="muted">Tick works in the results and add them here.</p>'}</div>`;
  const mine = H.projects;
  return `<div class="card"><h2>Find and map related work</h2>
    <div class="seg"><button class="${f.mode === "topic" ? "on" : ""}" onclick="setLit('mode','topic')">A topic</button><button class="${f.mode === "claims" ? "on" : ""}" onclick="setLit('mode','claims')" ${mine.length ? "" : "disabled"}>The claims of a paper</button></div>
    ${f.mode === "topic" ? `<input id="lit-topic" value="${esc(f.topic)}" placeholder="e.g. remote work burnout teachers" onkeydown="if(event.key==='Enter')runSearch()">` : `<select id="lit-dir">${paperTargets(f.dir)}</select><div class="hint">Searches for the claims in the paper's claim list, those without a source first.</div>`}
    <div class="row" style="margin-top:12px"><label class="row" style="gap:6px"><input type="checkbox" id="lit-openalex" style="width:auto" ${f.openalex ? "checked" : ""}> OpenAlex</label><label class="row" style="gap:6px"><input type="checkbox" id="lit-arxiv" style="width:auto" ${f.arxiv ? "checked" : ""}> arXiv</label>
      <label class="row" style="gap:6px"><input type="checkbox" id="lit-group" style="width:auto" ${f.group ? "checked" : ""} onchange="setLit('group',this.checked)"> Let a model name the themes</label></div>
    ${f.group ? `<div style="margin-top:10px">${toolModelPicker("lit")}</div>` : ""}
    <p class="hint">Searching sends only the search words to <strong>api.openalex.org</strong> and <strong>export.arxiv.org</strong>${data.openalexKey ? ", with your OpenAlex key" : ""}. ${data.openalexKey ? "" : 'Without a key OpenAlex allows a small daily amount shared by your network; you can save your own free key here: <input type="password" id="lit-key" placeholder="OPENALEX_API_KEY" style="max-width:240px" autocomplete="off"> <button class="small" onclick="saveOpenAlexKey()">Save</button>'}</p>
    <div class="row"><button data-busy class="primary big" onclick="runSearch()">Search</button></div></div>${results}${reading}`;
};
function setLit(key, value) { saveToolForms(); litForm()[key] = value; render(); }
async function runSearch() {
  saveToolForms();
  const f = litForm();
  const sources = [f.openalex && "openalex", f.arxiv && "arxiv"].filter(Boolean);
  if (!sources.length) return alert("Choose at least one source.");
  await startTool("/api/literature/search", { ...(f.mode === "claims" ? { dir: f.dir, fromClaims: true } : { topic: f.topic }), sources, useModel: f.group, model: f.group ? f.model : undefined }, "Searching…");
}
const ticked = (list) => [...document.querySelectorAll(`.${list}-pick:checked`)].map((x) => x.value);
async function litCall(path, body, method) {
  saveToolForms();
  try { const r = await api(path, body, method); T.literature = r; const y = scrollY; render(); scrollTo(0, y); return r; } catch (e) { alert(e.message); }
}
async function keepWorks() { const ids = ticked("found"); if (!ids.length) return alert("Tick some works first."); const r = await litCall("/api/literature/keep", { ids }); if (r) alert(`${plural(r.added, "work")} added to your reading list.`); }
async function dropWorks() { const ids = ticked("read"); if (ids.length) await litCall("/api/literature/item", { ids, remove: true }, "PUT"); }
async function noteWork(i, patch) { await litCall("/api/literature/item", { ids: [T.literature.reading.items[i].work.id], ...patch }, "PUT"); }
async function addToBib(list) {
  const ids = ticked(list);
  if (!ids.length) return alert("Tick some works first.");
  const dir = $(list === "found" ? "#lit-target" : "#lit-target-r").value;
  litForm().target = dir;
  const r = await litCall("/api/literature/bib", { ids, dir });
  if (r) alert(`Added ${plural(r.added.length, "reference")} to refs.bib${r.added.length ? `: ${r.added.map((x) => "@" + x.key).join(", ")}` : ""}.${r.skipped.length ? ` Already there: ${r.skipped.map((x) => "@" + x.key).join(", ")}.` : ""}`);
}
async function saveOpenAlexKey() {
  const key = $("#lit-key").value.trim();
  if (!key) return;
  await api("/api/keys", { env: "OPENALEX_API_KEY", key });
  await loadTool();
  render();
}
