// Paper reader screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, ...) and registers itself in `views` and `TOOL_LOADERS`.

TOOL_LOADERS["tool:reader"] = async () => { T.reader = await api("/api/reader/state"); };
const RD_ASPECTS = ["Research question", "Data", "Method", "Main result", "Limitations"];
const readerForm = () => (toolForm.rd ??= { question: "", useModel: true, target: "", level: "plain", aspects: RD_ASPECTS.join("\n"), picked: {} });
let rdPassages = null;
/** The passage with the quoted words marked. */
function passageHtml(text, quote) {
  const parts = quote.split(/\s*(?:\.\.\.|\[\.\.\.\])\s*/).filter((x) => x.length > 8);
  let html = esc(text);
  for (const part of parts) {
    const pattern = esc(part.replace(/[.,;:]+$/, "")).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(?:&quot;|'|‘|’|“|”)/g, "(?:&quot;|'|‘|’|“|”)").replace(/\s+/g, "\\s+").replace(/-/g, "[-‐‑–—]\\s*");
    try { html = html.replace(new RegExp(pattern, "i"), (m) => `<mark>${m}</mark>`); } catch {}
  }
  return html;
}
const rdFlag = (flag) => flag ? ` <span class="badge remote">${esc(flag)}</span>` : "";

function groundedList(points, passages) {
  return points.map((p) => `<div class="grounded"><div>${esc(p.sentence)}${rdFlag(p.flag)}</div>
    <details><summary>“${esc(p.quote.length > 130 ? p.quote.slice(0, 129) + "…" : p.quote)}” <span class="muted">— ${esc(p.section)}${p.page ? `, page ${p.page}` : ""}</span></summary>
    <blockquote>${passageHtml(passages[p.passage] ?? p.quote, p.quote)}<div class="muted">${esc(p.section)}${p.page ? `, page ${p.page}` : ""} · ${p.passage}</div></blockquote></details></div>`).join("");
}
views["tool:reader"] = () => {
  const data = T.reader;
  if (!data) return `<div class="card empty">Loading…</div>`;
  const f = readerForm();
  const doc = data.document;
  const open = `<div class="card"><h2>Read a paper with the sources in view</h2>
    <p class="muted">Open a PDF (or Markdown, text, LaTeX). Every sentence of a summary or answer quotes the passage it comes from, and each quote is checked against the paper: what cannot be quoted is not shown. The file is read on this computer.</p>
    <div class="row"><input type="file" id="rd-file" accept=".pdf,.md,.txt,.tex" style="max-width:420px"><button class="primary" onclick="openFile()">Open</button><span class="muted" id="rd-progress"></span></div></div>`;
  if (!doc) return open;
  const summary = data.summary;
  return `${open}${rdShelf(data)}<div class="card"><h2>${esc(doc.title)}</h2><p class="muted">${esc(doc.name)} · ${plural(doc.count, "passage")}${doc.pages ? ` · ${plural(doc.pages, "page")}` : ""}</p>
      <label class="row" style="gap:8px;margin-bottom:10px;cursor:pointer"><input type="checkbox" id="rd-useModel" style="width:auto" ${f.useModel ? "checked" : ""} onchange="saveToolForms();readerForm().useModel=this.checked;render()"> Use a model (without one, you get sentences picked from the paper)</label>
      ${f.useModel ? toolModelPicker("rd") : ""}
      <div class="row" style="margin-top:12px"><button data-busy class="primary" onclick="summarise()">Summarise</button></div></div>
    ${rdExplainCard(data, f)}
    <div class="card"><h2>Ask about it</h2><div class="row"><input id="rd-question" style="flex:1;min-width:240px" value="${esc(f.question)}" placeholder="e.g. How were participants recruited?" onkeydown="if(event.key==='Enter')askPaper()"><button data-busy onclick="askPaper()">Ask</button></div>
      ${data.answers.map((a) => `<div class="answer"><h3 class="rule">${esc(a.question)}</h3>${a.found ? groundedList(a.points, data.passages) : ""}${a.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}
        ${a.found ? "" : a.passages.map((p) => `<blockquote>${esc(p.text)}<div class="muted">${esc(p.section)}${p.page ? `, page ${p.page}` : ""} · ${p.id}</div></blockquote>`).join("")}
        ${a.model ? `<div class="muted" style="font-size:12px">${esc(a.model)}</div>` : ""}</div>`).join("")}</div>
    ${rdCompareCard(data, f)}
    ${summary ? `<div class="card"><div class="row"><h2 style="margin:0">Summary</h2><div class="spacer"></div><a class="dl" href="/api/reader/summary.md">Download (.md)</a></div><p class="muted">${summary.model ? `Written by ${esc(summary.model)}; every quote checked against the paper.` : "Sentences quoted from the paper."}</p>
      ${groundedList(summary.points, data.passages)}${summary.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}</div>` : ""}`;
};
async function openFile() {
  const file = $("#rd-file").files[0];
  if (!file) return alert("Choose a file first.");
  $("#rd-progress").textContent = `Reading ${file.name}…`;
  const r = await fetch(`/api/reader/open?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
  const j = await r.json();
  if (!r.ok) { $("#rd-progress").textContent = ""; return alert(j.error); }
  T.reader = j;
  render();
}
async function summarise() {
  saveToolForms();
  const f = readerForm();
  await startTool("/api/reader/summary", { useModel: f.useModel, model: f.useModel ? f.model : undefined }, "Reading the paper…");
}
async function askPaper() {
  saveToolForms();
  const f = readerForm();
  if (!f.question.trim()) return alert("Type a question.");
  await startTool("/api/reader/ask", { question: f.question, useModel: f.useModel, model: f.useModel ? f.model : undefined }, "Looking for the answer…");
}

// ---------- explain a passage ----------
function rdShelf(data) {
  if (data.shelf.length < 2) return "";
  return `<div class="card"><h2>Open papers</h2><div class="row" style="flex-wrap:wrap;gap:8px">${data.shelf.map((d) => `<button class="${d.current ? "primary" : ""}" onclick="rdUse(${esc(JSON.stringify(d.name))})" title="${esc(d.title)}">${esc(d.title.length > 40 ? d.title.slice(0, 39) + "…" : d.title)}</button>`).join("")}</div></div>`;
}
function rdExplainCard(data, f) {
  const e = data.explanations[0];
  return `<div class="card"><h2>Explain a passage</h2>
    <p class="muted">Choose a passage below (click it), or select words in it. What the paper says is quoted from the paper; background is general explanation and is marked as not from the paper.</p>
    <div class="row"><input id="rd-target" style="flex:1;min-width:240px" value="${esc(f.target)}" placeholder="A passage number such as P12, or selected text" onkeydown="if(event.key==='Enter')rdExplain()">
      <select id="rd-level" style="width:auto">${data.levels.map((l) => `<option value="${l}" ${f.level === l ? "selected" : ""}>${{ plain: "Plain words", student: "Student", expert: "Expert" }[l]}</option>`).join("")}</select>
      <button data-busy class="primary" onclick="rdExplain()">Explain</button></div>
    <details style="margin-top:10px" ontoggle="rdLoadPassages(this)"><summary class="muted" style="cursor:pointer">Passages of the paper</summary>
      <div id="rd-passages" onmouseup="rdSelect()" style="max-height:320px;overflow:auto;margin-top:8px">${rdPassages ? rdPassageList() : `<span class="muted">Loading…</span>`}</div></details>
    ${e ? rdExplanation(data, e) : ""}</div>`;
}
function rdPassageList() {
  return rdPassages.map((p) => `<div class="grounded" style="cursor:pointer" onclick="if(!getSelection().toString())rdPick('${p.id}')"><span class="muted">${p.id} · ${esc(p.section)}${p.page ? `, page ${p.page}` : ""}</span><div>${esc(p.text)}</div></div>`).join("");
}
async function rdLoadPassages(el) {
  if (!el.open || rdPassages) return;
  try { rdPassages = (await api("/api/reader/passages")).passages; } catch (e) { return alert(e.message); }
  $("#rd-passages").innerHTML = rdPassageList();
}
function rdPick(id) { $("#rd-target").value = id; saveToolForms(); }
function rdSelect() {
  const text = getSelection().toString().replace(/\s+/g, " ").trim();
  if (text.length >= 3) { $("#rd-target").value = text; saveToolForms(); }
}
function rdExplanation(data, e) {
  const where = (p) => `${esc(p.section)}${p.page ? `, page ${p.page}` : ""}`;
  return `<div class="answer" style="margin-top:14px"><div class="row"><h3 class="rule" style="margin:0">${esc(e.passage.id)} · ${e.level}</h3><div class="spacer"></div><a class="dl" href="/api/reader/explain.md">Download (.md)</a></div>
    <h4>What the paper says</h4>${e.paper.length ? groundedList(e.paper, data.passages) : `<div class="hint">Nothing could be traced to the paper.</div>`}
    <h4>Background <span class="badge">not from the paper</span></h4>${e.background.length ? e.background.map((b) => `<div class="grounded">${esc(b)}</div>`).join("") : `<div class="hint">None.</div>`}
    ${e.hasMath ? `<h4>Symbols</h4>${e.symbols.length ? e.symbols.map((x) => x.defined ? `<div class="grounded"><code>${esc(x.symbol)}</code>${groundedList([x.defined], data.passages)}</div>` : `<div class="grounded"><code>${esc(x.symbol)}</code>: <span class="muted">not defined in this paper</span></div>`).join("") : `<div class="hint">No symbol was named.</div>`}` : ""}
    ${e.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}
    ${e.model ? `<div class="muted" style="font-size:12px">${esc(e.model)}</div>` : ""}</div>`;
}
async function rdUse(name) {
  try { T.reader = await api("/api/reader/use", { name }); } catch (e) { return alert(e.message); }
  rdPassages = null;
  render();
}
async function rdExplain() {
  saveToolForms();
  const f = readerForm();
  if (!f.target.trim()) return alert("Click a passage or select some words first.");
  await startTool("/api/reader/explain", { target: f.target, level: f.level, useModel: f.useModel, model: f.useModel ? f.model : undefined }, "Explaining the passage…");
}

// ---------- compare papers ----------
function rdCompareCard(data, f) {
  const options = [...data.shelf.map((d) => ({ key: `d:${d.name}`, title: d.title, note: d.name })), ...data.works.map((w) => ({ key: `w:${w.id}`, title: w.title || `Work ${w.id}`, note: `${w.year || "library"}${w.text ? "" : ", abstract only"}` }))];
  const c = data.comparison;
  return `<div class="card"><h2>Compare papers</h2>
    <p class="muted">Choose two to ${data.maxPapers} papers: the ones you opened here, or papers of your library. Every cell of the table quotes its own paper, or says "not found".</p>
    ${options.length < 2 ? `<div class="hint">Open another paper above (or add papers to your library) to compare.</div>` : `<div style="display:grid;gap:4px;margin-bottom:10px">${options.map((o) => `<label class="row" style="gap:8px;cursor:pointer"><input type="checkbox" style="width:auto" ${f.picked[o.key] ? "checked" : ""} onchange="readerForm().picked[${esc(JSON.stringify(o.key))}]=this.checked"> ${esc(o.title)} <span class="muted">${esc(o.note)}</span></label>`).join("")}</div>
    <label class="muted" for="rd-aspects">What to compare (one per line)</label>
    <textarea id="rd-aspects" style="min-height:96px">${esc(f.aspects)}</textarea>
    <div class="row" style="margin-top:10px"><button data-busy class="primary" onclick="rdCompare()">Compare</button></div>`}
    ${c ? rdComparison(c) : ""}</div>`;
}
function rdComparison(c) {
  const cell = (x) => x.status === "found"
    ? `<div>${esc(x.sentence)}${rdFlag(x.flag)}</div><details><summary class="muted">“${esc(x.quote.length > 70 ? x.quote.slice(0, 69) + "…" : x.quote)}”</summary><blockquote>${passageHtml(x.text || x.quote, x.quote)}<div class="muted">${esc(x.section)}${x.page ? `, page ${x.page}` : ""} · ${esc(x.passage)}</div></blockquote></details>`
    : `<span class="muted" ${x.detail ? `title="${esc(x.detail)}"` : ""}>not found</span>${x.detail ? `<div class="hint">${esc(x.detail)}</div>` : ""}`;
  return `<div style="margin-top:16px"><div class="row"><h3 class="rule" style="margin:0">Comparison</h3><div class="spacer"></div><a class="dl" href="/api/reader/compare.md">Download (.md)</a><a class="dl" href="/api/reader/compare.csv">Download (.csv)</a></div>
    <div style="overflow:auto"><table><thead><tr><th></th>${c.papers.map((p) => `<th>${p.letter}. ${esc(p.title)}${p.abstractOnly ? ` <span class="muted">(abstract only)</span>` : ""}</th>`).join("")}</tr></thead>
    <tbody>${c.rows.map((r) => `<tr><th>${esc(r.aspect)}</th>${r.cells.map((x) => `<td>${cell(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    ${c.differences.length ? `<h4>Where they differ</h4>${c.differences.map((d) => `<div class="grounded">${esc(d.point)}${rdFlag(d.flag)} <span class="muted">(${d.cells.map((x) => `${c.papers[x.paper].letter}: ${esc(c.aspects[x.aspect])}`).join("; ")})</span></div>`).join("")}` : ""}
    ${c.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}
    ${c.model ? `<div class="muted" style="font-size:12px">${esc(c.model)}${c.runId ? ` · run ${esc(c.runId)}` : ""}</div>` : ""}</div>`;
}
async function rdCompare() {
  saveToolForms();
  const f = readerForm();
  const keys = Object.keys(f.picked).filter((k) => f.picked[k]);
  if (keys.length < 2 || keys.length > T.reader.maxPapers) return alert(`Tick 2 to ${T.reader.maxPapers} papers.`);
  const aspects = f.aspects.split("\n").map((a) => a.trim()).filter(Boolean);
  await startTool("/api/reader/compare", { docs: keys.filter((k) => k.startsWith("d:")).map((k) => k.slice(2)), works: keys.filter((k) => k.startsWith("w:")).map((k) => Number(k.slice(2))), aspects, useModel: readerForm().useModel, model: readerForm().useModel ? f.model : undefined }, "Comparing the papers…");
}
