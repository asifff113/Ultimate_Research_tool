// Citation check screen
// A classic script loaded after the page's own: it shares its helpers (api, render, startTool, formFor,
// toolModelPicker ...) and registers itself in `views` and `TOOL_LOADERS`. Names start with cc.
// Two checks: (1) does the work a sentence of your paper cites back that sentence, with the quote beside it;
// (2) how do other papers use a work of your library (Semantic Scholar, with your own key).

const CC = { tab: "draft", dir: "", data: null, report: null, flags: [], filter: "all", work: "", citing: null, waiting: false, busy: false };

TOOL_LOADERS["tool:citation-check"] = async () => {
  CC.data = await api("/api/citation-check/state");
  const withDraft = CC.data.projects.filter((p) => p.hasDraft);
  if (!CC.dir || !withDraft.some((p) => p.dir === CC.dir)) CC.dir = withDraft[0]?.dir ?? "";
  CC.report = null;
  CC.flags = [];
  if (CC.dir) {
    try { const r = await api(`/api/citation-check/report?dir=${encodeURIComponent(CC.dir)}`); CC.report = r.report; CC.flags = r.flags; } catch { /* no report yet */ }
  }
  CC.waiting = false;
};

/** The passage with the quoted words marked (the quote may be shortened with "..."). */
function ccMark(text, quote) {
  const parts = quote.split(/\s*(?:\.\.\.|\[\.\.\.\])\s*/).filter((x) => x.length > 8);
  let html = esc(text);
  for (const part of parts) {
    const pattern = esc(part.replace(/[.,;:]+$/, "")).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(?:&quot;|'|‘|’|“|”)/g, "(?:&quot;|'|‘|’|“|”)").replace(/\s+/g, "\\s+").replace(/-/g, "[-‐‑–—]\\s*");
    try { html = html.replace(new RegExp(pattern, "i"), (m) => `<mark>${m}</mark>`); } catch {}
  }
  return html;
}

const ccBadge = (label) => `<span class="badge ${label === "supported" || label === "supports" ? "local" : label === "not supported" || label === "contrasts" ? "remote" : label === "partly" ? "revise" : ""}">${esc(label)}</span>`;

/** The control that changes a label. The check's own label stays visible beside yours. */
function ccFix(kind, id, label, auto, corrected) {
  const labels = CC.data.labels[kind];
  return `<div class="row" style="gap:8px;margin-top:8px"><span class="muted">Correct this:</span>
    <select id="cc-fix-${id}">${labels.map((l) => `<option value="${esc(l)}" ${l === label ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
    <button class="small" onclick="ccCorrect('${kind}','${id}','${esc(auto)}')">Save my label</button>
    ${corrected ? `<button class="small" onclick="ccReset('${kind}','${id}','${esc(auto)}')">Undo my change (the check said ${esc(auto)})</button>` : ""}</div>`;
}

function ccFinding(f) {
  const where = `${esc(f.passageSection || "text")}${f.page ? `, page ${f.page}` : ""} · ${esc(f.passage)}${f.basis === "abstract" ? " · abstract" : ""}`;
  const source = f.quote ? `<blockquote>${ccMark(f.passageText, f.quote)}<div class="muted">${where}${f.source ? ` · from ${esc(f.source)}` : ""}${f.license ? ` · licence ${esc(f.license)}` : ""}</div></blockquote>`
    : `<div class="muted" style="padding:8px 0">No quote: ${esc(f.reason || "cannot check")}.${f.tried ? ` The model said "${esc(f.tried.label)}" with a quote that could not be found, so the label was dropped.` : ""}</div>`;
  return `<div class="flag ${f.label === "not supported" ? "error" : f.label === "supported" ? "pass" : "warning"}" id="cc-f-${f.id}">
    <div class="row" style="gap:8px">${ccBadge(f.label)}${f.correction ? `<span class="muted">changed by you; the check said ${esc(f.auto)}${f.correction.note ? ` (${esc(f.correction.note)})` : ""}</span>` : ""}<span class="muted">${esc(f.section)} ¶${f.paragraph} · [@${esc(f.citekey)}]${f.workTitle ? ` · ${esc(f.workTitle)}` : ""}</span></div>
    <div class="row" style="gap:16px;align-items:flex-start;margin-top:6px"><div style="flex:1;min-width:240px"><div class="muted">Your sentence</div>${esc(f.sentence)}</div>
      <div style="flex:1;min-width:240px"><div class="muted">The cited work</div>${source}</div></div>
    ${f.missingNumbers.length ? `<div class="hint">The passage does not have: ${f.missingNumbers.map(esc).join(", ")}. A sentence with a number its source lacks is never marked supported.</div>` : ""}
    ${f.why && f.quote ? `<div class="hint">The model's reason (not checked; the quote is): ${esc(f.why)}</div>` : ""}
    ${ccFix("draft", f.id, f.label, f.auto, !!f.correction)}</div>`;
}

function ccDraftTab() {
  const d = CC.data;
  const f = formFor("cc");
  const papers = d.projects.filter((p) => p.hasDraft);
  const r = CC.report;
  const shown = r ? r.findings.filter((x) => CC.filter === "all" || (CC.filter === "attention" ? x.label !== "supported" : x.label === CC.filter)) : [];
  const counts = r ? r.coverage.byLabel : {};
  return `<p class="muted">For each sentence of your paper that cites a work, the work is looked up in your library and a model says whether its text backs the sentence. A label stays only with a quote that is word for word in that work; otherwise it says it cannot check. Each sentence and the passages of its cited work go to the model you choose.</p>
    ${papers.length ? `<div class="row" style="gap:8px"><label>Paper <select id="cc-dir" onchange="ccPick(this.value)">${papers.map((p) => `<option value="${esc(p.dir)}" ${p.dir === CC.dir ? "selected" : ""}>${esc(p.title)}${p.last ? ` (checked ${esc(p.last.checked.slice(0, 10))})` : ""}</option>`).join("")}</select></label></div>
      ${toolModelPicker("cc")}
      <label class="row" style="gap:8px;margin-top:8px;cursor:pointer"><input type="checkbox" id="cc-open" style="width:auto" ${f.open ? "checked" : ""}> Quote full text only when its licence is open (Creative Commons or public domain)</label>
      <div class="row" style="margin-top:12px"><button data-busy class="primary big" onclick="ccRun()">Check the citations</button></div>`
      : `<div class="hint">You have no paper with a draft yet. Write one in the Writing tool, then come back.</div>`}
    ${r ? `<div class="card" style="margin-top:14px"><h2>${esc(r.title)}</h2>
      <p class="muted">${esc(r.coverage.summary)} Model ${esc(r.model)}, temperature ${r.temperature}${r.runId ? `, run ${esc(r.runId)}` : ""}. Checked against ${esc(r.coverage.databases)} on ${esc(r.coverage.date)}.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap">${["supported", "partly", "not supported", "cannot check"].map((l) => `<span>${ccBadge(l)} ${counts[l] ?? 0}</span>`).join("")}</div>
      ${r.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}
      <div class="row" style="gap:8px;margin:10px 0"><span class="muted">Show</span><select id="cc-filter" onchange="CC.filter=this.value;render()">${[["all", "all"], ["attention", "needs a look"], ["supported", "supported"], ["partly", "partly"], ["not supported", "not supported"], ["cannot check", "cannot check"]].map(([v, t]) => `<option value="${v}" ${CC.filter === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      ${shown.map(ccFinding).join("") || `<p class="muted">${r.findings.length ? "No sentence matches this filter." : "Nothing in this paper cites a work as [@key]."}</p>`}
      ${CC.flags.length ? `<details style="margin-top:12px"><summary>${plural(CC.flags.length, "flag")} in the form of the Check tab (separate from it)</summary>${CC.flags.map((x) => `<div class="flag ${x.severity === "warning" ? "warning" : ""}"><span class="muted">${esc(x.rule)} · ${esc(x.section)} ¶${x.paragraph}</span><br>${esc(x.message)}</div>`).join("")}</details>` : ""}
      <details style="margin-top:10px"><summary>The rule</summary><p class="muted">${esc(d.rules.draft)}</p></details></div>` : papers.length ? `<p class="muted" style="margin-top:12px">This paper has not been checked yet.</p>` : ""}`;
}

function ccWorkTab() {
  const d = CC.data;
  const c = CC.citing;
  const works = d.works.filter((w) => w.lookup);
  return `<p class="muted">How do other papers use a work of your library? Sentences that cite it are fetched from Semantic Scholar and labelled <em>supports</em>, <em>contrasts</em> or <em>mentions</em> by a fixed rule you can read below. This needs your own Semantic Scholar API key. Only the work's identifier is sent; nothing is scraped, and the sentences are shown here and not stored.</p>
    ${d.hasKey ? "" : `<div class="hint">No Semantic Scholar API key is set. Add SEMANTIC_SCHOLAR_API_KEY under Models first: without it nothing is fetched.</div>`}
    ${works.length ? `<div class="row" style="gap:8px"><label>Work <select id="cc-work">${works.map((w) => `<option value="${w.id}" ${String(w.id) === String(CC.work) ? "selected" : ""}>${esc(w.title)}${w.year ? ` (${esc(w.year)})` : ""}</option>`).join("")}</select></label>
      <button data-busy class="primary" onclick="ccCiting()">Fetch citing sentences</button></div>` : `<div class="hint">No work in your library has an identifier Semantic Scholar knows (a DOI, arXiv or PubMed id). Add papers in the Library tool first.</div>`}
    ${c ? `<div class="card" style="margin-top:14px"><h2>${esc(c.workTitle)}</h2>
      ${c.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}
      ${c.available ? `<div class="row" style="gap:12px;flex-wrap:wrap">${["supports", "contrasts", "mentions"].map((l) => `<span>${ccBadge(l)} ${c.counts[l] ?? 0}</span>`).join("")}<span class="muted">of ${plural(c.citingPapers, "citing paper")}, fetched ${esc(c.fetched.slice(0, 10))}</span></div>
      ${c.items.map((i) => `<div class="flag ${i.label === "contrasts" ? "error" : i.label === "supports" ? "pass" : ""}" id="cc-f-${i.id}"><div class="row" style="gap:8px">${ccBadge(i.label)}${i.correction ? `<span class="muted">changed by you; the rule said ${esc(i.auto)}</span>` : ""}<span class="muted">${esc(i.citing.title)}${i.citing.year ? ` (${esc(i.citing.year)})` : ""}</span></div>
        <blockquote>${esc(i.context)}</blockquote>
        <div class="hint">Rule ${esc(i.rule)}${i.cues.length ? `: ${i.cues.map(esc).join(", ")}` : ": no cue word"}${i.intents.length ? ` · Semantic Scholar intent: ${i.intents.map(esc).join(", ")}` : ""}${i.isInfluential ? " · influential citation" : ""}</div>
        ${ccFix("citing", i.id, i.label, i.auto, !!i.correction)}</div>`).join("")}
      <p class="muted" style="margin-top:10px">${esc(c.attribution)}</p>
      <details><summary>The rule</summary><p class="muted">${esc(c.rule)}</p></details>` : ""}</div>` : ""}`;
}

views["tool:citation-check"] = () => {
  if (!CC.data) return `<div class="card empty">Loading…</div>`;
  return `<div class="card"><h2>Citation check</h2>
    <div class="seg"><button class="${CC.tab === "draft" ? "on" : ""}" onclick="CC.tab='draft';saveToolForms();render()">Does the cited paper back my sentence?</button><button class="${CC.tab === "work" ? "on" : ""}" onclick="CC.tab='work';saveToolForms();render()">How do others cite a work?</button></div>
    <div style="margin-top:12px">${CC.tab === "draft" ? ccDraftTab() : ccWorkTab()}</div></div>`;
};

async function ccPick(dir) {
  saveToolForms();
  CC.dir = dir;
  const r = await api(`/api/citation-check/report?dir=${encodeURIComponent(dir)}`);
  CC.report = r.report;
  CC.flags = r.flags;
  render();
}
async function ccRun() {
  saveToolForms();
  const f = formFor("cc");
  if (!CC.dir) return alert("Choose a paper.");
  CC.filter = "all";
  await startTool("/api/citation-check/check", { dir: CC.dir, model: f.model, open: !!f.open }, "Checking each citation against your library…");
}
async function ccCiting() {
  saveToolForms();
  CC.work = $("#cc-work")?.value ?? CC.work;
  if (!CC.work) return;
  CC.citing = null;
  try { CC.citing = (await api("/api/citation-check/citing", { work: Number(CC.work) })).report; } catch (e) { alert(e.message); }
  render();
}
async function ccSave(kind, id, label, was) {
  try { await api("/api/citation-check/correct", { kind, id, label, was }); } catch (e) { return alert(e.message); }
  if (kind === "draft") await ccPick(CC.dir);
  else {
    // The sentences are not stored, so the page keeps the ones it has and shows the new label.
    const it = CC.citing?.items.find((x) => x.id === id);
    if (it) {
      it.label = label || it.auto;
      it.correction = label ? { label, was: it.auto, note: "", time: new Date().toISOString() } : null;
      for (const l of ["supports", "contrasts", "mentions"]) CC.citing.counts[l] = CC.citing.items.filter((x) => x.label === l).length;
    }
    render();
  }
}
function ccCorrect(kind, id, was) { saveToolForms(); return ccSave(kind, id, $(`#cc-fix-${id}`).value, was); }
function ccReset(kind, id, was) { return ccSave(kind, id, "", was); }
