// Paper reader screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, ...) and registers itself in `views` and `TOOL_LOADERS`.

TOOL_LOADERS["tool:reader"] = async () => { T.reader = await api("/api/reader/state"); };
const readerForm = () => (toolForm.rd ??= { question: "", useModel: true });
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
function groundedList(points, passages) {
  return points.map((p) => `<div class="grounded"><div>${esc(p.sentence)}</div>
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
  return `${open}<div class="card"><h2>${esc(doc.title)}</h2><p class="muted">${esc(doc.name)} · ${plural(doc.count, "passage")}${doc.pages ? ` · ${plural(doc.pages, "page")}` : ""}</p>
      <label class="row" style="gap:8px;margin-bottom:10px;cursor:pointer"><input type="checkbox" id="rd-useModel" style="width:auto" ${f.useModel ? "checked" : ""} onchange="saveToolForms();readerForm().useModel=this.checked;render()"> Use a model (without one, you get sentences picked from the paper)</label>
      ${f.useModel ? toolModelPicker("rd") : ""}
      <div class="row" style="margin-top:12px"><button data-busy class="primary" onclick="summarise()">Summarise</button></div></div>
    <div class="card"><h2>Ask about it</h2><div class="row"><input id="rd-question" style="flex:1;min-width:240px" value="${esc(f.question)}" placeholder="e.g. How were participants recruited?" onkeydown="if(event.key==='Enter')askPaper()"><button data-busy onclick="askPaper()">Ask</button></div>
      ${data.answers.map((a) => `<div class="answer"><h3 class="rule">${esc(a.question)}</h3>${a.found ? groundedList(a.points, data.passages) : ""}${a.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}
        ${a.found ? "" : a.passages.map((p) => `<blockquote>${esc(p.text)}<div class="muted">${esc(p.section)}${p.page ? `, page ${p.page}` : ""} · ${p.id}</div></blockquote>`).join("")}
        ${a.model ? `<div class="muted" style="font-size:12px">${esc(a.model)}</div>` : ""}</div>`).join("")}</div>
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
