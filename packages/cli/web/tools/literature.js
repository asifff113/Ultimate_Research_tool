// Literature search screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, ...) and registers itself in `views` and `TOOL_LOADERS`.

TOOL_LOADERS["tool:literature"] = async () => { T.literature = await api("/api/literature/state"); };
const litForm = () => (toolForm.lit ??= { mode: "topic", topic: "", dir: "", target: "", group: false, ...Object.fromEntries((T.literature?.sources ?? []).map((x) => [x.id, (T.literature.defaults ?? []).includes(x.id)])) });
const litName = (id) => T.literature?.sources.find((x) => x.id === id)?.name ?? id;
function workCard(w, i, list, extra = "") {
  const free = w.oaUrl || w.openAccess;
  const links = `${w.url ? `<a href="${esc(w.url)}" target="_blank" rel="noreferrer">Open</a>` : ""}${free ? ` · <a href="${esc(free)}" target="_blank" rel="noreferrer">Free copy</a>` : ""}`;
  return `<div class="work"><label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="checkbox" class="${list}-pick" value="${esc(w.id)}" style="width:auto;margin-top:5px">
    <div style="flex:1"><div class="t">${w.retracted ? '<span class="badge remote">retracted</span> ' : ""}${free ? '<span class="badge local" title="A free copy exists">open access</span> ' : ""}${esc(w.title)}</div>
    <div class="muted" style="font-size:13px">${esc(w.authors.slice(0, 4).join(", "))}${w.authors.length > 4 ? " et al." : ""} · ${esc(w.year)}${w.venue ? ` · ${esc(w.venue)}` : ""}${w.citations >= 0 ? ` · cited ${w.citations}×` : ""}${w.oaLicence ? ` · licence ${esc(w.oaLicence)}` : ""}${w.foundBy.some((x) => /^C\d+$/.test(x)) ? ` · for claim ${esc(w.foundBy.filter((x) => /^C\d+$/.test(x)).join(", "))}` : ""}</div>
    ${w.sources.length ? `<div style="font-size:13px">Found by ${w.sources.map((x) => `<span class="tag">${esc(litName(x))}</span>`).join("")}</div>` : ""}${extra}
    ${w.abstract ? `<details><summary class="muted" style="cursor:pointer;font-size:13px">Abstract</summary><div style="font-size:14px">${esc(w.abstract)}</div></details>` : ""}<div style="font-size:13px">${links}</div></div></label></div>`;
}
const paperTargets = (selected) => H.projects.map((x) => `<option value="${esc(x.dir)}" ${x.dir === selected ? "selected" : ""}>${esc(x.title)}</option>`).join("");
/** The buttons that act on the ticked works of one list. */
function litActions(list, f) {
  const k = T.literature.keys;
  return `<div class="row" style="position:sticky;top:52px;background:var(--panel);padding:8px 0;z-index:2">
    <button onclick="keepWorks('${list}')">Add to reading list</button><button class="primary" onclick="toLibrary('${list}')">Add to library</button>
    <button data-busy onclick="findRelatedTo('${list}')" title="Tick one paper">Related papers</button><button data-busy onclick="snowballFrom('${list}')" title="Tick two or more papers">Snowball</button>
    ${k.unpaywall ? `<button data-busy onclick="checkFree('${list}')" title="Looks up the DOIs of the ticked works at Unpaywall">Check free copies</button>` : ""}
    ${H.projects.length ? `<span class="muted">references of</span><select id="lit-target-${list}" style="max-width:260px">${paperTargets(f.target || f.dir)}</select><button onclick="addToBib('${list}')">Add to refs.bib</button>` : ""}</div>`;
}
function litCoverage(data) {
  const c = data.coverage;
  if (!c) return "";
  return `<div class="hint"><strong>Coverage.</strong> ${c.sources.map((x) => (x.error ? `<span class="problem">${esc(x.name)} failed: ${esc(x.error)}</span>` : `${esc(x.name)} ${x.count ?? ""}`)).join(" · ")} · searched ${esc(c.date)}<br>Titles and abstracts only, not full text. A paper that is not here is not in the databases searched on ${esc(c.date)}, which is not the same as not in the literature.</div>`;
}
function litRelated(data, f) {
  const r = data.related;
  if (!r) return "";
  const many = r.seeds.length > 1;
  const items = r.items.map((i) => workCard(i.work, 0, "rel", `${many ? `<div style="font-size:13px"><strong>Linked to ${i.seedCount} of ${r.seeds.length} kept papers</strong></div>` : ""}
    <div class="muted" style="font-size:13px">${i.why.map((w) => esc(w.text)).join("<br>")}</div>
    ${i.contexts.length ? `<div style="font-size:13px"><span class="badge">Semantic Scholar${i.influential ? ", influential" : ""}${i.intents.length ? ": " + esc(i.intents.join(", ")) : ""}</span> ${i.contexts.map((c) => `<blockquote>${esc(c)}</blockquote>`).join("")}</div>` : ""}`)).join("");
  return `<div class="card"><h2>${many ? "Snowball" : "Related papers"}: ${plural(r.items.length, "work")}</h2>
    <p class="muted">${many ? `References and citations of ${r.seeds.length} papers, the ones most of them point to first.` : `Around “${esc(r.seeds[0].title)}”.`} From ${r.sources.map(litName).map(esc).join(" and ")}, ${esc(r.createdAt.slice(0, 10))}. Only the papers' ids were sent.</p>
    ${r.notes.map((n) => `<div class="problem">${esc(n)}</div>`).join("")}
    ${r.items.length ? litActions("rel", f) + items : '<p class="muted">Nothing found in the databases searched on this date.</p>'}</div>`;
}
function litLog(data) {
  const log = data.log;
  return `<div class="card"><div class="row"><h2 style="margin:0">Search log</h2><div class="spacer"></div>${log.length ? '<a class="dl" href="/api/literature/search-log.md">Download for a methods section</a>' : ""}</div>
    ${log.length ? `<table><thead><tr><th>Date</th><th>Sources</th><th>Query</th><th>Results</th><th>After merge</th></tr></thead><tbody>${log.map((e) => `<tr title="${esc(Object.entries(e.filters).map(([k, v]) => `${k}=${v}`).join(", "))}"><td>${esc(e.time.slice(0, 16).replace("T", " "))}</td><td>${esc(e.source)}</td><td>${esc(e.query)}</td><td class="n">${e.resultCount}</td><td class="n">${e.afterMerge}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">Every search and every related-papers lookup is written here, for the methods section of a review.</p>'}</div>`;
}
views["tool:literature"] = () => {
  const data = T.literature;
  if (!data) return `<div class="card empty">Loading…</div>`;
  const f = litForm();
  const s = data.search;
  const byId = new Map((s?.works ?? []).map((w) => [w.id, w]));
  const results = !s ? "" : `<div class="card"><h2>${plural(s.works.length, "work")}</h2>
    <p class="muted">Searched for ${s.queries.map((q) => `“${esc(q.words)}”${/^C\d+$/.test(q.label) ? ` (claim ${esc(q.label)})` : ""}`).join(", ")}. Grouped by ${esc(s.groupedBy)}.</p>
    ${litCoverage(data)}${s.notes.map((n) => `<div class="problem">${esc(n)}</div>`).join("")}
    ${litActions("found", f)}
    ${s.themes.map((t) => `<h3 class="rule">${esc(t.name)} <span class="muted">${t.works.length}</span></h3>${t.works.map((id) => byId.get(id)).filter(Boolean).map((w) => workCard(w, 0, "found")).join("")}`).join("")}</div>`;
  const list = data.reading.items;
  const reading = `<div class="card"><div class="row"><h2 style="margin:0">Reading list: ${list.length}</h2><div class="spacer"></div>${list.length ? '<a class="dl" href="/api/literature/reading.bib">Download .bib</a>' : ""}</div>
    ${list.length ? `${litActions("read", f)}<div class="row" style="margin:8px 0"><button onclick="dropWorks()">Remove ticked</button></div>
      ${list.map((x, i) => `<div style="opacity:${x.read ? 0.65 : 1}">${workCard(x.work, i, "read")}<div class="row" style="margin:0 0 8px 28px"><label class="row" style="gap:6px;font-size:13px;cursor:pointer"><input type="checkbox" style="width:auto" ${x.read ? "checked" : ""} onchange="noteWork(${i},{read:this.checked})"> read</label><input style="max-width:520px" placeholder="Your note" value="${esc(x.note)}" onchange="noteWork(${i},{note:this.value})"></div></div>`).join("")}` : '<p class="muted">Tick works in the results and add them here.</p>'}</div>`;
  const mine = H.projects;
  const k = data.keys;
  const sourceBox = (x) => {
    const locked = x.id === "semanticscholar" && !k.semanticscholar;
    return `<label class="row" style="gap:6px;${locked ? "opacity:.6" : ""}"><input type="checkbox" id="lit-${x.id}" style="width:auto" ${f[x.id] && !locked ? "checked" : ""} ${locked ? "disabled" : ""}> ${esc(x.name)}${locked ? ' <span class="muted">(needs your free key)</span>' : ""}</label>`;
  };
  const keyRow = (env, id, label, have, note) => (have ? "" : `<div class="row" style="margin-top:6px"><span class="muted">${label}</span><input type="password" id="${id}" placeholder="${env}" style="max-width:260px" autocomplete="off"><button class="small" onclick="saveLitKey('${env}','${id}')">Save</button><span class="hint">${note}</span></div>`);
  return `<div class="card"><h2>Find and map related work</h2>
    <div class="seg"><button class="${f.mode === "topic" ? "on" : ""}" onclick="setLit('mode','topic')">A topic</button><button class="${f.mode === "claims" ? "on" : ""}" onclick="setLit('mode','claims')" ${mine.length ? "" : "disabled"}>The claims of a paper</button></div>
    ${f.mode === "topic" ? `<input id="lit-topic" value="${esc(f.topic)}" placeholder="e.g. remote work burnout teachers" onkeydown="if(event.key==='Enter')runSearch()">` : `<select id="lit-dir">${paperTargets(f.dir)}</select><div class="hint">Searches for the claims in the paper's claim list, those without a source first.</div>`}
    <div class="row" style="margin-top:12px">${data.sources.map(sourceBox).join("")}
      <label class="row" style="gap:6px"><input type="checkbox" id="lit-group" style="width:auto" ${f.group ? "checked" : ""} onchange="setLit('group',this.checked)"> Let a model name the themes</label></div>
    ${f.group ? `<div style="margin-top:10px">${toolModelPicker("lit")}</div>` : ""}
    <p class="hint">Searching sends only the search words to the databases ticked (${data.sources.map((x) => `<strong>${esc(x.host)}</strong>`).join(", ")})${k.openalex ? ", with your OpenAlex key" : ""}${k.semanticscholar ? ", and your Semantic Scholar key to it" : ""}. Related papers send only the ids of the papers you start from. Semantic Scholar is never asked without your own key.</p>
    ${keyRow("OPENALEX_API_KEY", "lit-key-oa", "OpenAlex key", k.openalex, "Optional: without a key OpenAlex allows a small daily amount shared by your network.")}
    ${keyRow("SEMANTIC_SCHOLAR_API_KEY", "lit-key-s2", "Semantic Scholar key", k.semanticscholar, "Free from Semantic Scholar. It unlocks that source, recommendations and the sentences that cite a paper.")}
    ${keyRow("UNPAYWALL_EMAIL", "lit-key-up", "Your email for Unpaywall", k.unpaywall, "Unpaywall asks for it with each lookup of free copies. Stored only on this computer.")}
    <div class="row" style="margin-top:12px"><button data-busy class="primary big" onclick="runSearch()">Search</button></div></div>${results}${litRelated(data, f)}${reading}${litLog(data)}`;
};
function setLit(key, value) { saveToolForms(); litForm()[key] = value; render(); }
async function runSearch() {
  saveToolForms();
  const f = litForm();
  const sources = T.literature.sources.map((x) => x.id).filter((id) => f[id] && (id !== "semanticscholar" || T.literature.keys.semanticscholar));
  if (!sources.length) return alert("Choose at least one source.");
  await startTool("/api/literature/search", { ...(f.mode === "claims" ? { dir: f.dir, fromClaims: true } : { topic: f.topic }), sources, useModel: f.group, model: f.group ? f.model : undefined }, "Searching…");
}
const ticked = (list) => [...document.querySelectorAll(`.${list}-pick:checked`)].map((x) => x.value);
async function litCall(path, body, method) {
  saveToolForms();
  try { const r = await api(path, body, method); T.literature = { ...T.literature, ...r }; const y = scrollY; render(); scrollTo(0, y); return r; } catch (e) { alert(e.message); }
}
async function keepWorks(list) { const ids = ticked(list); if (!ids.length) return alert("Tick some works first."); const r = await litCall("/api/literature/keep", { ids }); if (r) alert(`${plural(r.added, "work")} added to your reading list.`); }
async function toLibrary(list) {
  const ids = ticked(list);
  if (!ids.length) return alert("Tick some works first.");
  const r = await litCall("/api/literature/library", { ids });
  if (r) alert(`Library: ${r.library.summary}`);
}
async function findRelatedTo(list) {
  const ids = ticked(list);
  if (ids.length !== 1) return alert("Tick one paper to find its related papers. To start from several, use Snowball.");
  await startTool("/api/literature/related", { ids }, "Finding related papers…");
}
async function snowballFrom(list) {
  const ids = ticked(list);
  if (ids.length < 2) return alert("Tick two or more papers: the references and citations they share come first.");
  await startTool("/api/literature/snowball", { ids }, "Snowballing…");
}
async function checkFree(list) {
  const ids = ticked(list);
  if (!ids.length) return alert("Tick some works first.");
  await startTool("/api/literature/unpaywall", { ids }, "Asking Unpaywall…");
}
async function dropWorks() { const ids = ticked("read"); if (ids.length) await litCall("/api/literature/item", { ids, remove: true }, "PUT"); }
async function noteWork(i, patch) { await litCall("/api/literature/item", { ids: [T.literature.reading.items[i].work.id], ...patch }, "PUT"); }
async function addToBib(list) {
  const ids = ticked(list);
  if (!ids.length) return alert("Tick some works first.");
  const dir = $(`#lit-target-${list}`).value;
  litForm().target = dir;
  const r = await litCall("/api/literature/bib", { ids, dir });
  if (r) alert(`Added ${plural(r.added.length, "reference")} to refs.bib${r.added.length ? `: ${r.added.map((x) => "@" + x.key).join(", ")}` : ""}.${r.skipped.length ? ` Already there: ${r.skipped.map((x) => "@" + x.key).join(", ")}.` : ""}`);
}
async function saveLitKey(env, id) {
  const key = $("#" + id).value.trim();
  if (!key) return;
  await api("/api/keys", { env, key });
  await loadTool();
  render();
}
