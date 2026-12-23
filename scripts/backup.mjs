// Super backup of the whole repository: every branch and its history (git bundle), tasks, comments, pull requests,
// and a list of all files with check numbers. The result is checked again before it counts.
// Usage: node scripts/backup.mjs make <outDir>          (GITHUB_TOKEN + GITHUB_REPOSITORY add the tasks)
//        node scripts/backup.mjs check <outDir>
//        node scripts/backup.mjs restore <outDir> <fromRef> <slug> <newBranch>
//        node scripts/backup.mjs missing <outDir> <scope> [slug] [v1-160]     (brings back deleted versions and pushes them)
// make takes a scope: full (default), published, component <slug>, release <v1-160>, version <v1-160> <slug>.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
const sum = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

async function pages(path) {
  const { GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
  const out = [];
  for (let page = 1; ; page++) {
    const r = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
      { headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: "application/vnd.github+json" } });
    if (!r.ok) throw new Error(`GitHub ${r.status} for ${path}`);
    const j = await r.json(); out.push(...j); if (j.length < 100) return out;
  }
}
// All branches of this clone, also the ones that exist only on origin.
const branchesOf = () => [...new Set(git(["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"]).split("\n").filter((r) => r && !r.endsWith("/HEAD"))
  .map((r) => r.replace(/^refs\/(heads|remotes\/origin)\//, "")))];

const VERSION = /^v\d+-\d+\/[a-z0-9-]+$/;
/** The branches of one choice. */
function pick(names, scope = "full", slug = "", ver = "") {
  if (scope === "full") return names;
  if (scope === "published") return names.filter((n) => n === "main");
  const v = names.filter((n) => VERSION.test(n));
  if (scope === "component" && slug) return v.filter((n) => n.endsWith(`/${slug}`)).concat("main");
  if (scope === "release" && ver) return v.filter((n) => n.startsWith(`${ver}/`));
  if (scope === "version" && ver && slug) return v.filter((n) => n === `${ver}/${slug}`);
  throw new Error(`Choose what to back up (scope "${scope}" needs more).`);
}
async function make(out, scope = "full", slug = "", ver = "") {
  mkdirSync(out, { recursive: true });
  const names = pick(branchesOf(), scope, slug, ver);
  if (!names.length) throw new Error("There is nothing to back up for this choice.");
  for (const b of names) { try { git(["show-ref", "--verify", "-q", `refs/heads/${b}`]); } catch { git(["branch", "-q", b, `origin/${b}`]); } }
  git(["bundle", "create", resolve(out, "repository.bundle"), ...(scope === "full" ? ["--branches", "--tags"] : names.map((n) => `refs/heads/${n}`))]);
  const files = ["repository.bundle"];
  if (scope === "full" && process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY) {
    for (const [file, path] of [["tasks.json", "issues?state=all"], ["task-comments.json", "issues/comments"], ["pull-requests.json", "pulls?state=all"]]) {
      writeFileSync(join(out, file), JSON.stringify(await pages(path), null, 1)); files.push(file);
    }
  }
  const branches = names.map((name) => ({ name, sha: git(["rev-parse", `refs/heads/${name}`]).trim(), files: git(["ls-tree", "-r", "--name-only", `refs/heads/${name}`]).split("\n").filter(Boolean).length }));
  writeFileSync(join(out, "manifest.json"), JSON.stringify({ time: new Date().toISOString(), scope, slug, version: ver, branches, files: files.map((f) => ({ name: f, sha256: sum(join(out, f)) })) }, null, 2));
  writeFileSync(join(out, "HOW-TO-RESTORE.md"), `# Restore\n\nEverything:\n\n    git clone repository.bundle studio && cd studio && git branch -a\n    git push --mirror <url of an empty repository>\n\nOne article: run the "Restore" action, or\n\n    node scripts/backup.mjs restore <this folder> <branch> <guideline> <new branch>\n\nNot in this backup: tokens, keys, unsaved text, live AEM pages.\n`);
  check(out);
}
/** Opens the backup again: checksums, then every branch must be in the bundle at the same commit with the same files. */
function check(out) {
  const m = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  for (const f of m.files) if (sum(join(out, f.name)) !== f.sha256) throw new Error(`Backup is bad: ${f.name} changed.`);
  const tmp = mkdtempSync(join(tmpdir(), "check-"));
  try {
    git(["clone", "-q", "--mirror", resolve(out, "repository.bundle"), tmp]);
    for (const b of m.branches) {
      const sha = git(["rev-parse", `refs/heads/${b.name}`], tmp).trim(), n = git(["ls-tree", "-r", "--name-only", sha], tmp).split("\n").filter(Boolean).length;
      if (sha !== b.sha || n !== b.files) throw new Error(`Backup is bad: branch ${b.name} is not complete.`);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  console.log(`Backup is good: ${m.branches.length} branches, ${m.files.length} files.`);
}
/** One article from the backup to a new branch that starts from the main of today. It never writes over a branch. */
function restore(out, from, slug, to) {
  if (!/^[a-z0-9-]+$/.test(slug) || !/^v\d+-\d+\/[a-z0-9-]+$/.test(to) || !to.endsWith(`/${slug}`) || !/^(main|v\d+-\d+\/[a-z0-9-]+)$/.test(from)) throw new Error("Wrong guideline or version name.");
  if (branchesOf().includes(to)) throw new Error(`${to} exists already. Choose another version number.`);
  git(["fetch", "-q", resolve(out, "repository.bundle"), `refs/heads/${from}`]);
  const old = git(["rev-parse", "FETCH_HEAD"]).trim();
  git(["checkout", "-q", "-b", to, "origin/main"]);
  git(["rm", "-rq", "--ignore-unmatch", `content/${slug}`]);
  git(["checkout", "-q", old, "--", `content/${slug}`]);
  const dir = `content/${slug}`;
  const doc = JSON.parse(readFileSync(`${dir}/guideline.json`, "utf8"));
  doc.meta = { ...(doc.meta ?? {}), version: to.split("/")[0].slice(1).replace("-", ".") };
  writeFileSync(`${dir}/guideline.json`, JSON.stringify(doc, null, 2) + "\n");
  mkdirSync(`${dir}/review`, { recursive: true });
  writeFileSync(`${dir}/review/state.json`, JSON.stringify({ status: "draft" }, null, 2) + "\n");
  writeFileSync(`${dir}/review/history.json`, "[]\n"); writeFileSync(`${dir}/review/suggestions.json`, "[]\n");
  git(["add", dir]);
  git(["-c", "commit.gpgsign=false", "-c", "user.name=guideline-bot", "-c", "user.email=guideline-bot@users.noreply.github.com", "commit", "-qm", `Restore ${slug} from backup (${from})`]);
  console.log(`Restored as ${to}.`);
}

/** Deleted versions come back under their own name, built on the main of today. What exists is never touched. */
function missing(out, scope, slug = "", ver = "") {
  const heads = git(["bundle", "list-heads", resolve(out, "repository.bundle")]).split("\n").map((l) => l.split(" ")[1]?.replace("refs/heads/", "")).filter((n) => n && VERSION.test(n));
  const want = scope === "full" || scope === "published" ? heads : pick(heads, scope, slug, ver).filter((n) => VERSION.test(n));
  const here = branchesOf(), done = [];
  for (const name of want.filter((n) => !here.includes(n))) {
    const dir = `content/${name.split("/")[1]}`;
    git(["fetch", "-q", resolve(out, "repository.bundle"), `refs/heads/${name}`]);
    const old = git(["rev-parse", "FETCH_HEAD"]).trim();
    git(["checkout", "-q", "-b", name, "origin/main"]);
    git(["rm", "-rq", "--ignore-unmatch", dir]);
    git(["checkout", "-q", old, "--", dir]);
    git(["add", "-A", dir]);
    git(["-c", "commit.gpgsign=false", "-c", "user.name=guideline-bot", "-c", "user.email=guideline-bot@users.noreply.github.com", "commit", "-qm", `Bring back ${name} from backup`, "--allow-empty"]);
    git(["push", "-q", "origin", `${name}:refs/heads/${name}`]);
    done.push(name);
  }
  console.log(done.length ? `Brought back ${done.length}: ${done.join(", ")}` : "Nothing is missing. Nothing changed.");
}

const [cmd, out, ...rest] = process.argv.slice(2);
if (cmd === "make") await make(out, ...rest); else if (cmd === "missing") missing(out, ...rest); else if (cmd === "check") check(out); else if (cmd === "restore") restore(out, ...rest); else { console.error("make | check | restore | missing"); process.exit(2); }
