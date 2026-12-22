// Ask your library screen
// A classic script loaded after the page's own: it shares its helpers (api, render, startTool, toolModelPicker ...).
// Every sentence of an answer carries a number; the number opens the passage with the quote marked.

TOOL_LOADERS["tool:ask-library"] = async () => {
  T.askLibrary = await api("/api/ask-library/state");
  const f = alForm();
  // A question just asked: its answer is saved in the conversation, the newest one when it was a new conversation.
  if (f.waiting && !f.thread) f.thread = T.askLibrary.threads[0]?.id ?? "";
  f.waiting = false;
  if (f.thread) {
    try { f.current = (await api(`/api/ask-library/thread?id=${encodeURIComponent(f.thread)}`)).thread; } catch { f.current = null; f.thread = ""; }
  }
};
const alForm = () => {
  const f = formFor("al");
  for (const [k, v] of Object.entries({ question: "", thread: "", current: null, scope: "all", collection: "", tag: "", open: false, openCite: "", waiting: false })) f[k] ??= v;
  return f;
};

/** The passage with the quoted words marked (the quote may be shortened with "..."). */
function alPassageHtml(text, quote) {
  const parts = quote.split(/\s*(?:\.\.\.|\[\.\.\.\])\s*/).filter((x) => x.length > 8);
  let html = esc(text);
  for (const part of parts) {
    const pattern = esc(part.replace(/[.,;:]+$/, "")).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(?:&quot;|'|‘|’|“|”)/g, "(?:&quot;|'|‘|’|“|”)").replace(/\s+/g, "\\s+").replace(/-/g, "[-‐‑–—]\\s*");
    try { html = html.replace(new RegExp(pattern, "i"), (m) => `<mark>${m}</mark>`); } catch {}
  }
  return html;
}
const alWhere = (c) => `${esc(c.section)}${c.page ? `, page ${c.page}` : ""} · ${esc(c.passage)}${c.basis === "abstract" ? " · abstract" : ""}`;

function alTurn(turn, index, thread) {
  const f = alForm();
  const cites = turn.citations.map((c) => {
    const open = f.openCite === `${index}:${c.n}`;
    return `<div class="grounded" id="al-c-${index}-${c.n}"><div><a href="#" onclick="alToggle('${index}:${c.n}');return false"><strong>[${c.n}]</strong></a> ${esc(c.authors.slice(0, 2).join(", "))}${c.authors.length > 2 ? " et al." : ""}${c.year ? ` (${esc(c.year)})` : ""}. ${esc(c.title)} <span class="muted">— ${alWhere(c)}</span></div>
      ${open ? `<blockquote>${alPassageHtml(c.text, c.quote)}<div class="muted">${esc(c.source ? `from ${c.source}` : "")}${c.license ? ` · licence ${esc(c.license)}` : ""}</div></blockquote>` : ""}</div>`;
  }).join("");
  const body = turn.found ? turn.sentences.map((s) => `${esc(s.text)} ${(s.cites ?? [s.cite]).map((n) => `<a href="#" onclick="alToggle('${index}:${n}');return false"><sup>[${n}]</sup></a>`).join(" ")}${s.flag ? ` <span class="badge remote">${esc(s.flag)}</span>` : ""}`).join(" ") : `<strong>${esc(turn.answer)}</strong>`;
  const dropped = turn.dropped.length ? `<details style="margin-top:10px"><summary>${plural(turn.dropped.length, "sentence")} left out, because they could not be traced</summary>
      ${turn.dropped.map((d) => `<div class="hint"><div>${esc(d.sentence)}</div><div class="muted">${esc(d.detail)}</div></div>`).join("")}</details>` : "";
  const closest = !turn.found && turn.closest.length ? `<div style="margin-top:10px"><div class="muted">The closest passages:</div>${turn.closest.map((p) => `<blockquote>${esc(p.text)}<div class="muted">${esc(p.title)} — ${esc(p.section)}${p.page ? `, page ${p.page}` : ""}${p.basis === "abstract" ? " · abstract" : ""}</div></blockquote>`).join("")}</div>` : "";
  return `<div class="answer"><h3 class="rule">${esc(turn.question)}</h3><p>${body}</p>${cites}${dropped}${closest}
    ${turn.notes.map((n) => `<div class="hint">${esc(n)}</div>`).join("")}
    <div class="row" style="margin-top:8px;gap:10px">${turn.found ? `<button class="small" onclick="alCopy(${index})">Copy as Markdown with citekeys</button>` : ""}<a class="dl" href="/api/ask-library/answer.md?thread=${encodeURIComponent(thread.id)}&turn=${index}">Download with sources (.md)</a></div>
    <div class="muted" style="font-size:12px;margin-top:6px">${esc(turn.coverage.summary)} ${esc(turn.model)}${turn.runId ? ` · run ${esc(turn.runId)}` : ""}</div></div>`;
}

views["tool:ask-library"] = () => {
  const d = T.askLibrary;
  if (!d) return `<div class="card empty">Loading…</div>`;
  const f = alForm();
  const cur = f.current;
  const scopePicker = cur ? `<p class="muted">Follow-up in this conversation: the scope stays as it was.</p>` : `<div class="row" style="gap:8px;margin-bottom:10px">
      <label>Ask <select id="al-scope" onchange="saveToolForms();alForm().scope=this.value;render()"><option value="all" ${f.scope === "all" ? "selected" : ""}>the whole library (${plural(d.works.length, "work")})</option><option value="collection" ${f.scope === "collection" ? "selected" : ""} ${d.collections.length ? "" : "disabled"}>a collection</option><option value="tag" ${f.scope === "tag" ? "selected" : ""} ${d.tags.length ? "" : "disabled"}>a tag</option></select></label>
      ${f.scope === "collection" ? `<select id="al-collection">${d.collections.map((c) => `<option value="${esc(c.path)}" ${c.path === f.collection ? "selected" : ""}>${esc(c.path)} (${c.works})</option>`).join("")}</select>` : ""}
      ${f.scope === "tag" ? `<select id="al-tag">${d.tags.map((t) => `<option value="${esc(t.name)}" ${t.name === f.tag ? "selected" : ""}>${esc(t.name)} (${t.works})</option>`).join("")}</select>` : ""}</div>`;
  return `<div class="card"><h2>Ask your library</h2>
    <p class="muted">Every sentence of an answer quotes the paper it cites, and each quote is checked against the stored text of that paper: what cannot be traced is not shown, and your library may simply not answer. Your question and the passages found go to the model you pick below; with a local model nothing leaves this computer. Full text is quoted only where it is yours or a licence is recorded; otherwise the abstract is used.</p>
    ${d.works.length ? "" : `<div class="hint">The library is empty. Add papers in the Library tool first.</div>`}
    ${scopePicker}
    ${toolModelPicker("al")}
    <div class="row" style="margin-top:12px"><input id="al-question" style="flex:1;min-width:260px" value="${esc(f.question)}" placeholder="${cur ? "Ask a follow-up…" : "e.g. Does spaced practice improve recall after a week?"}" onkeydown="if(event.key==='Enter')alAsk()"><button data-busy class="primary" onclick="alAsk()">Ask</button>${cur ? `<button onclick="alNew()">New conversation</button>` : ""}</div>
    <label class="row" style="gap:8px;margin-top:8px;cursor:pointer"><input type="checkbox" id="al-open" style="width:auto" ${f.open ? "checked" : ""}> Quote full text only when its licence is open (Creative Commons or public domain)</label></div>
    ${cur ? `<div class="card"><h2>${esc(cur.title)}</h2>${cur.turns.map((t, i) => alTurn(t, cur.turns.length - 1 - i, cur)).reverse().join("")}</div>` : ""}
    ${d.threads.length ? `<div class="card"><h2>Earlier conversations</h2>${d.threads.map((t) => `<div class="row"><a href="#" onclick="alOpen('${t.id}');return false">${esc(t.title)}</a><span class="muted">${plural(t.turns, "question")}</span><div class="spacer"></div><button class="small" onclick="alDelete('${t.id}')">Delete</button></div>`).join("")}</div>` : ""}`;
};
function alToggle(key) { saveToolForms(); const f = alForm(); f.openCite = f.openCite === key ? "" : key; render(); }
function alNew() { saveToolForms(); Object.assign(alForm(), { thread: "", current: null, openCite: "" }); render(); }
async function alOpen(id) { saveToolForms(); const f = alForm(); f.thread = id; f.current = (await api(`/api/ask-library/thread?id=${encodeURIComponent(id)}`)).thread; f.openCite = ""; render(); }
async function alDelete(id) {
  if (!confirm("Delete this conversation? The papers and the run log are not touched.")) return;
  await api("/api/ask-library/delete", { thread: id });
  const f = alForm();
  if (f.thread === id) Object.assign(f, { thread: "", current: null });
  T.askLibrary = await api("/api/ask-library/state");
  render();
}
async function alCopy(index) {
  const f = alForm();
  const turn = f.current.turns[index];
  const key = (n) => turn.citations.find((c) => c.n === n)?.citekey || `work${turn.citations.find((c) => c.n === n)?.workId}`;
  const text = turn.sentences.map((s) => `${s.text}${s.flag ? ` [${s.flag}]` : ""} ${(s.cites ?? [s.cite]).map((n) => `[@${key(n)}]`).join(" ")}`).join(" ") + "\n";
  try { await navigator.clipboard.writeText(text); alert("Copied. Each sentence ends with its citekey, for example [@key]."); } catch { prompt("Copy this:", text); }
}
async function alAsk() {
  saveToolForms();
  const f = alForm();
  if (!f.question.trim()) return alert("Type a question.");
  const scope = f.scope === "collection" ? { collection: f.collection || $("#al-collection")?.value } : f.scope === "tag" ? { tag: f.tag || $("#al-tag")?.value } : {};
  const question = f.question;
  f.question = "";
  f.waiting = true;
  await startTool("/api/ask-library/ask", { question, thread: f.thread || undefined, scope, model: f.model, open: f.open }, "Looking in your library…");
}
