// Reviewer simulation screen
// A screen of the web page: a classic script loaded after the page's own, so it shares its helpers (api, render,
// startTool, formFor, ...) and registers itself in `views` and `TOOL_LOADERS`.

TOOL_LOADERS["tool:reviewer"] = async () => { T.review = await api("/api/reviewer/result"); };
views["tool:reviewer"] = () => {
  const f = formFor("rev");
  const r = T.review?.review;
  const n = (s) => r.objections.filter((o) => o.severity === s).length;
  const result = !r ? "" : `<div class="card"><div class="row"><h2 style="margin:0">${esc(r.title)}</h2><div class="spacer"></div><a class="dl" href="/api/reviewer/review.md">Download (.md)</a></div>
    <p class="muted">${n("major")} major and ${n("minor")} minor objections. ${r.model ? `From the built-in checks and ${esc(r.model)}.` : "From the built-in checks only."}</p>
    ${r.notes.map((x) => `<div class="hint">${esc(x)}</div>`).join("")}
    ${r.objections.map((o) => `<div class="flag ${o.severity === "major" ? "error" : "warning"}"><span class="badge">${o.severity}</span> <span class="muted">${esc(o.category)}${o.source === "model" ? " · from the model" : ""}</span><br><strong>${esc(o.objection)}</strong>
      ${o.sentences.map((s) => `<blockquote>${esc(s.text)}<div class="muted">${esc(s.section)} ¶${s.paragraph}</div></blockquote>`).join("")}
      <div><em>Suggested fix:</em> ${esc(o.fix)}</div></div>`).join("") || "<p>No objections found by the checks.</p>"}</div>`;
  return `<div class="card"><h2>See the objections before reviewers do</h2>
    <p class="muted">Built-in checks look for unsupported claims, missing limitations, overclaiming, missing baselines and statistics. A model can then read the paper for the rest; each objection points at the sentences that invite it.</p>
    ${paperPicker("rev")}
    <label style="display:flex;gap:8px;align-items:center;margin:14px 0;cursor:pointer"><input type="checkbox" id="rev-useModel" style="width:auto" ${f.useModel ? "checked" : ""} onchange="setToolForm('rev','useModel',this.checked)"> Also ask a model to read the paper</label>
    ${f.useModel ? toolModelPicker("rev") : ""}
    <div class="row" style="margin-top:14px"><button data-busy class="primary big" onclick="runReview()">Find likely objections</button></div></div>${result}`;
};
async function runReview() {
  const paper = paperChoice("rev"), f = formFor("rev");
  T.review = null;
  await startTool("/api/reviewer/run", { ...paper, useModel: f.useModel, model: f.useModel ? f.model : undefined }, "Reading the paper…");
  render();
}
