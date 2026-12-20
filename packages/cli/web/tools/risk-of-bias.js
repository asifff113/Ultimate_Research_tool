// Risk of bias screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, toolModelPicker, ...) and registers itself in `views` and `TOOL_LOADERS`. Names start with rb.

const RB = { view: "list", id: "", data: null, draft: null, works: [], search: { text: "", tag: "", collection: "" }, picked: new Set(), compare: null, checked: new Set(), methods: "", qfile: "" };

TOOL_LOADERS["tool:risk-of-bias"] = async () => {
  T.rob = await api("/api/risk-of-bias/state");
  if (RB.view === "assessment" && RB.id) {
    try { RB.data = await api(`/api/risk-of-bias/get?id=${encodeURIComponent(RB.id)}`); } catch (e) { RB.view = "list"; RB.id = ""; }
  }
};

const rbTool = (id) => T.rob.tools.find((t) => t.id === id);
const rbLevel = (tool, id) => tool.levels.find((l) => l.id === id);
const rbBadge = (tool, id, extra) => {
  const l = id ? rbLevel(tool, id) : null;
  return l ? `<span class="badge" style="background:${l.color};color:#fff;border-color:${l.color}">${esc(l.short)}</span>${extra ?? ""}` : `<span class="badge">pending</span>`;
};

// ---------- the list ----------

function rbListView() {
  const t = T.rob;
  const list = t.assessments;
  return `<div class="card"><div class="row"><h2 style="margin:0">Risk of bias</h2><div class="spacer"></div><button class="primary" onclick="rbNew()">New assessment</button></div>
    <p class="muted">For each study you answer the signalling questions of RoB 2 (randomized trials) or ROBINS-I (non-randomized studies). A model can suggest an answer with a quote from the study; a suggestion counts for nothing until you confirm it. The judgements come from the published algorithm, applied by code. The question text of these tools is not part of this program (licence): without your copy of it you see question ids and a link to the official guidance.</p>
    ${list.length ? `<div style="overflow-x:auto"><table><thead><tr><th></th><th>Study and outcome</th><th>Tool</th><th>Reviewer</th><th>Confirmed</th><th>Updated</th><th></th></tr></thead><tbody>${list.map((a) => `<tr>
      <td><input type="checkbox" style="width:auto" ${RB.checked.has(a.id) ? "checked" : ""} onchange="rbCheck('${a.id}',this.checked)"></td>
      <td><a href="#" onclick="rbOpen('${a.id}');return false">${esc(a.label)}</a></td><td>${esc(rbTool(a.tool)?.name ?? a.tool)}</td><td>${esc(a.reviewer)}${a.finished ? ' <span class="badge local">finished</span>' : ""}</td>
      <td class="n">${a.confirmed}</td><td class="muted">${esc(a.updated.slice(0, 10))}</td><td><button class="small" onclick="rbDelete('${a.id}')">Delete</button></td></tr>`).join("")}</tbody></table></div>
      ${rbOutputs()}` : `<p class="muted">No assessments yet.</p>`}</div>${rbQuestionFiles()}`;
}

function rbOutputs() {
  const ids = [...RB.checked].join(",");
  const dis = RB.checked.size ? "" : "disabled";
  const q = encodeURIComponent(ids);
  return `<div style="margin-top:14px"><strong>Tick assessments of one tool, then:</strong>
    <div class="row" style="margin-top:6px">${RB.checked.size ? `<a class="dl" href="/api/risk-of-bias/chart.svg?ids=${q}">Traffic-light plot (SVG)</a><a class="dl" href="/api/risk-of-bias/chart.svg?ids=${q}&kind=bars">Summary bar chart (SVG)</a><a class="dl" href="/api/risk-of-bias/export.csv?ids=${q}">CSV</a>` : ""}
    <button ${dis} onclick="rbMethods()">Methods sentence</button></div>
    ${RB.methods ? `<blockquote style="font-family:inherit">${esc(RB.methods)}</blockquote>` : ""}</div>`;
}

function rbQuestionFiles() {
  return `<div class="card"><h2>Official question text</h2>
    <p class="muted">The wording of the questions is © its authors (CC BY-NC-ND) and cannot ship with this program. Download the official tool (links below), make a small JSON file <code>{ "tool": "rob2", "questions": { "1.1": "…" } }</code> and paste it here. It stays on this computer; it is sent to a model only when you ask for suggestions.</p>
    ${T.rob.tools.map((t) => `<div style="margin-top:8px"><strong>${esc(t.name)}</strong> <span class="muted">${esc(t.version)}</span> · <a href="${esc(t.source)}" target="_blank" rel="noopener">official guidance</a> · ${t.hasQuestions ? '<span class="badge local">your question file is in place</span>' : '<span class="badge">no question file</span>'}
      <div class="muted" style="font-size:12px">${esc(t.licence)}</div></div>`).join("")}
    <div class="row" style="margin-top:10px"><select id="rb-qtool">${T.rob.tools.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select></div>
    <textarea id="rb-qtext" class="paste" style="margin-top:8px;min-height:120px" placeholder='{ "tool": "rob2", "questions": { "1.1": "…" } }'>${esc(RB.qfile)}</textarea>
    <div class="row" style="margin-top:8px"><button data-busy onclick="rbSaveQuestions()">Save the question file</button></div></div>`;
}

async function rbSaveQuestions() {
  RB.qfile = $("#rb-qtext").value;
  try {
    const r = await api("/api/risk-of-bias/questions", { tool: $("#rb-qtool").value, text: RB.qfile });
    RB.qfile = "";
    alert(`Saved ${r.count} question(s).`);
  } catch (e) { return alert(e.message); }
  await load();
}
function rbCheck(id, on) { on ? RB.checked.add(id) : RB.checked.delete(id); RB.methods = ""; render(); }
async function rbMethods() { try { RB.methods = (await api(`/api/risk-of-bias/methods?ids=${encodeURIComponent([...RB.checked].join(","))}`)).text; } catch (e) { alert(e.message); } render(); }
async function rbDelete(id) {
  if (!confirm("Delete this assessment? The study stays in your library.")) return;
  await api("/api/risk-of-bias/delete", { id });
  RB.checked.delete(id);
  await load();
}

// ---------- new assessments ----------

function rbNew() {
  RB.draft = { tool: T.rob.tools[0].id, outcome: "", reviewer: "" };
  RB.picked = new Set();
  RB.works = [];
  RB.view = "new";
  rbSearch().then(render);
  render();
}
async function rbSearch() {
  const s = RB.search;
  RB.works = (await api(`/api/risk-of-bias/works?${new URLSearchParams({ text: s.text, tag: s.tag, collection: s.collection })}`)).works;
}
function rbReadDraft() {
  const d = RB.draft;
  d.tool = $("#rb-tool")?.value ?? d.tool;
  d.outcome = $("#rb-outcome")?.value ?? d.outcome;
  d.reviewer = $("#rb-reviewer")?.value ?? d.reviewer;
  for (const k of Object.keys(RB.search)) RB.search[k] = $(`#rb-s-${k}`)?.value ?? RB.search[k];
}
function rbNewView() {
  const d = RB.draft;
  const t = T.rob;
  const tool = rbTool(d.tool);
  return `<div class="card"><div class="row"><button onclick="rbList()">← Back</button><h2 style="margin:0">New assessment</h2></div>
    <label class="muted">Tool</label><select id="rb-tool" onchange="rbReadDraft();render()">${t.tools.map((x) => `<option value="${x.id}" ${x.id === d.tool ? "selected" : ""}>${esc(x.fullName)}</option>`).join("")}</select>
    <p class="muted">${esc(tool.designs)}. ${esc(tool.version)}.</p>
    ${tool.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}
    <label class="muted">Result being assessed (the outcome)</label><input id="rb-outcome" value="${esc(d.outcome)}" placeholder="e.g. recall at one week">
    <label class="muted" style="margin-top:8px;display:block">Reviewer name (use a different one for a second reviewer)</label><input id="rb-reviewer" value="${esc(d.reviewer)}" placeholder="reviewer-1"></div>
    <div class="card"><h2>Studies</h2><div class="row"><input id="rb-s-text" style="flex:1;min-width:180px" placeholder="Words in title, authors, abstract" value="${esc(RB.search.text)}">
      <select id="rb-s-tag"><option value="">Any tag</option>${t.tags.map((x) => `<option ${x.name === RB.search.tag ? "selected" : ""} value="${esc(x.name)}">${esc(x.name)} (${x.works})</option>`).join("")}</select>
      <select id="rb-s-collection"><option value="">Any collection</option>${t.collections.map((x) => `<option ${x.path === RB.search.collection ? "selected" : ""} value="${esc(x.path)}">${esc(x.path)} (${x.works})</option>`).join("")}</select>
      <button onclick="rbFind()">Show</button><button onclick="rbPickAll()">Pick all shown</button></div>
    <p class="muted">${RB.picked.size} picked. One assessment is made for each.</p>
    <div style="max-height:260px;overflow:auto">${RB.works.map((w) => `<label class="row" style="gap:8px;cursor:pointer;padding:3px 0"><input type="checkbox" style="width:auto" ${RB.picked.has(w.id) ? "checked" : ""} onchange="rbPick(${w.id},this.checked)"><span>${esc(w.title)} <span class="muted">${esc(w.authors)} ${esc(w.year)}</span> ${w.hasText ? "" : '<span class="badge">abstract only</span>'}</span></label>`).join("") || `<p class="muted">No works match.</p>`}</div>
    <div class="row" style="margin-top:14px"><button class="primary" data-busy onclick="rbCreate()">Create</button></div></div>`;
}
function rbPick(id, on) { on ? RB.picked.add(id) : RB.picked.delete(id); }
function rbPickAll() { rbReadDraft(); for (const w of RB.works) RB.picked.add(w.id); render(); }
async function rbFind() { rbReadDraft(); try { await rbSearch(); } catch (e) { alert(e.message); } render(); }
async function rbCreate() {
  rbReadDraft();
  try {
    const r = await api("/api/risk-of-bias/create", { workIds: [...RB.picked], tool: RB.draft.tool, outcome: RB.draft.outcome, reviewer: RB.draft.reviewer });
    RB.id = r.ids[0];
    RB.view = r.ids.length === 1 ? "assessment" : "list";
  } catch (e) { return alert(e.message); }
  RB.data = null;
  RB.compare = null;
  await load();
}
async function rbList() { RB.view = "list"; RB.id = ""; await load(); }

// ---------- one assessment ----------

async function rbOpen(id) { RB.id = id; RB.view = "assessment"; RB.compare = null; RB.data = await api(`/api/risk-of-bias/get?id=${encodeURIComponent(id)}`); render(); }

function rbQuestionHtml(tool, q) {
  const a = q.answer;
  const c = a.confirmed;
  const sg = a.suggestion;
  const labels = T.rob.answerLabels;
  const where = (x) => [x.section, x.page ? `page ${x.page}` : "", x.fromAbstract ? "title or abstract" : x.passage].filter(Boolean).join(", ");
  return `<div style="padding:10px 0;border-top:1px solid var(--line);${q.onPath ? "" : "opacity:.5"}">
    <div><strong>${esc(q.id)}</strong> ${q.text ? esc(q.text) : '<span class="muted">(question text not loaded: see the official guidance)</span>'}${q.onPath ? "" : ' <span class="muted">not needed on the current path</span>'}</div>
    ${c ? `<div style="margin:6px 0"><span class="badge local">confirmed</span> <strong>${esc(c.value)}</strong> <span class="muted">${esc(labels[c.value])}${c.from === "suggestion" ? " · from the model's suggestion" : " · your answer"}</span>
      ${c.quote ? `<blockquote>${esc(c.quote)}<div class="muted">${esc(where(c))}</div></blockquote>` : ""}</div>` : ""}
    ${!c && sg ? `<div style="margin:6px 0"><span class="badge remote">suggestion, not confirmed</span> <strong>${esc(sg.value)}</strong> <span class="muted">${esc(labels[sg.value])}</span>
      ${sg.quote ? `<blockquote>${esc(sg.quote)}<div class="muted">${esc(where(sg))}</div></blockquote>` : `<div class="muted">The model found no information to quote.</div>`}</div>` : ""}
    ${!c && a.rejected ? `<details><summary class="muted">The model's answer was dropped: ${esc(a.rejected.detail)}</summary><p>Answer: ${esc(a.rejected.value)}</p>${a.rejected.quote ? `<blockquote>${esc(a.rejected.quote)}</blockquote>` : ""}</details>` : ""}
    <div class="row">
      ${!c && sg ? `<button data-busy class="primary small" onclick="rbAnswer('${q.key}','confirm')">Confirm ${esc(sg.value)}</button>` : ""}
      <select id="rb-v-${q.key.replace(/[^a-z0-9]/gi, "_")}">${q.answers.map((x) => `<option value="${x}" ${(c?.value ?? sg?.value) === x ? "selected" : ""}>${x} · ${esc(labels[x])}</option>`).join("")}</select>
      <input id="rb-q-${q.key.replace(/[^a-z0-9]/gi, "_")}" style="flex:1;min-width:160px" placeholder="Words from the study that support it (optional)">
      <button data-busy class="small" onclick="rbAnswerOwn('${q.key}')">Use my answer</button>
      ${c ? `<button data-busy class="small" onclick="rbAnswer('${q.key}','unconfirm')">Take the confirmation back</button>` : ""}
      ${sg && !c ? `<button data-busy class="small" onclick="rbAnswer('${q.key}','clear')">Discard the suggestion</button>` : ""}</div></div>`;
}

function rbDomainHtml(tool, d) {
  const lvl = d.level;
  return `<div class="card"><div class="row"><h2 style="margin:0">${esc(d.name)}</h2><div class="spacer"></div>${rbBadge(tool, lvl, d.override ? ' <span class="muted">set by you</span>' : "")}</div>
    ${d.variants.length > 1 ? `<div class="row" style="margin:6px 0"><span class="muted">Variant</span><select onchange="rbVariant('${d.id}',this.value)">${d.variants.map((v) => `<option value="${v.id}" ${v.id === d.variant ? "selected" : ""}>${esc(v.label || v.id)}</option>`).join("")}</select></div>` : ""}
    ${lvl === null && d.provisional ? `<div class="hint">Preview from the unconfirmed suggestions: ${rbBadge(tool, d.provisional)} It counts for nothing until every answer on the path is confirmed.</div>` : ""}
    ${d.status === "waiting" && d.waiting.length ? `<div class="muted">Waiting for confirmed answers to: ${d.waiting.map(esc).join(", ")}</div>` : ""}
    ${d.status === "invalid" ? `<div class="hint" style="color:var(--warn)">One answer has no rule at its place in the algorithm (for example "not applicable" where an answer is needed). Change it.</div>` : ""}
    ${d.manual ? `<div class="hint">No algorithm is shipped for this domain. Answer the questions for your record and set the judgement yourself, with a reason.</div>` : ""}
    ${d.questions.map((q) => rbQuestionHtml(tool, q)).join("")}
    <div class="row" style="margin-top:10px"><span class="muted">${d.manual ? "Your judgement" : "Set the judgement yourself"}</span>
      <select id="rb-o-${d.id}"><option value="">${d.manual ? "choose…" : "use the algorithm"}</option>${tool.levels.map((l) => `<option value="${l.id}" ${d.override?.level === l.id ? "selected" : ""}>${esc(l.label)}</option>`).join("")}</select>
      <input id="rb-or-${d.id}" style="flex:1;min-width:200px" placeholder="Reason (required)" value="${esc(d.override?.reason ?? "")}">
      <button data-busy class="small" onclick="rbOverride('${d.id}')">Save</button></div>
    <div class="row" style="margin-top:8px"><input id="rb-n-${d.id}" style="flex:1" placeholder="Note for this domain" value="${esc(d.note)}"><button class="small" data-busy onclick="rbDomainNote('${d.id}')">Save note</button></div></div>`;
}

function rbAssessmentView() {
  const v = RB.data;
  if (!v) return `<div class="card empty">Loading…</div>`;
  const a = v.assessment;
  const tool = rbTool(a.tool);
  const f = formFor("rb");
  const ov = v.overall;
  return `<div class="card"><div class="row"><button onclick="rbList()">← All assessments</button><h2 style="margin:0">${esc(v.work.title)}</h2></div>
    <p class="muted">${esc(v.work.authors)} ${esc(v.work.year)} · ${esc(tool.fullName)} (${esc(tool.version)}) · reviewer <strong>${esc(a.reviewer)}</strong>${a.outcome ? ` · result: ${esc(a.outcome)}` : ""} · <a href="${esc(tool.source)}" target="_blank" rel="noopener">official guidance</a></p>
    <div class="row"><strong>Overall</strong> ${rbBadge(tool, ov.level, ov.override ? ' <span class="muted">set by you</span>' : "")} <span class="muted">${v.progress.confirmed} of ${v.progress.total} answers on the paths so far are confirmed</span></div>
    ${ov.hints.map((h) => `<div class="hint">${esc(h)}</div>`).join("")}
    ${ov.missing.length ? `<div class="muted">The overall judgement waits for: ${ov.missing.map((m) => esc(v.domains.find((d) => d.id === m)?.name ?? m)).join("; ")}.</div>` : ""}
    <div class="row" style="margin-top:8px"><select id="rb-o-overall"><option value="">Overall from the algorithm</option>${tool.levels.map((l) => `<option value="${l.id}" ${ov.override?.level === l.id ? "selected" : ""}>${esc(l.label)}</option>`).join("")}</select>
      <input id="rb-or-overall" style="flex:1;min-width:200px" placeholder="Reason (required)" value="${esc(ov.override?.reason ?? "")}"><button class="small" data-busy onclick="rbOverride('overall')">Save</button></div>
    ${!T.rob.tools.find((t) => t.id === a.tool).hasQuestions ? `<div class="hint">No question file for ${esc(tool.name)}: only question ids are shown, and a model cannot be asked for suggestions. Add your copy of the official text on the list page.</div>` : `
    ${toolModelPicker("rb")}
    <p class="hint">${f.model && f.model.provider && !/^(ollama|lmstudio|jan|llamacpp|vllm)$/.test(f.model.provider) ? "A remote model receives passages of the study and the question text." : "Passages of the study and the question text go to the model you choose; with a local model nothing leaves this computer."}</p>
    <div class="row"><button data-busy class="primary" onclick="rbPrefill(false)">Suggest answers (fills what is missing)</button><button data-busy onclick="rbPrefill(true)" title="Asks again for every question you have not confirmed">Suggest again</button></div>`}
    <div class="row" style="margin-top:10px"><textarea id="rb-note" style="flex:1;min-height:50px" placeholder="Note on this assessment">${esc(a.note)}</textarea><button class="small" data-busy onclick="rbNote()">Save note</button></div>
    <div class="row" style="margin-top:8px">${a.finished ? `<span class="badge local">finished</span><button class="small" data-busy onclick="rbFinish(false)">Reopen</button>` : `<button class="small" data-busy onclick="rbFinish(true)" title="Two reviewers: the other reviewer's answers can be compared with yours only when both are finished">Mark finished</button>`}
      <a class="dl" href="/api/risk-of-bias/chart.svg?id=${encodeURIComponent(a.id)}">Traffic lights (SVG)</a><a class="dl" href="/api/risk-of-bias/export.csv?id=${encodeURIComponent(a.id)}">CSV</a></div>
    ${v.partners.length ? `<div class="muted" style="margin-top:8px">Another reviewer assessed this too. Their answers stay hidden (blind mode) until both of you are finished.
      ${v.partners.map((p) => `<button class="small" onclick="rbCompare('${a.id}','${p.id}')">${esc(p.reviewer)}${p.finished ? "" : " (not finished)"}: compare</button>`).join(" ")}</div>` : ""}</div>
    ${RB.compare ? rbCompareHtml(tool) : ""}
    ${v.domains.map((d) => rbDomainHtml(tool, d)).join("")}`;
}

function rbCompareHtml(tool) {
  const { comparison: c, names } = RB.compare;
  const f = (x) => (x === null ? "n/a" : x.toFixed(2));
  return `<div class="card"><h2>Agreement: ${esc(c.reviewers.join(" and "))}</h2>
    <p class="muted">${c.all.agree} of ${c.all.compared} confirmed answers agree (yes/probably yes and no/probably no are counted as the same answer). Kappa ${f(c.all.kappa)}.</p>
    <table><thead><tr><th>Domain</th><th>Compared</th><th>Agree</th><th>Kappa</th></tr></thead><tbody>${c.domains.map((d) => `<tr><td>${esc(d.name)}</td><td class="n">${d.compared}</td><td class="n">${d.agree}</td><td class="n">${f(d.kappa)}</td></tr>`).join("")}</tbody></table>
    ${c.disagreements.length ? `<h3>Disagreements</h3><ul>${c.disagreements.map((d) => `<li>${esc(names[d.domain])}, question ${esc(d.question)}: ${esc(d.a)} / ${esc(d.b)}${d.real ? "" : ' <span class="muted">(same once folded)</span>'}</li>`).join("")}</ul>` : `<p>No disagreements.</p>`}
    ${c.judgements.length ? `<h3>Judgements that differ</h3><ul>${c.judgements.map((j) => `<li>${esc(names[j.domain])}: ${esc(j.a ?? "pending")} / ${esc(j.b ?? "pending")}</li>`).join("")}</ul>` : ""}</div>`;
}

async function rbCall(path, body) {
  try { RB.data = await api(path, body); } catch (e) { return alert(e.message); }
  render();
}
const rbSafe = (k) => k.replace(/[^a-z0-9]/gi, "_");
function rbAnswer(key, action) { return rbCall("/api/risk-of-bias/answer", { id: RB.id, key, action }); }
function rbAnswerOwn(key) {
  const quote = $(`#rb-q-${rbSafe(key)}`).value;
  return rbCall("/api/risk-of-bias/answer", { id: RB.id, key, action: "confirm", value: $(`#rb-v-${rbSafe(key)}`).value, ...(quote.trim() ? { quote } : { quote: "" }) });
}
function rbVariant(domain, variant) { return rbCall("/api/risk-of-bias/variant", { id: RB.id, domain, variant }); }
function rbOverride(target) {
  const level = $(`#rb-o-${target}`).value || null;
  return rbCall("/api/risk-of-bias/override", { id: RB.id, target, level, reason: $(`#rb-or-${target}`).value });
}
async function rbNote() { try { await api("/api/risk-of-bias/notes", { id: RB.id, note: $("#rb-note").value }); } catch (e) { alert(e.message); } }
async function rbDomainNote(domain) { try { await api("/api/risk-of-bias/notes", { id: RB.id, domain, domainNote: $(`#rb-n-${domain}`).value }); } catch (e) { alert(e.message); } }
function rbFinish(finished) { return rbCall("/api/risk-of-bias/finish", { id: RB.id, finished }); }
async function rbCompare(id, other) {
  try { RB.compare = await api(`/api/risk-of-bias/compare?id=${encodeURIComponent(id)}&with=${encodeURIComponent(other)}`); } catch (e) { return alert(e.message); }
  render();
}
async function rbPrefill(redo) {
  saveToolForms();
  await startTool("/api/risk-of-bias/prefill", { id: RB.id, redo, model: formFor("rb").model }, "Asking the model for suggestions…");
}

views["tool:risk-of-bias"] = () => {
  if (!T.rob) return `<div class="card empty">Loading…</div>`;
  if (RB.view === "new" && RB.draft) return rbNewView();
  if (RB.view === "assessment") return rbAssessmentView();
  return rbListView();
};
