// Evidence answer screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, toolModelPicker, ...) and registers itself in `views` and `TOOL_LOADERS`. Names start with ev.

const EV = { view: "list", id: "", data: null, before: "", pending: false, form: null };

TOOL_LOADERS["tool:evidence"] = async () => {
  T.evidence = await api("/api/evidence/state");
  // A run that was just asked opens by itself when it appears.
  if (EV.pending && T.evidence.runs[0] && T.evidence.runs[0].id !== EV.before) {
    EV.pending = false;
    EV.id = T.evidence.runs[0].id;
    EV.view = "run";
  }
  if (EV.view === "run" && EV.id) {
    try { EV.data = await api(`/api/evidence/get?id=${encodeURIComponent(EV.id)}`); } catch (e) { EV.view = "list"; EV.id = ""; }
  }
};

const evForm = () => (EV.form ??= { question: "", queries: "", sources: new Set(T.evidence?.defaults ?? []), crossref: false, maxPapers: 30 });
const evBadge = { supports: "local", opposes: "remote", mixed: "revise" };
const evWho = (w) => `${esc(w.authors[0] ?? "Unknown")}${w.authors.length > 1 ? " et al." : ""}${w.year ? `, ${esc(w.year)}` : ""}`;
const evPct = (x) => `${Math.round(x * 100)}%`;

function evReadForm() {
  const f = evForm();
  f.question = $("#ev-question")?.value ?? f.question;
  f.queries = $("#ev-queries")?.value ?? f.queries;
  f.crossref = $("#ev-crossref")?.checked ?? f.crossref;
  f.maxPapers = Number($("#ev-max")?.value) || f.maxPapers;
  if ($("#ev-src-wrap")) f.sources = new Set([...document.querySelectorAll(".ev-src")].filter((x) => x.checked).map((x) => x.value));
}

function evNewView() {
  const f = evForm();
  const t = T.evidence;
  const m = formFor("ev").model;
  const remote = m && m.provider && !/^(ollama|lmstudio|jan|llamacpp|vllm)$/.test(m.provider);
  return `<div class="card"><div class="row"><button onclick="evList()">← All answers</button><h2 style="margin:0">Ask a question</h2></div>
    <p class="muted">Ask about an effect or a link, the way you would to a colleague: "Does spaced practice improve recall in school students?" The tool searches, reads the title and abstract of each paper, and shows which way each one points, with the words that show it.</p>
    <label class="muted">Your question</label><textarea id="ev-question" style="min-height:70px" placeholder="Does …?">${esc(f.question)}</textarea>
    <div class="row" style="margin-top:8px"><button onclick="evSuggest(false)">Make the searches from my words</button><button data-busy onclick="evSuggest(true)" title="Sends your question to the model you choose below">Ask the model for more searches</button></div>
    <label class="muted" style="margin-top:12px;display:block">Searches (one per line: edit them as you like). These exact words are sent to the databases.</label>
    <textarea id="ev-queries" style="min-height:90px" placeholder="Click “Make the searches from my words”, or type your own.">${esc(f.queries)}</textarea></div>
    <div class="card"><h2>Where to look</h2><div id="ev-src-wrap" class="row">${t.sources.map((x) => `<label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" class="ev-src" style="width:auto" value="${esc(x.id)}" ${f.sources.has(x.id) ? "checked" : ""}> ${esc(x.name)}</label>`).join("")}</div>
    <label class="row" style="gap:6px;cursor:pointer;margin-top:10px"><input type="checkbox" id="ev-crossref" style="width:auto" ${f.crossref ? "checked" : ""}> Also ask Crossref about retraction notices <span class="muted">(sends the papers' DOIs to api.crossref.org)</span></label>
    <p class="hint">Retractions are always read from the search records (OpenAlex, PubMed, Europe PMC). Crossref adds notices those records miss.</p>
    <div class="row" style="margin-top:8px"><label class="muted">Papers to read</label><input id="ev-max" type="number" min="1" max="100" style="width:90px" value="${f.maxPapers}"></div></div>
    <div class="card"><h2>The model that reads the papers</h2>${toolModelPicker("ev")}
    <p class="hint">${remote ? "A remote model receives the title and abstract of every paper found." : "The title and abstract of each paper go to the model you choose; with a local model nothing leaves this computer."} It runs at temperature 0.</p>
    <div class="row" style="margin-top:8px"><button class="primary" data-busy onclick="evAsk()">Search and read</button></div></div>`;
}

function evListView() {
  const list = T.evidence.runs;
  return `<div class="card"><div class="row"><h2 style="margin:0">Evidence answer</h2><div class="spacer"></div><button class="primary" onclick="evNew()">Ask a question</button></div>
    <p class="muted">What do the papers say about a question? You see each paper's verdict with the words that show it, the rule that turns them into a summary, and the papers left out, and why. A summary is only given when enough papers have a direction; it always comes with the counts.</p>
    ${list.length ? `<table><thead><tr><th>Question</th><th>Answer</th><th>Papers</th><th>Searched</th><th></th></tr></thead><tbody>${list.map((r) => `<tr><td><a href="#" onclick="evOpenRun('${r.id}');return false">${esc(r.question)}</a></td><td>${esc(r.summary.answer)}</td><td class="n">${r.papers}</td><td class="muted">${esc(r.date)}</td><td><button class="small" onclick="evDelete('${r.id}')">Delete</button></td></tr>`).join("")}</tbody></table>` : `<p class="muted">No questions asked yet.</p>`}</div>`;
}

function evPaperRow(p, i) {
  const w = p.work;
  const design = p.design ? esc(T.evidence.designs[p.design]) : '<span class="muted">not stated</span>';
  return `<tr><td style="vertical-align:top"><input type="checkbox" class="ev-pick" style="width:auto" value="${i}"></td>
    <td style="vertical-align:top"><span class="badge ${evBadge[p.verdict] ?? ""}">${esc(p.verdict)}</span></td>
    <td style="vertical-align:top;min-width:260px"><strong>${w.url ? `<a href="${esc(w.url)}" target="_blank" rel="noreferrer">${esc(w.title)}</a>` : esc(w.title)}</strong><div class="muted" style="font-size:12px">${evWho(w)}</div>
      <blockquote>${esc(p.quote)}<div class="muted">${esc([p.section, p.page ? `page ${p.page}` : "", p.basis === "abstract" ? "title or abstract" : "licensed full text"].filter(Boolean).join(", "))}</div></blockquote>
      ${p.note ? `<div class="hint">${esc(p.note)}</div>` : ""}</td>
    <td style="vertical-align:top">${design}${p.designQuote ? `<div class="muted" style="font-size:12px">“${esc(p.designQuote)}”</div>` : ""}</td>
    <td class="n" style="vertical-align:top">${p.n === null ? '<span class="muted">not stated</span>' : p.n}${p.nQuote ? `<div class="muted" style="font-size:12px">“${esc(p.nQuote)}”</div>` : ""}</td>
    <td style="vertical-align:top">${esc(w.year)}</td><td style="vertical-align:top" class="muted">no</td></tr>`;
}

function evRunView() {
  const d = EV.data;
  if (!d) return `<div class="card empty">Loading…</div>`;
  const { run, summary: s, rule } = d;
  const c = s.counts;
  const kept = run.papers.map((p, i) => [p, i]).filter(([p]) => p.status === "kept");
  const retracted = run.papers.filter((p) => p.status === "retracted");
  const dropped = run.papers.filter((p) => p.status === "dropped");
  const tone = s.answer === "yes" ? "local" : s.answer === "no" ? "remote" : "revise";
  return `<div class="card"><div class="row"><button onclick="evList()">← All answers</button><h2 style="margin:0">${esc(run.question)}</h2></div>
    <p class="muted">Searches: ${run.queries.map((q) => `“${esc(q)}”`).join(", ")}</p>
    <div class="hint"><strong>Coverage.</strong> ${esc(run.coverage)}</div>
    ${run.notes.map((n) => `<div class="problem">${esc(n)}</div>`).join("")}</div>
  <div class="card"><div class="row"><span class="badge ${s.answer === "too few studies" ? "" : tone}" style="font-size:15px">${esc(s.answer)}</span><strong>${esc(s.sentence)}</strong></div>
    <p style="margin:10px 0">${c.supports} support · ${c.opposes} oppose · ${c.mixed} mixed · ${c.noFinding} no finding · ${c.notRelevant} not relevant · ${c.dropped} dropped · ${c.retracted} retracted <span class="muted">(of ${plural(c.papers, "paper")})</span></p>
    ${s.shares ? `<p class="muted">Weighted by design and size: ${evPct(s.shares.supports)} of the weight supports, ${evPct(s.shares.opposes)} opposes, ${evPct(s.shares.mixed)} is mixed. This is not a result on its own: read it with the counts and the papers below.</p>` : ""}
    <details open><summary class="muted" style="cursor:pointer">The rule that made this summary</summary><ol>${rule.map((r) => `<li>${esc(r)}</li>`).join("")}</ol></details></div>
  <div class="card"><div class="row"><h2 style="margin:0">Papers with a verdict (${kept.length})</h2><div class="spacer"></div><button data-busy onclick="evToLibrary()" title="Adds the ticked papers, or all of these when none is ticked">Add to library</button></div>
    ${kept.length ? `<div style="overflow-x:auto"><table><thead><tr><th></th><th>Verdict</th><th>Paper and the words that show it</th><th>Design</th><th>n</th><th>Year</th><th>Retracted</th></tr></thead><tbody>${kept.map(([p, i]) => evPaperRow(p, i)).join("")}</tbody></table></div>` : `<p class="muted">No paper has a verdict. Not in the databases searched on ${esc(run.date)}.</p>`}</div>
  ${retracted.length ? `<div class="card"><h2>Retracted, left out of the summary (${retracted.length})</h2>${retracted.map((p) => `<div class="work"><span class="badge remote">retracted</span> <strong>${esc(p.work.title)}</strong> <span class="muted">${evWho(p.work)} · ${esc(p.note)}</span></div>`).join("")}</div>` : ""}
  ${dropped.length ? `<div class="card"><h2>Left out, and why (${dropped.length})</h2><p class="muted">A verdict is dropped when the model's quote cannot be found in the paper. What the model said is kept so you can see why.</p>${dropped.map((p) => `<div class="work"><strong>${esc(p.work.title)}</strong> <span class="muted">${evWho(p.work)}</span><div class="problem">${esc(p.note)}</div>${p.rejected ? `<details><summary class="muted" style="cursor:pointer">What the model said</summary><p>Verdict: ${esc(p.rejected.verdict)}</p><blockquote>${esc(p.rejected.quote)}</blockquote></details>` : ""}</div>`).join("")}</div>` : ""}
  <p class="muted">Read by ${esc(run.model)} at temperature 0. Every model run is in the run log (library/runs.jsonl), run ${esc(run.id)}.</p>`;
}

// ---------- actions ----------

function evNew() { EV.form = null; EV.view = "new"; render(); }
async function evList() { EV.view = "list"; EV.id = ""; EV.data = null; await load(); }
async function evOpenRun(id) { EV.id = id; EV.view = "run"; EV.data = await api(`/api/evidence/get?id=${encodeURIComponent(id)}`); render(); }
async function evDelete(id) {
  if (!confirm("Delete this answer? The papers stay wherever you added them.")) return;
  await api("/api/evidence/delete", { id });
  await load();
}
async function evSuggest(withModel) {
  evReadForm();
  const f = evForm();
  if (!f.question.trim()) return alert("Type the question first.");
  saveToolForms();
  try {
    const r = await api("/api/evidence/queries", { question: f.question, ...(withModel ? { model: formFor("ev").model } : {}) });
    f.queries = r.queries.join("\n");
  } catch (e) { return alert(e.message); }
  render();
}
async function evAsk() {
  evReadForm();
  saveToolForms();
  const f = evForm();
  if (!f.question.trim()) return alert("Type the question first.");
  EV.before = T.evidence.runs[0]?.id ?? "";
  EV.pending = true;
  await startTool("/api/evidence/ask", { question: f.question, queries: f.queries.split("\n").map((q) => q.trim()).filter(Boolean), sources: [...f.sources], crossref: f.crossref, maxPapers: f.maxPapers, model: formFor("ev").model }, "Starting the search…");
  EV.view = "list";
}
async function evToLibrary() {
  const d = EV.data;
  const ticked = [...document.querySelectorAll(".ev-pick")].filter((x) => x.checked).map((x) => d.run.papers[Number(x.value)].work.id);
  try { alert((await api("/api/evidence/add-to-library", { id: EV.id, ...(ticked.length ? { ids: ticked } : {}) })).message); } catch (e) { alert(e.message); }
}

views["tool:evidence"] = () => {
  if (!T.evidence) return `<div class="card empty">Loading…</div>`;
  if (EV.view === "new") return evNewView();
  if (EV.view === "run") return evRunView();
  return evListView();
};
