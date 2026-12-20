// Screening screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, toolModelPicker, ...) and registers itself in `views` and `TOOL_LOADERS`. Names start with sc.
// One record at a time: i = include, e = exclude (with the chosen reason), m = maybe, 1-9 = choose the reason.

const SC = { view: "list", id: "", reviewer: "", data: null, reason: "", form: { title: "", source: "library", tag: "", collection: "", text: "", name: "", include: "", exclude: "", two: false, a: "", b: "" }, sample: null };

TOOL_LOADERS["tool:screening"] = async () => {
  T.screening = await api("/api/screening/state");
  if (SC.view === "screen" && SC.id) {
    try { SC.data = await api(`/api/screening/get?id=${encodeURIComponent(SC.id)}&reviewer=${encodeURIComponent(SC.reviewer)}`); } catch (e) { SC.view = "list"; SC.id = ""; }
  }
};

const scPct = (x) => `${Math.floor(x * 1000 + 1e-9) / 10}%`;
const scLines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);

/** The words of the criteria, to mark in the title and abstract. */
function scWords(criteria) {
  const skip = new Set("with from that this have been were than into over only more such other which their there about between among study studies".split(" "));
  return [...new Set(criteria.flatMap((c) => (c.text.toLowerCase().match(/[\p{L}]{5,}/gu) ?? [])).filter((w) => !skip.has(w)))];
}
function scMark(text, words) {
  let html = esc(text);
  for (const w of words) html = html.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\p{L}*)`, "giu"), "<mark>$1</mark>");
  return html;
}

function scReasonId() {
  const ex = SC.data.project.criteria.filter((c) => c.kind === "exclude");
  return SC.reason && ex.some((c) => c.id === SC.reason) ? SC.reason : (ex[0]?.id ?? SC.data.project.criteria[0]?.id ?? "");
}

function scStopHtml(s) {
  const st = s.stop;
  const tone = st.canStop ? "var(--ok)" : "var(--muted)";
  return `<div class="card"><h2>Can you stop?</h2>
    <p style="color:${tone};margin:0 0 8px">${esc(st.message)}</p>
    ${st.warnings.map((w) => `<div class="hint" style="color:var(--warn)">${esc(w)}</div>`).join("")}
    ${st.check && !st.check.test ? `<p class="muted">Stop check ${st.check.id}: ${st.check.decided} of ${st.check.size} sample records decided. They come first, in random order.</p>` : ""}
    ${st.suggestedSample ? `<p class="muted">A stop check is a random sample of ${plural(st.suggestedSample.size, "record")} of the ${st.suggestedSample.remaining} not yet screened. If none of them is relevant, the test passes.${st.quasi?.startSampling ? " The latest records are nearly all irrelevant, so it is worth doing now (a hint, not the test)." : ""}</p>
    <div class="row"><input id="sc-size" type="number" min="1" style="width:100px" value="${st.suggestedSample.size}"><button data-busy onclick="scCheck()">Draw a stop check</button></div>` : ""}</div>`;
}

function scModelHtml(d) {
  const m = d.status.model;
  const f = formFor("sc");
  return `<div class="card"><h2>Model as second reviewer <span class="badge">${m.enabled ? "on" : "off"}</span></h2>
    <p class="muted">Off unless you turn it on. For each record the model sees the title, the abstract and your criteria, and votes include, exclude or unsure with a quote. A quote that is not in the record makes the vote "unsure", and unsure counts as include. It never excludes a record on its own.</p>
    ${m.calibration ? `<p>Compared with your first ${m.calibration.n} decisions: it kept ${m.calibration.sensitivity === null ? "-" : scPct(m.calibration.sensitivity)} of what you included and excluded ${m.calibration.specificity === null ? "-" : scPct(m.calibration.specificity)} of what you excluded.${m.calibration.n < 100 ? ' <span class="muted">Fewer than 100: treat with care.</span>' : ""}</p>` : `<p class="muted">Not compared with your decisions yet.</p>`}
    ${m.warning ? `<div class="hint" style="color:var(--warn)">${esc(m.warning)}</div>` : ""}
    ${toolModelPicker("sc")}
    <p class="hint">${f.model && f.model.provider && !/^(ollama|lmstudio|jan|llamacpp|vllm)$/.test(f.model.provider) ? "A remote model receives the titles and abstracts of your records." : "The titles and abstracts go to the model you choose; with a local model nothing leaves this computer."}</p>
    <div class="row"><button data-busy onclick="scModel('calibrate')">1. Compare with my decisions</button>
    <button data-busy onclick="scModel('${m.enabled ? "off" : "on"}')" ${m.calibration || m.enabled ? "" : "disabled"}>${m.enabled ? "Turn off" : "2. Turn on"}</button>
    <button data-busy onclick="scModel('run')">Vote on the records</button><button onclick="scSample()">Show a sample of its exclusions</button></div>
    ${m.votes ? `<p class="muted">${m.votes} votes, ${m.exclusions} exclusions${m.modelOverrides ? `, ${m.modelOverrides} of your exclusions kept in by the model` : ""}.</p>` : ""}
    ${SC.sample ? `<h3 style="margin-top:12px">Records the model would exclude (a random sample): check them</h3>${SC.sample.length ? SC.sample.map((r) => `<details><summary>${esc(r.title)}</summary><p>${esc(r.abstract) || '<span class="muted">(no abstract)</span>'}</p></details>`).join("") : '<p class="muted">None.</p>'}` : ""}</div>`;
}

function scSideHtml(d) {
  const s = d.status;
  const conflicts = s.conflicts ?? [];
  const pr = s.prisma;
  const crit = d.project.criteria;
  const ex = crit.filter((c) => c.kind === "exclude");
  return `${scStopHtml(s)}
    ${s.agreement ? `<div class="card"><h2>Two reviewers</h2><p>${s.agreement.n} records decided by both. They agree on ${s.agreement.percent === null ? "-" : scPct(s.agreement.percent)}. Cohen's kappa: ${s.agreement.kappa === null ? "not defined" : s.agreement.kappa.toFixed(2)}.</p></div>` : ""}
    ${s.blinded ? `<div class="card"><p class="muted">Blind mode: the other reviewer's decisions, the conflicts and the agreement appear when you have both decided every record.</p></div>` : ""}
    ${conflicts.length ? `<div class="card"><h2>Conflicts (${conflicts.filter((c) => !c.resolved).length} open)</h2>${conflicts.map((c) => `<div class="row" style="padding:4px 0"><span>Record ${c.recordId}: ${c.decisions.map((x) => `${esc(x.reviewer)} ${x.decision}`).join(", ")}${c.vote ? `, model ${esc(c.vote)}` : ""}</span><div class="spacer"></div>${c.resolved ? `<span class="badge local">settled: ${c.resolution.decision}</span>` : `<button class="small" onclick="scResolve(${c.recordId},'include')">Include</button><button class="small" onclick="scResolve(${c.recordId},'maybe')">Maybe</button>${ex.length ? `<button class="small" onclick="scResolve(${c.recordId},'exclude')">Exclude (${esc(scReasonId())})</button>` : ""}`}</div>`).join("")}</div>` : ""}
    <div class="card"><h2>PRISMA counts ${pr.complete ? "" : '<span class="badge">not final</span>'}</h2>
      <table><tbody><tr><td>Records identified</td><td class="n">${pr.counts.databases}</td></tr><tr><td>Screened</td><td class="n">${pr.counts.screened}</td></tr><tr><td>Excluded at title and abstract</td><td class="n">${pr.counts.excludedScreening}</td></tr><tr><td>Full texts assessed</td><td class="n">${pr.counts.assessed}</td></tr>${pr.counts.excludedFullText.map((r) => `<tr><td>Excluded at full text: ${esc(r.reason)}</td><td class="n">${r.n}</td></tr>`).join("")}<tr><td>Included</td><td class="n">${pr.counts.includedStudies}</td></tr></tbody></table>
      ${pr.notes.map((n) => `<div class="muted" style="font-size:12px">${esc(n)}</div>`).join("")}
      ${d.project.stage === "title-abstract" && s.pending === 0 ? `<div class="row" style="margin-top:10px"><button data-busy onclick="scAdvance()">Start the full-text stage (${s.include + s.maybe} records go on)</button></div>` : ""}</div>
    <div class="card"><div class="row"><a class="dl" href="/api/screening/export?id=${encodeURIComponent(d.project.id)}&format=history">Every decision (CSV)</a><a class="dl" href="/api/screening/export?id=${encodeURIComponent(d.project.id)}&format=standings">Where each record stands (CSV)</a><a class="dl" href="/api/screening/export?id=${encodeURIComponent(d.project.id)}&format=conflicts">Conflicts (CSV)</a><a class="dl" href="/api/screening/export?id=${encodeURIComponent(d.project.id)}&format=prisma">PRISMA counts (JSON)</a></div></div>
    ${scModelHtml(d)}`;
}

function scRecordHtml(d) {
  const p = d.project;
  const n = d.next;
  const s = d.status;
  const words = scWords(p.criteria);
  const ex = p.criteria.filter((c) => c.kind === "exclude");
  const reason = scReasonId();
  const via = { "stop-check": "Stop check sample (random)", "random-sample": "Random sample (the first records are random, so the order can learn from both kinds)", ranked: `Ranked: score ${n?.score}`, "model-check": "Model exclusion check", manual: "" };
  if (!n) return `<div class="card"><h2>Nothing left for you at this stage</h2><p class="muted">${s.stop.canStop ? "The test says you can stop." : "Check the status on the right."}</p></div>`;
  return `<div class="card"><div class="row"><span class="badge">${esc(p.stageLabel)}</span><span class="muted">${s.screened} of ${s.records} screened</span><div class="spacer"></div><span class="muted" style="font-size:12px">${esc(via[n.via] ?? "")}</span></div>
    <h2 style="font-size:20px;margin:12px 0 4px">${scMark(n.record.title, words)}</h2>
    <div class="muted" style="font-size:13px">${esc(n.record.authors.slice(0, 3).join(", "))} ${esc(n.record.year)} ${n.record.doi ? `· doi:${esc(n.record.doi)}` : ""}</div>
    <p style="line-height:1.6;max-width:70ch">${n.record.abstract ? scMark(n.record.abstract, words) : '<span class="muted">(no abstract)</span>'}</p>
    ${n.vote ? `<div class="hint">The model voted <strong>${esc(n.vote.vote)}</strong>${n.vote.quote ? `: "${esc(n.vote.quote)}"` : ""} ${esc(n.vote.reason)}</div>` : ""}
    ${p.criteria.length ? `<div style="margin:10px 0">${p.criteria.map((c, i) => `<div style="font-size:13px"><span class="badge ${c.kind === "include" ? "local" : "remote"}">${c.kind}</span> ${esc(c.text)}</div>`).join("")}</div>` : ""}
    ${ex.length ? `<div class="row" style="margin-bottom:8px"><span class="muted">Reason if you exclude:</span>${ex.map((c, i) => `<label style="cursor:pointer"><input type="radio" name="sc-reason" style="width:auto" ${c.id === reason ? "checked" : ""} onchange="SC.reason='${c.id}'"> ${i + 1}. ${esc(c.text)}</label>`).join("")}</div>` : ""}
    <div class="row"><button data-busy class="primary" onclick="scDecide('include')">Include (i)</button><button data-busy onclick="scDecide('maybe')">Maybe (m)</button><button data-busy onclick="scDecide('exclude')">Exclude (e)</button>
    ${n.mine ? `<span class="muted">You decided: ${n.mine}</span>` : ""}</div>
    <p class="hint">You decide every record. The order only decides which one comes first; nothing is excluded by the order or by the model.</p></div>`;
}

views["tool:screening"] = () => {
  if (SC.view === "new") return scNewHtml();
  if (SC.view === "screen" && SC.data) {
    const d = SC.data;
    return `<div class="card"><div class="row"><button onclick="scBack()">← All projects</button><h2 style="margin:0">${esc(d.project.title)}</h2><div class="spacer"></div>${d.project.reviewers.length > 1 ? `<label class="muted">Reviewer <select onchange="scReviewer(this.value)">${d.project.reviewers.map((r) => `<option ${r === d.reviewer ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></label>` : ""}</div></div>
      <div style="display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:16px;align-items:start"><div>${scRecordHtml(d)}</div><div>${scSideHtml(d)}</div></div>`;
  }
  const list = T.screening?.projects ?? [];
  return `<div class="card"><div class="row"><h2 style="margin:0">Screening</h2><div class="spacer"></div><button class="primary" onclick="scNew()">New project</button></div>
    <p class="muted">Decide which records belong in your review. The order learns from your decisions, so the likely ones come first, but you decide every record and nothing is excluded for you. It says you can stop only when a statistical test shows your target recall.</p>
    ${list.length ? `<table><thead><tr><th>Project</th><th>Stage</th><th>Records</th><th>Decisions</th><th>Updated</th></tr></thead><tbody>${list.map((p) => `<tr><td><a href="#" onclick="scOpen('${p.id}');return false">${esc(p.title)}</a></td><td>${p.stage === "full-text" ? "Full text" : "Title and abstract"}</td><td class="n">${p.records}</td><td class="n">${p.decisions}</td><td class="muted">${esc(p.updated.slice(0, 10))}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No projects yet.</p>`}</div>`;
};

function scNewHtml() {
  const f = SC.form;
  const t = T.screening;
  return `<div class="card"><div class="row"><button onclick="scBack()">← Back</button><h2 style="margin:0">New screening project</h2></div>
    <label class="muted">Title</label><input id="sc-title" value="${esc(f.title)}" placeholder="e.g. Spaced practice and recall"></div>
    <div class="card"><h2>1. Records</h2><div class="seg">${[["library", "From my library"], ["csv", "CSV file"], ["ris", "RIS file"]].map(([k, l]) => `<button class="${f.source === k ? "on" : ""}" onclick="scSource('${k}')">${l}</button>`).join("")}</div>
    ${f.source === "library" ? `<div class="row" style="margin-top:10px"><select id="sc-tag"><option value="">A tag…</option>${t.tags.map((x) => `<option ${x.name === f.tag ? "selected" : ""} value="${esc(x.name)}">${esc(x.name)} (${x.works})</option>`).join("")}</select><select id="sc-collection"><option value="">or a collection…</option>${t.collections.map((x) => `<option ${x.path === f.collection ? "selected" : ""} value="${esc(x.path)}">${esc(x.path)} (${x.works})</option>`).join("")}</select></div>`
      : `<p class="muted">${f.source === "csv" ? "Columns: title, abstract (and optionally year, authors, doi)." : "A RIS export from a database or reference manager."}</p><input type="file" id="sc-file" accept="${f.source === "csv" ? ".csv" : ".ris,.txt"}" onchange="scFile(this)">${f.name ? `<span class="muted"> ${esc(f.name)} loaded</span>` : ""}`}</div>
    <div class="card"><h2>2. Criteria</h2><p class="muted">One short sentence per line. The reason for every exclusion is one of the exclusion criteria.</p>
    <label class="muted">Include if</label><textarea id="sc-include" style="min-height:70px">${esc(f.include)}</textarea>
    <label class="muted">Exclude if</label><textarea id="sc-exclude" style="min-height:70px">${esc(f.exclude)}</textarea></div>
    <div class="card"><h2>3. Reviewers</h2><label class="row" style="cursor:pointer"><input type="checkbox" style="width:auto" id="sc-two" ${f.two ? "checked" : ""} onchange="SC.form.two=this.checked;scKeep();render()"> Two reviewers (blind: neither sees the other's decisions until both have finished)</label>
    ${f.two ? `<div class="row" style="margin-top:8px"><input id="sc-a" placeholder="Reviewer 1" value="${esc(f.a)}"><input id="sc-b" placeholder="Reviewer 2" value="${esc(f.b)}"></div>` : ""}</div>
    <div class="row"><button data-busy class="primary" onclick="scCreate()">Create the project</button></div>`;
}

function scKeep() {
  const g = (id) => document.getElementById(id);
  const f = SC.form;
  if (g("sc-title")) f.title = g("sc-title").value;
  if (g("sc-tag")) f.tag = g("sc-tag").value;
  if (g("sc-collection")) f.collection = g("sc-collection").value;
  if (g("sc-include")) f.include = g("sc-include").value;
  if (g("sc-exclude")) f.exclude = g("sc-exclude").value;
  if (g("sc-a")) f.a = g("sc-a").value;
  if (g("sc-b")) f.b = g("sc-b").value;
}
function scNew() { SC.view = "new"; render(); }
function scBack() { SC.view = "list"; SC.id = ""; SC.data = null; loadTool().then(render); }
function scSource(k) { scKeep(); SC.form.source = k; SC.form.text = ""; SC.form.name = ""; render(); }
function scFile(input) {
  const file = input.files[0];
  if (!file) return;
  const r = new FileReader();
  r.onload = () => { scKeep(); SC.form.text = String(r.result); SC.form.name = file.name; render(); };
  r.readAsText(file);
}
async function scCreate() {
  scKeep();
  const f = SC.form;
  const reviewers = f.two ? [f.a.trim(), f.b.trim()].filter(Boolean) : [];
  if (f.two && reviewers.length !== 2) return alert("Give both reviewers a name.");
  const source = f.source === "library" ? { kind: "library", tag: f.tag || undefined, collection: f.collection || undefined } : { kind: f.source, text: f.text, name: f.name };
  try {
    const r = await api("/api/screening/new", { title: f.title, source, include: scLines(f.include), exclude: scLines(f.exclude), reviewers, blind: f.two });
    SC.form = { ...SC.form, title: "", tag: "", collection: "", text: "", name: "", include: "", exclude: "" };
    await scOpen(r.id, reviewers[0]);
  } catch (e) { alert(e.message); }
}
async function scOpen(id, reviewer) {
  SC.id = id; SC.reviewer = reviewer ?? ""; SC.view = "screen"; SC.sample = null; SC.reason = "";
  try { SC.data = await api(`/api/screening/get?id=${encodeURIComponent(id)}&reviewer=${encodeURIComponent(SC.reviewer)}`); } catch (e) { alert(e.message); SC.view = "list"; }
  if (SC.data) SC.reviewer = SC.data.reviewer;
  render();
}
async function scReviewer(r) { await scOpen(SC.id, r); }
async function scAct(path, body) {
  try { SC.data = await api(path, { id: SC.id, reviewer: SC.reviewer, ...body }); } catch (e) { return alert(e.message); }
  render();
}
async function scDecide(decision) {
  const n = SC.data?.next;
  if (!n || SC.busy) return; // a key pressed while the last decision is being saved
  SC.busy = true;
  try { await scAct("/api/screening/decide", { record: n.record.id, decision, ...(decision === "exclude" ? { criterion: scReasonId() } : {}) }); } finally { SC.busy = false; }
  if (decision === "exclude" && !SC.data.project.criteria.length) alert("Add criteria first.");
}
function scCheck() { return scAct("/api/screening/check", { size: Number($("#sc-size")?.value) || undefined }); }
function scResolve(record, decision) { return scAct("/api/screening/resolve", { record, decision, ...(decision === "exclude" ? { criterion: scReasonId() } : {}) }); }
function scAdvance() { if (confirm("Start the full-text stage? The title and abstract decisions stay in the history.")) return scAct("/api/screening/advance", {}); }
async function scSample() { try { SC.sample = (await api(`/api/screening/model-sample?id=${encodeURIComponent(SC.id)}`)).records; } catch (e) { return alert(e.message); } render(); }
async function scModel(action) {
  if (action === "on" || action === "off") return scAct("/api/screening/model", { action });
  saveToolForms();
  const model = formFor("sc").model;
  return startTool("/api/screening/model", { id: SC.id, action, model }, action === "calibrate" ? "Comparing the model with your decisions…" : "The model is voting…");
}

document.addEventListener("keydown", (e) => {
  if (view !== "tool:screening" || SC.view !== "screen" || !SC.data || e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") && document.activeElement.type !== "radio") return;
  const k = e.key.toLowerCase();
  if (k === "i") scDecide("include");
  else if (k === "m") scDecide("maybe");
  else if (k === "e") scDecide("exclude");
  else if (/^[1-9]$/.test(k)) {
    const c = SC.data.project.criteria.filter((x) => x.kind === "exclude")[Number(k) - 1];
    if (c) { SC.reason = c.id; render(); }
  }
});
