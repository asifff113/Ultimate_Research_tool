// Statistics screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render, esc, $, ...)
// and registers itself in `views` and `TOOL_LOADERS`. Names start with st. Everything is computed on this computer.

const ST = {
  mode: "describe",
  src: { from: "paper", dir: "", file: "", text: "" },
  cols: null, // { columns, rows, preview } once the data has been read
  f: { // the form
    describe: { columns: [], by: "" },
    test: { test: "", value: "", group: "", x: "", y: "", alpha: "0.05", yates: false },
    meta: { measure: "RR", map: {}, label: "", subgroup: "", model: "random", tau: "REML", ci: "wald", level: "0.95", piDf: "k-2", variance: "unequal", loo: false },
  },
  out: null,
  save: { dir: "", name: "", done: null },
};

TOOL_LOADERS["tool:statistics"] = async () => {
  T.statistics = await api("/api/statistics/state");
  if (!ST.src.dir && T.statistics.papers.length) ST.src.dir = T.statistics.papers[0].dir;
};

const stPaper = () => T.statistics.papers.find((p) => p.dir === ST.src.dir);
const stSource = () => (ST.src.from === "paste" ? { text: ST.src.text } : { dir: ST.src.dir, file: ST.src.file });
const stOpts = (names, selected, blank = "(choose)") => `<option value="">${blank}</option>${names.map((n) => `<option value="${esc(n)}" ${n === selected ? "selected" : ""}>${esc(n)}</option>`).join("")}`;
const stNames = (numeric) => (ST.cols?.columns ?? []).filter((c) => numeric === undefined || c.numeric === numeric).map((c) => c.name);

/** Copies what is typed into the form back into ST, so drawing the page again keeps it. */
function stRead() {
  const v = (id) => $(`#${id}`)?.value;
  if ($("#st-text")) ST.src.text = v("st-text");
  if ($("#st-dir")) ST.src.dir = v("st-dir");
  if ($("#st-file")) ST.src.file = v("st-file");
  const d = ST.f.describe, t = ST.f.test, m = ST.f.meta;
  if ($("#st-d-by")) { d.by = v("st-d-by"); d.columns = [...document.querySelectorAll(".st-d-col:checked")].map((e) => e.value); }
  for (const k of ["test", "value", "group", "x", "y", "alpha"]) if ($(`#st-t-${k}`)) t[k] = v(`st-t-${k}`);
  if ($("#st-t-yates")) t.yates = $("#st-t-yates").checked;
  for (const k of ["measure", "label", "subgroup", "model", "tau", "ci", "level", "piDf", "variance"]) if ($(`#st-m-${k}`)) m[k] = v(`st-m-${k}`);
  if ($("#st-m-loo")) m.loo = $("#st-m-loo").checked;
  for (const e of document.querySelectorAll(".st-m-map")) m.map[e.dataset.key] = e.value;
  if ($("#st-s-dir")) ST.save.dir = v("st-s-dir");
  if ($("#st-s-name")) ST.save.name = v("st-s-name");
}
function stSet(key, value) { stRead(); if (key === "from") { ST.src.from = value; ST.cols = null; ST.out = null; } else if (key === "mode") { ST.mode = value; ST.out = null; } render(); }
function stPaperChanged() { stRead(); ST.src.file = ""; ST.cols = null; ST.out = null; render(); }

async function stReadColumns() {
  stRead();
  try { ST.cols = await api("/api/statistics/columns", stSource()); } catch (e) { return alert(e.message); }
  ST.out = null;
  render();
}

function stDataCard() {
  const t = T.statistics, p = stPaper();
  const files = p?.files ?? [];
  return `<div class="card"><h2>1. Data</h2>
    <div class="seg"><button class="${ST.src.from === "paper" ? "on" : ""}" onclick="stSet('from','paper')">A paper's results folder</button><button class="${ST.src.from === "paste" ? "on" : ""}" onclick="stSet('from','paste')">Paste a CSV</button></div>
    ${ST.src.from === "paper"
      ? `<div class="row" style="margin-top:8px"><select id="st-dir" onchange="stPaperChanged()">${t.papers.map((x) => `<option value="${esc(x.dir)}" ${x.dir === ST.src.dir ? "selected" : ""}>${esc(x.title)}</option>`).join("") || '<option value="">No papers yet</option>'}</select>
        <select id="st-file" ${files.length ? "" : "disabled"}>${files.length ? stOpts(files, ST.src.file, "(choose a file)") : "<option>No .csv in this paper's results folder</option>"}</select>
        <button onclick="stReadColumns()" ${files.length ? "" : "disabled"}>Read columns</button></div>`
      : `<textarea class="paste" id="st-text" style="margin-top:8px;min-height:140px" placeholder="Paste a CSV with a header row.">${esc(ST.src.text)}</textarea><div class="row" style="margin-top:6px"><button onclick="stReadColumns()">Read columns</button></div>`}
    ${ST.cols ? `<p class="muted" style="margin-top:10px">${plural(ST.cols.rows, "row")}, ${plural(ST.cols.columns.length, "column")}. Numeric columns are marked #; empty cells count as missing.</p>
      <div style="overflow-x:auto"><table><thead><tr>${ST.cols.columns.map((c) => `<th>${c.numeric ? "# " : ""}${esc(c.name)}${c.missing ? ` <span class="muted">(${c.missing} missing)</span>` : ""}</th>`).join("")}</tr></thead><tbody>${ST.cols.preview.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : ""}
    <p class="hint">Your data stays on this computer: nothing on this page is sent anywhere.</p></div>`;
}

function stDescribeForm() {
  const d = ST.f.describe;
  return `<p class="muted">Mean, SD, median, quartiles, range and missing values for each numeric column, and counts for the others.</p>
    <div class="row" style="gap:14px">${stNames().map((n) => `<label class="row" style="gap:4px;cursor:pointer"><input type="checkbox" class="st-d-col" style="width:auto" value="${esc(n)}" ${d.columns.includes(n) ? "checked" : ""}>${esc(n)}</label>`).join("")}</div>
    <p class="hint">None ticked means every column.</p>
    <label class="muted">Describe within the groups of</label> <select id="st-d-by">${stOpts(stNames(), d.by, "(no grouping)")}</select>`;
}

function stTestForm() {
  const t = ST.f.test, info = T.statistics.tests;
  const needs = t.test ? info[t.test].needs : "";
  const groupTest = ["welch", "student", "mann-whitney", "anova", "welch-anova", "kruskal"].includes(t.test);
  const pairTest = ["paired", "pearson", "spearman"].includes(t.test);
  const catTest = ["chi-square", "fisher"].includes(t.test);
  return `<p class="muted">You choose the test: nothing is picked for you. Each result names the test, runs its assumption checks and says when to use another test.</p>
    <div class="row"><select id="st-t-test" onchange="stRead();render()"><option value="">Choose a test…</option>${Object.entries(info).map(([k, v]) => `<option value="${k}" ${k === t.test ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select>
      <label class="muted">Significance level</label><input id="st-t-alpha" style="width:70px" value="${esc(t.alpha)}"></div>
    ${t.test ? `<p class="hint">Needs: ${esc(needs)}.</p>` : ""}
    ${groupTest ? `<div class="row"><label class="muted">Value</label><select id="st-t-value">${stOpts(stNames(true), t.value)}</select><label class="muted">Group</label><select id="st-t-group">${stOpts(stNames(), t.group)}</select></div>` : ""}
    ${pairTest ? `<div class="row"><label class="muted">First column</label><select id="st-t-x">${stOpts(stNames(true), t.x)}</select><label class="muted">Second column</label><select id="st-t-y">${stOpts(stNames(true), t.y)}</select></div>` : ""}
    ${catTest ? `<div class="row"><label class="muted">First variable</label><select id="st-t-x">${stOpts(stNames(), t.x)}</select><label class="muted">Second variable</label><select id="st-t-y">${stOpts(stNames(), t.y)}</select>
      ${t.test === "chi-square" ? `<label class="row" style="gap:4px"><input type="checkbox" id="st-t-yates" style="width:auto" ${t.yates ? "checked" : ""}>Yates' continuity correction (2 x 2)</label>` : ""}</div>` : ""}`;
}

const ST_FIELDS = {
  OR: [["a", "Events, treatment"], ["b", "Non-events, treatment"], ["c", "Events, control"], ["d", "Non-events, control"], ["n1", "Size, treatment (instead of non-events)"], ["n2", "Size, control (instead of non-events)"]],
  MD: [["m1", "Mean, group 1"], ["sd1", "SD, group 1"], ["n1", "n, group 1"], ["m2", "Mean, group 2"], ["sd2", "SD, group 2"], ["n2", "n, group 2"]],
  GEN: [["yi", "Effect"], ["vi", "Variance"], ["sei", "Standard error (instead of variance)"]],
};
const stFieldsFor = (m) => (m === "OR" || m === "RR" || m === "RD" ? ST_FIELDS.OR : m === "MD" || m === "SMD" ? ST_FIELDS.MD : ST_FIELDS.GEN);

function stMetaForm() {
  const m = ST.f.meta, t = T.statistics;
  const sel = (id, opts, cur) => `<select id="st-m-${id}">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  return `<p class="muted">One row per study. Choose the effect measure, then the columns that hold its numbers.</p>
    <div class="row"><label class="muted">Measure</label><select id="st-m-measure" onchange="stRead();render()">${Object.entries(t.measures).map(([k, v]) => `<option value="${k}" ${k === m.measure ? "selected" : ""}>${k}: ${esc(v.label)}</option>`).join("")}</select></div>
    <p class="hint">Needs: ${esc(t.measures[m.measure].needs)}</p>
    <div class="row">${stFieldsFor(m.measure).map(([k, l]) => `<span><label class="muted">${esc(l)}</label><br><select class="st-m-map" data-key="${k}">${stOpts(stNames(true), m.map[k])}</select></span>`).join("")}</div>
    <div class="row" style="margin-top:8px"><span><label class="muted">Study name column</label><br><select id="st-m-label">${stOpts(stNames(), m.label, "(row numbers)")}</select></span>
      <span><label class="muted">Subgroup column</label><br><select id="st-m-subgroup">${stOpts(stNames(), m.subgroup, "(none)")}</select></span></div>
    <h3 style="margin-top:12px">Method</h3>
    <div class="row"><span><label class="muted">Model</label><br>${sel("model", [["random", "Random effects"], ["fixed", "Fixed effect"]], m.model)}</span>
      <span><label class="muted">tau² estimator</label><br>${sel("tau", t.tauMethods.map((x) => [x, x === "REML" ? "REML (default)" : x]), m.tau)}</span>
      <span><label class="muted">Confidence interval</label><br>${sel("ci", [["wald", "Wald (normal)"], ["hksj", "Hartung-Knapp (HKSJ)"], ["hksj-modified", "Modified HKSJ"]], m.ci)}</span>
      <span><label class="muted">Level</label><br><input id="st-m-level" style="width:70px" value="${esc(m.level)}"></span>
      <span><label class="muted">Prediction interval df</label><br>${sel("piDf", [["k-2", "k - 2 (Higgins 2009)"], ["k-1", "k - 1"], ["z", "normal"]], m.piDf)}</span>
      ${m.measure === "MD" ? `<span><label class="muted">Variance of the difference</label><br>${sel("variance", [["unequal", "unequal (SD per group)"], ["pooled", "pooled SD"]], m.variance)}</span>` : ""}
      <label class="row" style="gap:4px;align-self:flex-end"><input type="checkbox" id="st-m-loo" style="width:auto" ${m.loo ? "checked" : ""}>Leave-one-out</label></div>
    <p class="hint">The Hartung-Knapp interval is refused for one study, and Egger's test and the funnel plot for fewer than 10 studies, with the reason.</p>`;
}

function stAnalysisCard() {
  if (!ST.cols) return `<div class="card"><h2>2. Analysis</h2><p class="muted">Read the columns of your data first.</p></div>`;
  const tabs = [["describe", "Describe"], ["test", "Test"], ["meta", "Meta-analysis"]];
  return `<div class="card"><h2>2. Analysis</h2>
    <div class="seg">${tabs.map(([k, l]) => `<button class="${ST.mode === k ? "on" : ""}" onclick="stSet('mode','${k}')">${l}</button>`).join("")}</div>
    <div style="margin-top:10px">${ST.mode === "describe" ? stDescribeForm() : ST.mode === "test" ? stTestForm() : stMetaForm()}</div>
    <div class="row" style="margin-top:12px"><button class="primary" onclick="stRun()">Run</button></div></div>`;
}

function stSpec() {
  const f = ST.f;
  if (ST.mode === "describe") return { columns: f.describe.columns, by: f.describe.by || undefined };
  if (ST.mode === "test") {
    const t = f.test;
    if (!t.test) throw new Error("Choose a test first. The tool never picks one for you.");
    const alpha = Number(t.alpha);
    if (!(alpha > 0 && alpha < 1)) throw new Error("The significance level must be between 0 and 1, for example 0.05.");
    return { test: t.test, value: t.value || undefined, group: t.group || undefined, x: t.x || undefined, y: t.y || undefined, alpha, yates: t.yates };
  }
  const m = f.meta;
  const columns = Object.fromEntries(Object.entries(m.map).filter(([k, v]) => v && stFieldsFor(m.measure).some(([x]) => x === k)));
  return { measure: m.measure, columns, label: m.label || undefined, subgroup: m.subgroup || undefined, model: m.model, tauMethod: m.tau, ci: m.ci, level: Number(m.level), predictionDf: m.piDf, variance: m.variance, leaveOneOut: m.loo };
}

async function stRun() {
  stRead();
  try { ST.out = await api("/api/statistics/analyze", { source: stSource(), kind: ST.mode, spec: stSpec() }); } catch (e) { return alert(e.message); }
  ST.save.name = ST.out.name;
  ST.save.done = null;
  render();
}

async function stSave() {
  stRead();
  try { ST.save.done = (await api("/api/statistics/analyze", { source: stSource(), kind: ST.mode, spec: stSpec(), save: { dir: ST.save.dir, name: ST.save.name } })).saved; } catch (e) { return alert(e.message); }
  render();
}

const stNum = (v, d = 4) => (v === null || v === undefined || !Number.isFinite(v) ? "" : String(+Number(v).toPrecision(d)));

function stAssumptions(r) {
  if (!r?.assumptions?.length) return "";
  return `<h3>Assumption checks</h3><table><thead><tr><th>Check</th><th>Group</th><th>Test</th><th class="n">Statistic</th><th class="n">p</th><th>Result</th></tr></thead><tbody>${r.assumptions.map((a) => `<tr><td>${esc(a.name)}</td><td>${esc(a.group ?? "")}</td><td>${esc(a.test)}</td><td class="n">${stNum(a.statistic)}</td><td class="n">${a.p === null ? "" : a.p < 0.001 ? "< 0.001" : a.p.toFixed(3)}</td><td>${a.passed === false ? `<span class="badge remote">problem</span> ` : a.passed === true ? `<span class="badge local">ok</span> ` : ""}${esc(a.note)}</td></tr>`).join("")}</tbody></table>`;
}

function stOutCard() {
  const o = ST.out;
  if (!o) return "";
  const papers = T.statistics.papers;
  return `<div class="card"><h2>3. Result: ${esc(o.title)}</h2>
    ${o.summary.filter((l) => !/^(Check,|Alternative:)/.test(l)).map((l) => `<p style="margin:4px 0">${esc(l)}</p>`).join("")}
    ${o.warnings.map((w) => `<div class="hint" style="color:var(--warn)">${esc(w)}</div>`).join("")}
    ${o.kind === "test" && o.result.suggestion && o.result.warnings.length ? `<div class="hint" style="color:var(--warn)"><strong>Another test to consider:</strong> ${esc(o.result.suggestion)}</div>` : ""}
    ${o.kind === "test" ? stAssumptions(o.result) : ""}
    ${o.figures.map((f) => `<div style="margin-top:12px;max-width:100%;overflow-x:auto">${f.svg}<div class="muted" style="font-size:12px">${esc(f.caption)}</div></div>`).join("")}
    <h3 style="margin-top:14px">Table for the writer</h3><div style="overflow-x:auto"><table><thead><tr>${o.table.header.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${o.table.rows.map((r) => `<tr>${r.map((v, i) => `<td ${i ? 'class="n"' : ""}>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="hint">Save it to a paper and the writer can cite any cell as {{${esc(ST.save.name || o.name)}.row.column}}, for example {{${esc(ST.save.name || o.name)}.${esc(o.table.rows[0]?.[0] ? o.table.rows[0][0].toLowerCase().replace(/[^a-z0-9]+/g, "_") : "row")}.${esc(o.table.header[1] ?? "column")}}}.</p>
    <div class="row"><select id="st-s-dir">${papers.map((x) => `<option value="${esc(x.dir)}" ${x.dir === (ST.save.dir || ST.src.dir) ? "selected" : ""}>${esc(x.title)}</option>`).join("")}</select>
      <input id="st-s-name" style="width:220px" value="${esc(ST.save.name)}" placeholder="table name"><button class="primary" onclick="stSave()" ${papers.length ? "" : "disabled"}>Save to the paper</button></div>
    ${ST.save.done ? `<p style="margin-top:8px"><strong>${ST.save.done.replaced ? "Replaced" : "Saved"}:</strong> ${ST.save.done.files.map(esc).join(", ")}. ${ST.save.done.refs.length ? `Cite for example ${ST.save.done.refs.map(esc).join(" ")}.` : ""}</p>` : ""}</div>`;
}

views["tool:statistics"] = () => {
  if (!T.statistics) return `<div class="card empty">Loading…</div>`;
  return `<div class="card"><h2 style="margin:0">Statistics</h2><p class="muted">Descriptives, named tests with their assumptions checked, and meta-analysis with a forest and funnel plot. Every result names its method; results are saved where the writer can cite them.</p></div>
    ${stDataCard()}${stAnalysisCard()}${stOutCard()}`;
};
