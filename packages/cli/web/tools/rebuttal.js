// Response to reviewers screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, ...) and registers itself in `views` and `TOOL_LOADERS`.

TOOL_LOADERS["tool:rebuttal"] = async () => { T.rebuttal = await api("/api/rebuttal/state"); };
const ACTIONS = { undecided: "Not decided", change: "Change the paper", rebuttal: "Rebuttal", answer: "Answer only" };
views["tool:rebuttal"] = () => {
  const data = T.rebuttal;
  if (!data) return `<div class="card empty">Loading…</div>`;
  if (data.open) return responseView(data.open);
  const f = formFor("resp");
  f.reviews ??= "";
  return `<div class="card"><h2>Answer every comment, track every change</h2>
    <p class="muted">Paste the reviews as you received them. They are split into numbered points and tied to the sentences they are about; you decide for each whether the paper changes or you reply with a rebuttal. Splitting works on this computer; a model is only used when you ask it to draft.</p>
    <label class="f">The paper</label>${paperPicker("resp")}
    <label class="f" style="margin-top:14px">The reviews</label><textarea class="paste" id="resp-reviews" style="min-height:260px" placeholder="Reviewer 1\n1. …\n2. …\n\nReviewer 2\n…">${esc(f.reviews)}</textarea>
    <div class="row" style="margin-top:14px"><button class="primary big" onclick="createResponse()">Split into points</button></div></div>
    ${data.sessions.length ? `<div class="card"><h2>Your responses</h2><div class="list">${data.sessions.map((x, i) => `<div class="item" onclick="openResponse(${i})"><div style="flex:1"><div class="t">${esc(x.title)}</div><div class="muted" style="font-size:13px">${new Date(x.updated).toLocaleString()}</div></div><span class="badge">${x.done}/${x.total} done</span></div>`).join("")}</div></div>` : ""}`;
};
function responseView(r) {
  const p = r.progress;
  const card = (x, i) => `<div class="card point ${x.done ? "is-done" : ""}"><div class="row"><h2 style="margin:0">${esc(x.id)}</h2><span class="muted">${esc(x.reviewer)} · ${x.kind}</span><div class="spacer"></div>
      <label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" style="width:auto" ${x.done ? "checked" : ""} onchange="savePoint(${i},{done:this.checked})"> Done</label>
      ${i > 0 && r.points[i - 1].reviewer === x.reviewer ? `<button class="small" onclick="mergePoint(${i})" title="Join this to the point above">Join to previous</button>` : ""}</div>
    <textarea aria-label="Comment" onchange="savePoint(${i},{comment:this.value})">${esc(x.comment)}</textarea>
    ${x.targets.map((t, k) => `<blockquote>${esc(t.text)}<div class="muted">${esc(t.section)} ¶${t.paragraph}${x.status[k] === "changed" ? ' · <span class="badge local">changed since</span>' : ""}</div></blockquote>`).join("") || '<p class="muted">No sentence of the paper was matched to this comment.</p>'}
    <div class="grid gm"><div><label class="f">What happens</label><select onchange="savePoint(${i},{action:this.value})">${Object.entries(ACTIONS).map(([v, l]) => `<option value="${v}" ${v === x.action ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div style="${x.action === "change" ? "" : "visibility:hidden"}"><label class="f">Change to make</label><input value="${esc(x.change)}" onchange="savePoint(${i},{change:this.value})" placeholder="e.g. Add a paragraph on how schools were chosen"></div></div>
    <label class="f" style="margin-top:10px">Reply in the letter</label><textarea style="min-height:90px" onchange="savePoint(${i},{response:this.value})" placeholder="We thank the reviewer…">${esc(x.response)}</textarea>
    <div class="row" style="margin-top:8px"><button data-busy class="small" onclick="draftAnswers(${i})">Draft with the model</button>${x.draftedBy ? `<span class="muted" style="font-size:12px">Drafted by ${esc(x.draftedBy)}: check it before you send it.</span>` : ""}</div></div>`;
  return `<div class="card"><div class="row"><button onclick="openResponse(null)">← All responses</button><h2 style="margin:0">${esc(r.title)}</h2><div class="spacer"></div><a class="dl" href="/api/rebuttal/letter.docx">Letter (.docx)</a><a class="dl" href="/api/rebuttal/letter.md">Letter (.md)</a></div>
    <p><strong>${p.done} of ${p.total} done</strong> <span class="muted">· ${plural(p.changes, "change")} · ${plural(p.rebuttals, "rebuttal")} · ${p.undecided} not decided. Until every point is done the letter is marked as a draft, and changes not yet done appear as pending.</span></p>
    <progress value="${p.done}" max="${p.total}" style="width:100%"></progress>
    ${r.paperAvailable ? "" : '<div class="problem">The paper can no longer be opened.</div>'}
    <div style="margin-top:12px">${toolModelPicker("resp")}</div>
    <div class="row" style="margin-top:10px"><button data-busy class="primary" onclick="draftAnswers()">Draft the unanswered points</button><span class="muted">Drafts never claim a change was made; you mark that.</span></div></div>
    ${r.points.map(card).join("")}`;
}
async function createResponse() {
  const paper = paperChoice("resp");
  const f = formFor("resp");
  try { T.rebuttal = await api("/api/rebuttal/create", { ...paper, reviews: f.reviews }); } catch (e) {
    if (!/already exists/.test(e.message) || !confirm("This paper already has a response. Replace it?")) return alert(e.message);
    T.rebuttal = await api("/api/rebuttal/create", { ...paper, reviews: f.reviews, fresh: true });
  }
  f.reviews = "";
  delete toolForm.resp.text;
  toolForm.resp.text = "";
  render();
  scrollTo(0, 0);
}
async function openResponse(i) {
  T.rebuttal = await api("/api/rebuttal/open", { folder: i === null ? null : T.rebuttal.sessions[i].folder });
  render();
  scrollTo(0, 0);
}
async function savePoint(i, patch) {
  try { T.rebuttal = await api("/api/rebuttal/point", { id: T.rebuttal.open.points[i].id, ...patch }, "PUT"); } catch (e) { return alert(e.message); }
  const y = scrollY;
  render();
  scrollTo(0, y);
}
async function mergePoint(i) {
  try { T.rebuttal = await api("/api/rebuttal/merge", { id: T.rebuttal.open.points[i].id }); } catch (e) { return alert(e.message); }
  render();
}
async function draftAnswers(i) {
  saveToolForms();
  const id = i === undefined ? undefined : T.rebuttal.open.points[i].id;
  await startTool("/api/rebuttal/draft", { id, model: formFor("resp").model }, "Drafting…");
}
