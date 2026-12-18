// One agent per task. Claiming a task takes a lock that every worktree of this repository shares, then
// creates the task's branch and worktree. A second claim of the same task fails and says who holds it.
//
//   node scripts/task.ts claim T04 --agent "Puku AI 2.8"   lock T04, branch task/T04 from origin/dev, worktree ../urt-wt/T04
//   node scripts/task.ts list                              every claim, its agent, age and last commit
//   node scripts/task.ts release T04                       drop the lock (the branch and worktree stay)
//
// The lock is a file created with O_EXCL in <git common dir>/urt-claims/, so two agents claiming at the same
// moment cannot both succeed, and it is never committed. Agents on this computer share it; nothing is pushed.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeSync, closeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

interface Claim {
  task: string;
  agent: string;
  claimedAt: string;
  branch: string;
  worktree: string;
}

const git = (args: string[], cwd = process.cwd()) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const commonDir = resolve(git(["rev-parse", "--git-common-dir"]));
const mainRoot = dirname(commonDir);
const claimsDir = join(commonDir, "urt-claims");
const claimFile = (task: string) => join(claimsDir, `${task}.json`);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function taskId(raw: string | undefined): string {
  const id = (raw ?? "").toUpperCase();
  if (!/^T\d{2,3}$/.test(id)) fail(`Give a task id like T04 (got "${raw ?? ""}").`);
  return id;
}

function readClaim(task: string): Claim | null {
  try {
    return JSON.parse(readFileSync(claimFile(task), "utf8")) as Claim;
  } catch {
    return null;
  }
}

function age(iso: string): string {
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  return h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`;
}

function claim(task: string, agent: string, base: string) {
  if (!agent.trim()) fail('Say who is claiming: --agent "Puku AI 2.8".');
  try {
    git(["fetch", "--quiet", "origin"], mainRoot);
  } catch {
    console.warn("Could not fetch origin; using the local copy of it.");
  }
  const briefs = git(["ls-tree", "--name-only", base, "tasks/"], mainRoot).split("\n");
  const brief = briefs.find((f) => f.startsWith(`tasks/${task}-`));
  if (!brief) fail(`No brief for ${task} on ${base}. Briefs there: ${briefs.filter((f) => /tasks\/T\d/.test(f)).join(", ") || "none"}.`);

  mkdirSync(claimsDir, { recursive: true });
  const branch = `task/${task}`;
  const worktree = resolve(mainRoot, "..", "urt-wt", task);
  const record: Claim = { task, agent: agent.trim(), claimedAt: new Date().toISOString(), branch, worktree };
  let fd: number;
  try {
    fd = openSync(claimFile(task), "wx");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    const held = readClaim(task);
    fail(`${task} is already claimed${held ? ` by ${held.agent}, ${age(held.claimedAt)} ago, in ${held.worktree}` : ""}.\nDo not work on it. Tell the owner, who can release it with: node scripts/task.ts release ${task}`);
  }
  writeSync(fd, JSON.stringify(record, null, 2) + "\n");
  closeSync(fd);

  try {
    if (git(["branch", "--list", branch], mainRoot)) {
      if (existsSync(worktree)) console.log(`Reusing the existing worktree of ${branch}.`);
      else git(["worktree", "add", worktree, branch], mainRoot);
    } else {
      git(["worktree", "add", "-b", branch, worktree, base], mainRoot);
    }
  } catch (e) {
    rmSync(claimFile(task), { force: true });
    fail(`Could not create the worktree, so the claim was dropped:\n${(e as { stderr?: string }).stderr ?? (e as Error).message}`);
  }
  console.log(`${task} is yours (${record.agent}).\nBrief:    ${brief}\nBranch:   ${branch}\nWorktree: ${worktree}\nNext:     cd "${worktree}" && pnpm install`);
}

function list() {
  const files = existsSync(claimsDir) ? readdirSync(claimsDir).filter((f) => f.endsWith(".json")).sort() : [];
  if (!files.length) return console.log("No task is claimed.");
  for (const f of files) {
    const c = readClaim(f.replace(/\.json$/, ""));
    if (!c) continue;
    let last = "no commits yet";
    try {
      const out = git(["log", "-1", "--format=%cr: %s", c.branch, "--not", "origin/dev"], mainRoot);
      if (out) last = out;
    } catch {
      last = "branch missing";
    }
    console.log(`${c.task}  ${c.agent}  claimed ${age(c.claimedAt)} ago  [${c.branch}]  last commit ${last}`);
  }
}

function release(task: string) {
  const held = readClaim(task);
  if (!held) fail(`${task} is not claimed.`);
  rmSync(claimFile(task), { force: true });
  console.log(`Released ${task} (was ${held.agent}). Branch ${held.branch} and worktree ${held.worktree} are kept.`);
}

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? (rest[i + 1] ?? "") : undefined;
};
if (cmd === "claim") claim(taskId(rest[0]), flag("agent") ?? "", flag("base") ?? "origin/dev");
else if (cmd === "list") list();
else if (cmd === "release") release(taskId(rest[0]));
else fail("Usage:\n  node scripts/task.ts claim T04 --agent \"Puku AI 2.8\"\n  node scripts/task.ts list\n  node scripts/task.ts release T04");
