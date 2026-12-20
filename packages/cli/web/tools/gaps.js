// Gap finder screen
// A classic script loaded after the page's own, sharing its helpers (api, render, startTool, formFor,
// toolModelPicker, ...). It registers itself in `views` and `TOOL_LOADERS`. Names start with gp.
// Three lists, never mixed: gaps the grid shows (inferred), what the authors state, papers that point different ways.

const GP = { view: "list", id: "", data: null, pick: null, draft: null, suggested: "" };

TOOL_LOADERS["tool:gaps"] = async () => {
  T.gaps = await api("/api/gaps/state");
  if (GP.view === "matrix" && GP.id) {
    try { GP.data = await api(`/api/gaps/get?id=${encodeURIComponent(GP.id)}`); } catch (e) { GP.view = "list"; GP.id = ""; }
  }
};

const gpTitle = (w) => GP.data?.works?.[w]?.title ?? `work ${w}`;
const gpShort = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const gpScope = () => `your matrix of ${plural(GP.data.matrix.works, "paper")}`;

// ---------- the list ----------

function gpListView() {
  const list = T.gaps.matrices;
  return `<div class="card"><h2 style="margin:0">Gap finder</h2>
    <p class="muted">Choose an extraction matrix. You get a grid of what it covers, what the authors say is missing (kept in its own list), and papers that point different ways. Everything is about the papers in your matrix: "no study in your matrix" never means "no study exists".</p>
    ${list.length ? `<table><thead><tr><th>Matrix</th><th>Works</th><th>Columns</th><th>Updated</th></tr></thead><tbody>${list.map((m) => `<tr><td><a href="#" onclick="gpOpen('${m.id}');return false">${esc(m.title)}</a></td><td class="n">${m.works}</td><td class="n">${m.columns}</td><td class="muted">${esc(m.updated.slice(0, 10))}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No matrices yet. Make one in the Extraction matrix tool first.</p>`}</div>`;
}

async function gpOpen(id) {
  GP.id = id; GP.view = "matrix"; GP.pick = null; GP.draft = null; GP.suggested = "";
  GP.data = await api(`/api/gaps/get?id=${encodeURIComponent(id)}`);
  render();
}
async function gpList() { GP.view = "list"; GP.id = ""; GP.data = null; await load(); }

// ---------- choices: axes, wordings, columns ----------

const gpSynText = (list) => list.map((g) => `${g.canonical} = ${g.aliases.join(" | ")}`).join("\n");
const gpSynParse = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [c, a] = l.split("="); return { canonical: c.trim(), aliases: (a ?? "").split("|").map((x) => x.trim()).filter(Boolean) }; }).filter((g) => g.canonical);

function gpChoices() {
  const d = GP.data;
  const s = d.settings;
  const cols = d.matrix.columns;
  const axisOpts = (sel) => `<option value="">(none)</option><option value="year" ${sel === "year" ? "selected" : ""}>Year of the work</option>${cols.map((c) => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("")}`;
  const colOpts = (sel) => `<option value="">(find by name)</option>${cols.map((c) => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("")}`;
  const axes = [0, 1, 2].map((i) => s.axes[i] ?? { column: "", bin: 0 });
  return `<div class="card"><h2>Choose</h2>
    <p class="muted">Two or three axes. A number column or the year can be put in bins (for example 5 gives 2020–2024). The synonym list says which wordings are the same: a value matches a line when it equals or contains one of its words.</p>
    <div class="row">${axes.map((a, i) => `<span><label class="muted">Axis ${i + 1}${i === 2 ? " (optional)" : ""}</label><br><select id="gp-ax-${i}">${axisOpts(a.column)}</select> <input id="gp-bin-${i}" type="number" min="0" style="width:70px" placeholder="bin" value="${a.bin || ""}" title="Bin size for numbers and years; empty for none"></span>`).join("")}</div>
    <label class="muted">Synonyms, one line each: <code>name = wording | wording</code></label>
    <textarea id="gp-syn" rows="4" style="width:100%" placeholder="students = undergraduates | pupils">${esc(gpSynText(s.synonyms))}${GP.suggested ? `\n${esc(GP.suggested)}` : ""}</textarea>
    ${GP.suggested ? `<p class="hint">The last lines were suggested by a model. They are not saved yet: delete the ones you disagree with, then press Apply.</p>` : ""}
    <details><summary class="muted">Columns for "papers that point different ways"</summary><div class="row" style="margin-top:8px">
      <span><label class="muted">Population</label><br><select id="gp-pop">${colOpts(s.populationColumn)}</select></span>
      <span><label class="muted">Outcome</label><br><select id="gp-out">${colOpts(s.outcomeColumn)}</select></span>
      <span><label class="muted">Effect</label><br><select id="gp-eff">${colOpts(s.effectColumn)}</select></span>
      <span><label class="muted">Interval (optional)</label><br><select id="gp-ci">${colOpts(s.ciColumn)}</select></span></div></details>
    <div class="row" style="margin-top:10px"><button class="primary" data-busy onclick="gpApply()">Apply</button>
      <select id="gp-suggest-col"><option value="">Suggest wordings for…</option>${cols.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select><button data-busy onclick="gpSuggest()">Ask a model</button></div>
    ${d.gridError ? `<p class="hint" style="color:var(--warn)">${esc(d.gridError)}</p>` : ""}</div>`;
}

async function gpApply() {
  const d = GP.data;
  const axes = [0, 1, 2].map((i) => ({ column: $(`#gp-ax-${i}`).value, bin: Number($(`#gp-bin-${i}`).value) || 0 })).filter((a) => a.column).map((a) => ({ column: a.column, ...(a.bin ? { bin: a.bin } : {}) }));
  if (axes.length === 1 || axes.length > 3) return alert("Choose two or three axes.");
  try {
    await api("/api/gaps/settings", { id: GP.id, axes, synonyms: gpSynParse($("#gp-syn").value), populationColumn: $("#gp-pop").value, outcomeColumn: $("#gp-out").value, effectColumn: $("#gp-eff").value, ciColumn: $("#gp-ci").value });
  } catch (e) { return alert(e.message); }
  GP.suggested = "";
  GP.pick = null;
  await gpOpen(GP.id);
}

async function gpSuggest() {
  const col = $("#gp-suggest-col").value;
  if (!col) return alert("Choose a column first.");
  saveToolForms();
  const f = formFor("gp");
  try {
    const r = await api("/api/gaps/suggest", { id: GP.id, what: "synonyms", column: col, model: f.model });
    GP.data.settings.synonyms = gpSynParse($("#gp-syn").value);
    GP.suggested = gpSynText(r.synonyms);
    if (!GP.suggested) alert("The model found no values that belong together.");
  } catch (e) { return alert(e.message); }
  render();
}

// ---------- the grid ----------

function gpHeat() {
  const g = GP.data.grid;
  if (!g) return `<div class="card"><h2>Grid</h2><p class="muted">Choose two or three axes above and press Apply.</p></div>`;
  const [a, b, c] = g.axes;
  const max = Math.max(1, ...g.cells.map((x) => x.count));
  const zs = c ? c.values : [null];
  const cell = (x, y, z) => g.cells.find((k) => k.keys[0] === x.key && k.keys[1] === y.key && (!z || k.keys[2] === z.key));
  const td = (k) => { const alpha = k.count ? 0.15 + 0.7 * (k.count / max) : 0; const gap = k.count <= 1; return `<td class="n" style="cursor:pointer;text-align:center;background:${k.count ? `color-mix(in srgb, var(--accent) ${Math.round(alpha * 100)}%, transparent)` : "transparent"};${gap ? "border:1px dashed var(--warn);" : ""}" onclick="gpCell(${JSON.stringify(k.keys).replace(/"/g, "&quot;")})" title="${esc(k.labels.join(" × "))}: ${k.count}">${k.count}</td>`; };
  const tables = zs.map((z) => `${z ? `<h3>${esc(c.name)} = ${esc(z.label)}</h3>` : ""}<div style="overflow-x:auto"><table><thead><tr><th>${esc(a.name)} ↓ / ${esc(b.name)} →</th>${b.values.map((y) => `<th>${esc(y.label)}</th>`).join("")}</tr></thead><tbody>${a.values.map((x) => `<tr><td><strong>${esc(x.label)}</strong></td>${b.values.map((y) => td(cell(x, y, z))).join("")}</tr>`).join("")}</tbody></table></div>`).join("");
  return `<div class="card"><div class="row"><h2 style="margin:0">Grid: ${esc(g.axes.map((x) => x.name).join(" × "))}</h2><div class="spacer"></div>
      <a class="dl" href="/api/gaps/export.csv?id=${encodeURIComponent(GP.id)}&part=grid">Export grid CSV</a><a class="dl" href="/api/gaps/export.md?id=${encodeURIComponent(GP.id)}">Export Markdown (all lists)</a></div>
    <p class="muted">${esc(g.coverage)}</p>${tables}<p class="hint">Dashed cells hold zero or one study. Click a cell to see its papers.</p>${GP.pick ? gpPick() : ""}</div>`;
}

function gpCell(keys) {
  const g = GP.data.grid;
  GP.pick = g.cells.find((k) => JSON.stringify(k.keys) === JSON.stringify(keys));
  render();
}
function gpPick() {
  const k = GP.pick;
  return `<div class="card"><strong>${esc(k.labels.join(" × "))}</strong>: ${plural(k.count, "paper")} in ${gpScope()}${k.count ? `<ul>${k.works.map((w) => `<li>${esc(gpTitle(w))} <span class="muted">${esc(GP.data.works[w]?.year ?? "")}</span></li>`).join("")}</ul>` : `<p class="muted">No paper in your matrix has this combination.</p>`}</div>`;
}

function gpGaps() {
  const g = GP.data.grid;
  if (!g) return "";
  return `<div class="card"><h2>Gaps shown by the grid <span class="badge">inferred from your matrix</span></h2>
    <p class="muted">Cells with zero or one study. They say what ${gpScope()} holds, not what has been studied elsewhere. A gap you cite needs a search of your own.</p>
    ${g.gaps.length ? g.gaps.map((x) => `<div style="padding:8px 0;border-top:1px solid var(--line)"><strong>${esc(x.text)}</strong>
      <div class="muted" style="font-size:13px">${x.along.map((a) => `${esc(a.axis)} = ${esc(a.value)}: ${plural(a.works.length, "paper")}`).join(" · ")}</div>
      ${x.count === 1 ? `<div class="muted" style="font-size:13px">The one study: ${esc(gpTitle(x.works[0]))}</div>` : ""}
      ${x.mightFill.length ? `<div class="muted" style="font-size:13px">Might fill it (a value is unknown): ${x.mightFill.map((w) => esc(gpTitle(w))).join("; ")}</div>` : ""}</div>`).join("") : `<p class="muted">No cell holds zero or one study.</p>`}
    ${g.unknown.length ? `<details style="margin-top:10px"><summary class="muted">Unknown, not counted (${g.unknown.length})</summary><ul>${g.unknown.map((u) => `<li>${esc(gpTitle(u.workId))} <span class="muted">${esc(u.missing.map((x) => `${x.axis}: ${x.reason}`).join("; "))}</span></li>`).join("")}</ul></details>` : ""}</div>`;
}

// ---------- stated by the authors ----------

function gpStated() {
  const s = GP.data.stated;
  const f = formFor("gp");
  const head = `<h2>Stated by the authors <span class="badge local">their words</span></h2>`;
  if (s.source === "none") return `<div class="card">${head}<p class="muted">This matrix has no column for limitations or future work. Add the "limitations" preset to the matrix, or ask a model to quote them: each quote is checked against the paper, and one that is not there is dropped.</p>
    ${toolModelPicker("gp")}<p class="hint">${f.model && f.model.provider && !/^(ollama|lmstudio|jan|llamacpp|vllm)$/.test(f.model.provider) ? "A remote model receives passages of your papers." : "Passages of your papers go to the model you choose; with a local model nothing leaves this computer."}</p>
    <button data-busy class="primary" onclick="gpQuote()">Quote limitations with a model</button></div>`;
  return `<div class="card">${head}
    <div class="row"><p class="muted" style="margin:0">${s.source === "column" ? `From the matrix column: ${esc(s.columns.join(", "))}.` : `Quoted by ${esc(s.quoted?.model ?? "a model")} on ${esc((s.quoted?.time ?? "").slice(0, 10))}; ${s.quoted?.dropped ?? 0} dropped because the quote was not in the paper.`} Nothing here is inferred.</p><div class="spacer"></div><a class="dl" href="/api/gaps/export.csv?id=${encodeURIComponent(GP.id)}&part=stated">Export CSV</a></div>
    ${s.groups.length ? s.groups.map((g) => `<h3>${esc(g.theme)} <span class="muted">(${g.items.length})</span></h3>${g.items.map((i) => `<blockquote>${i.quote ? `“${esc(i.quote)}”` : `${esc(i.text)} <span class="badge revise">typed by you</span>`}<div class="muted">${esc(i.kind)} · ${esc(gpTitle(i.workId))}${i.section ? `, ${esc(i.section)}` : ""}${i.page ? `, page ${i.page}` : ""}</div></blockquote>`).join("")}`).join("") : `<p class="muted">No limitations or future work in the matrix.</p>`}
    ${s.source === "quoted" ? `<div style="margin-top:10px">${toolModelPicker("gp")}<button data-busy onclick="gpQuote()">Quote again</button></div>` : ""}</div>`;
}
async function gpQuote() {
  saveToolForms();
  await startTool("/api/gaps/quote", { id: GP.id, model: formFor("gp").model }, "Starting…");
}

// ---------- papers that point different ways ----------

function gpContra() {
  const r = GP.data.contradictions;
  const pairs = r.groups.filter((g) => g.pairs.length);
  return `<div class="card"><div class="row"><h2 style="margin:0">Papers that point different ways <span class="badge">found by rule</span></h2><div class="spacer"></div><a class="dl" href="/api/gaps/export.csv?id=${encodeURIComponent(GP.id)}&part=contradictions">Export CSV</a></div>
    <p class="muted">${esc(r.coverage)} The rule reads each effect's sign and interval as the matrix has it; it cannot see which way a paper coded its groups, so read both papers before you say they disagree.</p>
    ${pairs.length ? pairs.map((g) => `<h3>${esc(g.population)} × ${esc(g.outcome)}</h3>${g.pairs.map((p) => `<div style="padding:8px 0;border-top:1px solid var(--line)"><span class="badge ${p.kind === "opposite" ? "remote" : ""}">${esc(p.kind)}</span>${[p.a, p.b].map((x) => `<blockquote>${x.quote ? `“${esc(x.quote)}”` : esc(x.effect)}<div class="muted">${esc(gpTitle(x.workId))} · effect: ${esc(x.effect)}${x.context.length ? ` · ${x.context.map((c) => `${esc(c.column)}: ${esc(gpShort(c.value, 70))}`).join(" · ")}` : ""}</div></blockquote>`).join("")}</div>`).join("")}`).join("") : (r.needs.length ? "" : `<p class="muted">No pair points different ways. Wordings that differ do not match: use the synonym list above to say which populations and outcomes are the same.</p>`)}</div>`;
}

function gpMatrixView() {
  const d = GP.data;
  if (!d) return `<div class="card empty">Loading…</div>`;
  return `<div class="card"><div class="row"><button onclick="gpList()">← All matrices</button><h2 style="margin:0">${esc(d.matrix.title)}</h2></div>
    <p class="muted">${plural(d.matrix.works, "paper")}, ${plural(d.matrix.columns.length, "column")}. Only cells that were extracted, ticked or typed count; "not found" and dropped cells are counted apart as unknown.</p></div>
    ${gpChoices()}${gpHeat()}${gpGaps()}${gpStated()}${gpContra()}`;
}

views["tool:gaps"] = () => {
  if (!T.gaps) return `<div class="card empty">Loading…</div>`;
  return GP.view === "matrix" ? gpMatrixView() : gpListView();
};
