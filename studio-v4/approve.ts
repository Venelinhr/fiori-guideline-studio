// The editor's Approve, run by GitHub (approve.yml) so the role is checked outside the browser.
// Order: role, finished, merge into main, then write "approved". A failed step never leaves a false "Approved".
import { grantsOf, isAdmin, type Team } from "./access";
import { wrongArticle } from "./trust";
import * as FL from "./flow";
import { checkGuideline, type Rules } from "../checks/final-check";

export interface Env { repo: string; token: string; actor: string; slug: string; ref: string }
type F = typeof fetch;

export async function approve(e: Env, f: F = fetch, now = () => new Date().toISOString()): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(e.slug) || !new RegExp(`^v\\d+-\\d+/${e.slug}$`).test(e.ref)) throw new Error("Wrong guideline or version name.");
  const api = `https://api.github.com/repos/${e.repo}`;
  const headers = { authorization: `Bearer ${e.token}`, accept: "application/vnd.github+json", "content-type": "application/json" };
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await f(`${api}${path}`, { ...init, headers });
    if (!r.ok) throw new Error(r.status === 409 ? "main changed the same text. Open the version and update it first." : `GitHub ${r.status} for ${path}`);
    return r.status === 204 ? undefined : r.json();
  };
  const read = async (path: string, ref: string, fallback?: unknown) => {
    const r = await f(`${api}/contents/${path}?ref=${encodeURIComponent(ref)}`, { headers });
    if (r.status === 404 && fallback !== undefined) return { json: fallback as any, sha: undefined };
    if (!r.ok) throw new Error(`Cannot read ${path} on ${ref}.`);
    const j = await r.json(); return { json: JSON.parse(Buffer.from(j.content, "base64").toString("utf8")), sha: j.sha as string };
  };
  const team = (await read("content/team.json", "main")).json as Team;
  const owner = e.repo.split("/")[0];
  if (!grantsOf(team, e.actor).some((g) => g.rights.includes("approve")) && !isAdmin(team, e.actor, owner)) throw new Error(`${e.actor} is not an Editor. Only a role with the right "Approve" can approve.`);

  // The head is taken first: exactly what is checked is what is merged.
  const head = (await call(`/git/ref/heads/${e.ref}`)).object.sha as string;
  const doc = (await read(`content/${e.slug}/guideline.json`, head)).json;
  if (wrongArticle(doc.model, e.slug)) throw new Error(`The folder ${e.slug} holds another article (${doc.model.component}).`);
  const left = FL.placeholderCount(doc.model.sections);
  if (left) throw new Error(`${left} sample texts or pictures are left.`);
  const rules = (await read("standards/rules.json", "main")).json as Rules;
  const result = checkGuideline(e.slug, doc, rules);
  if (result.findings.some((x) => x.rule === "required-section")) throw new Error("A required section is missing.");

  const merge = (from: string, message: string) => call(`/merges`, { method: "POST", body: JSON.stringify({ base: "main", head: from, commit_message: message }) });
  await merge(head, `Publish ${e.slug} (${e.ref}), approved by ${e.actor}`);
  const state = await read(`content/${e.slug}/review/state.json`, e.ref, {});
  (state.json.signoffs ??= []).push({ role: "editor", name: e.actor, action: "approved", time: now() });
  state.json.status = "approved";
  await call(`/contents/content/${e.slug}/review/state.json`, { method: "PUT", body: JSON.stringify({ branch: e.ref, message: `${e.slug}: approved by ${e.actor}`, sha: state.sha, content: Buffer.from(JSON.stringify(state.json, null, 2) + "\n").toString("base64") }) });
  const done = (await merge(e.ref, `${e.slug}: approved`)) as { sha?: string } | undefined;
  const sha = done?.sha ?? ((await call(`/git/ref/heads/main`)).object.sha as string);
  await call(`/statuses/${sha}`, { method: "POST", body: JSON.stringify({ context: `final-check/${e.slug}`, state: result.state, description: `${result.errors} errors, ${result.hints} hints.` }) });
  return `Approved ${e.ref}. Final check: ${result.errors} errors, ${result.hints} hints.`;
}

const { GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_ACTOR, SLUG, REF } = process.env;
if (GITHUB_REPOSITORY && GITHUB_TOKEN && GITHUB_ACTOR && SLUG && REF && /approve\.mjs$/.test(process.argv[1] ?? "")) {
  approve({ repo: GITHUB_REPOSITORY, token: GITHUB_TOKEN, actor: GITHUB_ACTOR, slug: SLUG, ref: REF }).then(console.log).catch((x) => { console.error(x.message); process.exit(1); });
}
