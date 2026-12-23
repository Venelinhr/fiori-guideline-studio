import { saveClash } from "./trust";
// GitHub connection for the editor. Runs in the browser (GitHub Pages), no server.
// Reads work without a token (public repo). Saves, pull requests and merges need a token
// that the person pastes once into the editor. The token stays in this browser only.
export const REPO = "Venelinhr/fiori-guideline-studio";
export const MAIN = "main";
export const OWNER = REPO.split("/")[0];
const API = `https://api.github.com/repos/${REPO}`;
export const rawBase = (ref: string) => `https://raw.githubusercontent.com/${REPO}/${ref}`;

const TOKEN_KEY = "gh-token";
export const getToken = (): string => { try { return localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; } };
export const setToken = (t: string) => { try { t.trim() ? localStorage.setItem(TOKEN_KEY, t.trim()) : localStorage.removeItem(TOKEN_KEY); } catch { /* no storage */ } };

export class SaveClash extends Error { constructor(public branch: string, public head: string) { super("Someone else saved this version after you opened it."); } }
export class GhError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}, needToken = false): Promise<T> {
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  const tok = getToken();
  if (tok) headers.authorization = `Bearer ${tok}`;
  if (needToken && !tok) throw new GhError(401, "Paste your GitHub token first (top right).");
  let body = init.body;
  if (init.json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(init.json); }
  const r = await fetch(`${API}${path}`, { ...init, headers, body });
  if (r.status === 204) return undefined as T;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new GhError(r.status, j.message ? `GitHub: ${j.message}` : `GitHub error ${r.status}`);
  return j as T;
}

// Reading a file from a branch through the API (not the raw cache), so a just-saved version shows at once.
export async function readText(path: string, ref: string): Promise<string | undefined> {
  try {
    const j = await api<{ content: string; encoding: string }>(`/contents/${path}?ref=${encodeURIComponent(ref)}`);
    return decodeURIComponent(escape(atob(j.content.replace(/\n/g, ""))));
  } catch (e) { if (e instanceof GhError && e.status === 404) return undefined; throw e; }
}
export const readJson = async <T>(path: string, ref: string, fallback: T): Promise<T> => {
  const t = await readText(path, ref); return t === undefined ? fallback : JSON.parse(t) as T;
};

export async function listGuidelines(): Promise<{ slug: string; title: string }[]> {
  return (await fetch(`${rawBase(MAIN)}/content/index.json`)).json();
}
export async function rules(): Promise<unknown> {
  return (await fetch(`${rawBase(MAIN)}/standards/rules.json`)).json();
}

// Branch name = version/component, for example v1-158/expandable-text.
// The Jira key is NOT part of the name. It is stored in the review state.
export const branchName = (version: string, slug: string) => `${version}/${slug}`;
export async function branchExists(branch: string): Promise<boolean> {
  try { await api(`/git/ref/heads/${branch}`); return true; } catch (e) { if (e instanceof GhError && e.status === 404) return false; throw e; }
}

// All branch names (a few pages). The versions of a guideline are the branches <version>/<slug>.
// Kept for one minute, so menus do not call GitHub on every click.
let branchCache: { at: number; names: string[] } | null = null;
export async function listBranches(fresh = false): Promise<string[]> {
  if (!fresh && branchCache && Date.now() - branchCache.at < 60000) return branchCache.names;
  const names: string[] = [];
  for (let page = 1; page <= 10; page++) {
    const j = await api<{ name: string }[]>(`/branches?per_page=100&page=${page}`);
    names.push(...j.map((b) => b.name)); if (j.length < 100) break;
  }
  branchCache = { at: Date.now(), names }; return names;
}
// A file as bytes (pictures). Undefined when it does not exist.
export async function readBinary(path: string, ref: string): Promise<ArrayBuffer | undefined> {
  const r = await fetch(`${rawBase(ref)}/${path.split("/").map(encodeURIComponent).join("/")}`);
  return r.ok ? r.arrayBuffer() : undefined;
}

// One commit on the given branch with several files. Creates the branch the first time, from `base` (main by default).
// GitHub can show an old branch head for a moment after a save. Then it refuses the commit, so we read again and retry.
// v2: fast save. The uploads run in parallel, the parent commit is read while they run, and a file whose text did not
// change since this browser's last save is not sent again (the branch keeps its copy). Nothing changed = no commit.
type CommitFile = { path: string; content?: string; base64?: string };
type CommitResult = { branch: string; sha: string; changed?: boolean };
/** known = the branch heads this browser has seen. Another head means someone else saved: nothing is written. */
export async function commitFiles(branch: string, files: CommitFile[], message: string, base = MAIN, known?: Set<string>): Promise<CommitResult> {
  for (let attempt = 1; ; attempt++) {
    try { return await commitOnce(branch, files, message, base, known); }
    catch (e) {
      const stale = e instanceof GhError && /fast.forward/i.test(e.message);
      if (!stale || attempt >= 4) throw e;
      await new Promise((ok) => setTimeout(ok, 1500 * attempt));
    }
  }
}
// The text this browser saved last, per branch and path. Pictures (base64) are never kept here: they are sent once.
const savedText = new Map<string, string>();
const savedKey = (branch: string, path: string) => `${branch}\u0000${path}`;
const forgetBranch = (branch: string) => { for (const k of [...savedText.keys()]) if (k.startsWith(branch + "\u0000")) savedText.delete(k); };
const BLOB_PARALLEL = 6; // many pictures at once can trip GitHub's rate limit, so a few at a time

async function uploadBlobs(files: CommitFile[]): Promise<{ path: string; mode: string; type: string; sha: string }[]> {
  const out: { path: string; mode: string; type: string; sha: string }[] = new Array(files.length);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++, f = files[i];
      const b = await api<{ sha: string }>(`/git/blobs`, { method: "POST", json: f.base64 !== undefined ? { content: f.base64, encoding: "base64" } : { content: f.content ?? "", encoding: "utf-8" } }, true);
      out[i] = { path: f.path, mode: "100644", type: "blob", sha: b.sha };
    }
  };
  await Promise.all(Array.from({ length: Math.min(BLOB_PARALLEL, files.length) }, worker));
  return out;
}
async function commitOnce(branch: string, files: CommitFile[], message: string, base: string, known?: Set<string>): Promise<CommitResult> {
  let head: string, created = false;
  try { head = (await api<{ object: { sha: string } }>(`/git/ref/heads/${branch}`, {}, true)).object.sha; }
  catch (e) {
    if (!(e instanceof GhError) || e.status !== 404) throw e;
    const from = await api<{ object: { sha: string } }>(`/git/ref/heads/${base}`, {}, true);
    await api(`/git/refs`, { method: "POST", json: { ref: `refs/heads/${branch}`, sha: from.object.sha } }, true);
    head = from.object.sha; created = true; known?.add(head); branchCache = null; // a new branch: the version lists must read again
    forgetBranch(branch); // it starts as a copy of `base`: every file is sent
  }
  if (!created && known && saveClash(head, known)) throw new SaveClash(branch, head);
  const todo = files.filter((f) => f.base64 !== undefined || savedText.get(savedKey(branch, f.path)) !== (f.content ?? ""));
  if (!todo.length) return { branch, sha: head, changed: false };
  // The parent commit is read while the files upload.
  const [parent, tree] = await Promise.all([api<{ tree: { sha: string } }>(`/git/commits/${head}`, {}, true), uploadBlobs(todo)]);
  const t = await api<{ sha: string }>(`/git/trees`, { method: "POST", json: { base_tree: parent.tree.sha, tree } }, true);
  const c = await api<{ sha: string }>(`/git/commits`, { method: "POST", json: { message, tree: t.sha, parents: [head] } }, true);
  await api(`/git/refs/heads/${branch}`, { method: "PATCH", json: { sha: c.sha } }, true);
  for (const f of todo) if (f.base64 === undefined) savedText.set(savedKey(branch, f.path), f.content ?? "");
  return { branch, sha: c.sha, changed: true };
}

// The open pull request for a branch, if there is one.
export async function findPR(branch: string): Promise<{ number: number; url: string } | undefined> {
  const open = await api<any[]>(`/pulls?state=open&head=${encodeURIComponent(`${REPO.split("/")[0]}:${branch}`)}`);
  return open[0] ? { number: open[0].number, url: open[0].html_url } : undefined;
}

export async function openPR(branch: string, title: string, body: string): Promise<{ number: number; url: string }> {
  const open = await api<any[]>(`/pulls?state=open&head=${encodeURIComponent(`${REPO.split("/")[0]}:${branch}`)}`);
  const pr = open[0] ?? (await api(`/pulls`, { method: "POST", json: { title, head: branch, base: MAIN, body } }, true));
  return { number: pr.number, url: pr.html_url };
}

export async function review(number: number, event: "APPROVE" | "REQUEST_CHANGES", body: string) {
  await api(`/pulls/${number}/reviews`, { method: "POST", json: { event, body } }, true);
}

export async function merge(number: number) {
  await api(`/pulls/${number}/merge`, { method: "PUT", json: { merge_method: "squash" } }, true);
}

// Checks the saved token with GitHub. Returns the login name, or throws a readable message.
export async function whoami(): Promise<string> {
  const tok = getToken(); if (!tok) throw new GhError(401, "No token saved yet.");
  const r = await fetch("https://api.github.com/user", { headers: { accept: "application/vnd.github+json", authorization: `Bearer ${tok}` } });
  if (r.status === 401) throw new GhError(401, "GitHub did not accept this token. Check that you copied all of it.");
  if (!r.ok) throw new GhError(r.status, `GitHub answered ${r.status}. Try again.`);
  return (await r.json()).login as string;
}

// AI check in the background (GitHub Action ai-check.yml). Needs the token permission "Actions: read and write".
export async function startAiCheck(slug: string, branch: string): Promise<void> {
  await api(`/actions/workflows/ai-check.yml/dispatches`, { method: "POST", json: { ref: MAIN, inputs: { slug, ref: branch } } }, true);
}
// v2: a GitHub bot posts the task notice (GitHub Action notify.yml), so the receiver gets an email even when the token owner is the same person.
export async function dispatchNotify(inputs: Record<string, string>): Promise<void> {
  await api(`/actions/workflows/notify.yml/dispatches`, { method: "POST", json: { ref: MAIN, inputs } }, true);
}
export async function latestAiRun(): Promise<{ status: string; conclusion: string | null; url: string; created: string } | undefined> {
  const j = await api<any>(`/actions/workflows/ai-check.yml/runs?event=workflow_dispatch&per_page=1`, {}, true);
  const r = j.workflow_runs?.[0];
  return r ? { status: r.status, conclusion: r.conclusion, url: r.html_url, created: r.created_at } : undefined;
}

// Asks GitHub Copilot to review the pull request. Returns false when Copilot review is not available for this account.
export async function requestCopilot(prNumber: number): Promise<boolean> {
  await api(`/pulls/${prNumber}/requested_reviewers`, { method: "POST", json: { reviewers: ["copilot-pull-request-reviewer[bot]"] } }, true);
  const pr = await api<any>(`/pulls/${prNumber}`);
  return (pr.requested_reviewers ?? []).some((r: any) => /copilot/i.test(r.login));
}

// Result of the final check (GitHub Actions) for one guideline on main. Posted as the commit status "final-check/<slug>".
export interface CheckResult { state: "success" | "failure" | "pending" | "error" | "none"; description: string; url?: string; time?: string }
export async function finalCheck(slug: string): Promise<CheckResult> {
  const list = await api<any[]>(`/commits/${MAIN}/statuses?per_page=100`); // newest first
  const hit = list.find((x) => x.context === `final-check/${slug}`);
  return hit ? { state: hit.state, description: hit.description ?? "", url: hit.target_url ?? undefined, time: hit.updated_at } : { state: "none", description: "" };
}

export function toBase64(buf: ArrayBuffer): string {
  let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

// Task notices: one open issue per version. A comment that @mentions the receiver makes GitHub send them an email.
export async function taskIssue(title: string, body: string): Promise<{ number: number; url: string }> {
  const list = await api<any[]>(`/issues?state=open&per_page=100`, {}, true);
  const hit = list.find((i) => i.title === title && !i.pull_request);
  if (hit) return { number: hit.number, url: hit.html_url };
  const j = await api<any>(`/issues`, { method: "POST", json: { title, body } }, true);
  return { number: j.number, url: j.html_url };
}
export async function commentIssue(n: number, body: string): Promise<string> {
  const j = await api<any>(`/issues/${n}/comments`, { method: "POST", json: { body } }, true); return j.html_url;
}

// Read only, for the Assistant (Chrome extension). None of these write to GitHub.
// The commits on a branch, newest first. Optional: only the ones that touched one path.
export async function listCommits(branch: string, path = "", n = 15): Promise<{ sha: string; message: string; author: string; time: string; url: string }[]> {
  const j = await api<any[]>(`/commits?sha=${encodeURIComponent(branch)}&per_page=${n}${path ? `&path=${encodeURIComponent(path)}` : ""}`);
  return j.map((c) => ({ sha: c.sha.slice(0, 7), message: String(c.commit?.message ?? "").split("\n")[0], author: c.author?.login ?? c.commit?.author?.name ?? "", time: c.commit?.author?.date ?? "", url: c.html_url }));
}
// The task issue of a version, by its exact title. Never creates one.
export async function findIssue(title: string): Promise<{ number: number; url: string; state: string } | undefined> {
  const list = await api<any[]>(`/issues?state=all&per_page=100`);
  const hit = list.find((i) => i.title === title && !i.pull_request);
  return hit ? { number: hit.number, url: hit.html_url, state: hit.state } : undefined;
}
export async function issueComments(n: number, last = 10): Promise<{ author: string; time: string; body: string; url: string }[]> {
  const j = await api<any[]>(`/issues/${n}/comments?per_page=100`);
  return j.slice(-last).map((c) => ({ author: c.user?.login ?? "", time: c.created_at, body: String(c.body ?? "").slice(0, 600), url: c.html_url }));
}
// A pull request of a branch in any state (open, merged or closed), newest first.
export async function prOf(branch: string): Promise<{ number: number; url: string; state: string; merged: boolean; title: string } | undefined> {
  const j = await api<any[]>(`/pulls?state=all&head=${encodeURIComponent(`${REPO.split("/")[0]}:${branch}`)}`);
  const p = j[0]; return p ? { number: p.number, url: p.html_url, state: p.state, merged: !!p.merged_at, title: p.title } : undefined;
}

// A file read through the GitHub API (not the raw cache): right after a save, raw.githubusercontent.com can still
// answer 404 for a few minutes. Used as a fallback for pictures.
export async function readBinaryFresh(path: string, ref: string): Promise<Blob | undefined> {
  const tok = getToken(); const headers: Record<string, string> = { accept: "application/vnd.github.raw" };
  if (tok) headers.authorization = `Bearer ${tok}`;
  const r = await fetch(`${API}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`, { headers });
  return r.ok ? r.blob() : undefined;
}

// ---------- V4 ----------
export const forgetSaved = (branch: string) => forgetBranch(branch);
/** The newest commit of a branch. Undefined when the branch does not exist or cannot be read. */
export async function headOf(branch: string): Promise<string | undefined> {
  try { return (await api<{ object: { sha: string } }>(`/git/ref/heads/${branch}`)).object.sha; } catch { return undefined; }
}
/** Merges a version branch into main. Nothing to merge is fine. A conflict throws. */
export async function mergeToMain(branch: string, message: string): Promise<void> {
  await api(`/merges`, { method: "POST", json: { base: MAIN, head: branch, commit_message: message } }, true);
}
export async function deleteBranch(branch: string) { await api(`/git/refs/heads/${branch}`, { method: "DELETE" }, true); branchCache = null; }
export async function closeIssue(n: number) { await api(`/issues/${n}`, { method: "PATCH", json: { state: "closed", state_reason: "not_planned" } }, true); }

/** The final check of one guideline, read from the newest commit on main that has it (not only the newest commit). */
export async function finalCheckOf(slug: string): Promise<CheckResult> {
  const commits = await api<{ sha: string }[]>(`/commits?sha=${MAIN}&path=content/${slug}&per_page=5`);
  for (const c of commits) {
    const hit = (await api<any[]>(`/commits/${c.sha}/statuses?per_page=100`)).find((x) => x.context === `final-check/${slug}`);
    if (hit) return { state: hit.state, description: hit.description ?? "", url: hit.target_url ?? undefined, time: hit.updated_at };
  }
  return { state: "none", description: "" };
}
/** The newest AI run for this version. Old runs have no name, so a run without a branch in its title also counts. */
export async function aiRunFor(branch: string): Promise<{ status: string; conclusion: string | null; url: string; created: string } | undefined> {
  const j = await api<any>(`/actions/workflows/ai-check.yml/runs?event=workflow_dispatch&per_page=15`, {}, true);
  const r = (j.workflow_runs ?? []).find((x: any) => String(x.display_title ?? "").includes(branch) || x.display_title === "AI check");
  return r ? { status: r.status, conclusion: r.conclusion, url: r.html_url, created: r.created_at } : undefined;
}
/** Starts a workflow from main. False when the workflow is not on main yet. */
export async function dispatch(workflow: string, inputs: Record<string, string> = {}): Promise<boolean> {
  try { await api(`/actions/workflows/${workflow}/dispatches`, { method: "POST", json: { ref: MAIN, inputs } }, true); return true; }
  catch (e) { if (e instanceof GhError && e.status === 404) return false; throw e; }
}
export async function runsOf(workflow: string, n = 10): Promise<{ id: number; status: string; conclusion: string | null; url: string; created: string; title: string }[]> {
  try {
    const j = await api<any>(`/actions/workflows/${workflow}/runs?per_page=${n}`);
    return (j.workflow_runs ?? []).map((r: any) => ({ id: r.id, status: r.status, conclusion: r.conclusion, url: r.html_url, created: r.created_at, title: r.display_title ?? "" }));
  } catch (e) { if (e instanceof GhError && e.status === 404) return []; throw e; }
}

// People (the admin page). Needs a token that may manage the repository (classic token, scope repo).
export const findUser = async (login: string): Promise<{ login: string; name: string; avatar: string } | undefined> => {
  const tok = getToken();
  const r = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers: { accept: "application/vnd.github+json", ...(tok ? { authorization: `Bearer ${tok}` } : {}) } });
  if (r.status === 404) return undefined;
  if (!r.ok) throw new GhError(r.status, `GitHub answered ${r.status}. Try again.`);
  const u = await r.json(); return { login: u.login, name: u.name ?? "", avatar: u.avatar_url };
};
export const collaborators = async (): Promise<string[]> => (await api<any[]>(`/collaborators?per_page=100`, {}, true)).map((c) => c.login);
export const invitations = async (): Promise<{ id: number; login: string }[]> => (await api<any[]>(`/invitations?per_page=100`, {}, true)).map((i) => ({ id: i.id, login: i.invitee?.login ?? "" }));
export async function invite(login: string) { await api(`/collaborators/${encodeURIComponent(login)}`, { method: "PUT", json: { permission: "push" } }, true); }
export async function cancelInvitation(id: number) { await api(`/invitations/${id}`, { method: "DELETE" }, true); }
export async function removeAccess(login: string) { await api(`/collaborators/${encodeURIComponent(login)}`, { method: "DELETE" }, true); }

/** How far a job is: finished steps of all steps. */
export async function runSteps(id: number): Promise<{ percent: number; step: string; done: boolean; ok: boolean }> {
  const [run, jobs] = await Promise.all([api<any>(`/actions/runs/${id}`), api<any>(`/actions/runs/${id}/jobs`)]);
  const steps: any[] = (jobs.jobs ?? []).flatMap((j: any) => j.steps ?? []);
  const done = run.status === "completed", n = steps.filter((x) => x.status === "completed").length;
  return { percent: done ? 100 : steps.length ? Math.min(95, Math.round((n / steps.length) * 90) + 5) : 5, step: steps.find((x) => x.status === "in_progress")?.name ?? "", done, ok: run.conclusion === "success" };
}
export async function allIssues(): Promise<{ title: string; url: string }[]> {
  return (await api<any[]>(`/issues?state=all&per_page=100`)).filter((i) => !i.pull_request).map((i) => ({ title: i.title, url: i.html_url }));
}
