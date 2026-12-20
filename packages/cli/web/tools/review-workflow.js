// Review workflow screen. Screening, matrix and assessment edits stay in their own tools.
const RW = { id: "", creating: false, records: "", protocol: "" };
const rwApi = "/api/review-workflow";
const rwProtocol = {
  title: "",
  pico: { population: "", intervention: "", comparator: "", outcome: "" },
  criteria: [{ kind: "include", text: "" }, { kind: "exclude", text: "" }],
  databases: [{ id: "search-1", name: "", query: "" }],
  dates: { start: "2026-01-01", end: "2026-01-01" },
  columns: [{ id: "effect", name: "Effect estimate", type: "number" }, { id: "se", name: "Standard error", type: "number" }],
  riskOfBias: { tool: "rob2", outcome: "" },
  analyses: [{ outcome: "", meta: { measure: "GEN", columns: { yi: "effect", sei: "se" } } }],
};

TOOL_LOADERS["tool:review-workflow"] = async () => {
  T.reviewWorkflow = await api(rwApi + "/state" + (RW.id ? "?id=" + encodeURIComponent(RW.id) : ""));
};
const rwDownload = (name) => rwApi + "/export?id=" + encodeURIComponent(RW.id) + "&file=" + encodeURIComponent(name);

async function rwSelect(id) {
  RW.id = id;
  RW.creating = false;
  RW.records = "";
  await loadTool();
  render();
}

async function rwCreate() {
  RW.protocol = $("#rw-protocol").value;
  try {
    const made = await api(rwApi + "/new", JSON.parse(RW.protocol));
    RW.protocol = "";
    await rwSelect(made.id);
  } catch (e) { alert(e.message); }
}

async function rwRun(stage, options = {}) {
  if ($("#rw-records")) RW.records = $("#rw-records").value;
  try {
    const records = stage === "search" && !options.online && RW.records.trim() ? JSON.parse(RW.records) : undefined;
    const model = options.useModel ? pickedModel("rw-model") : undefined;
    if (options.useModel && !model?.name?.trim()) throw new Error("Choose a model.");
    await startTool(rwApi + "/run", { id: RW.id, stage, records, model, ...options }, "Running " + stage);
  } catch (e) { alert(e.message); }
}

async function rwOpenTool(index, assessmentIndex = 0) {
  const stage = T.reviewWorkflow.review.stages[index];
  const event = stage.event;
  try {
    if (stage.id === "draft" || stage.id === "checklist") {
      const result = await api(rwApi + "/paper?id=" + encodeURIComponent(RW.id));
      return await openPaper(result.dir);
    }
    go("tool:" + stage.tool);
    if (stage.tool === "screening" && event?.screening) await scOpen(event.screening);
    if (stage.tool === "matrix" && event?.matrix) await mxOpenMatrix(event.matrix);
    if (stage.tool === "risk-of-bias" && event?.assessments?.[assessmentIndex]) await rbOpen(event.assessments[assessmentIndex]);
  } catch (e) { alert(e.message); }
}

function rwActions(stage, index, stages) {
  const { id, status, event } = stage;
  const run = id === "draft" ? 'rwRun("draft", {useModel:true})' : `rwRun("${id}")`;
  const canRun = !index || stages[index - 1].status === "done";
  const button = (action, label) => `<button data-busy ${canRun ? "" : "disabled"} onclick='${action}'>${label}</button>`;
  let tool = `<button onclick="rwOpenTool(${index})">Open tool</button>`;
  if (id === "prisma") tool = status === "done" ? `<a class="dl" href="${rwDownload("prisma-flow.svg")}">PRISMA chart</a>` : "";
  if (id === "draft" || id === "checklist") tool = stages.find((s) => s.id === "draft").status === "done" ?
    `<button onclick="rwOpenTool(${index})">Open paper</button>` : "";
  if (id === "risk-of-bias" && event?.assessments?.length) tool = `<select aria-label="Open assessment" onchange="if(this.value)rwOpenTool(${index},Number(this.value)-1)">
    <option value="">Open assessment…</option>${event.assessments.map((a, i) => `<option value="${i + 1}">${esc(a)}</option>`).join("")}</select>`;
  return `${tool}${button(run, status === "done" ? "Run again" : "Run")}
    ${id === "title-abstract" && event?.screening ? button('if(confirm("Start a new screening project? Its earlier decisions remain in the audit."))rwRun("title-abstract",{restart:true})', "Restart screening") : ""}
    ${id === "search" ? button('if(confirm("Send the protocol queries to their databases?"))rwRun("search",{online:true})', "Search online") : ""}
    ${id === "retrieval" ? button('if(confirm("Send study identifiers to full-text services?"))rwRun("retrieval",{online:true})', "Fetch open full text") + button('rwRun("retrieval",{acceptMissing:true})', "Record missing full texts") : ""}
    ${id === "extraction" ? button('rwRun("extraction",{useModel:true})', "Extract with model") : ""}`;
}

views["tool:review-workflow"] = () => {
  const data = T.reviewWorkflow;
  if (!data) return "";
  const picker = `<div class="card"><div class="row"><select aria-label="Review" onchange="rwSelect(this.value)">
    <option value="">Choose a review</option>${data.reviews.map((r) => `<option value="${esc(r.id)}" ${r.id === RW.id ? "selected" : ""}>${esc(r.title)}</option>`).join("")}
    </select><button onclick="RW.creating=!RW.creating;render()">New review</button></div></div>`;
  if (RW.creating) return picker + `<div class="card"><label for="rw-protocol">Protocol JSON</label>
    <textarea class="paste" id="rw-protocol" rows="18">${esc(RW.protocol || JSON.stringify(rwProtocol, null, 2))}</textarea>
    <button class="primary" onclick="rwCreate()">Create review</button></div>`;
  if (!data.review) return picker;
  const { protocol, stages } = data.review;
  return picker + `<div class="card"><h2>${esc(protocol.title)}</h2>
    <div style="overflow-x:auto"><table><thead><tr><th>Stage</th><th>Status</th><th>Progress</th><th>Actions</th></tr></thead><tbody>
    ${stages.map((s, i) => `<tr><td>${esc(s.label)}</td><td>${esc(s.status)}</td><td>${esc(s.detail)}
      ${s.event ? `<div class="muted">${esc(Object.entries(s.event.counts).map(([k,v]) => v + " " + k).join(" · "))}</div>` : ""}</td>
      <td>${rwActions(s, i, stages)}</td></tr>`).join("")}</tbody></table></div>
    <p>${["methods.md", "supplement.csv", "decisions.csv", "review.log.jsonl",
      ...stages.filter((s) => s.id === "checklist" && s.status === "done").map(() => "prisma-checklist.csv")]
      .map((name) => `<a class="dl" href="${rwDownload(name)}">${esc(name)}</a>`).join(" ")}</p>
    </div><div class="card"><label for="rw-records">Imported search batches (JSON keyed by protocol search id)</label>
    <textarea class="paste" id="rw-records" rows="5" oninput="RW.records=this.value">${esc(RW.records)}</textarea>
    <h3>Model for extraction and writing</h3>${toolModelPicker("rw")}</div>`;
};
