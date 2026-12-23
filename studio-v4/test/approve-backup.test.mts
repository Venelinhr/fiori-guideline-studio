// V4: approve.mjs with a fake GitHub, and the backup with a real temporary git repository. Run:
// /Users/C5408360/Downloads/figma-aem-github/node_modules/.bin/tsx studio-v4/test/approve-backup.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { approve } from "../approve";

let n = 0; const t = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const team = { designer: ["ann"], editor: ["ed"], admin: ["boss"] };
const rules = JSON.parse(readFileSync("standards/rules.json", "utf8"));
const good = JSON.parse(readFileSync("content/expandable-text/guideline.json", "utf8"));

function fake(doc: any, mergeFails = false) {
  const writes: string[] = [];
  const files: Record<string, any> = { "content/team.json": team, "standards/rules.json": rules, "content/expandable-text/guideline.json": doc, "content/expandable-text/review/state.json": { status: "editor" } };
  const f = (async (url: string, init: any = {}) => {
    const path = url.split("/repos/o/r")[1], method = init.method ?? "GET";
    const reply = (j: unknown, status = 200) => ({ ok: status < 300, status, json: async () => j });
    if (method !== "GET") { writes.push(`${method} ${path}`); if (path === "/merges" && mergeFails) return reply({}, 409); return reply({ sha: "m1" }, 201); }
    if (path.startsWith("/git/ref/")) return reply({ object: { sha: "head1" } });
    const file = path.match(/^\/contents\/([^?]+)/)![1];
    return reply({ sha: "s", content: Buffer.from(JSON.stringify(files[file])).toString("base64") });
  }) as unknown as typeof fetch;
  return { f, writes };
}
const env = { repo: "o/r", token: "t", actor: "ed", slug: "expandable-text", ref: "v1-160/expandable-text" };

await t("not an Editor: stops, writes nothing", async () => {
  const g = fake(good); await assert.rejects(approve({ ...env, actor: "ann" }, g.f), /not an Editor/); assert.equal(g.writes.length, 0);
});
await t("another article in the folder: stops", async () => {
  const g = fake({ ...good, model: { ...good.model, component: "raiting-indicator" } });
  await assert.rejects(approve(env, g.f), /another article/); assert.equal(g.writes.length, 0);
});
await t("merge fails: nothing says approved", async () => {
  const g = fake(good, true); await assert.rejects(approve(env, g.f), /main changed/); assert.deepEqual(g.writes, ["POST /merges"]);
});
await t("good: merge first, then the state, then the check result", async () => {
  const g = fake(good); await approve(env, g.f);
  assert.deepEqual(g.writes.map((w) => w.split(" ")[1].replace(/\/statuses\/.*/, "/statuses")), ["/merges", "/contents/content/expandable-text/review/state.json", "/merges", "/statuses"]);
});

await t("backup holds every branch, and one article comes back as a new version", () => {
  const root = mkdtempSync(join(tmpdir(), "bk-")), origin = join(root, "origin"), work = join(root, "work"), out = join(root, "out");
  const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const script = resolve("scripts/backup.mjs");
  const run = (cwd: string, ...a: string[]) => execFileSync("node", [script, ...a], { cwd, encoding: "utf8", env: { ...process.env, GITHUB_TOKEN: "" }, stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(join(origin, "content/x"), { recursive: true });
  git(origin, "init", "-q", "-b", "main"); git(origin, "config", "user.email", "t@t"); git(origin, "config", "user.name", "t"); git(origin, "config", "commit.gpgsign", "false");
  writeFileSync(join(origin, "content/x/guideline.json"), JSON.stringify({ meta: { version: "1.1" }, model: { text: "old" } }));
  git(origin, "add", "-A"); git(origin, "commit", "-qm", "one");
  git(origin, "checkout", "-qb", "v1-2/x"); writeFileSync(join(origin, "content/x/guideline.json"), JSON.stringify({ meta: { version: "1.2" }, model: { text: "draft" } }));
  git(origin, "commit", "-qam", "two"); git(origin, "checkout", "-q", "main");
  git(root, "clone", "-q", origin, work);
  assert.match(run(work, "make", out), /Backup is good: 2 branches/);
  run(work, "restore", out, "v1-2/x", "x", "v1-9/x");
  const doc = JSON.parse(git(work, "show", "v1-9/x:content/x/guideline.json"));
  assert.deepEqual(doc, { meta: { version: "1.9" }, model: { text: "draft" } });
  assert.throws(() => run(work, "restore", out, "v1-2/x", "x", "v1-2/x"), "never over a branch");
  const part = join(root, "part");
  assert.match(run(work, "make", part, "component", "x"), /3 branches/);
  assert.match(run(work, "make", join(root, "one"), "version", "x", "v1-2"), /1 branches/);
  assert.throws(() => run(work, "make", join(root, "none"), "release", "", "v9-9"), "nothing to back up");
  assert.match(run(work, "missing", out, "full"), /Nothing is missing/);
  git(origin, "branch", "-qD", "v1-2/x"); git(work, "fetch", "-qp"); git(work, "branch", "-qD", "v1-2/x");
  git(work, "checkout", "-q", "main"); git(origin, "checkout", "-q", "main");
  assert.match(run(work, "missing", out, "component", "x"), /Brought back 1: v1-2\/x/);
  assert.match(git(origin, "show", "v1-2/x:content/x/guideline.json"), /draft/);
  cpSync(join(out, "manifest.json"), join(out, "manifest.bak"));
  writeFileSync(join(out, "repository.bundle"), "broken");
  assert.throws(() => run(work, "check", out));
  rmSync(root, { recursive: true, force: true });
});
console.log(`${n} checks passed`);
