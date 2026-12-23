// Guideline Studio - the editor page (test build, runs on this computer only).
// It reuses the rule audit and the content model of this repo. guideline.json stays the one true copy.
import type { GuidelineModel, Block, ImageBlock } from "../src/model";
import { auditModel, type Finding, type Rules } from "../src/export/ruleAudit";
import { imageFile, renderGuidelineMd, imagesOf } from "../src/export/mdRender";
import { parseGuidelineMd } from "../src/export/mdParse";
import { normalizeToReference } from "../src/export/reference";
import * as gh from "./gh";
import * as B from "./blocks";
import { COMPONENTS } from "./components";
import { svg } from "./icons";
import { patternFindings } from "../checks/rules";
import { registerStudioTools } from "./webmcp";
import * as FL from "./flow";
import * as P from "./presets";
import * as AS from "./autosave";
import * as IDB from "./idb";
import { rolesOf, grantsOf, membersLike, labelOf, isAdmin, can, stageRole, ROLES, type Team as People, type Role, type Action } from "./access";
import { wrongArticle, publishState, aiWritable, noticeText } from "./trust";
import { renderAdmin } from "./admin";

type Kind = "html" | "inline" | "plain";
interface Field { key: string; kind: Kind; label: string; section: string; where: string; get(): string; set(v: string): void }
interface Reply { by: string; role: string; time: string; text: string }
interface Sug { id: string; key: string; label: string; section: string; old: string; new: string; author: string; time: string; status: "open" | "accepted" | "rejected"; by?: string; byTime?: string; reason?: string; replies?: Reply[] }
interface Hist { key: string; label: string; section: string; old: string; new: string; author: string; time: string; kind: "edit" | "suggestion" | "fix" | "restore" | "image" | "structure" | "assign"; acceptedBy?: string }
interface Sign { role: string; name: string; action: string; time: string }
type Stage = "draft" | "writer" | "designer" | "editor" | "approved" | "uploaded";
interface State { assignee?: string; dismissed?: { by: string; role: string; time: string }; aiDone?: string[]; status?: Stage; lastCheck?: { by: string; role: string; time: string; errors: number; hints: number; fixes: number; copilot: string; skipped?: boolean; ai?: { errors: number; hints: number; model: string; time: string } }; jira?: string; signoffs?: Sign[]; pr?: { number: number; url: string }; team?: { designer: string; writer: string; editor: string }; aemUrl?: string; skipped?: string[]; note?: string; guided?: boolean }

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const h = (tag: string, cls = "", text = ""): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const store = { get: (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };
const now = () => new Date().toISOString();
const when = (t: string) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const uid = () => Math.random().toString(36).slice(2, 10);

// Where this update lives on GitHub. "main" until the first save creates update/<slug>.
let branch = gh.MAIN, version = "", docRef: any = {}, dirty = false, dirtySince = 0, saving = false;
// Link to the last saved change on this branch. It is kept after a reload.
let lastCommitUrl = "";
// Result of the final check (rules and writing patterns) that GitHub runs after the editor approves.
let finalCheck: gh.CheckResult | null = null, finalTimer = 0;
// AI check (Claude) in the background: the report the GitHub Action saved on the version branch.
interface AiFinding { where: string; severity: "error" | "hint"; problem: string; original: string; fix: string; type?: string }
interface AiReport { time: string; model: string; errors: number; hints: number; dropped?: number; findings: AiFinding[] }
let aiReport: AiReport | null = null, aiTimer = 0;
let aiState: { phase: "none" | "running" | "done" | "failed"; msg?: string; url?: string } = { phase: "none" };
type LastCheck = NonNullable<State["lastCheck"]>;
const lcErr = (lc: LastCheck) => lc.errors + (lc.ai?.errors ?? 0);
const lcHints = (lc: LastCheck) => lc.hints + (lc.ai?.hints ?? 0);
const aiKey = (f: AiFinding) => `${f.original}→${f.fix}`;
async function refreshFinalCheck(): Promise<void> {
  try { finalCheck = await gh.finalCheckOf(slug); } catch (e) { finalCheck = { state: "error", description: (e as Error).message }; }
  renderBar(); if (tab === "aem") renderSide();
}
// After the editor approves, the check needs about a minute. Look every 8 seconds, up to 4 minutes.
function pollFinalCheck(round = 0) {
  clearTimeout(finalTimer);
  finalTimer = window.setTimeout(async () => {
    await refreshFinalCheck();
    if ((!finalCheck || finalCheck.state === "none" || finalCheck.state === "pending") && round < 30) pollFinalCheck(round + 1);
  }, 8000);
}
// Saves go to <version>/<component>. Without a version nothing can be saved.
function targetBranch(): string {
  if (!version) throw new Error("Create a version first: open the version chip and choose New version.");
  return gh.branchName(version, slug);
}
// Version: people see 1.158. The address and the branch use v1-158.
const toBranchVersion = (d: string) => "v" + d.trim().replace(/^v/i, "").replace(/\./g, "-");
const toDisplayVersion = (v: string) => v.replace(/^v/i, "").replace(/-/g, ".");
const isVersion = (d: string) => /^\d+\.\d+$/.test(d.trim().replace(/^v/i, ""));
const vParts = (v: string) => toDisplayVersion(v).split(".").map(Number);
const newestFirst = (a: string, b: string) => { const [a1, a2] = vParts(a), [b1, b2] = vParts(b); return (b1 - a1) || (b2 - a2); };
// Where the first save starts the new branch from: main, or the version branch it was copied from.
let baseRef = gh.MAIN;
// The start screen is open (no guideline loaded).
let onLanding = false;
// The guidelines on main (content/index.json). A new guideline is added to it in its first save.
let mainIndex: { slug: string; title: string }[] = [];
// A new guideline that is not on GitHub yet. The first save creates its branch.
let newDraft: { slug: string; version: string; doc: any; images: Map<string, ArrayBuffer> } | null = null;
// Versions on GitHub: branches named <version>/<slug>, newest first.
async function versionsOf(s: string): Promise<string[]> {
  const names = await gh.listBranches().catch(() => [] as string[]);
  return names.map((n) => n.match(new RegExp(`^(v\\d[\\w.-]*)/${s}$`))?.[1]).filter((x): x is string => !!x).sort(newestFirst);
}
// Every version that has a branch, for any guideline. The new-version field offers these first.
async function allVersions(): Promise<string[]> {
  const names = await gh.listBranches().catch(() => [] as string[]);
  return [...new Set(names.map((n) => n.match(/^(v\d[\w.-]*)\/[a-z0-9-]+$/)?.[1]).filter((x): x is string => !!x))].sort(newestFirst);
}
// The published version of a guideline: meta.version on main (read once).
const pubCache = new Map<string, string>();
async function publishedOf(s: string): Promise<string> {
  if (pubCache.has(s)) return pubCache.get(s)!;
  // Read the published file directly (not through the GitHub API), so the start screen uses no API quota.
  const doc = await fetch(`${gh.rawBase(gh.MAIN)}/content/${s}/guideline.json`).then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined);
  const v = doc ? publishedVersion(doc) : ""; if (doc) pubCache.set(s, v); return v;
}
// New or changed pictures, not yet committed. Path -> base64 for the commit, plus a local preview URL.
const pending = new Map<string, { b64: string; url: string }>();
const JIRA_BASE = "https://jira.tools.sap/browse";
const JIRA_KEY = /[A-Za-z][A-Za-z0-9]+-\d+/;
let slug = "", model: GuidelineModel, baseline: GuidelineModel | null = null, rules: Rules;
let review: { suggestions: Sug[]; history: Hist[]; state: State } = { suggestions: [], history: [], state: {} };
let checkFilter = "";
let F = new Map<string, Field>(), findings: Finding[] = [], tab = (store.get("tab") === "jira" ? "" : store.get("tab")) || "checks", selKey = "", before = "", imgBust = Date.now();

// Rules and writing checks. The same code runs in GitHub Actions as the final check.
function allFindings(): Finding[] {
  const all = [...auditModel(model, rules), ...patternFindings(model)];
  // v3: while sections are still being added, "not finished yet" problems (sample text, a section that is not added yet,
  // an empty part, a picture without alt text) are notes, not errors: no red lines on the page. When all steps are in, they count again.
  const building = !!FL.nextStep(model, review.state.skipped ?? []);
  const WIP = new Set(["placeholder", "required-section", "empty-section", "image-alt"]);
  const rest = all.filter((f) => f.rule !== "placeholder").map((f) => (building && WIP.has(f.rule) && f.severity === "error" ? { ...f, severity: "info" as const } : f));
  // V4: sample text from the template is always shown: a warning while sections are still added, an error after that.
  const sample: Finding[] = [...F.values()].filter((x) => FL.isPlaceholderText(x.get())).map((x) => ({ severity: building ? "warning" : "error", agent: "structure", rule: "sample-text", message: "Sample text is still here. Write your own text.", where: x.where }));
  return [...rest, ...sample];
}
/** V4: what stops Approve: sample text, sample pictures, or a required section that is not there. */
function notFinished(): string[] {
  const out: string[] = [];
  const left = FL.placeholderCount(model.sections as any[]); if (left) out.push(`${left} sample text${left === 1 ? "" : "s"} or picture${left === 1 ? "" : "s"}`);
  const have = new Set(prog().filter((p) => p.state === "done").map((p) => p.step.title.toLowerCase()));
  const missing = (rules.requiredSections ?? []).filter((t: string) => !have.has(t.toLowerCase()) && !(model.sections as any[]).some((x) => String(x.title).toLowerCase() === t.toLowerCase()));
  if (missing.length) out.push(`missing: ${missing.join(", ")}`);
  return out;
}

// ---------- ids and fields ----------
// First time: ids come from the position, so the last committed version gets the same ids. Later blocks keep their id.
function assignIds(m: GuidelineModel) {
  const walk = (bs: Block[], p: string) => bs.forEach((b: any, i) => { b.id ??= `${p}b${i}`; if (b.type === "columns") b.columns.forEach((c: Block[], ci: number) => walk(c, `${b.id}c${ci}`)); });
  m.sections.forEach((s: any, i) => { s.id ??= `s${i}`; walk(s.blocks, s.id); });
}
const LABEL: Record<string, string> = { text: "Text", title: "Column heading", info: "Info box", "message-strip": "Message strip", table: "Table", "when-to-use": "Do / Don't", image: "Image" };
function collect(m: GuidelineModel): Map<string, Field> {
  const out = new Map<string, Field>(); let parent = "";
  const add = (key: string, kind: Kind, label: string, section: string, where: string, get: () => string, set: (v: string) => void) => out.set(key, { key, kind, label, section, where, get, set });
  // "page title", not "page": page-wide findings (section order, link versions) must not mark the title.
  add("page:title", "plain", "Page title", "Page", "page title",() => m.pageTitle ?? m.component, (v) => { m.pageTitle = v; });
  for (const s of m.sections as any[]) {
    if (!s.noTitle && s.titleLevel !== "h3" && s.titleLevel !== "h4") parent = s.title;
    const path = s.noTitle || parent === s.title ? s.title : `${parent} > ${s.title}`;
    if (!s.noTitle) add(`${s.id}:title`, "plain", "Heading", path, `${path} > heading`, () => s.title, (v) => { s.title = v; });
    let n = 0;
    const visit = (b: any, prefix: string) => {
      const where = `${path} > ${prefix}block ${++n} (${b.type})`; const L = LABEL[b.type] ?? b.type;
      switch (b.type) {
        case "text": case "info": case "message-strip": add(`${b.id}:html`, "html", L, path, where, () => b.html, (v) => { b.html = v; }); break;
        case "title": add(`${b.id}:text`, "plain", "Heading", path, where, () => b.text, (v) => { b.text = v; }); break;
        case "image":
          add(`${b.id}:caption`, "plain", "Image caption", path, where, () => b.caption ?? "", (v) => { b.caption = v; });
          add(`${b.id}:alt`, "plain", "Image alt text", path, where, () => b.alt ?? "", (v) => { b.alt = v; }); break;
        case "table": b.rows.forEach((r: string[], ri: number) => r.forEach((_c, ci) => add(`${b.id}:rows.${ri}.${ci}`, "inline", `Table row ${ri + 1}, column ${ci + 1}`, path, where, () => b.rows[ri][ci], (v) => { b.rows[ri][ci] = v; }))); break;
        case "when-to-use": b.items.forEach((it: any, i: number) => add(`${b.id}:items.${i}`, "html", it.doOrDont === "do" ? "Do" : "Don't", path, where, () => it.html, (v) => { it.html = v; })); break;
        case "columns": b.columns.forEach((col: Block[]) => col.forEach((c) => visit(c, "column > "))); break;
      }
    };
    s.blocks.forEach((b: Block) => visit(b, ""));
  }
  return out;
}

// ---------- safe HTML in and out ----------
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const BLOCK = new Set(["p", "div", "ul", "ol", "h2", "h3", "h4", "h5", "h6"]);
// Keeps only the tags a guideline uses. All other tags, styles and scripts are dropped.
function clean(html: string, inline = false): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const out = (n: Node): string => {
    if (n.nodeType === 3) {
      // Blank space between <ul>/<ol> and <li> only formats the HTML (the template is pretty-printed). It is not text.
      if (/^(ul|ol)$/i.test(n.parentNode?.nodeName ?? "") && !(n.nodeValue ?? "").trim()) return "";
      return esc((n.nodeValue ?? "").replace(/\u00a0/g, " "));
    }
    if (n.nodeType !== 1) return "";
    const el = n as Element, tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style") return "";
    const inner = [...el.childNodes].map(out).join("");
    switch (tag) {
      case "b": case "strong": return inner.trim() ? `<strong>${inner}</strong>` : inner;
      case "i": case "em": return inner.trim() ? `<em>${inner}</em>` : inner;
      case "a": { const href = el.getAttribute("href") ?? ""; return /^(https?:\/\/|mailto:)/i.test(href) && inner.trim() ? `<a href="${esc(href).replace(/"/g, "&quot;")}">${inner}</a>` : inner; }
      case "br": return "<br>";
      case "u": case "sup": case "sub": return inner.trim() ? `<${tag}>${inner}</${tag}>` : inner;
      case "h2": case "h3": case "h4": case "h5": case "h6": return inline ? inner : inner.trim() ? `<${tag}>${inner}</${tag}>` : ""; // an inline heading, for example Component availability
      case "p": case "div": return inline ? inner : inner.replace(/<br>/g, "").trim() ? `<p>${inner}</p>` : "";
      case "ul": case "ol": return inline ? inner : `<${tag}>${inner}</${tag}>`;
      case "li": return inline ? `${inner} ` : `<li>${inner}</li>`;
      default: return inner;
    }
  };
  let r = "", run = "";
  const flush = () => { if (run.replace(/<br>/g, "").trim()) r += inline ? run : `<p>${run.trim()}</p>`; run = ""; };
  for (const n of doc.body.childNodes) { if (n.nodeType === 1 && BLOCK.has((n as Element).tagName.toLowerCase()) && !inline) { flush(); r += out(n); } else run += out(n); }
  flush();
  return r.replace(/(<br>)+<\/(p|li)>/g, "</$2>").replace(/<p>\s+/g, "<p>").trim();
}
function toText(v: string, kind: Kind): string {
  if (kind === "plain") return v;
  const doc = new DOMParser().parseFromString(`<body>${v}</body>`, "text/html");
  // Blank space that only formats the HTML (between <p> and <ul>, between <ul> and <li>) is not text. Without this, the
  // comparison showed a struck-through blank (it looks like a "-") before the first bullet, even for a list nobody changed.
  const dropBlanks = (el: Element) => Array.from(el.childNodes).forEach((c) => { if (c.nodeType === 3 && !(c.nodeValue ?? "").trim()) c.remove(); });
  dropBlanks(doc.body); doc.body.querySelectorAll("ul, ol").forEach(dropBlanks);
  doc.body.querySelectorAll("li").forEach((li) => { li.prepend("• "); li.append("\n"); });
  doc.body.querySelectorAll("p").forEach((p) => p.append("\n"));
  doc.body.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
  return (doc.body.textContent ?? "").replace(/\n+$/, "");
}
const serialize = (el: HTMLElement, kind: Kind) => kind === "plain" ? (el.textContent ?? "").replace(/\s+/g, " ").trim() : clean(el.innerHTML, kind === "inline");

// Diff for a suggestion: old text struck through in red, new text marked in green. Each change is ONE block with a clear
// start and end. A line where most words changed is shown as the whole old line struck, then the whole new line: a few
// shared words ("text.") would otherwise cut the change into small, confusing pieces.
function lcs<T>(A: T[], B: T[]): ("eq" | "del" | "ins")[] {
  const n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops: ("eq" | "del" | "ins")[] = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { ops.push("eq"); i++; j++; }
    else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) { ops.push("del"); i++; }
    else { ops.push("ins"); j++; }
  }
  return ops;
}
function diffNode(a: string, b: string): DocumentFragment {
  const f = document.createDocumentFragment();
  const put = (tag: string, t: string) => { if (!t) return; const last = f.lastChild as HTMLElement | null; if (tag && last?.nodeName.toLowerCase() === tag) last.textContent += t; else if (!tag && last?.nodeType === 3) last.nodeValue += t; else f.append(tag ? h(tag, "", t) : document.createTextNode(t)); };
  const change = (o: string, n: string) => {
    const d = o.trim(), w = n.trim();
    put("", (d ? o : n).match(/^\s*/)![0]);
    if (d) put("del", d);
    if (d && w) put("", " ");
    if (w) put("ins", w);
    put("", (d ? o : n).match(/\s*$/)![0]);

  };
  // One line: a bullet in front is kept as it is; then words, or the whole line when most of it changed.
  const line = (x: string, y: string) => {
    const bx = x.match(/^\s*(?:•\s*)?/)![0], by = y.match(/^\s*(?:•\s*)?/)![0];
    if (bx && bx === by) { put("", bx); x = x.slice(bx.length); y = y.slice(by.length); }
    const A = x.split(/(\s+)/).filter(Boolean), B = y.split(/(\s+)/).filter(Boolean), ops = lcs(A, B);
    const words = (t: string[]) => t.filter((w) => w.trim()).length;
    let same = 0, ia = 0; for (const op of ops) { if (op === "eq") { if (A[ia].trim()) same++; ia++; } else if (op === "del") ia++; }
    if (same * 2 < Math.max(words(A), words(B))) { change(x, y); return; }
    let i = 0, j = 0, k = 0;
    while (k < ops.length) {
      if (ops[k] === "eq") { put("", A[i]); i++; j++; k++; continue; }
      // A run of changes, with only spaces between them, is one change.
      let o = "", n = "";
      while (k < ops.length) {
        if (ops[k] === "del") o += A[i++];
        else if (ops[k] === "ins") n += B[j++];
        else if (!A[i].trim() && ops.slice(k + 1).some((x) => x !== "eq") && ops[k + 1] !== "eq") { o += A[i]; n += B[j]; i++; j++; }
        else break;
        k++;
      }
      change(o, n);
    }
  };
  const LA = a.split("\n"), LB = b.split("\n"), ops = lcs(LA, LB);
  let i = 0, j = 0, k = 0, first = true;
  const nl = () => { if (!first) put("", "\n"); first = false; };
  while (k < ops.length) {
    if (ops[k] === "eq") { nl(); put("", LA[i]); i++; j++; k++; continue; }
    const dl: string[] = [], il: string[] = [];
    while (k < ops.length && ops[k] !== "eq") { if (ops[k] === "del") dl.push(LA[i++]); else il.push(LB[j++]); k++; }
    for (let p = 0; p < Math.max(dl.length, il.length); p++) { nl(); if (p < dl.length && p < il.length) line(dl[p], il[p]); else change(dl[p] ?? "", il[p] ?? ""); }
  }
  return f;
}

// ---------- the article ----------
const locked = () => review.state.status === "uploaded" || review.state.status === "approved";
// V4: who you are comes from your GitHub account and content/team.json on main. Not from a menu.
let team: People = {}, viewAs: Role | "" = "";
const owner = () => gh.OWNER;
const amAdmin = () => isAdmin(team, ghLogin, owner());
const myRoles = (): Role[] => { const mine = rolesOf(team, ghLogin, owner()); return amAdmin() ? [...ROLES] : mine; };
const who = () => ({ grants: grantsOf(team, ghLogin), admin: amAdmin(), stage: String(review.state.status ?? "draft"), viewAs });
const may = (a: Action) => can(a, who());
/** True when this person cannot change the article now: locked, not their turn, no role, or the published text. */
const readOnly = () => !model || !version || locked() || !(may("edit") || may("suggest"));
// V4: what this browser saw on GitHub, so a save never writes over someone else.
let known = new Set<string>(), baseHead = "", loadSeq = 0, published: "" | "published" | "unfinished" | "older" = "";
const openSug = (key: string) => review.suggestions.find((s) => s.key === key && s.status === "open");
// A reply to a suggestion: who and when on the first line (small, grey), the comment itself on its own line (larger, dark).
// The comments of a suggestion: "2 comments" with a chevron after it. A click on it hides or shows the replies.
// A collapsed list stays collapsed when the page is drawn again.
const collapsedComments = new Set<string>();
function commentsEl(id: string, replies: { by: string; role: string; time: string; text: string }[]): HTMLElement {
  const d = h("details", "v3-comments") as HTMLDetailsElement; d.open = !collapsedComments.has(id);
  const sum = h("summary", "v3-ctitle"); sum.append(h("span", "", `${replies.length} ${replies.length === 1 ? "comment" : "comments"}`)); const ch = h("span", "v3-cchev"); ch.innerHTML = svg("chevron", 16); sum.append(ch);
  d.append(sum); replies.forEach((r, i) => d.append(replyEl(r, id, i)));
  d.addEventListener("toggle", () => { if (d.open) collapsedComments.delete(id); else collapsedComments.add(id); });
  return d;
}
function replyEl(r: { by: string; role: string; time: string; text: string }, sugId = "", index = -1): HTMLElement {
  const w = h("div", "v3-reply"), head = h("div", "v3-rh");
  head.append(h("span", "v3-rn", r.by), h("span", "v3-rr", ` (${ROLE_NAMES[r.role] ?? r.role}) · ${when(r.time)}`));
  w.append(head, h("div", "v3-rtx", r.text));
  // A small trash icon, shown when the mouse is over the comment. Only the author can delete their own comment.
  if (sugId && index >= 0 && r.by === me() && !locked()) {
    const del = h("button", "v3-rdel") as HTMLButtonElement; del.type = "button"; del.title = "Delete this comment"; del.setAttribute("aria-label", "Delete this comment"); del.innerHTML = svg("trash", 16);
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      // The question covers the comment. The comment stays behind it.
      const ask = h("div", "v3-rconfirm"); ask.setAttribute("role", "alertdialog");
      const no = h("button", "small", "No") as HTMLButtonElement, yes = h("button", "small primary", "Yes") as HTMLButtonElement; no.type = yes.type = "button";
      no.addEventListener("click", (ev) => { ev.stopPropagation(); ask.remove(); });
      yes.addEventListener("click", (ev) => { ev.stopPropagation(); deleteComment(sugId, index, r); });
      ask.append(h("span", "", "Are you sure you want to delete this comment?"), no, yes); ask.addEventListener("click", (ev) => ev.stopPropagation());
      w.append(ask); no.focus();
    });
    w.append(del);
  }
  return w;
}
// Deletes one comment. Only the author's own comment, and only if it is still the same comment.
function deleteComment(sugId: string, index: number, r: { by: string; time: string; text: string }) {
  const sg = review.suggestions.find((x) => x.id === sugId); const c = sg?.replies?.[index];
  if (!sg || !c || c.by !== me() || c.time !== r.time || c.text !== r.text) { toast("This comment cannot be deleted.", "err"); return; }
  recordNow(() => { sg.replies!.splice(index, 1); if (!sg.replies!.length) delete sg.replies; });
  collapsedComments.delete(sugId);
  renderPage(); renderSide(); save();
}
function fieldEl(key: string, tag: string, ph = ""): HTMLElement {
  const f = F.get(key)!; const sug = openSug(key);
  const el = h(tag); el.dataset.key = key; el.dataset.tag = tag; el.dataset.ph = ph;
  if (sug) {
    el.classList.add("sug");
    const t = h("div", "txt"); t.append(diffNode(toText(sug.old, f.kind), toText(sug.new, f.kind)));
    // v3: the reason and the replies. Old and new are only in the text above: struck in red, new in green.
    const meta = h("div", "meta"); meta.append(h("span", "", `Suggested by ${sug.author} · ${when(sug.time)}`));
    const act = (text: string, a: string, cls = "small") => { const b = h("button", cls, text); b.dataset.act = a; b.dataset.id = sug.id; return b; };
    const role = $<HTMLSelectElement>("#role").value;
    if (role === "designer") meta.append(act("Accept", "accept", "small primary"), act("Reject", "reject"), act("Reply", "reply"));
    else if (sug.author === me()) meta.append(act("Edit", "edit"), act(sug.reason ? "Change reason" : "Add reason", "reason"), act("Cancel", "cancel"));
    else meta.append(h("span", "muted", "Waiting for the designer"), act("Reply", "reply"));
    el.append(t);
    if (sug.reason) el.append(h("div", "v3-why", `Why: ${sug.reason}`));
    if (sug.replies?.length) el.append(commentsEl(sug.id, sug.replies));
    el.append(meta); return el;
  }
  if (f.kind === "plain") el.textContent = f.get(); else el.innerHTML = clean(f.get(), f.kind === "inline");
  if (!readOnly()) { el.contentEditable = "true"; el.spellcheck = true; }
  el.classList.toggle("empty", !f.get().trim());
  return el;
}
// Pictures saved in this session are shown from this browser until the raw cache has them.
const recent = new Map<string, string>();
// v3: on a version that is not on GitHub yet, a picture that is not in this session shows the template placeholder at once.
let branchMissing = false;
const imgSrc = (b: ImageBlock) => { const p = `content/${slug}/${imageFile(b)}`; const have = pending.get(p)?.url ?? recent.get(p); if (!have && branchMissing) return `../templates/images/${(b as any).variant === "small" ? "2-column" : "full-width"}.png`; return have ?? `${gh.rawBase(branch)}/${p.split("/").map(encodeURIComponent).join("/")}?t=${imgBust}`; };
// A picture that the raw cache does not have yet (just saved): read it through the GitHub API once.
document.addEventListener("error", (e) => {
  const img = e.target as HTMLImageElement; if (!(img instanceof HTMLImageElement)) return;
  // v3: a picture that cannot be loaded (not saved yet, or lost on reload) shows the template placeholder, never an empty gap.
  const holder = () => { if (img.dataset.ph || !img.closest(".imgbox")) return; img.dataset.ph = "1"; const small = !!img.closest(".cols"); img.closest(".imgbox")!.classList.add("noimg"); img.src = `../templates/images/${small ? "2-column" : "full-width"}.png`; };
  const base = gh.rawBase(branch) + "/"; if (img.dataset.fresh || !img.src.startsWith(base)) { holder(); return; }
  img.dataset.fresh = "1"; const path = decodeURIComponent(img.src.slice(base.length).split("?")[0]);
  holder(); // show the placeholder at once; a picture that was just saved replaces it when GitHub has it
  void gh.readBinaryFresh(path, branch).then((blob) => { if (blob) { const u = URL.createObjectURL(blob); recent.set(path, u); img.closest(".imgbox")?.classList.remove("noimg"); img.src = u; } }).catch(() => undefined);
}, true);
// Template parts follow the approved AEM template (design-system-portal_* blocks) and the Figma "Guideline Template" frame.
const icon = (name: string, w: number, hgt: number, cls = "") => { const i = h("img", cls) as HTMLImageElement; i.src = `../assets/${name}.svg`; i.width = w; i.height = hgt; i.alt = ""; return i; };
const INFO_TITLE: Record<string, string> = { toptip: "Top Tips", information: "Information", warning: "Warning", guideline: "Guideline", hint: "Hint", changes: "Changes" };
// AEM table badge token, for example ":badge, info, large, _, SAPUI5:". Shown as the template's Tag, not as text.
function badgeEl(raw: string): HTMLElement | null {
  const m = raw.replace(/<[^>]+>/g, "").replace(/&nbsp;|\u00a0/gi, " ").trim().match(/^:badge,([^:]*):$/); if (!m) return null;
  const parts = m[1].split(",").map((x) => x.trim()); const label = parts[parts.length - 1];
  const kind = /sapui5/i.test(label) ? "blue" : /figma/i.test(label) ? "white" : "grey";
  const t = h("span", `tag ${kind}`, label); t.title = "Library tag (fixed by the template)"; return t;
}
function blockEl(b: any): HTMLElement {
  const el = blockInner(b); el.dataset.bid = b.id; el.classList.add("blk"); return el;
}
function blockInner(b: any): HTMLElement {
  switch (b.type) {
    case "title": return fieldEl(`${b.id}:text`, `h${Math.min(Math.max(Math.round(b.level) || 4, 2), 6)}`, "Heading"); // a title inside a column, for example in Related Links
    case "text": { const w = h("div", "txt"); w.append(fieldEl(`${b.id}:html`, "div", "Write text")); return w; }
    case "message-strip": {
      const w = h("div", `ms ${b.style}`); w.append(icon("info", 16, 16, "ms-icon"), fieldEl(`${b.id}:html`, "div"), icon("close", 16, 16, "ms-close")); return w;
    }
    case "info": {
      const w = h("div", `guidance ${b.infoClass}`); const ib = h("div", "gd-icon"); ib.append(icon("lightbulb", 48, 48)); w.append(ib, h("div", "gd-title", INFO_TITLE[b.infoClass] ?? b.infoClass), fieldEl(`${b.id}:html`, "div")); return w;
    }
    case "when-to-use": {
      const w = h("div", "dodont"); b.items.forEach((it: any, i: number) => { const c = h("div", `dd ${it.doOrDont}`); c.append(h("div", "dd-title", it.doOrDont === "do" ? "Do" : "Don’t"), fieldEl(`${b.id}:items.${i}`, "div")); w.append(c); }); return w;
    }
    case "table": {
      const wrap = h("div", "tbl"); const t = h("table");
      b.rows.forEach((r: string[], ri: number) => { const tr = h("tr", ri === 0 ? "head" : ""); r.forEach((c, ci) => { const badge = ri > 0 ? badgeEl(c) : null; if (badge) { const td = h("td"); td.append(badge); tr.append(td); } else tr.append(fieldEl(`${b.id}:rows.${ri}.${ci}`, ri === 0 ? "th" : "td")); }); t.append(tr); });
      wrap.append(t); return wrap;
    }
    case "columns": { const w = h("div", "cols"); w.style.gridTemplateColumns = `repeat(${b.columnCount}, minmax(0, 1fr))`; b.columns.forEach((col: Block[]) => { const c = h("div", "col"); col.forEach((x) => c.append(blockEl(x))); w.append(c); }); return w; }
    case "image": {
      const fig = h("figure", `img ${b.variant}`); const box = h("div", "imgbox"); box.dataset.img = b.id;
      const img = h("img") as HTMLImageElement; img.src = imgSrc(b); if (branchMissing && img.src.includes("/templates/images/")) box.classList.add("noimg"); img.alt = b.alt ?? ""; img.loading = "lazy"; box.append(img);
      fig.append(box, fieldEl(`${b.id}:caption`, "figcaption", "Add a caption")); return fig;
    }
    default: return h("div");
  }
}
// The published version is meta.version in guideline.json. Old files without it: the version in the image names.
const publishedVersion = (doc: any): string => String(doc?.meta?.version ?? "") || versionOf(doc?.model ?? { sections: [] });
// The version of what is open: the version of the branch, else the published version.
const shownVersion = (): string => (version ? toDisplayVersion(version) : publishedVersion(docRef));
const versionOf = (m: GuidelineModel): string => { let v = ""; const walk = (bs: any[]) => bs.forEach((b) => { if (!v && b.type === "image") v = b.figmaName?.match(/_v(\d+\.\d+)$/)?.[1] ?? ""; if (b.type === "columns") b.columns.forEach(walk); }); m.sections.forEach((s) => walk(s.blocks)); return v; };
function renderPage() {
  const y = window.scrollY;
  // Hero (Figma "Hero"): breadcrumb, article name, version button, anvil pattern.
  const hero = $("#hero"); hero.replaceChildren();
  const bc = crumbs([{ text: "Home", href: "#/" }, { text: "Components", menu: true }, { text: model.pageTitle ?? model.component, href: version && slug ? `#/${slug}` : undefined }]);
  const ver = h("button", "version") as HTMLButtonElement; ver.type = "button"; ver.title = "Version. Click to switch, or to start a new version.";
  ver.append(h("span", "", `Version ${shownVersion() || "—"}${version ? "" : " · Published"}`), icon("arrow-down", 16, 16));
  ver.addEventListener("click", (e) => { e.stopPropagation(); openVersionMenu(ver, "down"); });
  hero.append(icon("anvil-grid", 555, 172, "anvil"), bc, fieldEl("page:title", "h1"), ver);
  // Content sections: one AEM section per H2, H3 sub-sections inside, a divider line between sections.
  const content = $("#content"); content.replaceChildren();
  const nav = $("#onpage-list"); nav.replaceChildren();
  let body: HTMLElement | null = null, first = true;
  // v3: the guide line on top, and a start card on an empty page.
  content.append(noteEl(), guideEl(), changesBanner());
  if (!(model.sections as any[]).some((x) => !x.noTitle)) content.append(...(model.sections as any[]).flatMap((x) => x.blocks.map((b: Block) => blockEl(b))), startCard());
  for (const s of model.sections as any[]) {
    if (s.noTitle) { s.blocks.forEach((b: Block) => content.append(blockEl(b), insLine({ after: (b as any).id }))); continue; }
    if (s.titleLevel === "h3" || s.titleLevel === "h4") {
      if (!body) { const sec = h("section", "sec"); body = h("div", "sec-body"); sec.append(body); content.append(sec); }
      const sub = h("div", `sub ${s.titleLevel}`); sub.dataset.sid = s.id; sub.append(fieldEl(`${s.id}:title`, s.titleLevel, "Heading"), insLine({ start: s.id })); s.blocks.forEach((b: Block) => sub.append(blockEl(b), insLine({ after: (b as any).id }))); body.append(sub);
      continue;
    }
    if (!first) content.append(h("hr", "sep")); first = false;
    const sec = h("section", "sec"); sec.id = `sec-${s.id}`; sec.dataset.sid = s.id;
    sec.append(fieldEl(`${s.id}:title`, "h2", "Heading")); body = h("div", "sec-body"); sec.append(body);
    { const st = FL.stepOfSection(s); if (st) sec.append(infoBtn(st.id, "sec-i")); }
    body.append(insLine({ start: s.id }));
    s.blocks.forEach((b: Block) => body!.append(blockEl(b), insLine({ after: (b as any).id })));
    content.append(sec);
    const a = h("a", "op-item", s.title) as HTMLAnchorElement; a.href = `#sec-${s.id}`; a.dataset.sid = s.id; a.draggable = !readOnly(); nav.append(a);
  }
  // The last line: a new section at the end of the page.
  const lastSec = (model.sections as any[]).filter((x) => !x.noTitle).pop(); if (lastSec) content.append(insLine({ afterSection: lastSec.id }, true));
  // v3: "Add another type" under sections with repeating parts, the "What's next" card, and the step map in "On this page".
  for (const s of model.sections as any[]) {
    const st = FL.stepOfSection(s); if (!st?.units || readOnly() || isWriter()) continue;
    const el = content.querySelector<HTMLElement>(`#sec-${CSS.escape(s.id)}`); if (!el) continue;
    const b = btn("Clone and add", () => addAnother(s.id), "small v3-more editonly"); b.title = `Adds one more ${st.units.one} at the end of ${st.title}, with a placeholder picture`; el.append(b);
  }
  if (lastSec) content.append(nextCard());
  renderMap(); renderChangesBar();
  window.scrollTo(0, y); flag(); spy(); markSel();
}
// A thin "+" line between blocks. It shows on hover and opens the component picker for that place.
function insLine(t: Target, section = false): HTMLElement {
  const d = h("div", section ? "ins sec editonly" : "ins editonly"); if (readOnly()) { d.hidden = true; return d; }
  const b = h("button") as HTMLButtonElement; b.type = "button"; b.title = section ? "Add a block or section here" : "Add a block here";
  b.innerHTML = section ? `${svg("plus", 16)}<span>Add a block or section</span>` : svg("plus", 14);
  d.dataset.t = JSON.stringify(t); d.append(b); return d;
}
// "On this page": the item of the section in view is blue with the indicator line.
function spy() {
  const items = [...document.querySelectorAll<HTMLElement>("#onpage-list .op-item")]; if (!items.length) return;
  let cur = items[0].dataset.sid;
  for (const it of items) { const s = document.getElementById(`sec-${it.dataset.sid}`); if (s && s.getBoundingClientRect().top < 140) cur = it.dataset.sid; }
  items.forEach((it) => it.classList.toggle("on", it.dataset.sid === cur));
}
window.addEventListener("scroll", spy, { passive: true });
function refreshField(key: string) {
  const old = document.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`); if (!old) return renderPage();
  old.replaceWith(fieldEl(key, old.dataset.tag!, old.dataset.ph)); flag();
}
// Problem markers, counts and lists show only after somebody ran the check. A fresh page (for example a new template) shows none.
const checkShown = () => !!review.state.lastCheck;
function flag() {
  const worst = new Map<string, string>();
  if (checkShown()) for (const f of findings) if (f.severity !== "info") for (const [k, fl] of F) if (fl.where === f.where && worst.get(k) !== "error") worst.set(k, f.severity);
  document.querySelectorAll<HTMLElement>("#page [data-key]").forEach((el) => { el.classList.remove("flag-error", "flag-warning", "sel"); const w = worst.get(el.dataset.key!); if (w) el.classList.add(`flag-${w}`); if (el.dataset.key === selKey) el.classList.add("sel"); });
}
function jump(key: string) {
  const el = document.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
  if (!el) { if (key.endsWith(":alt")) { const bid = key.slice(0, -4); document.querySelector<HTMLElement>(`[data-bid="${CSS.escape(bid)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }); selectBlock(bid); } return; }
  document.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl"));
  el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("hl");
}
const keysAt = (f: Finding): string[] => {
  const exact = [...F.values()].filter((x) => x.where === f.where).map((x) => x.key); if (exact.length) return exact;
  const sec = (model.sections as any[]).find((s) => s.title === f.where); return sec && !sec.noTitle ? [`${sec.id}:title`] : [];
};

// ---------- changes ----------
const me = () => ($<HTMLInputElement>("#name").value.trim() || "Someone");
const suggesting = () => $<HTMLInputElement>("#suggest").checked;
function log(f: Field, old: string, val: string, kind: Hist["kind"], author = me(), acceptedBy?: string) {
  review.history.push({ key: f.key, label: f.label, section: f.section, old, new: val, author, time: now(), kind, ...(acceptedBy ? { acceptedBy } : {}) });
}
function commit(key: string, val: string, kind: Hist["kind"] = "edit") {
  const f = F.get(key); if (!f || readOnly()) return;
  // Typing steps already put the text in the model: only write the history entry (one entry for the whole edit).
  const pre = typingOrig.get(key); typingOrig.delete(key);
  if (pre !== undefined && f.get() === val) { if (pre !== val) { log(f, pre, val, kind); lastSnap = snap(); } refreshField(key); renderSide(); renderBar(); save(); return; }
  const old = f.get(); if (old === val) return refreshField(key);
  if (suggesting() && kind !== "restore") review.suggestions.push({ id: uid(), key, label: f.label, section: f.section, old, new: val, author: me(), time: now(), status: "open" });
  else { f.set(val); log(f, pre ?? old, val, kind); }
  changed(key);
}
// Undo and redo: the last 10 states of the text, the suggestions and the history. Each change is one step.
// While you type, a pause of about one second also makes a step. Cmd/Ctrl+Z undoes, Cmd/Ctrl+Shift+Z or Ctrl+Y redoes.
const UNDO_STEPS = 10;
let undoStack: string[] = [], redoStack: string[] = [], lastSnap = "";
const snap = () => JSON.stringify({ model, suggestions: review.suggestions, history: review.history, aiDone: review.state.aiDone ?? [], skipped: review.state.skipped ?? [] });
function restore(s: string) {
  clearTimeout(typingTimer); typingOrig.clear();
  const o = JSON.parse(s); model = o.model; review.suggestions = o.suggestions; review.history = o.history; review.state.aiDone = o.aiDone; review.state.skipped = o.skipped ?? []; lastSnap = s;
  F = collect(model); findings = allFindings(); renderPage(); renderSide(); renderBar(); save();
}
function undo() { if (!undoStack.length || readOnly()) return; redoStack.push(snap()); restore(undoStack.pop()!); }
function redo() { if (!redoStack.length || readOnly()) return; undoStack.push(snap()); restore(redoStack.pop()!); }
// For changes that do not go through changed(): remember the state before, run the change, remember the state after.
function recordNow(mutate: () => void) { undoStack.push(snap()); if (undoStack.length > UNDO_STEPS) undoStack.shift(); redoStack = []; mutate(); lastSnap = snap(); }
function changed(key?: string) {
  if (lastSnap) { undoStack.push(lastSnap); if (undoStack.length > UNDO_STEPS) undoStack.shift(); }
  redoStack = []; lastSnap = snap();
  F = collect(model); findings = allFindings();
  if (key) refreshField(key); else renderPage();
  renderSide(); renderBar(); save();
}
// The writer changes the new wording of their own open suggestion, right inside the yellow box.
function editSuggestion(id: string) {
  const s = review.suggestions.find((x) => x.id === id); if (!s || s.status !== "open") return;
  const f = F.get(s.key); const box = document.querySelector<HTMLElement>(`[data-key="${s.key}"].sug`); if (!box) return;
  const ta = h("textarea", "sug-edit") as HTMLTextAreaElement; ta.value = toText(s.new, f?.kind ?? "plain"); ta.rows = 2; ta.setAttribute("aria-label", "Your suggestion");
  const grow = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; };
  const done = () => refreshField(s.key);
  const save = () => {
    const text = ta.value.trim(); if (!text) return done();
    if (text !== toText(s.new, f?.kind ?? "plain")) { s.new = f?.kind === "plain" ? text : `<p>${esc(text)}</p>`; s.time = now(); changed(s.key); } else done();
  };
  const meta = h("div", "meta"); const ok = h("button", "small ok", "Save"), no = h("button", "small", "Cancel");
  ok.addEventListener("click", save); no.addEventListener("click", done); meta.append(ok, no);
  ta.addEventListener("input", grow);
  ta.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); done(); } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } });
  box.replaceChildren(ta, meta); grow(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
}
// The writer removes their own open suggestion.
function cancelSuggestion(id: string) {
  const s = review.suggestions.find((x) => x.id === id); if (!s || s.status !== "open") return;
  review.suggestions = review.suggestions.filter((x) => x.id !== id);
  changed(s.key);
}
function decide(id: string, accept: boolean) {
  if (!may("decide")) { toast("The designer decides on suggestions, on the designer's turn.", "err"); return; }
  const s = review.suggestions.find((x) => x.id === id); if (!s || s.status !== "open") return;
  const f = F.get(s.key);
  if (accept && f) { const old = f.get(); f.set(s.new); log(f, old, s.new, "suggestion", s.author, me()); }
  s.status = accept ? "accepted" : "rejected"; s.by = me(); s.byTime = now();
  changed(s.key);
}
// Nothing goes to GitHub on each keystroke. A copy is kept in this browser, and "Save version" makes one commit.
// One unsaved draft per guideline AND version, so a draft of 1.157 never opens in 1.158.
const draftKey = (s = slug, v = version) => `draft:${s}:${v || "main"}`;
function save() {
  if (!model || readOnly() && !may("assign")) return;
  dirty = true; if (!dirtySince) dirtySince = Date.now();
  store.set(draftKey(), JSON.stringify({ model, review, base: baseHead })); store.set(`${draftKey()}:t`, now());
  updateSavedHint(); renderBar();
}
// v3: nothing is lost. Every change is kept in this browser at once (text, pictures). It goes to GitHub with Save, or by itself after 15 minutes.
const autoMin = () => Number(store.get("v3autosaveMin")) || AS.AUTOSAVE_MIN;
function updateSavedHint() { if (dirty) $("#saved").textContent = AS.unsavedLine({ hasToken: !!gh.getToken(), dirtySince, now: Date.now(), minutes: autoMin() }); }
/** A picture that is not on GitHub yet: in memory for the commit, and kept in this browser (IndexedDB) for a restart. */
function setPending(path: string, v: { b64: string; url: string }) { pending.set(path, v); void IDB.putImg(IDB.imgKey(slug, version, path), v.b64); }
const b64Url = (b64: string) => URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
function autoTick() {
  if (onLanding || !model || !dirty) return;
  updateSavedHint();
  if (AS.autoSaveDue({ dirtySince, now: Date.now(), minutes: autoMin(), hasToken: !!gh.getToken(), busy: saving, canSave: !!version && !readOnly() })) {
    void commitVersion(`${title()}: auto-saved by ${me()}`).catch(saveFailed);
  }
}
window.setInterval(autoTick, 20000);
const stamp = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
// One commit on update/<slug> with the text, the Markdown, the review files and new pictures.
// A message box that is easy to see, above the work bar. kind: busy | ok | err.
let toastTimer = 0;
function toast(msg: string, kind: "busy" | "ok" | "err", link?: { href: string; text: string }) {
  const t = $("#toast"); t.className = `toast ${kind}`; t.replaceChildren();
  t.append(h("span", "toast-msg", msg));
  if (link) { const a = h("a", "", link.text) as HTMLAnchorElement; a.href = link.href; a.target = "_blank"; a.rel = "noopener"; t.append(a); }
  const close = h("button", "toast-x", "✕"); close.addEventListener("click", () => t.hidden = true); t.append(close);
  t.hidden = false; clearTimeout(toastTimer);
  if (kind === "ok") toastTimer = window.setTimeout(() => (t.hidden = true), 8000);
}
// Saves run one after another. Two overlapping saves would make GitHub refuse the second one.
let saveChain: Promise<void> = Promise.resolve();
function commitVersion(message: string): Promise<void> {
  const run = saveChain.then(() => doCommit(message));
  saveChain = run.catch(() => undefined);
  return run;
}
async function doCommit(message: string): Promise<void> {
  const target = targetBranch(); // stops here, with a clear message, when no version is set
  if (!model || wrongArticle(model, slug)) throw new Error(`Not saved. The page holds "${model?.component ?? "nothing"}" but the address is "${slug}". Reload the page.`);
  saving = true;
  toast("Saving to GitHub…", "busy");
  $<HTMLButtonElement>("#commit").disabled = true; $("#commit").textContent = "Saving…";
  docRef.model = model;
  // The version is written into the file on every save. After the merge it is the published version on main.
  docRef.meta = { ...(docRef.meta ?? {}), version: toDisplayVersion(version) };
  const dir = `content/${slug}`;
  const files: { path: string; content?: string; base64?: string }[] = [
    { path: `${dir}/guideline.json`, content: JSON.stringify(docRef, null, 2) + "\n" },
    { path: `${dir}/guideline.md`, content: renderGuidelineMd(model, docRef.meta ?? {}) },
    { path: `${dir}/review/suggestions.json`, content: JSON.stringify(review.suggestions, null, 2) + "\n" },
    { path: `${dir}/review/history.json`, content: JSON.stringify(review.history, null, 2) + "\n" },
    { path: `${dir}/review/state.json`, content: JSON.stringify(review.state, null, 2) + "\n" },
  ];
  for (const [path, p] of pending) files.push({ path, base64: p.b64 });
  // A new guideline is added to the list of guidelines. It reaches main with the editor's Approve.
  if (mainIndex.length && !mainIndex.some((g) => g.slug === slug)) files.push({ path: "content/index.json", content: JSON.stringify([...mainIndex, { slug, title: title() }], null, 2) + "\n" });
  const r = await gh.commitFiles(target, files, message, baseRef, known);
  if (known.has("-new-")) known = new Set();
  known.add(r.sha); baseHead = r.sha;
  branch = r.branch; baseRef = gh.MAIN; for (const [p2, v] of pending) recent.set(p2, v.url); pending.clear(); dirty = false; dirtySince = 0; saving = false; store.set(draftKey(), ""); store.set(`${draftKey()}:t`, ""); void IDB.delImgs(slug, version);
  if (newDraft?.slug === slug) newDraft = null;
  const g = guidelines.find((x) => x.slug === slug); if (g) g.draft = false;
  imgBust = Date.now(); logAct("saved");
  $("#saved").textContent = `Saved ${stamp()}`;
  const short = r.sha.slice(0, 7);
  lastCommitUrl = `https://github.com/${gh.REPO}/commit/${r.sha}`; store.set(`commit:${branch}`, lastCommitUrl);
  if (r.changed === false) toast(`Nothing new to save. GitHub already has this version (${short}).`, "ok", { href: `https://github.com/${gh.REPO}/commit/${r.sha}`, text: "See it on GitHub" });
  else toast(`Saved to GitHub at ${stamp()}.`, "ok",
    { href: `https://github.com/${gh.REPO}/commit/${r.sha}`, text: "See the change on GitHub" });
  renderBar();
}
// Shows a failed save in the message box, and sets the button back so it can be tried again.
function saveFailed(e: unknown) {
  if (e instanceof gh.SaveClash) { saving = false; renderBar(); void saveClashed(); return; }
  saving = false; const msg = `Could not save. ${(e as Error).message}`; toast(msg, "err"); $("#saved").textContent = msg; renderBar(); }

// ---------- one-click fixes (safe ones only) ----------
function fixOf(f: Finding): ((v: string, kind: Kind) => string) | null {
  const onText = (kind: Kind, v: string, fn: (t: string) => string) => {
    if (kind === "plain") return fn(v);
    const doc = new DOMParser().parseFromString(`<body>${v}</body>`, "text/html"); const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) w.currentNode.nodeValue = fn(w.currentNode.nodeValue ?? "");
    return clean(doc.body.innerHTML, kind === "inline");
  };
  if (f.rule === "terminology") { const m = f.message.match(/^Use "(.+?)", not "(.+?)"/); if (!m) return null; const re = new RegExp(`\\b${m[2].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"); return (v, k) => onText(k, v, (t) => t.replace(re, (x) => (/^[A-Z]/.test(x) ? m[1][0].toUpperCase() + m[1].slice(1) : m[1]))); }
  if (f.rule === "heading-ampersand") return (v, k) => onText(k, v, (t) => t.replace(/\s*&\s*/g, " and "));
  if (f.rule === "heading-punctuation") return (v, k) => onText(k, v, (t) => t.replace(/[.:;,]+$/, ""));
  if (f.rule === "link-protocol") return (v) => v.replace(/href="http:\/\//g, 'href="https://');
  if (f.rule === "space-before-punctuation") return (v, k) => onText(k, v, (t) => t.replace(/\s+([,;.!?])(?=\s|$)/g, "$1"));
  if (f.rule === "missing-space-after-comma") return (v, k) => onText(k, v, (t) => t.replace(/([a-z])([,;])([A-Za-z])/g, "$1$2 $3"));
  if (f.rule === "double-space") return (v, k) => onText(k, v, (t) => t.replace(/([^\s ]) {2,}(?=[^\s])/g, "$1 "));
  if (f.rule === "repeated-word") return (v, k) => onText(k, v, (t) => t.replace(/\b([A-Za-z]{2,})(\s+\1\b)+/gi, "$1"));
  if (f.rule === "missing-comma-after-opener") return (v, k) => onText(k, v, (t) => t.replace(/(^|[.!?]\s+)(However|Therefore|Moreover|Furthermore|For example|For instance|In addition)\s+(?=[a-z])/g, "$1$2, "));
  if (f.rule === "missing-full-stop") return (v, k) => {
    // Adds a full stop at the end of each paragraph or list item of four words or more that has none.
    if (k === "plain") return /[.!?:)]$/.test(v.trim()) ? v : `${v.trim()}.`;
    const doc = new DOMParser().parseFromString(`<body>${v}</body>`, "text/html");
    const blocks = [...doc.body.querySelectorAll("p, li")]; if (!blocks.length) blocks.push(doc.body);
    for (const b of blocks) {
      const text = (b.textContent ?? "").trim(); if (text.split(/\s+/).length < 4 || /[.!?:)"”’]$/.test(text)) continue;
      const w = doc.createTreeWalker(b, NodeFilter.SHOW_TEXT); let last: Node | null = null, n: Node | null;
      while ((n = w.nextNode())) if ((n.nodeValue ?? "").trim()) last = n;
      if (last) last.nodeValue = (last.nodeValue ?? "").replace(/\s+$/, "") + ".";
    }
    return clean(doc.body.innerHTML, k === "inline");
  };
  return null;
}
function applyFix(f: Finding) { const fx = fixOf(f); if (!fx) return; for (const k of keysAt(f)) { const fl = F.get(k)!; const v = fx(fl.get(), fl.kind); if (v !== fl.get()) commit(k, v, "fix"); } }

// V4: someone else saved. Nothing was written. Keep my text as a file, then open the newest version.
async function saveClashed() {
  const ok = await confirmBox("Someone else saved this version", "Nothing was written. Click Open newest: your text is first kept as a file in your Downloads folder.", "Open newest");
  if (!ok) return;
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify({ model, review }, null, 2)], { type: "application/json" }));
  a.download = `${slug}-${version}-my-changes.json`; a.click();
  store.set(draftKey(), ""); dirty = false; void load(slug, version);
}

// ---------- side panel ----------
const errors = () => findings.filter((f) => f.severity === "error").length;
// One set of numbers for every badge (bar, panel icon, Checks tab, panel headline):
// err = rule errors + AI errors still open, warn = rule warnings + AI hints still open, info = rule notes.
function openCounts() {
  const doneAi = new Set(review.state.aiDone ?? []);
  const aiOpen = aiReport ? aiReport.findings.filter((f) => !doneAi.has(aiKey(f))) : [];
  const aiErr = aiOpen.filter((f) => f.severity === "error").length, aiHint = aiOpen.length - aiErr;
  return { err: errors() + aiErr, warn: findings.filter((f) => f.severity === "warning").length + aiHint, info: findings.filter((f) => f.severity === "info").length };
}
const countTitle = (c: { err: number; warn: number; info: number }) => `${c.err} to fix · ${c.warn} to look at · ${c.info} notes (rule check and AI check together)`;
const opens = () => review.suggestions.filter((s) => s.status === "open");
function changesVsBaseline(): { f: Field; old: string }[] {
  if (!baseline) return []; const B = collect(baseline);
  return [...F.values()].filter((f) => B.has(f.key) && B.get(f.key)!.get() !== f.get()).map((f) => ({ f, old: B.get(f.key)!.get() }));
}
function card(top: (string | HTMLElement)[], body?: Node, key?: string): HTMLElement {
  const c = h("div", key ? "card click" : "card"); const t = h("div", "top"); t.append(...top); c.append(t);
  if (body) { const x = h("div", "txt"); x.append(body); c.append(x); }
  if (key) c.addEventListener("click", (e) => { if (!(e.target as HTMLElement).closest("button")) jump(key); });
  return c;
}
const btn = (text: string, fn: () => void, cls = "small") => { const b = h("button", cls, text) as HTMLButtonElement; b.addEventListener("click", fn); return b; };
function renderSide() {
  flag(); // markers follow the check state
  const ch = changesVsBaseline();
  const counts: Record<string, [number, boolean]> = { checks: [checkShown() ? (openCounts().err || openCounts().warn) : 0, checkShown() && openCounts().err > 0], changes: [review.history.length, false], history: [opens().length, false], jira: [0, false], aem: [0, false], image: [0, false], guide: [0, false] };
  document.querySelectorAll<HTMLElement>("#tabs button").forEach((b) => {
    const id = b.dataset.tab!; b.classList.toggle("on", id === tab); b.querySelector(".n")?.remove();
    if (counts[id][0]) { const nb = h("span", counts[id][1] ? "n bad" : "n", String(counts[id][0])); if (id === "checks") nb.title = countTitle(openCounts()); b.append(nb); }
  });
  const show: Record<string, boolean> = { checks: true, history: true, changes: true, guide: tab === "guide", image: tab === "image", aem: tab === "aem" || (roleNow() === "editor" && (review.state.status === "approved" || review.state.status === "uploaded")), jira: false };
  document.querySelectorAll<HTMLElement>("#tabs button").forEach((b) => (b.hidden = !show[b.dataset.tab!]));
  const db = $("#drawerBtn"); const dic = h("span", "dic"); dic.innerHTML = svg("panelRight", 20); db.replaceChildren(dic);
  db.title = "Review panel: checks, suggestions, changes"; db.setAttribute("aria-label", "Review panel");
  if (checkShown() && openCounts().err) { const nb = h("span", "n bad", String(openCounts().err)); nb.title = countTitle(openCounts()); db.append(nb); } else if (opens().length) db.append(h("span", "n", String(opens().length)));
  const p = $("#panel"); p.replaceChildren();
  if (tab === "checks") {
    { const top = review.state.lastCheck, dis = review.state.dismissed; p.append(h("p", "muted", top ? `${top.skipped ? "Check skipped" : "Last check"}: ${top.by} (${top.role}) · ${when(top.time)}` : dis ? `Check dismissed by ${dis.by} (${dis.role}) · ${when(dis.time)}` : "Nobody has run the check yet. Click Run check in the bar.")); }
    // The headline counts the rule check and the AI check that are still open, so it never says "No errors" while the AI finds some.
    const oc = openCounts(), allErr = oc.err, allWarn = oc.warn;
    const s = h("div", "sum"); s.append(h("strong", "", allErr ? `${allErr} to fix` : "No errors"), h("span", "muted", `${allWarn} to look at · ${oc.info} notes`)); if (checkShown()) p.append(s);
    const order = { error: 0, warning: 1, info: 2 };
    const lc = review.state.lastCheck;
    renderAi(p);
    // Quick filter by type: Fix, Look, Note. Click again to show all.
    const kinds: [string, string][] = [["error", "Fix"], ["warning", "Look"], ["info", "Note"]];
    const pills = h("div", "fpills");
    for (const [sev, t] of kinds) { const n = findings.filter((f) => f.severity === sev).length; const b = h("button", `fpill ${sev}${checkFilter === sev ? " on" : ""}`, `${t} · ${n}`) as HTMLButtonElement; b.type = "button"; b.setAttribute("aria-pressed", String(checkFilter === sev)); b.addEventListener("click", () => { checkFilter = checkFilter === sev ? "" : sev; renderSide(); }); pills.append(b); }
    if (!checkShown()) p.append(h("p", "muted", "The problems are shown after the check ran. Click Run check in the bar."));
    if (checkShown()) p.append(pills);
    for (const f of [...findings].filter((x) => checkShown() && (!checkFilter || x.severity === checkFilter)).sort((a, b) => order[a.severity] - order[b.severity])) {
      const keys = keysAt(f); const c = card([h("span", `sev ${f.severity}`, f.severity === "error" ? "Fix" : f.severity === "warning" ? "Look" : "Note"), f.where], document.createTextNode(f.message + (f.suggestion ? `\n→ ${f.suggestion}` : "")), keys[0]);
      if (fixOf(f) && keys.length && !locked()) { const r = h("div", "row"); r.append(btn(suggesting() ? "Suggest this fix" : "Fix", () => applyFix(f), "small primary")); c.append(r); }
      p.append(c);
    }
  }
  if (tab === "changes") {
    // History: every change made in the page (text, structure, pictures, accepted suggestions), newest first.
    const at = approvedAt();
    const list = review.history.filter((x) => !selKey || x.key === selKey).slice().reverse();
    const s = h("div", "sum"); s.append(h("strong", "", selKey ? `${F.get(selKey)?.label ?? "Block"} · ${F.get(selKey)?.section ?? ""}` : `${list.length} change${list.length === 1 ? "" : "s"}`)); if (selKey) s.append(btn("Show all", () => { selKey = ""; flag(); renderSide(); })); else if (at) s.append(h("span", "muted", `approved ${when(at)}`)); p.append(s);
    if (!list.length) p.append(h("p", "muted", selKey ? "No changes to this text yet. Click another text, or Show all." : "No changes yet."));
    const W: Record<string, string> = { edit: "changed by", suggestion: "suggested by", fix: "check fix by", restore: "brought back by", image: "image replaced by", structure: "structure change by", assign: "assigned by" };
    for (const x of list) {
      const f = F.get(x.key); const body = x.kind === "assign" ? document.createTextNode(`${x.old} → ${x.new}`) : x.kind === "image" ? document.createTextNode(x.old ? "A new picture was put in. The old picture is kept." : "A picture was added.") : diffNode(toText(x.old, f?.kind ?? "plain"), toText(x.new, f?.kind ?? "plain"));
      const c = card([h("strong", "", x.label), `${W[x.kind]} ${x.author}`, x.acceptedBy ? `· accepted by ${x.acceptedBy}` : "", `· ${when(x.time)}`, at && x.time > at ? "· after approval" : ""], body, x.key);
      if (x.kind === "image" && x.old) { const a = h("a", "", "See the old picture") as HTMLAnchorElement; a.href = x.old; a.target = "_blank"; c.append(a); }
      else if (f && x.kind !== "image" && x.kind !== "structure" && f.get() !== x.old && !locked()) { const r = h("div", "row"); r.append(btn("Bring this old wording back", () => { const cur = f.get(); f.set(x.old); log(f, cur, x.old, "restore"); changed(f.key); })); c.append(r); }
      p.append(c);
    }
    if (!selKey && ch.length) {
      p.append(h("h5", "", "Different from the published version"));
      for (const { f, old } of ch) p.append(card([h("strong", "", f.label), f.section], diffNode(toText(old, f.kind), toText(f.get(), f.kind)), f.key));
    }
  }
  if (tab === "history") {
    // Suggestions: replacement wording that the UX writer proposes. The designer accepts or rejects it.
    const s0 = h("div", "sum"); s0.append(h("strong", "", `${opens().length} open suggestion${opens().length === 1 ? "" : "s"}`), h("span", "muted", "Wording proposed by the UX writer. The designer accepts or rejects it.")); p.append(s0);
    for (const sg of opens()) { const f = F.get(sg.key); const c = card([h("strong", "", sg.label), sg.section, `· ${sg.author}`, `· ${when(sg.time)}`], sugBody(sg, f?.kind ?? "plain"), sg.key); const r = h("div", "row"); const role = $<HTMLSelectElement>("#role").value; if (role === "designer") r.append(btn("Accept", () => decide(sg.id, true), "small primary"), btn("Reject", () => decide(sg.id, false))); if (role === "writer" && sg.author === me()) r.append(btn("Edit", () => editSuggestion(sg.id), "small"), btn("Cancel", () => cancelSuggestion(sg.id), "small")); c.append(r); p.append(c); }
    if (opens().length > 1 && $<HTMLSelectElement>("#role").value === "designer") p.append(btn("Accept all suggestions", () => opens().forEach((x) => decide(x.id, true)), "small primary"));
    // v3: every change by the other people of the task, newest first. Click one to go to the place.
    const others = review.history.filter((x) => x.author !== me() && x.kind !== "assign" && x.key && !x.key.startsWith("step:")).slice().reverse();
    {
      p.append(h("h5", "", `Changes by others · ${others.length}`));
      if (!others.length) p.append(h("p", "muted", "Nobody else changed this version yet."));
      for (const x of others) { const f = F.get(x.key); const body = x.kind === "structure" ? document.createTextNode(x.new) : x.kind === "image" ? document.createTextNode("A picture was replaced.") : diffNode(toText(x.old, f?.kind ?? "plain"), toText(x.new, f?.kind ?? "plain")); const isNew = !!sinceFor().time && x.time > sinceFor().time; const c = card([h("strong", "", x.author), `· ${when(x.time)}`, `· ${x.section}`, x.kind === "structure" ? "" : `· ${x.label}`, isNew ? h("span", "v3-tnew", "New") : ""], body, f ? x.key : undefined); if (isNew) c.classList.add("v3-isnew"); p.append(c); }
    }
    p.append(h("h5", "", "Decided"));
    const dec = review.suggestions.filter((x) => x.status !== "open").slice().reverse();
    if (!dec.length) p.append(h("p", "muted", "No decided suggestions yet."));
    for (const sg of dec) { const f = F.get(sg.key); p.append(card([h("strong", "", sg.label), sg.section, `· ${sg.status} by ${sg.by ?? "?"}`, `· ${when(sg.byTime ?? sg.time)}`], sugBody(sg, f?.kind ?? "plain"), sg.key)); }
  }
  if (tab === "guide") renderGuideTab(p);
  if (tab === "aem") renderAem(p);
  if (tab === "image") renderImagePanel(p);
  if (tab === "jira") {
    const inp = h("input", "jirakey") as HTMLInputElement; inp.placeholder = "Jira key, for example FIORIDESIGN-17845"; inp.value = review.state.jira ?? "";
    // Accepts the key (FIORIDESIGN-17845) or a full Jira link. Keeps only the key, in capitals.
    inp.addEventListener("change", () => {
      const raw = inp.value.trim(); const m = raw.match(/[A-Za-z][A-Za-z0-9]+-\d+/);
      if (!raw) { review.state.jira = undefined; }
      else if (m) { review.state.jira = m[0].toUpperCase(); }
      else { review.state.jira = raw; }
      save(); renderSide();
    });
    const key = review.state.jira?.match(JIRA_KEY)?.[0];
    const jiraWrap = h("div", "jira-task"); jiraWrap.append(inp);
    if (key) { const a = h("a", "", `Open ${key} in Jira ↗`) as HTMLAnchorElement; a.href = `${JIRA_BASE}/${key}`; a.target = "_blank"; a.rel = "noopener"; jiraWrap.append(a); }
    p.append(h("h5", "", "Jira task"), jiraWrap, h("h5", "", "Status card (one comment, always current)"), h("pre", "jira", statusCard()));
    p.append(h("h5", "", "Sign-off lines (one comment per click)"));
    const lines = (review.state.signoffs ?? []).map(signLine); p.append(h("pre", "jira", lines.length ? lines.join("\n") : "No sign-offs yet."));
    p.append(h("p", "muted", "Preview only. Jira is not connected yet. The GitHub pull request is the record for now."));
  }
}
// The AEM tab: where the approved article goes, and the approved files to take there.
// v2: the AEM page link is saved in the article (file meta + review state), so nobody pastes it again.
const aemUrl = (): string => String(review.state.aemUrl ?? (docRef as any)?.meta?.aemUrl ?? store.get("aem:target") ?? "");
function setAemUrl(v: string) {
  v = v.trim(); review.state.aemUrl = v || undefined;
  (docRef as any).meta = { ...((docRef as any).meta ?? {}), aemUrl: v || undefined }; store.set("aem:target", v); save(); renderSide();
}
// v2: one button. It opens the AEM page and copies the article link. The extension fills the AEM link from the article.
async function sendToAem() {
  if (published !== "published") { toast(published === "older" ? "A newer version is already published. This one is not sent." : "Approve did not finish. main does not have this text. Click Finish approve first.", "err"); return; }
  const rawMain = `https://raw.githubusercontent.com/${gh.REPO}/${gh.MAIN}/content/${slug}/guideline.json`;
  try { await navigator.clipboard.writeText(rawMain); } catch { /* the link is also shown in the AEM tab */ }
  const url = aemUrl();
  if (!/^https:\/\//.test(url)) { tab = "aem"; document.body.classList.add("drawer-open"); renderSide(); toast("Add the AEM page link first (AEM tab). It is saved in the article.", "err"); return; }
  window.open(url, "_blank", "noopener");
  toast("The AEM page is open. The article link is copied. In the extension, paste the article link and click Send. The extension sets Uploaded.", "ok");
}
function renderAem(p: HTMLElement) {
  const stage = ((review.state.status as Stage | undefined) ?? "draft");
  const ready = stage === "approved" || stage === "uploaded";
  const link = (text: string, href: string) => { const a = h("a", "", text) as HTMLAnchorElement; a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };
  const line = (...n: Node[]) => { const d = h("div", "aem-line"); d.append(...n); return d; };
  p.append(h("h5", "", "Status"), h("p", "", ready ? "Approved in GitHub. Ready for AEM." : `Not ready yet. The article is "${STATUS[stage]}". The editor approves first.`));
  // The final check runs by itself after Approve. One line is enough here.
  if (ready) { const fc = finalCheck; const t = !fc || fc.state === "none" || fc.state === "pending" ? "Final check is running." : fc.state === "success" ? "Final check passed." : fc.state === "failure" ? `Final check did not pass. ${fc.description}` : "Final check: no result."; const q = h("p", "muted", t); if (fc?.url && fc.state === "failure") { q.append(" "); q.append(link("Report", fc.url)); } p.append(q); }
  // The push: two links to copy into the AEM connector (Chrome extension), then Compare and Apply there.
  p.append(h("h5", "", "Send to AEM (the editor)"));
  const rawMain = `https://raw.githubusercontent.com/${gh.REPO}/${gh.MAIN}/content/${slug}/guideline.json`;
  const target = aemUrl();
  const copyRow = (label: string, value: string, off: boolean) => {
    const row = h("div", "aem-copy"); row.append(h("span", "", label));
    const b = btn("Copy", async () => { try { await navigator.clipboard.writeText(value); toast(`Copied: ${label}`, "ok"); } catch { toast(`Could not copy. Select it: ${value}`, "err"); } }, "small");
    if (off) { (b as HTMLButtonElement).disabled = true; } row.append(b); return row;
  };
  const targetIn = h("input", "jirakey") as HTMLInputElement; targetIn.placeholder = "AEM page link: paste it once. It is saved in the article."; targetIn.value = target;
  targetIn.addEventListener("change", () => setAemUrl(targetIn.value));
  p.append(h("p", "muted", ready ? "Click Send to AEM in the bar. It opens the AEM page and copies the article link. In the extension, paste the article link and click Send. The AEM link comes from the article." : "Save the AEM page link now. After Approve, the editor clicks Send to AEM."),
    copyRow("1. Source: the approved article in GitHub", rawMain, false), copyRow("2. Target: the AEM page that will be overwritten", target, !/^https:\/\//.test(target)), targetIn);
  if ($<HTMLSelectElement>("#role").value === "editor" && stage === "approved") {
    p.append(h("h5", "", "The extension did not set the status?"), h("p", "muted", "The extension sets Uploaded by itself after a good send, when it has a GitHub token. If it did not, set it here."),
      btn("Mark uploaded here", async () => { if (await gateOk()) void sign("uploaded", "uploaded"); }, "small"));
  }
  p.append(h("h5", "", "Approved content in GitHub (main)"));
  const rawBase = `https://raw.githubusercontent.com/${gh.REPO}/${gh.MAIN}/content/${slug}`;
  p.append(line(link("Content (guideline.json)", `${rawBase}/guideline.json`)), line(link("Text (guideline.md)", `${rawBase}/guideline.md`)),
    line(link("Images folder", `https://github.com/${gh.REPO}/tree/${gh.MAIN}/content/${slug}/images`)));
}
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
function report(): string {
  const rows = review.history.filter((x) => x.kind !== "image").map((x) => { const k = F.get(x.key)?.kind ?? "plain"; return `| ${cell(x.section)} · ${x.label} | ${cell(toText(x.old, k))} | ${cell(toText(x.new, k))} | ${x.author} | ${x.acceptedBy ?? "-"} | ${when(x.time)} |`; });
  const rej = review.suggestions.filter((s) => s.status === "rejected").map((s) => { const k = F.get(s.key)?.kind ?? "plain"; return `| ${cell(s.section)} · ${s.label} | ${cell(toText(s.old, k))} | ~~${cell(toText(s.new, k))}~~ (rejected) | ${s.author} | rejected by ${s.by} | ${when(s.byTime ?? s.time)} |`; });
  return ["| Where | Old text | New text | Who | Accepted by | When |", "| --- | --- | --- | --- | --- | --- |", ...rows, ...rej].join("\n");
}
const title = () => model.pageTitle ?? model.component;
// When the editor approved this text (the last approval in the sign-offs). Undefined before approval.
const approvedAt = (): string | undefined => (review.state.signoffs ?? []).filter((s) => s.action === "approved").pop()?.time;
const lastSign = (role: string) => (review.state.signoffs ?? []).filter((s) => s.role === role).pop();
function statusCard(): string {
  const st = (review.state.status ?? "draft") as Stage, ed = lastSign("editor");
  const ch = changesVsBaseline(); const acc = ch.some((c) => /^Accessibility/i.test(c.f.section)); const img = review.history.some((x) => x.kind === "image"); // a picture was replaced. Editing alt text or a caption does not count
  const warn = findings.filter((f) => f.severity === "warning").length;
  const after = (...s: Stage[]) => s.includes(st);
  return [
    `[GitHub] ${title()} · ${review.state.jira || "no Jira key yet"}`,
    `Designer       ${st === "draft" ? "✏️ writing" : st === "designer" ? "⏳ deciding on suggestions" : "✅ done"}`,
    `Checks         ${openCounts().err ? `❌ ${openCounts().err} to fix` : `✅ 0 errors · ${warn} hints`}`,
    `UX writer      ${st === "writer" ? "⏳ checking the text" : st === "draft" ? "— not asked yet" : "✅ done"}`,
    `Accessibility  ${acc ? "⏳ needed (section changed)" : "— not needed (section not changed)"}`,
    `Images         ${img ? "⏳ needed (images changed)" : "— not needed (images not changed)"}`,
    `Editor         ${after("approved", "uploaded") ? `✅ ${ed?.name ?? ""} approved` : st === "editor" ? "⏳ reviewing the page" : "— waits for the designer"}`,
    `AEM            ${st === "uploaded" ? "🚀 uploaded" : st === "approved" ? "⏳ ready to upload" : "— not yet"}`,
  ].join("\n");
}
function signLine(s: Sign): string {
  const acc = review.suggestions.filter((x) => x.status === "accepted").length, rej = review.suggestions.filter((x) => x.status === "rejected").length;
  const at = when(s.time);
  switch (s.action) {
    case "sent": case "to-writer": return `[GitHub] 📨 Sent to UX writer by ${s.name} · ${at}`;
    case "returned": return `[GitHub] ↩ Returned to designer by ${s.name} · ${opens().length} open suggestions · ${at}`;
    case "to-editor": return `[GitHub] 📨 Sent to editor by ${s.name} · ${acc + rej} suggestions decided (${acc} accepted, ${rej} rejected) · ${at}`;
    case "back": return `[GitHub] ↩ Sent back to designer by ${s.name} · ${at}`;
    case "approved": return `[GitHub] ✅ Approved by ${s.name}. The article is done in GitHub · ${at}`;
    case "uploaded": return `[GitHub] 🚀 Uploaded to AEM by ${s.name} · ${at}`;
    default: return `[GitHub] ${s.action} by ${s.name} · ${at}`;
  }
}

// ---------- top bar ----------
const STATUS: Record<string, string> = { draft: "Draft", writer: "With UX writer", designer: "With designer", editor: "In editor review", approved: "Approved", uploaded: "In AEM" };
const STATUS_HINT: Record<string, string> = { draft: "Work in progress. Not sent to anyone yet.", writer: "The UX writer is reviewing the text.", designer: "The designer decides on the suggestions.", editor: "The editor is reviewing the article.", approved: "Approved by the editor. Ready to upload to AEM.", uploaded: "Uploaded to AEM." };
// Older saved states used other names.
const LEGACY: Record<string, Stage> = { review: "writer", changes: "designer", ready: "editor", shipped: "approved" };
// Each click is a real step on GitHub: a commit, and for the review steps a pull request action.
async function sign(action: string, status: Stage) {
  // Only the editor decides the pull request. Everyone else only saves versions and passes the article on.
  if (action === "approved" && !may("approve")) { toast("Only the editor can approve.", "err"); return; }
  if (!$<HTMLInputElement>("#name").value.trim()) { $("#name").focus(); $("#saved").textContent = "Type your name first"; return; }
  const who = me(), prevStatus = review.state.status, n0 = review.state.signoffs?.length ?? 0;
  if (action === "approved") { await approve(); return; }
  try {
    (review.state.signoffs ??= []).push({ role: $<HTMLSelectElement>("#role").value, name: who, action, time: now() });
    review.state.status = status;
    // Before the editor approves, every send is a commit on the version branch. Nothing else.
    const said: Record<string, string> = { "assign-designer": "assigned to designer", "assign-writer": "assigned to UX writer", "assign-editor": "assigned to editor", "assign-back": "taken back", sent: "sent to UX writer", "to-writer": "sent to UX writer", "to-editor": "sent to editor", returned: "returned to designer", back: "sent back to designer", approved: "approved", uploaded: "marked uploaded to AEM" };
    await commitVersion(`${title()}: ${said[action] ?? action} by ${who}`);
  } catch (e) {
    review.state.signoffs = (review.state.signoffs ?? []).slice(0, n0); review.state.status = prevStatus;
    saveFailed(e); return;
  }
  logAct(ACT_LABEL[action] ?? action);
  if (status === "approved") { finalCheck = null; pollFinalCheck(); }
  // Back and forth between the designer and the UX writer needs no Jira comment: only a short confirmation.
  // The Jira text and the AEM block open only at the real hand-offs: to the editor, approved, uploaded.
  const handoff = (status === "editor" || status === "approved" || status === "uploaded") && action !== "assign-back";
  if (handoff) { tab = status === "approved" ? "aem" : "checks"; document.body.classList.add("drawer-open"); }
  else toast(`${status === "writer" ? "Sent to the UX writer" : "Sent to the designer"}. Saved to GitHub. No Jira comment needed yet.`, "ok");
  renderPage(); renderSide(); renderBar();
  // Sent to the editor: the check runs by itself when none ran after the last change.
}
// V4: merge first, write "approved" after. A failed merge never leaves a false "Approved".
async function approve(): Promise<void> {
  if (!may("approve")) { toast("Only the editor can approve.", "err"); return; }
  const left = notFinished(); if (left.length) { toast(`Not approved. Finish first: ${left.join("; ")}.`, "err"); return; }
  if (!gh.getToken()) { toast("Connect GitHub first.", "err"); return; }
  try {
    if (dirty) await commitVersion(`${title()}: saved before approval by ${me()}`);
    const target = targetBranch();
    // The GitHub Action checks the role and merges. Before it is on main, this browser does the same steps.
    if (await gh.dispatch("approve.yml", { slug, ref: target })) { toast("GitHub is checking and publishing. About a minute.", "busy"); pollApprove(Date.now() - 60000); return; }
    toast("Publishing…", "busy");
    await gh.mergeToMain(target, `Publish ${title()} ${toDisplayVersion(version)}`);
    const n0 = review.state.signoffs?.length ?? 0, prev = review.state.status;
    (review.state.signoffs ??= []).push({ role: "editor", name: me(), action: "approved", time: now() });
    review.state.status = "approved";
    try { await commitVersion(`${title()}: approved by ${me()}`); await gh.mergeToMain(target, `${title()} ${toDisplayVersion(version)}: approved`); }
    catch (e) { review.state.signoffs = review.state.signoffs.slice(0, n0); review.state.status = prev; throw e; }
    published = "published"; logAct(ACT_LABEL.approved ?? "approved"); finalCheck = null; pollFinalCheck();
    tab = "aem"; document.body.classList.add("drawer-open"); renderPage(); renderSide(); renderBar();
    toast("Approved. The article is published on main.", "ok");
  } catch (e) { saveFailed(new Error(`Not approved. ${(e as Error).message}`)); }
}
function pollApprove(since: number, round = 0) {
  setTimeout(async () => {
    const run = (await gh.runsOf("approve.yml", 1))[0];
    if (run && Date.parse(run.created) >= since && run.status === "completed") {
      if (run.conclusion === "success") { store.set(draftKey(), ""); dirty = false; await load(slug, version); toast("Approved. The article is published on main.", "ok"); }
      else toast("Not approved. GitHub stopped it.", "err", { href: run.url, text: "See why" });
      return;
    }
    if (round < 40) pollApprove(since, round + 1); else toast("No answer from GitHub after 4 minutes.", "err");
  }, 6000);
}

// ---------- assign ----------
const STAGE_OF_ROLE: Record<string, Stage> = { designer: "designer", writer: "writer", editor: "editor" };
const amenu = h("div", "rolemenu amenu"); amenu.hidden = true; amenu.setAttribute("role", "menu"); document.body.append(amenu);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { amenu.hidden = true; document.querySelectorAll<HTMLElement>(".v4-pop").forEach((x) => (x.hidden = true)); } });
document.addEventListener("click", (e) => { if (!amenu.hidden && !(e.target as HTMLElement).closest(".amenu, .assign")) amenu.hidden = true; });
function openAssignMenu(anchor: HTMLElement) {
  if (!amenu.hidden) { amenu.hidden = true; return; }
  const mine = $<HTMLSelectElement>("#role").value;
  amenu.replaceChildren();
  const next = nextRole();
  for (const r of ["designer", "writer", "editor"].filter((x) => x !== mine).sort((a) => (a === next ? -1 : 1))) {
    const b = h("button", "", `${ROLE_NAMES[r]}${personOf(r as Role) ? `: ${personOf(r as Role)}` : ""}${r === next ? "  (next)" : ""}`) as HTMLButtonElement; b.setAttribute("role", "menuitem"); b.addEventListener("click", () => { amenu.hidden = true; void assignWithBox(r as Role); }); amenu.append(b);
  }
  amenu.append(h("hr"));
  const back = h("button", "", "Back to me") as HTMLButtonElement; back.setAttribute("role", "menuitem"); back.title = `The task comes back to you (${ROLE_NAMES[mine]})`;
  back.addEventListener("click", () => { amenu.hidden = true; void assignTo(mine, true); }); amenu.append(back);
  const r = anchor.getBoundingClientRect(); amenu.style.position = "fixed"; amenu.style.left = Math.max(8, Math.min(r.left, innerWidth - 200)) + "px"; amenu.style.bottom = innerHeight - r.top + 6 + "px"; amenu.style.right = "auto"; amenu.style.top = "auto";
  amenu.hidden = false; (amenu.querySelector("button") as HTMLButtonElement | null)?.focus();
}
const personOf = (r: Role): string => { const l = membersLike(team, r)[0]; return l ? team.people?.[l.toLowerCase()] || l : ""; };
/** Who normally gets it after me. */
function nextRole(): Role {
  const stage = stageRole(String(review.state.status ?? "draft"));
  if (stage === "writer" || stage === "editor") return "designer";
  return (review.state.signoffs ?? []).some((x) => x.action === "assign-writer") ? "editor" : "writer";
}
function assignWithBox(role: Role): Promise<void> {
  return new Promise((done) => {
    const d = document.createElement("dialog"); d.className = "gate v4-assign";
    const to = membersLike(team, role);
    const sel = h("select") as HTMLSelectElement; for (const l of to) sel.add(new Option(team.people?.[l.toLowerCase()] || l, l));
    const left = [...notFinished(), ...(opens().length ? [`${opens().length} open suggestion${opens().length === 1 ? "" : "s"}`] : [])];
    const note = h("textarea") as HTMLTextAreaElement; note.rows = 2; note.placeholder = "Note for them (optional)"; note.setAttribute("aria-label", "Note");
    const end = (go: boolean) => { d.close(); d.remove(); if (!go) { done(); return; } review.state.assignee = sel.value || undefined; review.state.note = note.value.trim() || undefined; void assignTo(role, false).then(done); };
    d.append(h("h3", "", `Give to ${ROLE_NAMES[role]}`));
    d.append(to.length ? sel : h("p", "v4-warn", noticeText(role, [], ROLE_NAMES[role])));
    if (left.length) d.append(h("p", "v4-warn", `Not finished: ${left.join("; ")}.`));
    const row = h("div", "row"); row.append(btn("Cancel", () => end(false), "small"), btn("Assign", () => end(true), "small primary"));
    d.append(note, row); d.addEventListener("cancel", () => end(false));
    document.body.append(d); d.showModal();
  });
}
// v2: the role comes from content/team.json and the GitHub user of the token. Only when the user is in exactly one list.
async function autoRole() {
  team = await fetch(`${gh.rawBase(gh.MAIN)}/content/team.json?t=${Date.now()}`).then((x) => (x.ok ? x.json() : {})).catch(() => ({})) as People;
  applyRole();
}
/** V4: the role on screen. Only roles you have. With one role there is nothing to pick. */
/** The names the super admin gave the roles, everywhere they are shown. */
function renameRoles() {
  for (const r of ROLES) ROLE_NAMES[r] = labelOf(team, r);
  STATUS.writer = `With ${ROLE_NAMES.writer}`; STATUS.designer = `With ${ROLE_NAMES.designer}`; STATUS.editor = `In ${ROLE_NAMES.editor} review`;
  document.querySelectorAll<HTMLElement>("#rolemenu [data-role]").forEach((b) => (b.textContent = ROLE_NAMES[b.dataset.role!]));
  document.querySelectorAll<HTMLOptionElement>("#role option").forEach((o) => (o.textContent = ROLE_NAMES[o.value]));
}
function applyRole() {
  renameRoles();
  const mine = myRoles(); const sel = $<HTMLSelectElement>("#role");
  const picked = store.get("v4role") as Role, turn = model ? stageRole(String(review.state.status ?? "draft")) : undefined;
  const role: Role = viewAs || (mine.includes(picked) ? picked : turn && mine.includes(turn) ? turn : mine[0]) || "designer";
  sel.value = role; store.set("role", role);
  $<HTMLInputElement>("#name").value = team.people?.[ghLogin.toLowerCase()] || ghLogin;
  $<HTMLInputElement>("#suggest").checked = role === "writer";
  syncRoleChip();
}
async function assignTo(role: string, back: boolean) {
  const to = STAGE_OF_ROLE[role]; const prev = (review.state.status ?? "draft") as Stage;
  if (prev === to || (LEGACY[prev] ?? prev) === to) { toast(`It is already with the ${ROLE_NAMES[role]}.`, "ok"); return; }
  const entry: Hist = { key: "", label: "Assigned", section: "", old: STATUS[prev] ?? prev, new: `${STATUS[to]} (${ROLE_NAMES[role]})`, author: me(), time: now(), kind: "assign" };
  review.history.push(entry);
  await sign(back ? "assign-back" : `assign-${role}`, to);
  if (review.state.status !== to) { review.history = review.history.filter((x) => x !== entry); return; } // the save failed: no History entry
  if (back) { toast(`Taken back. The task is with you (${ROLE_NAMES[role]}). Saved to GitHub.`, "ok"); return; }
  const sent = await notifyAssignee(role, STATUS[prev] ?? prev, STATUS[to]);
  const warn = role === "editor" ? [opens().length ? `${opens().length} suggestion${opens().length === 1 ? " is" : "s are"} still open.` : "", openCounts().err ? `The check shows ${openCounts().err} error${openCounts().err === 1 ? "" : "s"}.` : ""].filter(Boolean).join(" ") : "";
  toast(`Assigned to the ${ROLE_NAMES[role]}. ${sent}${warn ? " Note: " + warn : ""}`, sent.startsWith("No email") ? "err" : "ok");
}
// The email to the receiver: a comment on the version's task issue that @mentions them. GitHub sends the email.
// Who gets it: content/team.json on main, for example { "writer": ["github-login"] }.
async function notifyAssignee(role: string, from: string, toStatus: string): Promise<string> {
  const summary = [`Changes: ${review.history.filter((x) => x.kind !== "assign").length}`, `Open suggestions: ${opens().length}`, `Check: ${review.state.lastCheck ? `${openCounts().err} errors` : "not run yet"}`, ...(review.state.note ? [`Note: ${review.state.note}`] : [])].join(" · ");
  const all = membersLike(team, role as Role).filter((x) => /^[A-Za-z0-9-]+$/.test(x));
  const chosen = review.state.assignee && all.some((x) => x.toLowerCase() === review.state.assignee!.toLowerCase()) ? review.state.assignee : "";
  const logins = chosen ? [chosen] : all;
  const inputs: Record<string, string> = { event: "assign", guideline: title(), slug, version: toDisplayVersion(version), role, from, to: toStatus, by: me(), link: `${location.origin}${location.pathname}#/${version}/${slug}`, summary };
  try {
    // "to_user" is new in notify.yml. The old workflow refuses it, so send without it then.
    try { await gh.dispatchNotify(chosen ? { ...inputs, to_user: chosen } : inputs); }
    catch (e) { if (!/to_user|Unexpected inputs/i.test((e as Error).message)) throw e; await gh.dispatchNotify(inputs); }
    return noticeText(role, logins, ROLE_NAMES[role]);
  } catch (e) {
    return `${await notifyAssigneeComment(role, from, toStatus)} (The bot job did not start: ${(e as Error).message}.)`;
  }
}
async function notifyAssigneeComment(role: string, from: string, toStatus: string): Promise<string> {
  try {
    const team = await fetch(`${gh.rawBase(gh.MAIN)}/content/team.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const logins: string[] = membersLike(team as any, role as Role).filter((x: string) => /^[A-Za-z0-9-]+$/.test(x));
    if (!logins.length) return `No email: add the GitHub name of the ${ROLE_NAMES[role]} to content/team.json.`;
    // GitHub never emails you about your own action. If the token belongs to the receiver, nobody gets the email.
    const tokenUser = await gh.whoami().catch(() => "");
    const others = logins.filter((l) => l.toLowerCase() !== tokenUser.toLowerCase());
    if (!others.length) return `No email: the token belongs to ${tokenUser}, the same person as the ${ROLE_NAMES[role]}. GitHub does not email you about your own action. Assign with another GitHub account's token.`;
    const link = `${location.origin}${location.pathname}#/${version}/${slug}`;
    const issue = await gh.taskIssue(`${title()} ${toDisplayVersion(version)} · tasks`, `Hand-offs for **${title()}** version ${toDisplayVersion(version)}. Open it in Guideline Studio: ${link}`);
    const lastEdit = [...review.history].reverse().find((x) => x.kind !== "assign");
    const lc = review.state.lastCheck;
    const body = [
      `${logins.map((l) => "@" + l).join(" ")} **${title()} ${toDisplayVersion(version)}** is assigned to you as **${ROLE_NAMES[role]}**.`,
      ``,
      `- **From:** ${me()} (${ROLE_NAMES[$<HTMLSelectElement>("#role").value] ?? ""})`,
      `- **What:** ${from} → ${toStatus}`,
      `- **Open it:** ${link}`,
      ``,
      `**Summary**`,
      `- Changes in this version: ${review.history.filter((x) => x.kind !== "assign").length}${lastEdit ? ` (last: ${lastEdit.label} in ${lastEdit.section || "the page"}, by ${lastEdit.author})` : ""}`,
      `- Open suggestions: ${opens().length}`,
      `- Check: ${lc ? `run by ${lc.by} on ${when(lc.time)}, ${lcErr(lc)} errors` : "not run yet"}`,
    ].join("\n");
    await gh.commentIssue(issue.number, body);
    return `Notice posted on the task issue for ${others.map((l) => "@" + l).join(", ")}. GitHub emails them.`;
  } catch (e) {
    const m = (e as Error).message; const hint = /not accessible|403|Resource/i.test(m) ? " Add Issues: Read and write to your GitHub token." : "";
    return `No email: ${m}.${hint}`;
  }
}
function renderBar() {
  if (!model) return;
  syncVerChip();
  const raw = (review.state.status ?? "draft") as string, st = (LEGACY[raw] ?? raw) as Stage, role = $<HTMLSelectElement>("#role").value;
  const pill = $("#status"); pill.textContent = version ? STATUS[st] : ""; pill.className = version ? `pill ${st}` : "pill published"; pill.hidden = !version; pill.title = version ? `Status: ${STATUS_HINT[st] ?? STATUS[st]}` : "";
  // The check mark: who ran the check, when, how many errors, fixes and recommendations.
  const lc = review.state.lastCheck, mark = $("#checkbadge"), stale = checkIsStale();
  queueMicrotask(() => { mark.hidden = !mark.textContent || !version; }); // the published version shows no check state (it belongs to work in progress)
  const nice = (x: string) => new Date(x).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const setMark = (cls: string, icon: string, text: string, title: string) => { mark.className = `checkbadge ${cls}`; mark.innerHTML = text ? `${svg(icon, 16)}<span>${esc(text)}</span>` : ""; mark.title = title; };
  const n = lc ? openCounts().err : 0;
  if (aiState.phase === "running") setMark("none", "sparkles", "AI check running", "Claude is checking the article. About a minute.");
  else if (!lc && review.state.dismissed) setMark("none", "minus", "Check dismissed", `Dismissed ${when(review.state.dismissed.time)}. Click Run check to check again.`);
  else if (!lc && aiReport) setMark("pass", "sparkles", "AI checked", `The AI check ran ${when(aiReport.time)}: ${aiReport.errors} errors, ${aiReport.hints} hints. Click to see the report.`);
  else if (!lc) setMark("none", "", "", "");
  else if (stale && !lc.skipped) setMark("none", "replace", "Check again", "The text changed after the last check. Click Run check.");
  else if (lc.skipped) setMark("skipped", "userCheck", "Checked by hand", `${lc.by} checked the article by hand (${nice(lc.time)}).`);
  else if (n === 0) setMark("pass", "checkCircle", "Check passed", `Checked by ${lc.by}, ${nice(lc.time)}. Click to see the report.`);
  else setMark("fail", "alert", `${n} error${n === 1 ? "" : "s"}`, `${countTitle(openCounts())}. Click to see them.`);
  const c = $<HTMLButtonElement>("#commit"); c.disabled = !dirty; c.textContent = dirty ? "Save" : "Saved"; c.title = branch === gh.MAIN ? "Save: the first save creates this version on GitHub" : `Save to ${branch} on GitHub`;
  $<HTMLButtonElement>("#undo").disabled = !undoStack.length || locked(); $<HTMLButtonElement>("#redo").disabled = !redoStack.length || locked();
  const cl = $<HTMLAnchorElement>("#commitlink"); if (!cl.querySelector("svg")) { cl.innerHTML = svg("history", 20); cl.setAttribute("aria-label", "Saved versions (commits) on GitHub"); } cl.href = `https://github.com/${gh.REPO}/commits/${encodeURI(branch)}`; cl.title = `Saved versions (commits) on ${branch}`;
  document.querySelector("#assignbtn")?.remove();
  const a = $("#actions"); a.replaceChildren();
  const add = (text: string, fn: () => void, cls: string, off = "") => { const b = btn(text, fn, cls); if (off) { b.disabled = true; b.title = off; } a.append(b); };
  // One way to pass the task on: Assign. The editor decides with Approve, then sends to AEM.
  const stage = (st as string) in LEGACY ? LEGACY[st as string] : st;
  if (stage === "editor" && may("approve")) add("Approve", async () => { if (await gateOk()) void approve(); }, "ok", opens().length ? "Open suggestions are still waiting" : "");
  if (stage === "approved" && may("approve") && published === "unfinished") { pill.textContent = "Approve did not finish"; add("Finish approve", () => { void approve(); }, "primary"); }
  if (stage === "approved" && may("send") && published === "published") add("Send to AEM", async () => { if (await gateOk()) void sendToAem(); }, "primary");
  if (published === "older" && stage === "approved") pill.textContent = "A newer version is published";
  { let sc = document.querySelector<HTMLButtonElement>("#sugcount"); if (!sc) { sc = btn("", () => { const f = opens()[0]; if (!f) return; tab = "history"; document.body.classList.add("drawer-open"); renderSide(); jump(f.key); }, "v3-sugcount"); sc.id = "sugcount"; $("#checkbadge").after(sc); }
    const n = opens().length; sc.hidden = !n || !version; sc.textContent = `${n} open suggestion${n === 1 ? "" : "s"}`; sc.title = "Click to go to the first open suggestion"; }
  // Assign: hand the version to another role, or take it back. Each step is a commit and a History entry.
  // Not my turn: the page is read only, with one button to take the task back.
  const mineNow = may("edit") || may("suggest");
  document.querySelector("#v4away")?.remove();
  if (viewAs) {
    const b = h("div", "v4-away"); b.id = "v4away";
    b.append(h("span", "", `You see it as ${ROLE_NAMES[viewAs]}. Look only.`), btn("Stop", () => { viewAs = ""; applyRole(); renderPage(); renderBar(); renderSide(); }, "small")); $("#bar").before(b);
  }
  const hadIt = amAdmin() || (review.state.signoffs ?? []).some((x) => x.role === roleNow());
  if (version && !locked() && !viewAs && !mineNow && may("assign") && hadIt) {
    const b = h("div", "v4-away"); b.id = "v4away"; const holder = stageRole(String(stage));
    b.append(h("span", "", `It is with the ${ROLE_NAMES[holder]} now. You can read it.`), btn("Take it back", () => { void assignTo(roleNow(), true); }, "small")); $("#bar").before(b);
  }
  if (version && !locked() && may("assign") && (mineNow || amAdmin())) {
    const asg = btn("Assign ▾", () => openAssignMenu(asg), "assign"); asg.id = "assignbtn"; asg.title = "Assign this version to a role, or take it back"; asg.setAttribute("aria-haspopup", "true"); $("#status").before(asg);
  }
  // Editor only: a version is deleted on GitHub (delete its branch). Ask first, then open the branches page.
  if (version && may("delete")) {
    const del = btn("Delete", () => { void deleteVersion(); }, "delete");
    del.insertAdjacentHTML("afterbegin", svg("trash", 16)); a.append(del);
  }
  if (stage === "uploaded" && may("approve")) add("Start a new update", () => { review.state.status = "draft"; renderPage(); renderBar(); renderSide(); save(); }, "");
}

// V4: delete in Studio. A backup starts first, then the branch goes and its task is closed.
async function deleteVersion() {
  const name = `${title()} ${toDisplayVersion(version)}`, target = targetBranch();
  if (!(await confirmBox(`Delete ${name}?`, "A backup starts first. Then this version is removed from GitHub and its task is closed. The published text stays.", "Delete"))) return;
  try {
    if (await gh.branchExists(target)) {
      if (!(await gh.dispatch("backup.yml"))) { if (!(await confirmBox("No backup is possible yet", "The backup job is not on main. Delete without a backup?", "Delete without backup"))) return; }
      else toast("Backing up before the delete. About a minute.", "busy"), await new Promise((ok) => setTimeout(ok, 45000)); // the backup copies the branches in its first seconds
      await gh.deleteBranch(target);
    }
    const issue = await gh.findIssue(`${name} · tasks`); if (issue && issue.state === "open") await gh.closeIssue(issue.number);
    store.set(draftKey(), ""); dirty = false; location.hash = "#/"; toast(`${name} is deleted.`, "ok");
  } catch (e) { toast(`Not deleted. ${(e as Error).message}`, "err"); }
}

// ---------- events ----------
const page = $("#page");
page.addEventListener("focusin", (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>("[data-key][contenteditable=true]"); if (!el) return; before = serialize(el, F.get(el.dataset.key!)!.kind); selKey = el.dataset.key!; typingOrig.delete(selKey); flag(); if (tab === "changes") renderSide(); });
page.addEventListener("focusout", (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>("[data-key][contenteditable=true]"); if (!el) return; const f = F.get(el.dataset.key!)!; const after = serialize(el, f.kind); if (after !== before) commit(f.key, after); else el.classList.toggle("empty", !after); });
page.addEventListener("input", (e) => (e.target as HTMLElement).closest?.("[data-key]")?.classList.remove("empty"));
// A pause while typing makes an undo step (not in Suggest mode: there a change becomes a suggestion when you leave the field).
let typingTimer = 0; const typingOrig = new Map<string, string>();
function typingStep(el: HTMLElement) {
  clearTimeout(typingTimer);
  const f = F.get(el.dataset.key!); if (!f || readOnly() || suggesting() || !el.isConnected) return;
  const val = serialize(el, f.kind); if (val === f.get()) return;
  if (!typingOrig.has(f.key)) typingOrig.set(f.key, f.get());
  undoStack.push(lastSnap || snap()); if (undoStack.length > UNDO_STEPS) undoStack.shift(); redoStack = [];
  f.set(val); lastSnap = snap(); renderBar(); save();
}
page.addEventListener("input", (e) => {
  const el = (e.target as HTMLElement).closest?.<HTMLElement>("[data-key][contenteditable=true]"); if (!el) return;
  clearTimeout(typingTimer); typingTimer = window.setTimeout(() => typingStep(el), 1000);
});
// Cmd+Z / Ctrl+Z: undo. Cmd+Shift+Z / Ctrl+Shift+Z / Ctrl+Y: redo. In a text field, the text typed so far becomes a step first.
document.addEventListener("keydown", (e) => {
  if (onLanding || !(e.metaKey || e.ctrlKey) || e.altKey) return;
  const k = e.key.toLowerCase(), isUndo = k === "z" && !e.shiftKey, isRedo = (k === "z" && e.shiftKey) || (k === "y" && e.ctrlKey && !e.metaKey);
  if (!isUndo && !isRedo) return;
  const t = e.target as HTMLElement;
  if (t.closest?.("input, textarea, select, dialog, .textdlg")) return; // forms and dialogs keep the browser's own undo
  const ed = t.closest?.<HTMLElement>("[data-key][contenteditable=true]");
  if (ed && suggesting()) return; // Suggest mode: the browser's own undo inside the field
  e.preventDefault();
  if (ed) typingStep(ed);
  if (isUndo) undo(); else redo();
});
page.addEventListener("keydown", (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>("[data-key][contenteditable=true]"); if (!el) return; if (e.key === "Escape") { el.blur(); } if (e.key === "Enter" && F.get(el.dataset.key!)!.kind !== "html") { e.preventDefault(); el.blur(); } });
page.addEventListener("paste", (e) => { if (!(e.target as HTMLElement).closest("[contenteditable=true]")) return; e.preventDefault(); document.execCommand("insertText", false, e.clipboardData?.getData("text/plain") ?? ""); });
page.addEventListener("click", (e) => {
  const t = e.target as HTMLElement; const act = t.closest<HTMLElement>("[data-act]");
  // v3: the guide, the cards and their buttons are not part of the article. A click there keeps the selection.
  if (t.closest(".v3-guide, .v3-start, .v3-next, .v3-banner, .v3-more, .v3-i")) return;
  if (act) { if (act.dataset.act === "reply" || act.dataset.act === "reason") return void noteOnSuggestion(act.dataset.id!, act.dataset.act); if (act.dataset.act === "edit") return editSuggestion(act.dataset.id!); if (act.dataset.act === "cancel") return cancelSuggestion(act.dataset.id!); return decide(act.dataset.id!, act.dataset.act === "accept"); }
  const a = t.closest("a"); if (a && t.closest("[contenteditable=true]")) e.preventDefault();
  const ins = t.closest<HTMLElement>(".ins"); if (ins) { openPicker(JSON.parse(ins.dataset.t!) as Target, ins.classList.contains("sec") ? "Next step" : "Elements"); return; }
  const blk = t.closest<HTMLElement>("#content [data-bid]");
  if (blk) { if (blk.dataset.bid !== selBid) selectBlock(blk.dataset.bid!); return; }
  const hd = t.closest<HTMLElement>("#content [data-key$=\":title\"]"); const sec = hd?.closest<HTMLElement>("[data-sid]");
  if (sec) { if (sec.dataset.sid !== selSid) selectSection(sec.dataset.sid!); return; }
  if (t.closest("#content")) clearSel();
});
let pickFor = "";
const findImage = (id: string): ImageBlock | undefined => { let hit: any; const walk = (bs: any[]) => bs.forEach((b) => { if (b.id === id) hit = b; if (b.type === "columns") b.columns.forEach(walk); }); (model.sections as any[]).forEach((s) => walk(s.blocks)); return hit; };
async function upload(id: string, file: File | undefined) {
  const b = findImage(id); if (!b || !file) return;
  if (file.type !== "image/png") { $("#saved").textContent = "Use a PNG file"; return; }
  // The picture keeps its own file name. Another picture of the article with the same name gets " 2", " 3" …
  const oldFile = imageFile(b);
  const base = file.name.replace(/[\\/]/g, "-").replace(/\.png$/i, "").trim() || "picture";
  const used = new Set((imagesOf(model) as any[]).filter((x) => x !== b).map((x) => imageFile(x)));
  let fname = `${base}.png`; for (let i = 2; used.has(`images/${fname}`); i++) fname = `${base} ${i}.png`;
  b.file = fname;
  const name = fname; const path = `content/${slug}/${imageFile(b)}`;
  // The old picture stays in git. The history keeps its link so it can be compared.
  const oldPath = `content/${slug}/${oldFile}`;
  const oldUrl = pending.get(oldPath) ? "" : `${gh.rawBase(branch)}/${oldPath}`;
  if (oldPath !== path) pending.delete(oldPath); // a picture uploaded before and not saved yet is not needed any more
  setPending(path, { b64: gh.toBase64(await file.arrayBuffer()), url: URL.createObjectURL(file) });
  const f = F.get(`${id}:caption`)!; review.history.push({ key: `${id}:caption`, label: "Image", section: f.section, old: oldUrl, new: name, author: me(), time: now(), kind: "image" });
  changed();
}
$<HTMLInputElement>("#file").addEventListener("change", (e) => { const inp = e.target as HTMLInputElement; upload(pickFor, inp.files?.[0]); inp.value = ""; });
page.addEventListener("dragover", (e) => { const box = (e.target as HTMLElement).closest(".imgbox"); if (box) { e.preventDefault(); box.classList.add("drop"); } });
page.addEventListener("dragleave", (e) => (e.target as HTMLElement).closest(".imgbox")?.classList.remove("drop"));
page.addEventListener("drop", (e) => { const box = (e.target as HTMLElement).closest<HTMLElement>(".imgbox"); if (!box) return; e.preventDefault(); box.classList.remove("drop"); if (!locked()) upload(box.dataset.img!, e.dataTransfer?.files[0]); });

$("#tools").addEventListener("mousedown", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-cmd]"); if (!b) return; e.preventDefault();
  const el = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-key][contenteditable=true]"); if (!el) return;
  const kind = F.get(el.dataset.key!)!.kind; if (kind === "plain" || (kind === "inline" && b.dataset.cmd!.startsWith("insert"))) return;
  if (b.dataset.cmd === "link") { const url = window.prompt("Link address (https://…). Leave empty to remove the link."); if (url === null) return; if (!url.trim()) document.execCommand("unlink"); else if (/^https?:\/\//i.test(url.trim())) document.execCommand("createLink", false, url.trim()); }
  else document.execCommand(b.dataset.cmd!);
});
$("#checkbadge").addEventListener("click", () => { tab = "checks"; document.body.classList.add("drawer-open"); renderSide(); });
$("#drawerBtn").addEventListener("click", () => document.body.classList.toggle("drawer-open"));
$("#drawerClose").addEventListener("click", () => document.body.classList.remove("drawer-open"));
// Shortcut P: show or hide the review panel. Not while you type in a field or text.
document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "p" || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest?.("[contenteditable=true], input, textarea, select, dialog")) return;
  if (onLanding) return;
  e.preventDefault(); document.body.classList.toggle("drawer-open"); if (document.body.classList.contains("drawer-open")) renderSide(); schedulePlace();
});
$("#hints").addEventListener("change", (e) => document.body.classList.toggle("no-hints", !(e.target as HTMLInputElement).checked));
$("#tabs").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]"); if (!b) return; tab = b.dataset.tab!; store.set("tab", tab); renderSide(); });

// The work bar uses the same icon set.
const TOOL_ICON: Record<string, string> = { bold: "bold", italic: "italic", underline: "underline", superscript: "superscript", subscript: "subscript", insertUnorderedList: "bullets", insertOrderedList: "numbers", link: "link" };
document.querySelectorAll<HTMLElement>("#tools [data-cmd]").forEach((b) => { const i = TOOL_ICON[b.dataset.cmd!]; if (i) { b.innerHTML = svg(i, 20); b.setAttribute("aria-label", b.title); } });
$("#undo").innerHTML = svg("undo", 20); $("#redo").innerHTML = svg("redo", 20);

// ---------- block editor: select, floating bar, actions menu, picker, drag and drop ----------
// Click a block (or a section heading) to select it. A chip above it names it and opens the actions menu.
// A vertical bar on its right side has the quick actions. The bar follows the block while the page scrolls.
type Target = { after?: string; start?: string; afterSection?: string };
let selBid = "", selSid = "";
const KIND_LABEL: Record<string, string> = { title: "Title", text: "Text", image: "Image", table: "Table", "message-strip": "Message Strip", info: "Info box", columns: "Columns", "when-to-use": "Do / Don't" };
const chip = h("div", "blkchip"); chip.hidden = true;
const grip = h("span", "grip"); grip.innerHTML = svg("grip", 14); grip.draggable = true; grip.title = "Drag to move";
const chipBtn = h("button", "chipbtn") as HTMLButtonElement; chipBtn.type = "button"; chipBtn.title = "Actions";
chip.append(grip, chipBtn);
const bar = h("div", "blkbar"); bar.hidden = true; bar.setAttribute("role", "toolbar"); bar.setAttribute("aria-label", "Block actions");
const bmenu = h("div", "rolemenu vermenu blkmenu"); bmenu.hidden = true; bmenu.setAttribute("role", "menu");
const dropline = h("div", "dropline"); dropline.hidden = true;
document.body.append(chip, bar, bmenu, dropline);

const selEl = (): HTMLElement | null => {
  const c = $("#content"); if (!c) return null;
  return selBid ? c.querySelector<HTMLElement>(`[data-bid="${CSS.escape(selBid)}"]`) : selSid ? c.querySelector<HTMLElement>(`[data-sid="${CSS.escape(selSid)}"]`) : null;
};
// What the outline and the bar follow: the block, or the heading of the selected section (not the whole section).
const selBox = (): HTMLElement | null => selEl();
// v3: a selected section is framed as one block: its heading, all its parts and its sub-sections, from the first line to the last.
const selFrame = h("div", "v3-selframe"); selFrame.hidden = true; document.body.append(selFrame);
function selRect(): DOMRect | null {
  const el = selBox(); if (!el) return null;
  if (!selSid) return el.getBoundingClientRect();
  const si = B.sectionIndex(model, selSid); const [a, e] = si >= 0 ? B.groupRange(model, si) : [0, 0];
  const els = (model.sections as any[]).slice(a, e).map((x) => document.querySelector<HTMLElement>(`#content [data-sid="${CSS.escape(x.id)}"]`)).filter((x): x is HTMLElement => !!x);
  if (!els.length) return el.getBoundingClientRect();
  const rs = els.map((x) => x.getBoundingClientRect());
  const l = Math.min(...rs.map((x) => x.left)), t = Math.min(...rs.map((x) => x.top)), r = Math.max(...rs.map((x) => x.right)), b = Math.max(...rs.map((x) => x.bottom));
  return new DOMRect(l, t, r - l, b - t);
}
const secOf = (bid: string) => { const hit = B.findBlock(model, bid); return hit ? (model.sections[hit.si] as any) : null; };
const secName = (s: any) => (s ? (s.noTitle ? "Top of the page" : s.title) : "");
// The H2 section a section belongs to (itself, or the H2 before a sub-section).
function h2Of(sid: string): any {
  let i = B.sectionIndex(model, sid); const secs = model.sections as any[];
  while (i > 0 && (secs[i].titleLevel === "h3" || secs[i].titleLevel === "h4")) i--;
  return secs[i];
}
// The guide line ("5 of 12 steps") is sticky at the top. A block that is selected while its top is under that line would
// show a cut frame. So the page scrolls a little, until the top of the block is below the line.
function clearGuide(again = 2) {
  const gl = document.getElementById("guide"); if (!gl || gl.hidden) return;
  const r = selRect(); if (!r) return;
  const need = Math.round(gl.getBoundingClientRect().bottom) + 24 - (r.top - 10);
  if (need > 0) window.scrollBy({ top: -need, behavior: "auto" });
  // The guide line can change its height right after a selection (its text changes). Check once more, a frame later.
  if (again > 0) requestAnimationFrame(() => clearGuide(again - 1));
}
function selectBlock(bid: string) { selBid = bid; selSid = ""; showSel(); clearGuide(); place(); }
function selectSection(sid: string) { selSid = sid; selBid = ""; showSel(); clearGuide(); place(); }
function clearSel() {
  selBid = selSid = ""; showSel();
  // v3: a click on the white canvas also leaves the text field: no blue border stays on it.
  if (selKey) { selKey = ""; flag(); if (tab === "changes") renderSide(); }
  const ae = document.activeElement as HTMLElement | null; if (ae?.closest?.("#content [contenteditable=true]")) ae.blur();
}
// Outline and position only (used after each re-draw).
function markSel() {
  document.querySelectorAll("#content .selected").forEach((x) => x.classList.remove("selected"));
  const el = selBox();
  // While a block or section is selected, the bar shows only the editing tools (no Commit, Run check or hand-off buttons).
  document.body.classList.toggle("editing", !!el);
  if (!el) { if (selBid || selSid) { selBid = selSid = ""; } chip.hidden = bar.hidden = true; selFrame.hidden = true; return; }
  el.classList.add("selected"); place(); followSel();
}
function showSel() {
  { const g = document.getElementById("guide"); if (g) fillGuide(g); }
  bmenu.hidden = true;
  if (onLanding || !model) { chip.hidden = bar.hidden = true; return; }
  const el = selEl();
  if (!el) { selBid = selSid = ""; markSel(); if (tab === "image") renderSide(); return; }
  let label = "Section";
  if (selBid) { const hit = B.findBlock(model, selBid); label = hit ? KIND_LABEL[hit.block.type] ?? hit.block.type : "Block"; }
  else { const s: any = model.sections[B.sectionIndex(model, selSid)]; label = s && (s.titleLevel === "h3" || s.titleLevel === "h4") ? "Sub-section" : "Block"; }
  chipBtn.innerHTML = `<span>${label}</span>${svg("chevron", 14)}`;
  // First show: put it in place at once and fade it in. Moving between blocks: a short glide.
  const fresh = bar.hidden;
  buildBar(); if (fresh) { markSel(); place(); appear(); } else { glide(); markSel(); }
  const img = selBid && B.findBlock(model, selBid)?.block.type === "image";
  if (img) { tab = "image"; document.body.classList.add("drawer-open"); renderSide(); }
  else if (tab === "image") renderSide();
}
// The bar stays level with the block. For a tall block it slides down with the scroll and stops at the block's end.
let placing = 0;
function place() {
  const r = selRect(); if (!r) { chip.hidden = bar.hidden = true; selFrame.hidden = true; return; }
  const vh = window.innerHeight - 64; // above the work bar
  // The guide line is sticky at the top. The frame and the chip stay below it (the frame loses its top edge when it is cut).
  const gl = document.getElementById("guide"); const floor = gl && !gl.hidden ? Math.round(gl.getBoundingClientRect().bottom) + 6 : 0;
  if (selSid) {
    // The frame keeps a 10 px space around the block. Under the guide line it gets a smaller space on top (down to 2 px), so the
    // frame is only cut when the block itself goes under the line.
    const pad = 10; const gb = floor ? floor - 6 : 0; const padTop = Math.max(2, Math.min(pad, r.top - gb - 2));
    const top0 = r.top - padTop, bottom = r.bottom + pad; const top = Math.max(top0, floor ? gb + 2 : 0); const cut = top0 < (floor ? gb + 2 : 0);
    selFrame.hidden = readOnly() || bottom - top < 24; selFrame.classList.toggle("cut", cut);
    selFrame.style.cssText = `left:${Math.round(r.left - pad)}px;top:${Math.round(top)}px;width:${Math.round(r.width + pad * 2)}px;height:${Math.round(Math.max(0, bottom - top))}px`;
  } else selFrame.hidden = true;
  const off = r.bottom < 20 || r.top > vh || readOnly();
  chip.hidden = bar.hidden = off; if (off) return;
  chip.style.transform = `translate3d(${Math.round(Math.max(4, r.left))}px, ${Math.round(Math.max(4, floor, r.top - 30))}px, 0)`;
  const bh = bar.offsetHeight || 260, bw = bar.offsetWidth || 44;
  const edge = document.body.classList.contains("drawer-open") ? window.innerWidth - 410 : window.innerWidth - 8;
  const op = document.querySelector<HTMLElement>(".onpage"); const opr = op && op.offsetParent ? op.getBoundingClientRect() : null;
  const gapMid = opr && opr.left > r.right + bw + 24 ? (r.right + opr.left) / 2 - bw / 2 : r.right + 24;
  void gapMid; const bx = Math.min(r.right + 28, edge - bw); // close to the block, like a tool next to it
  // Level with the block's top; while the block scrolls up, it stays 12px from the top; at the block's end it goes up with it.
  const top = Math.min(Math.max(r.top, 12), Math.max(r.top, r.bottom - bh));
  bar.style.transform = `translate3d(${Math.round(bx)}px, ${Math.round(Math.min(top, vh - bh))}px, 0)`;
}
// A short glide when the selection moves to another block. While scrolling, the bar sticks to the block without delay.
let glideTimer = 0;
function appear() { for (const x of [chip, bar]) { x.classList.remove("appear"); void x.offsetWidth; x.classList.add("appear"); } }
function glide() { chip.classList.add("glide"); bar.classList.add("glide"); clearTimeout(glideTimer); glideTimer = window.setTimeout(() => { chip.classList.remove("glide"); bar.classList.remove("glide"); }, 220); }
const schedulePlace = () => { if (!placing) placing = requestAnimationFrame(() => { placing = 0; place(); }); };
// While something is selected, the bar and chip follow it on every frame (scroll, re-draw, panels opening).
let following = false;
function followSel() {
  if (following) return; following = true;
  const tick = () => { if (!(selBid || selSid) || onLanding) { following = false; return; } place(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}
window.addEventListener("scroll", schedulePlace, { passive: true });
window.addEventListener("resize", schedulePlace);

function barBtn(glyph: string, title: string, fn: () => void, cls = ""): HTMLButtonElement {
  const b = h("button", cls) as HTMLButtonElement; b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.innerHTML = svg(glyph, 20);
  b.addEventListener("click", (e) => { e.stopPropagation(); fn(); }); return b;
}
function buildBar() {
  bar.replaceChildren();
  if (selBid) {
    const hit = B.findBlock(model, selBid); if (!hit) return;
    const t = hit.block.type;
    bar.append(
      barBtn("add", "Add below", () => openPicker({ after: selBid }, "Elements")),
      h("hr"),
      barBtn("duplicate", "Duplicate (⌘D)", () => dupBlock(selBid)),
      barBtn("copy", "Copy (⌘C)", () => copyBlock(selBid)),
      barBtn("up", "Move up (⌥↑)", () => moveBlk(selBid, "up")),
      barBtn("down", "Move down (⌥↓)", () => moveBlk(selBid, "down")),
    );
    if (t === "image") bar.append(barBtn("image", "Image", () => { tab = "image"; document.body.classList.add("drawer-open"); renderSide(); }));
    else if (["text", "title", "info", "message-strip"].includes(t)) bar.append(barBtn("edit", "Edit in the Text dialog (double-click)", () => openTextDialog(blockKey(hit.block))));
    bar.append(barBtn("trash", "Delete (⇧⌫)", () => delBlock(selBid), "danger"));
  } else if (selSid) {
    bar.append(
      barBtn("add", "Add a block at the start of this section", () => openPicker({ start: selSid }, "Elements")),
      barBtn("addSection", "Add a section below", () => openPicker({ afterSection: selSid }, "Next step")),
      h("hr"),
      barBtn("duplicate", "Duplicate section", () => dupSection(selSid)),
      barBtn("up", "Move section up", () => moveSec(selSid, "up")),
      barBtn("down", "Move section down", () => moveSec(selSid, "down")),
      barBtn("trash", "Delete section", () => delSection(selSid), "danger"),
    );
  }
}
// The main text field of a block, for the Text dialog.
const blockKey = (b: any) => (b.type === "title" ? `${b.id}:text` : `${b.id}:html`);

function guard(): boolean {
  if (isWriter()) { toast(`As ${ROLE_NAMES.writer} you suggest new text. The ${ROLE_NAMES.designer} adds, removes and replaces sections.`, "err"); return false; }
  if (locked()) { toast("This version is approved and locked. Start a new update to change its structure.", "err"); return false; }
  if (!may("edit")) { toast("You cannot change this page now. It is not your turn, or you have no role.", "err"); return false; }
  return true;
}
// Every structure change: one undo step, a history line with name and time, a re-draw and the draft saved in this browser.
function structChange(what: string, section: string, key: string, mutate: () => boolean | void): boolean {
  if (!guard()) return false;
  if (mutate() === false) return false;
  review.history.push({ key, label: "Structure", section, old: "", new: what, author: me(), time: now(), kind: "structure" });
  changed(); return true;
}
// An in-page question (no browser pop-up).
function confirmBox(title: string, msg: string, ok = "Delete", cls = "dangerfill"): Promise<boolean> {
  return new Promise((resolve) => {
    const d = document.createElement("dialog"); d.className = "gate confirm";
    const row = h("div", "row");
    const end = (v: boolean) => { d.close(); d.remove(); resolve(v); };
    const no = btn("Cancel", () => end(false), "small"), yes = btn(ok, () => end(true), `small ${cls}`);
    row.append(no, yes);
    d.append(h("h3", "", title), h("p", "", msg), row); d.addEventListener("cancel", () => end(false));
    document.body.append(d); d.showModal(); no.focus();
  });
}
// True when deleting the block would lose something (a picture, or any text).
function hasContent(b: any): boolean {
  if (b.type === "image") return true;
  if (b.type === "columns") return b.columns.flat().some(hasContent);
  const raw = b.type === "title" ? b.text : b.type === "table" ? b.rows.flat().join(" ") : b.type === "when-to-use" ? b.items.map((i: any) => i.html).join(" ") : b.html ?? "";
  return !!String(raw ?? "").replace(/<[^>]+>/g, "").trim();
}

// New pictures get their own file name, so two image blocks never share one file.
function imageNameFor(b: any): string {
  let n = 0; for (const s of model.sections as any[]) { const walk = (bs: any[]) => bs.forEach((x) => { if (x.type === "image") n++; if (x.type === "columns") x.columns.forEach(walk); }); walk(s.blocks); }
  return `${String(n + 1).padStart(2, "0")}_${title()}_New image ${b.id}_v${shownVersion() || "1.000"}`;
}
// Copies the PNG of an image block to the new block's file (kept until Save version).
async function copyImageFile(from: { path: string; ref: string }, to: any) {
  const p = `content/${slug}/${imageFile(to)}`;
  const have = pending.get(from.path);
  const buf = have ? null : await gh.readBinary(from.path, from.ref).catch(() => undefined);
  if (!have && !buf) return;
  setPending(p, have ? { ...have } : { b64: gh.toBase64(buf!), url: URL.createObjectURL(new Blob([buf!], { type: "image/png" })) });
  renderPage();
}
function renameImages(b: any, fromSlug: string, fromRef: string) {
  const walk = (x: any) => {
    if (x.type === "image") { const src = { path: `content/${fromSlug}/${imageFile(x)}`, ref: fromRef }; x.figmaName = imageNameFor(x); void copyImageFile(src, x); }
    if (x.type === "columns") x.columns.flat().forEach(walk);
  };
  walk(b);
}

function dupBlock(bid: string) {
  const hit = B.findBlock(model, bid); if (!hit) return;
  if (B.isMarker(hit.block)) { toast("This marker belongs to the Related Links layout. It is not copied.", "err"); return; }
  const copy = B.cloneBlock(hit.block);
  if (structChange(`duplicated a ${KIND_LABEL[hit.block.type] ?? "block"}`, secName(model.sections[hit.si]), `${copy.id}:block`, () => { hit.list.splice(hit.index + 1, 0, copy); renameImages(copy, slug, branch); })) selectBlock(copy.id);
}
const CLIP = "blockclip";
function copyBlock(bid: string) {
  const hit = B.findBlock(model, bid); if (!hit) return;
  store.set(CLIP, JSON.stringify({ slug, ref: branch, block: hit.block }));
  toast(`${KIND_LABEL[hit.block.type] ?? "Block"} copied. Use Paste (⌘V or the picker) to put it in.`, "ok");
}
const clip = (): { slug: string; ref: string; block: any } | null => { try { return JSON.parse(store.get(CLIP) || "null"); } catch { return null; } };
function pasteBlock(t: Target) {
  const c = clip(); if (!c) { toast("Nothing copied yet. Select a block and use Copy.", "err"); return; }
  const b = B.cloneBlock(c.block); renameImages(b, c.slug, c.ref);
  const where = t.after ? secOf(t.after) : model.sections[B.sectionIndex(model, (t.start ?? t.afterSection)!)];
  if (structChange(`pasted a ${KIND_LABEL[b.type] ?? "block"}`, secName(where), `${b.id}:block`, () => putBlock(b, t))) selectBlock(b.id);
}
function putBlock(b: any, t: Target): boolean {
  if (t.after) return B.insertAfter(model, t.after, b);
  if (t.start) return B.insertAtStart(model, t.start, b);
  const si = B.sectionIndex(model, t.afterSection!); if (si < 0) return false;
  (model.sections[si].blocks as any[]).push(b); return true;
}
async function delBlock(bid: string) {
  const hit = B.findBlock(model, bid); if (!hit || !guard()) return;
  if (B.isMarker(hit.block)) { toast("This marker belongs to the Related Links layout. It cannot be deleted.", "err"); return; }
  const name = KIND_LABEL[hit.block.type] ?? "block";
  if (!(await confirmBox(`Delete this ${name.toLowerCase()}?`, hasContent(hit.block) ? `The ${name.toLowerCase()} and its content are removed from the page. You can bring it back with Undo.` : `The empty ${name.toLowerCase()} is removed from the page. You can bring it back with Undo.`))) return;
  const ids = B.idsIn(hit.block);
  const next = hit.list[hit.index + 1]?.id ?? hit.list[hit.index - 1]?.id ?? "";
  structChange(`deleted a ${name}`, secName(model.sections[hit.si]), `${bid}:block`, () => {
    B.removeBlock(model, bid);
    // Open suggestions on the deleted text cannot be decided any more. They go with the block.
    const gone = review.suggestions.filter((s) => s.status === "open" && ids.some((id) => s.key.startsWith(`${id}:`)));
    gone.forEach((s) => { s.status = "rejected"; s.by = me(); s.byTime = now(); });
  });
  if (next) selectBlock(next); else clearSel();
}
function moveBlk(bid: string, dir: "up" | "down" | "top" | "bottom") {
  const hit = B.findBlock(model, bid); if (!hit) return;
  if (B.isMarker(hit.block)) { toast("This marker belongs to the Related Links layout. It stays in place.", "err"); return; }
  const words = { up: "up", down: "down", top: "to the top", bottom: "to the bottom" }[dir];
  if (!structChange(`moved a ${KIND_LABEL[hit.block.type] ?? "block"} ${words}`, secName(model.sections[hit.si]), `${bid}:block`, () => B.moveBlock(model, bid, dir))) { toast("It cannot move further.", "err"); return; }
  selectBlock(bid);
}
async function delSection(sid: string) {
  const si = B.sectionIndex(model, sid); if (si < 0 || !guard()) return; const s: any = model.sections[si];
  const required = (rules?.requiredSections ?? []).some((r) => r.toLowerCase() === String(s.title).toLowerCase());
  if (!(await confirmBox(`Delete the section “${s.title}”?`, `${s.titleLevel === "h2" || !s.titleLevel ? "The section, its sub-sections and all their content are removed from the page." : "The sub-section and its content are removed from the page."}${required ? " This is a required section, so the check will show an error." : ""} You can bring it back with Undo.`))) return;
  structChange(`deleted the section "${s.title}"`, s.title, `${sid}:section`, () => {
    const [a, e] = B.groupRange(model, si); const gone = (model.sections as any[]).splice(a, e - a);
    const ids = gone.flatMap((g: any) => [g.id, ...g.blocks.flatMap(B.idsIn)]);
    review.suggestions.filter((x) => x.status === "open" && ids.some((id: string) => x.key.startsWith(`${id}:`))).forEach((x) => { x.status = "rejected"; x.by = me(); x.byTime = now(); });
  });
  clearSel();
}
function dupSection(sid: string) {
  const s: any = model.sections[B.sectionIndex(model, sid)]; if (!s) return;
  let copy: any = null;
  if (structChange(`duplicated the section "${s.title}"`, s.title, `${sid}:section`, () => { copy = B.duplicateSection(model, sid); if (!copy) return false; copy.blocks.forEach((b: any) => renameImages(b, slug, branch)); })) selectSection(copy.id);
}
function moveSec(sid: string, dir: "up" | "down") {
  const s: any = model.sections[B.sectionIndex(model, sid)]; if (!s) return;
  if (!structChange(`moved the section "${s.title}" ${dir}`, s.title, `${sid}:section`, () => B.moveSection(model, sid, dir))) { toast("It cannot move further.", "err"); return; }
  selectSection(sid);
}

// The actions menu behind the chip.
function openBlockMenu() {
  if (!bmenu.hidden) { bmenu.hidden = true; return; }
  const r = chip.getBoundingClientRect();
  bmenu.style.left = `${r.left}px`; bmenu.style.top = `${r.bottom + 4}px`; bmenu.style.bottom = "auto";
  bmenu.replaceChildren();
  const item = (icon: string, text: string, keys: string, fn: () => void, cls = "") => {
    const b = h("button", cls) as HTMLButtonElement; b.type = "button";
    const ic = h("span", "mi"); ic.innerHTML = svg(icon, 18);
    b.append(ic, h("span", "mt", text), h("kbd", "", keys));
    b.addEventListener("click", (e) => { e.stopPropagation(); bmenu.hidden = true; fn(); }); bmenu.append(b);
  };
  if (selBid) {
    const bid = selBid, b = B.findBlock(model, bid)?.block;
    item("add", "Add below…", "", () => openPicker({ after: bid }, "Elements"));
    if (b && blockOptions(b, bid).length) item("replace", "Replace with…", "", () => openBlockReplaceBox(bid));
    if (b && ["text", "title", "info", "message-strip"].includes(b.type)) item("edit", "Edit text", "2× click", () => openTextDialog(blockKey(b)));
    if (b?.type === "image") item("image", "Image", "", () => { tab = "image"; document.body.classList.add("drawer-open"); renderSide(); });
    bmenu.append(h("hr"));
    item("duplicate", "Duplicate", "⌘D", () => dupBlock(bid)); item("copy", "Copy", "⌘C", () => copyBlock(bid));
    if (clip()) item("paste", "Paste below", "⌘V", () => pasteBlock({ after: bid }));
    item("trash", "Delete", "⇧⌫", () => void delBlock(bid), "danger");
    bmenu.append(h("hr"));
    item("up", "Move up", "⌥↑", () => moveBlk(bid, "up")); item("down", "Move down", "⌥↓", () => moveBlk(bid, "down"));
    item("top", "Move to top", "⇧⌥↑", () => moveBlk(bid, "top")); item("bottom", "Move to bottom", "⇧⌥↓", () => moveBlk(bid, "bottom"));
  } else if (selSid) {
    const sid = selSid;
    // v3: change the section as one block: add to it, add another unit, remove a part, replace its layout.
    const h2 = h2IdOf({ sid }); const g0 = groupOf(h2); const st = FL.stepOfSection(g0[0]);
    item("add", "Add…", "", () => openPicker({ afterSection: g0[g0.length - 1]?.id ?? sid }, "Elements"));
    if (st?.units && P.guessLayout(st.id, g0)) item("addSection", "Clone and add", "", () => addAnother(h2));
    item("trash", "Remove section", "", () => openRemoveBox(h2));
    if (st && st.variants.filter((v) => v.layout).length > 1) item("replace", "Replace layout…", "", () => openReplaceBox(h2));
    if (st) item("info", "What this section needs", "", () => openInfo(st.id, chip));
    bmenu.append(h("hr"));
    item("rename", "Rename", "", () => { const el = $("#content").querySelector<HTMLElement>(`[data-key="${CSS.escape(`${sid}:title`)}"]`); el?.focus(); });
    item("edit", "Edit heading", "2× click", () => openTextDialog(`${sid}:title`));
    item("duplicate", "Duplicate section", "", () => dupSection(sid));
    item("trash", "Delete section", "", () => void delSection(sid), "danger");
    bmenu.append(h("hr"));
    item("up", "Move section up", "⌥↑", () => moveSec(sid, "up")); item("down", "Move section down", "⌥↓", () => moveSec(sid, "down"));
  }
  // v3: the UX writer sees only the text actions. Structure is the designer's work.
  if (isWriter()) { bmenu.querySelectorAll("button").forEach((b) => { if (!/Edit text|Edit heading|What this section needs/.test(b.textContent ?? "")) b.remove(); }); bmenu.querySelectorAll("hr").forEach((x) => x.remove()); }
  bmenu.hidden = false;
  // Not enough room below (the work bar is at the bottom): open it above the chip.
  const room = window.innerHeight - 64 - r.bottom;
  if (bmenu.offsetHeight > room && r.top > room) { bmenu.style.top = "auto"; bmenu.style.bottom = `${window.innerHeight - r.top + 4}px`; }
}
chipBtn.addEventListener("click", (e) => { e.stopPropagation(); openBlockMenu(); });
document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest(".blkmenu")) bmenu.hidden = true;
  // A click on the empty page (not on the article, the editor controls, the bars, the panels or a dialog) deselects.
  // A button that re-drew the page (Add Intro, Replace …) is gone from the page now: keep the new selection.
  if ((selBid || selSid) && t.isConnected && !t.closest("#content, .blkbar, .blkchip, .blkmenu, dialog, #bar, #side, .rolemenu, .toast, .v3-pop, .v3-chgbar, .v3-tour, .onpage")) clearSel();
});

// ---------- component picker (AEM style: search, All / Default Content / Blocks) ----------
const picker = document.createElement("dialog"); picker.className = "picker"; document.body.append(picker);
// v3: three tabs. "Next step" shows only the next section (its layouts). "Sections" shows all 12 steps in order:
// the next one and the skipped ones can be added, later ones are dimmed. "Elements" adds parts inside a section.
type PickTab = "Next step" | "Sections" | "Elements";
function openPicker(t: Target, group: PickTab | "All" | "Default Content" | "Blocks" = "Next step", focus = "") {
  if (!guard()) return;
  let g: PickTab = group === "Next step" || group === "Sections" || group === "Elements" ? group : "Elements", q = "", stepFocus = focus;
  if (g === "Next step" && !focus && !FL.nextStep(model, skippedList()) && (t.after || t.start)) g = "Elements";
  const search = h("input") as HTMLInputElement; search.type = "search"; search.placeholder = "Search sections and elements"; search.id = "pick-search"; search.setAttribute("aria-label", "Search sections and elements");
  const tabs = h("div", "ptabs"), list = h("div", "plist");
  const ELEMENTS = COMPONENTS.filter((c) => c.kind && c.kind !== "section-h2");
  // The step view, in three clear parts: 1. which step (with the progress), 2. what it needs, 3. the section(s) to add.
  // One card for the step: "Add <name>", what it is for, what you get, and the Add button on the right. No repeated text.
  const pickVariant = (st: FL.Step) => {
    const nxId = FL.nextStep(model, skippedList())?.id; const isNext = st.id === nxId; const one = st.variants.length === 1;
    const add = h("div", "v3-psec v3-phead");
    // The same intro for every step: its name, what it is for, one short hint. Then the card(s).
    const hint = one ? "Add it to your page. You can change it later. Your text and pictures stay." : "Pick a layout. You can change it later. Your text and pictures stay.";
    add.append(h("h3", "v3-ph3", st.title), h("p", "v3-pwhat", st.what), h("p", "v3-pwhat v3-phint2", hint));
    for (const v of st.variants) {
      const c = h("button", `v3-vcard${isNext ? " next" : ""}`) as HTMLButtonElement; c.type = "button";
      const t = h("span", "v3-vt");
      // One layout: the card says what you get. Several layouts: the layout name and what you get.
      if (one) t.append(h("strong", "", v.desc)); else t.append(h("strong", "", v.name), h("span", "phint", v.desc));
      c.append(t); c.setAttribute("aria-label", `Add ${one ? st.title : v.name}`); c.addEventListener("click", () => { picker.close(); void insertStep(st.id, v.id); }); add.append(c);
    }
    if (st.optional) { const row = h("div", "row"); row.append(btn("Skip this step", () => { picker.close(); skipStep(st.id); }, "small")); add.append(row); }
    list.append(add);
  };
  const draw = () => {
    tabs.replaceChildren();
    const pr = prog(); const nx = pr.find((p) => p.state === "next");
    const counts: Record<PickTab, number> = { "Next step": nx ? nx.step.variants.length : 0, Sections: TOTAL, Elements: ELEMENTS.length };
    for (const name of ["Next step", "Sections", "Elements"] as const) {
      const b = h("button", name === g ? "on" : "") as HTMLButtonElement; b.type = "button"; b.append(h("span", "", name === "Sections" ? "Blocks" : name), h("span", "cnt", String(counts[name])));
      b.addEventListener("click", () => { g = name; stepFocus = ""; draw(); }); tabs.append(b);
    }
    list.replaceChildren(); const match = (x: string) => !q || x.toLowerCase().includes(q);
    if (g === "Next step" || stepFocus) {
      const st = stepFocus ? FL.stepById(stepFocus) : nx?.step;
      if (st) pickVariant(st);
      else { list.append(h("h3", "v3-ph3", `All ${TOTAL} steps are on the page`), h("p", "muted", "Use Elements to add a part inside a section, or Sections to add a skipped step.")); }
      if (stepFocus && g !== "Next step") { const back = btn("← All sections", () => { stepFocus = ""; draw(); }, "small"); list.prepend(back); }
    } else if (g === "Sections") {
      list.append(h("p", "muted v3-pwhat", "A guideline has these 12 sections, in this order. You add them one after the other."));
      for (const p of pr) {
        if (!match(p.step.title)) continue;
        const b = h("button", `pitem v3-srow ${p.state}`) as HTMLButtonElement; b.type = "button";
        const prev = FL.STEPS[FL.stepIndex(p.step.id) - 1];
        const tag = p.state === "done" ? "Added" : p.state === "next" ? "Next" : p.state === "skipped" ? "Skipped" : `Comes after ${prev?.title}`;
        const t1 = h("span", "v3-st"); t1.append(h("strong", "", `${p.n}. ${p.step.title}${p.step.optional ? " (optional)" : ""}`), h("span", "phint", p.step.what));
        b.append(t1, h("span", `v3-tag ${p.state}`, tag));
        if (p.state === "later") { b.disabled = true; b.title = `Add ${prev?.title} first. Then ${p.step.title} is next.`; }
        b.addEventListener("click", () => { if (p.state === "done") { picker.close(); if (p.sid) { document.getElementById(`sec-${p.sid}`)?.scrollIntoView({ block: "start", behavior: "smooth" }); selectSection(p.sid); } return; } stepFocus = p.step.id; draw(); });
        list.append(b);
      }
    } else {
      const c0 = clip();
      if (c0 && match("paste")) { const p = h("button", "pitem") as HTMLButtonElement; p.type = "button"; p.append(h("strong", "", `Paste copied ${KIND_LABEL[c0.block.type] ?? "block"}`), h("span", "phint", "From your last Copy")); p.addEventListener("click", () => { picker.close(); pasteBlock(elTarget()); }); list.append(p); }
      list.append(h("p", "muted v3-pwhat", "Parts you can add inside a section, where you clicked +."));
      for (const c of ELEMENTS.filter((x) => match(x.name))) {
        const b = h("button", "pitem") as HTMLButtonElement; b.type = "button";
        b.append(h("strong", "", c.name), h("span", "phint", c.hint ?? ""));
        b.addEventListener("click", () => { picker.close(); addKind(c.kind!, c.name, elTarget()); }); list.append(b);
      }
    }
    if (!list.children.length) list.append(h("p", "muted", "Nothing with this name."));
  };
  // Elements need a place inside a section. From the end of the page: the end of the last section.
  const elTarget = (): Target => { if (t.after || t.start || t.afterSection) return t; const last = (model.sections as any[]).filter((x) => !x.noTitle).pop(); return last ? { afterSection: last.id } : t; };
  search.addEventListener("input", () => { q = search.value.trim().toLowerCase(); if (q && g === "Next step") g = "Sections"; stepFocus = ""; draw(); });
  const head = h("div", "phead"); head.append(search, btn("✕", () => picker.close(), "small"));
  const body = h("div", "pbody"); body.append(tabs, list);
  picker.replaceChildren(head, body); draw(); picker.showModal(); search.focus();
}
picker.addEventListener("click", (e) => { if (e.target === picker) picker.close(); });
function addKind(kind: B.AddKind, name: string, t: Target) {
  const anchorSid = t.after ? (secOf(t.after)?.id as string) : (t.start ?? t.afterSection)!;
  if (kind === "section-h2" || kind === "section-h3") {
    if (kind === "section-h3" && /^related links/i.test(h2Of(anchorSid)?.title ?? "")) { toast("Related Links has a fixed layout without sub-sections. Add links inside its columns.", "err"); return; }
    const s = B.newSection(kind === "section-h2" ? "h2" : "h3", kind === "section-h2" ? "New section" : "New sub-section");
    if (structChange(`added ${name}`, s.title, `${s.id}:section`, () => B.insertSectionAfter(model, anchorSid, s))) {
      selectSection(s.id);
      $("#content").querySelector<HTMLElement>(`[data-key="${CSS.escape(`${s.id}:title`)}"]`)?.focus();
    }
    return;
  }
  const b = B.newBlock(kind);
  const walk = (x: any) => { if (x.type === "image") x.figmaName = imageNameFor(x); if (x.type === "columns") x.columns.flat().forEach(walk); }; walk(b);
  if (!structChange(`added ${name}`, secName(model.sections[B.sectionIndex(model, anchorSid)]), `${b.id}:block`, () => putBlock(b, t))) return;
  selectBlock(b.id);
  if (b.type !== "image") $("#content").querySelector<HTMLElement>(`[data-bid="${CSS.escape(b.id)}"] [data-key]`)?.focus();
}

// ---------- drag and drop: the ⋮⋮ grip moves the selected block or section; "On this page" moves sections ----------
let drag: { bid?: string; sid?: string } | null = null, dropTo: { beforeId?: string; afterId?: string; sectionEnd?: string; beforeSid?: string | null } | null = null;
function endDrag() { drag = null; dropTo = null; dropline.hidden = true; document.body.classList.remove("dragging"); }
grip.addEventListener("dragstart", (e) => {
  if (!guard()) { e.preventDefault(); return; }
  drag = selBid ? { bid: selBid } : { sid: selSid }; bmenu.hidden = true;
  e.dataTransfer!.effectAllowed = "move"; e.dataTransfer!.setData("text/plain", "guideline-move"); document.body.classList.add("dragging");
});
grip.addEventListener("dragend", endDrag);
function showLine(r: DOMRect, y: number) { dropline.hidden = false; dropline.style.left = `${r.left}px`; dropline.style.width = `${r.width}px`; dropline.style.top = `${y - 2}px`; }
// The section after a group, for "drop after this section".
function nextGroupSid(sid: string): string | null { const si = B.sectionIndex(model, sid); const [, e] = B.groupRange(model, si); return (model.sections[e] as any)?.id ?? null; }
const contentEl = $("#content");
contentEl.addEventListener("dragover", (e) => {
  if (!drag) return; e.preventDefault(); e.stopPropagation();
  const t = e.target as HTMLElement; const dragged = selEl();
  if (drag.bid) {
    const tb = t.closest<HTMLElement>("[data-bid]");
    if (tb && dragged && (tb === dragged || dragged.contains(tb))) { dropTo = null; dropline.hidden = true; e.dataTransfer!.dropEffect = "none"; return; }
    if (tb) { const r = tb.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2; dropTo = before ? { beforeId: tb.dataset.bid } : { afterId: tb.dataset.bid }; showLine(r, before ? r.top : r.bottom); return; }
    const ts = t.closest<HTMLElement>("[data-sid]");
    if (ts) { const r = ts.getBoundingClientRect(); dropTo = { sectionEnd: ts.dataset.sid }; showLine(r, r.bottom); return; }
  } else if (drag.sid) {
    const ts = t.closest<HTMLElement>("section.sec[data-sid], .sub[data-sid]");
    if (ts && ts.dataset.sid !== drag.sid) { const r = ts.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2; dropTo = { beforeSid: before ? ts.dataset.sid! : nextGroupSid(ts.dataset.sid!) }; showLine(r, before ? r.top : r.bottom); return; }
  }
  dropTo = null; dropline.hidden = true;
});
contentEl.addEventListener("drop", (e) => {
  if (!drag) return; e.preventDefault(); e.stopPropagation();
  const d = drag, to = dropTo; endDrag(); if (!to) return;
  if (d.bid) {
    const hit = B.findBlock(model, d.bid); if (!hit) return;
    if (B.isMarker(hit.block)) { toast("This marker belongs to the Related Links layout. It stays in place.", "err"); return; }
    if (structChange(`moved a ${KIND_LABEL[hit.block.type] ?? "block"}`, secName(model.sections[hit.si]), `${d.bid}:block`, () => B.moveBlockTo(model, d.bid!, to))) selectBlock(d.bid);
  } else if (d.sid && to.beforeSid !== undefined) {
    const s: any = model.sections[B.sectionIndex(model, d.sid)];
    if (structChange(`moved the section "${s?.title}"`, s?.title ?? "", `${d.sid}:section`, () => B.moveSectionTo(model, d.sid!, to.beforeSid ?? null))) selectSection(d.sid);
  }
});
// "On this page": drag a section name to a new place.
const navList = $("#onpage-list");
// A section link scrolls the page to that section. It must not change the address: "#sec-…" would be read as a guideline name.
navList.addEventListener("click", (e) => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a.op-item"); if (!a) return;
  e.preventDefault();
  document.getElementById(`sec-${a.dataset.sid}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
});
navList.addEventListener("dragstart", (e) => { const a = (e.target as HTMLElement).closest<HTMLElement>(".op-item"); if (!a || !guard()) { e.preventDefault(); return; } drag = { sid: a.dataset.sid }; e.dataTransfer!.effectAllowed = "move"; e.dataTransfer!.setData("text/plain", "guideline-move"); });
navList.addEventListener("dragover", (e) => {
  if (!drag?.sid) return; e.preventDefault();
  const a = (e.target as HTMLElement).closest<HTMLElement>(".op-item"); if (!a || a.dataset.sid === drag.sid) { dropTo = null; dropline.hidden = true; return; }
  const r = a.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2;
  dropTo = { beforeSid: before ? a.dataset.sid! : nextGroupSid(a.dataset.sid!) }; showLine(r, before ? r.top : r.bottom);
});
navList.addEventListener("drop", (e) => {
  if (!drag?.sid) return; e.preventDefault(); const d = drag, to = dropTo; endDrag(); if (!to || to.beforeSid === undefined) return;
  const s: any = model.sections[B.sectionIndex(model, d.sid!)];
  structChange(`moved the section "${s?.title}"`, s?.title ?? "", `${d.sid}:section`, () => B.moveSectionTo(model, d.sid!, to.beforeSid ?? null));
});
navList.addEventListener("dragend", endDrag);

// ---------- keyboard: shortcuts for the selected block (not while typing) ----------
document.addEventListener("keydown", (e) => {
  if (!selBid && !selSid) return;
  const typing = !!(e.target as HTMLElement).closest?.("[contenteditable=true], input, textarea, select, dialog");
  if (e.key === "Escape" && !typing) { clearSel(); return; }
  if (typing || onLanding) return;
  const cmd = e.metaKey || e.ctrlKey;
  if (selBid) {
    if (cmd && e.key.toLowerCase() === "d") { e.preventDefault(); dupBlock(selBid); }
    else if (cmd && e.key.toLowerCase() === "c" && !String(getSelection() ?? "")) { e.preventDefault(); copyBlock(selBid); }
    else if (cmd && e.key.toLowerCase() === "v") { e.preventDefault(); pasteBlock({ after: selBid }); }
    else if (e.shiftKey && (e.key === "Backspace" || e.key === "Delete")) { e.preventDefault(); void delBlock(selBid); }
    else if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); moveBlk(selBid, e.shiftKey ? "top" : "up"); }
    else if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); moveBlk(selBid, e.shiftKey ? "bottom" : "down"); }
    else if (e.key === "Enter") { const el = selEl()?.querySelector<HTMLElement>("[data-key][contenteditable=true]") ?? (selEl()?.matches("[data-key]") ? selEl() : null); if (el) { e.preventDefault(); el.focus(); } }
  } else if (selSid) {
    if (cmd && e.key.toLowerCase() === "v") { e.preventDefault(); pasteBlock({ afterSection: selSid }); }
    else if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); moveSec(selSid, "up"); }
    else if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); moveSec(selSid, "down"); }
  }
});

// ---------- Text dialog (double-click): the full toolbar, like the AEM rich text editor ----------
const tdlg = document.createElement("dialog"); tdlg.className = "textdlg"; document.body.append(tdlg);
const SPECIAL = ["–", "—", "“", "”", "‘", "’", "…", "×", "→", "←", "↑", "↓", "•", "©", "®", "™", "°", "±", "≤", "≥", "€", "§"];
const FORMATS: [string, string][] = [["p", "Paragraph"], ["h2", "H2 | Small heading"], ["h3", "H3 | XS heading"], ["h4", "H4 | XXS heading"], ["h5", "H5 | XXXS heading"], ["h6", "H6 | XXXXS heading"]];
function openTextDialog(key: string) {
  // The UX writer may use the text dialog too: there the change becomes a suggestion.
  const f = F.get(key); if (!f) return; if (locked()) { guard(); return; }
  if (openSug(key)) { toast("This text has an open suggestion. Accept or reject it first.", "err"); return; }
  // A heading can also change its level here: a section (H2, H3, H4) or a Title block (H2 to H6).
  const km = key.match(/^(.+):(title|text)$/);
  const sec: any = km && km[2] === "title" ? (model.sections as any[]).find((s) => s.id === km[1] && !s.noTitle) : null;
  const tblk: any = km && km[2] === "text" ? B.findBlock(model, km[1])?.block : null;
  const isTitle = tblk?.type === "title";
  const level0 = sec ? (sec.titleLevel ?? "h2") : isTitle ? `h${tblk.level}` : key === "page:title" ? "h1" : "";
  let level = level0;
  const area = h("div", "tarea") as HTMLDivElement; area.contentEditable = "true"; area.spellcheck = true;
  const styleArea = () => { area.className = level ? `tarea as-${level}` : "tarea"; };
  if (f.kind === "plain") area.textContent = f.get(); else area.innerHTML = clean(f.get(), f.kind === "inline") || "<p><br></p>";
  styleArea();
  let range: Range | null = null;
  const keep = () => { const s = getSelection(); if (s && s.rangeCount && area.contains(s.anchorNode)) range = s.getRangeAt(0).cloneRange(); };
  ["keyup", "mouseup", "input"].forEach((ev) => area.addEventListener(ev, keep));
  const back = () => { area.focus(); if (range) { const s = getSelection()!; s.removeAllRanges(); s.addRange(range); } };
  const run = (cmd: string, val?: string) => { back(); document.execCommand(cmd, false, val); keep(); };
  const tools = h("div", "ttools");
  const tb = (icon: string, title: string, fn: () => void) => { const b = h("button") as HTMLButtonElement; b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.innerHTML = svg(icon, 18); b.addEventListener("mousedown", (e) => e.preventDefault()); b.addEventListener("click", fn); tools.append(b); return b; };
  const sep = () => tools.append(h("span", "tsep"));
  if ((sec || isTitle) && key !== "page:title") {
    const lv = h("select") as HTMLSelectElement; lv.id = "tfmt"; lv.setAttribute("aria-label", "Heading level");
    const opts: [string, string][] = sec ? [["h2", "H2 | Section"], ["h3", "H3 | Sub-section"], ["h4", "H4 | Sub-section, small"]] : FORMATS.slice(1);
    opts.forEach(([v, t2]) => lv.add(new Option(t2, v))); lv.value = level;
    lv.addEventListener("change", () => { level = lv.value; styleArea(); area.focus(); });
    tools.append(lv);
  } else if (f.kind === "html") {
    const fmt = h("select") as HTMLSelectElement; fmt.id = "tfmt"; fmt.setAttribute("aria-label", "Paragraph style");
    FORMATS.forEach(([v, t2]) => fmt.add(new Option(t2, v)));
    fmt.addEventListener("change", () => { run("formatBlock", `<${fmt.value}>`); });
    tools.append(fmt);
  }
  if (f.kind !== "plain") {
    if (f.kind === "html") { tb("bullets", "Bulleted list", () => run("insertUnorderedList")); tb("numbers", "Numbered list", () => run("insertOrderedList")); sep(); tb("indent", "Indent", () => run("indent")); tb("outdent", "Outdent", () => run("outdent")); sep(); }
    tb("bold", "Bold", () => run("bold")); tb("italic", "Italic", () => run("italic")); tb("underline", "Underline", () => run("underline")); sep();
    tb("superscript", "Superscript", () => run("superscript")); tb("subscript", "Subscript", () => run("subscript")); sep();
    tb("link", "Add or change a link", () => { back(); const url = window.prompt("Link address (https://…). Leave empty to remove the link."); if (url === null) return; if (!url.trim()) run("unlink"); else if (/^(https?:\/\/|mailto:)/i.test(url.trim())) run("createLink", url.trim()); else toast("Links start with https:// or mailto:", "err"); });
  }
  // Special characters work in every field.
  const chars = h("div", "tchars"); chars.hidden = true;
  SPECIAL.forEach((c) => { const b = h("button", "", c) as HTMLButtonElement; b.type = "button"; b.addEventListener("mousedown", (e) => e.preventDefault()); b.addEventListener("click", () => { chars.hidden = true; run("insertText", c); }); chars.append(b); });
  if (f.kind !== "plain") { const owrap = h("span", "twrap"); const omega = tb("omega", "Special character", () => { chars.hidden = !chars.hidden; }); owrap.append(omega, chars); tools.append(owrap); }
  if (f.kind !== "plain") tb("clear", "Clear format", () => { run("removeFormat"); run("formatBlock", "<p>"); });
  const head = h("div", "thead");
  const ttl = h("h3", "", sec ? "Section heading" : isTitle ? "Title" : key === "page:title" ? "Page title" : f.label);
  head.append(ttl);
  if (suggesting()) head.append(h("span", "tmode", "Suggest mode"));
  const done = () => {
    const val = f.kind === "plain" ? (area.textContent ?? "").replace(/\s+/g, " ").trim() : clean(area.innerHTML, f.kind === "inline");
    tdlg.close();
    if (level !== level0 && (sec || isTitle)) structChange(`changed a heading to ${level.toUpperCase()}`, sec ? sec.title : secName(secOf(tblk.id)), sec ? `${sec.id}:section` : `${tblk.id}:block`, () => { if (sec) sec.titleLevel = level; else tblk.level = Number(level.slice(1)); });
    commit(key, val);
  };
  head.append(h("span", "grow"), btn("Cancel", () => tdlg.close(), "tbtn"), btn("Done", done, "tbtn primary"));
  if (f.kind === "plain") area.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); done(); } });
  tdlg.replaceChildren(head, ...(tools.children.length ? [tools] : []), area);
  tdlg.showModal(); area.focus();
}
page.addEventListener("dblclick", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("#content [data-key], #hero h1[data-key]"); if (!el || el.classList.contains("sug")) return;
  e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); openTextDialog(el.dataset.key!);
});

// ---------- image panel: picture, alt text with help, caption, size, replace ----------
function renderImagePanel(p: HTMLElement) {
  const hit = selBid ? B.findBlock(model, selBid) : null; const b: any = hit?.block;
  if (!b || b.type !== "image") { p.append(h("p", "muted", "Click a picture on the page to see its settings and alt text here.")); return; }
  const ro = readOnly();
  const prev = h("img", "iprev") as HTMLImageElement; prev.src = imgSrc(b); prev.alt = b.alt ?? "";
  p.append(prev, h("p", "muted ifile", imageFile(b).split("/").pop()!));
  const altL = h("label", "ilabel", "Alt text *"); altL.setAttribute("for", "img-alt");
  const alt = h("textarea") as HTMLTextAreaElement; alt.id = "img-alt"; alt.rows = 4; alt.value = b.alt ?? ""; alt.disabled = ro || !!openSug(`${b.id}:alt`);
  alt.placeholder = "Say what the picture shows, in one or two sentences.";
  const cnt = h("span", "icount"); const count = () => { const n = alt.value.trim().length; cnt.textContent = `${n} character${n === 1 ? "" : "s"}`; cnt.classList.toggle("bad", n === 0); };
  alt.addEventListener("input", count); count();
  alt.addEventListener("change", () => commit(`${b.id}:alt`, alt.value.replace(/\s+/g, " ").trim()));
  const capL = h("label", "ilabel", "Caption"); capL.setAttribute("for", "img-cap");
  const cap = h("input") as HTMLInputElement; cap.id = "img-cap"; cap.type = "text"; cap.value = b.caption ?? ""; cap.disabled = ro || !!openSug(`${b.id}:caption`);
  cap.addEventListener("change", () => commit(`${b.id}:caption`, cap.value.replace(/\s+/g, " ").trim()));
  const size = h("div", "isize");
  (["large", "small"] as const).forEach((v) => {
    const l = h("label"); const r = h("input") as HTMLInputElement; r.type = "radio"; r.name = "img-size"; r.id = `img-size-${v}`; r.checked = b.variant === v; r.disabled = ro;
    r.addEventListener("change", () => { structChange(`made an image ${v === "large" ? "wide" : "small"}`, secName(model.sections[hit!.si]), `${b.id}:block`, () => { b.variant = v; }); });
    l.append(r, document.createTextNode(v === "large" ? " Wide" : " Small")); size.append(l);
  });
  const acts = h("div", "iacts");
  const rep = h("button", "small") as HTMLButtonElement; rep.type = "button"; rep.innerHTML = `${svg("replace", 16)}<span>Replace image</span>`; rep.disabled = ro;
  rep.addEventListener("click", () => { if (!guard()) return; pickFor = b.id; $<HTMLInputElement>("#file").click(); });
  const open = h("a", "iopen") as HTMLAnchorElement; open.href = imgSrc(b); open.target = "_blank"; open.rel = "noopener"; open.innerHTML = `<span>Open in Tab</span>${svg("external", 14)}`;
  acts.append(rep, open);
  if (!alt.value.trim()) p.append(h("p", "ialert", "This picture has no alt text yet. Write it in the box below."));
  // All pictures of this guideline and version, in their folder on GitHub.
  const folder = h("a", "ifolder") as HTMLAnchorElement; folder.href = `https://github.com/${gh.REPO}/tree/${encodeURI(branch)}/content/${slug}/images`; folder.target = "_blank"; folder.rel = "noopener";
  folder.innerHTML = `<span>Image asset</span>${svg("external", 14)}`; folder.title = `content/${slug}/images on ${branch}`;
  const where = h("p", "iwhere"); where.append(folder, h("span", "muted", ` · ${branch === gh.MAIN ? "published" : toDisplayVersion(version)} · content/${slug}/images`));
  p.append(altL, alt, cnt, capL, cap, acts, where); void size; // no size choice: the picture keeps the template's size
}
// One name per role. The box shows the name of the role you are in.
const DEFAULT_NAMES: Record<string, string> = { designer: "Veni", writer: "Alex", editor: "Krisi" };
const namesByRole = (): Record<string, string> => { try { return { ...DEFAULT_NAMES, ...JSON.parse(store.get("names") || "{}") }; } catch { return { ...DEFAULT_NAMES }; } };
const shownName = (role: string) => namesByRole()[role] ?? "";
$("#name").addEventListener("change", () => { const r = $<HTMLSelectElement>("#role").value; const all = namesByRole(); all[r] = $<HTMLInputElement>("#name").value.trim(); store.set("names", JSON.stringify(all)); });
$("#role").addEventListener("change", () => { const r = $<HTMLSelectElement>("#role").value; store.set("role", r); $<HTMLInputElement>("#name").value = shownName(r); $<HTMLInputElement>("#suggest").checked = r === "writer";
  // v3: the start screen is different for each role. Draw it again.
  if (onLanding) { showLanding(); return; }
  if (!model) return; renderPage(); renderBar(); renderSide(); });
$("#suggest").addEventListener("change", () => { if (isWriter()) $<HTMLInputElement>("#suggest").checked = true; renderSide(); });
// Role chip: a badge that opens a small menu. It drives the hidden role list, so the rest of the editor stays the same.
const ROLE_NAMES: Record<string, string> = { designer: "Designer", writer: "UX writer", editor: "Editor" };
function syncRoleChip() {
  const r = $<HTMLSelectElement>("#role").value;
  const chip = $<HTMLButtonElement>("#rolechip");
  const mine = myRoles();
  chip.textContent = viewAs ? `View as ${ROLE_NAMES[r]} ▾` : !mine.length ? "Read only" : mine.length > 1 ? `${ROLE_NAMES[r] ?? r} ▾` : ROLE_NAMES[r] ?? r;
  chip.disabled = !viewAs && mine.length < 2;
  document.querySelectorAll<HTMLButtonElement>("#rolemenu [data-role]").forEach((b) => (b.hidden = !viewAs && !mine.includes(b.dataset.role as Role))); chip.className = `rolechip ${r}`;
  for (const x of ["designer", "writer", "editor"]) document.body.classList.toggle(`role-${x}`, x === r);
  document.querySelectorAll<HTMLButtonElement>("#rolemenu [data-role]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.role === r)));
}
function closeRoleMenu() { $("#rolemenu").hidden = true; $("#rolechip").setAttribute("aria-expanded", "false"); }
$("#rolechip").addEventListener("click", (e) => { e.stopPropagation(); const m = $("#rolemenu"); m.hidden = !m.hidden; $("#rolechip").setAttribute("aria-expanded", String(!m.hidden)); });
$("#rolemenu").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-role]"); if (!b) return;
  // v3: a role picked by hand wins over the role from content/team.json.
  store.set("v4role", b.dataset.role!); if (viewAs) viewAs = b.dataset.role as Role;
  const sel = $<HTMLSelectElement>("#role"); if (sel.value !== b.dataset.role) { sel.value = b.dataset.role!; sel.dispatchEvent(new Event("change")); }
  syncRoleChip(); closeRoleMenu();
});
document.addEventListener("click", () => closeRoleMenu());
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeRoleMenu(); });
$("#role").addEventListener("change", syncRoleChip);

// ---------- version chip ----------
// The chip in the bar and the version button in the header open the same menu: the published version,
// every version on GitHub, "New version…" and the start screen. Choosing one opens it.
function syncVerChip() {
  const chip = $<HTMLButtonElement>("#verchip"); if (!chip) return;
  if (onLanding || !model) { chip.hidden = true; return; }
  chip.hidden = false;
  const v = shownVersion();
  chip.innerHTML = `<span class="vt">${esc(title())}</span><span class="vv">${esc(v || "—")}</span>${version ? "" : "<span class=\"vs\">Published</span>"}${svg("chevron", 14)}`;
  chip.className = `verchip ${version ? "upd" : "pub"}`;
  chip.title = version ? `Update ${v} on branch ${gh.branchName(version, slug)}. Click to switch version.` : `Published version ${v || "—"} (main). Click to switch version or start a new one.`;
}
function closeVersionMenu() { const m = $("#vermenu"); if (m) m.hidden = true; }
async function openVersionMenu(anchor: HTMLElement, dir: "up" | "down") {
  const m = $("#vermenu"); m.classList.remove("gmenu");
  if (!m.hidden) { closeVersionMenu(); return; }
  closeRoleMenu();
  const r = anchor.getBoundingClientRect();
  m.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 260))}px`;
  m.style.top = dir === "down" ? `${r.bottom + 6}px` : "auto";
  m.style.bottom = dir === "up" ? `${window.innerHeight - r.top + 6}px` : "auto";
  m.replaceChildren(h("div", "mhead muted", "Loading versions…")); m.hidden = false;
  const [pub, list] = await Promise.all([publishedOf(slug), versionsOf(slug)]);
  const item = (text: string, hash: string, on: boolean) => { const b = h("button", "", text) as HTMLButtonElement; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(on)); b.addEventListener("click", () => { closeVersionMenu(); location.hash = hash; }); return b; };
  m.replaceChildren();
  // Every version, the highest number first. The highest one is marked "latest".
  const rows: { v: string; label: string; hash: string; on: boolean }[] = [];
  if (pub) rows.push({ v: toBranchVersion(pub), label: "published", hash: `#/${slug}`, on: !version });
  for (const v of list) rows.push({ v, label: "update", hash: `#/${v}/${slug}`, on: v === version });
  if (version && !list.includes(version)) rows.push({ v: version, label: "not saved yet", hash: `#/${version}/${slug}`, on: true });
  rows.sort((x, y) => newestFirst(x.v, y.v));
  rows.forEach((row, i) => m.append(item(`${toDisplayVersion(row.v)} · ${row.label}${i === 0 ? " · latest" : ""}`, row.hash, row.on)));
}
$("#verchip").addEventListener("click", (e) => { e.stopPropagation(); openVersionMenu($("#verchip"), "up"); });
$("#vermenu").addEventListener("click", (e) => e.stopPropagation());
$("#runcheck").innerHTML = `${svg("sparkles", 18)}<span>Run check</span>`;
$("#homebtn").innerHTML = svg("home", 20); $("#homebtn").setAttribute("aria-label", "Start screen");
$("#homebtn").addEventListener("click", () => { location.hash = "#/"; });

document.addEventListener("click", () => closeVersionMenu());
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeVersionMenu(); });
window.addEventListener("resize", () => closeVersionMenu());
$("#guideline").addEventListener("change", () => { location.hash = `#/${$<HTMLSelectElement>("#guideline").value}`; });
window.addEventListener("hashchange", route);
$("#version").addEventListener("change", () => {
  const v = $<HTMLInputElement>("#version").value.trim().toLowerCase();
  if (!v) { version = ""; return; }
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(v)) { toast("Use a version like v1-158", "err"); return; }
  location.hash = `#/${v}/${slug}`;
});

// The address decides what is shown: #/<version>/<component> or #/<component> (latest published).
// Example: #/v1-158/expandable-text. The Jira key never goes into the address.
const slugOf = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
function route() {
  const parts = decodeURIComponent(location.hash.replace(/^#\/?/, "")).split("/").filter(Boolean);
  // Accepts the AEM style: v1-157/Expandable text (or v1-157/ui-elements/Expandable text). The name becomes expandable-text.
  let s = slugOf(parts[parts.length - 1] ?? ""); const v = parts.length > 1 ? parts[0].toLowerCase() : "";
  if (!s) { showLanding(); return; }
  if (!v && s === "admin") { showAdmin(); return; }
  // A link that was cut at a space ("…/Expandable") still finds "expandable-text" when only one guideline starts that way.
  // v3: a new guideline that is only in this browser (not saved to GitHub yet) opens from its copy here.
  if (v && !guidelines.some((g) => g.slug === s) && store.get(draftKey(s, v))) guidelines.push({ slug: s, title: prettyName(s), draft: true });
  if (guidelines.length && !guidelines.some((g) => g.slug === s)) {
    const near = guidelines.filter((g) => g.slug.startsWith(s) || slugOf(g.title).startsWith(s));
    if (near.length !== 1) { showUnknown(s, v); return; }
    s = near[0].slug;
  }
  const canon = `#/${v ? `${v}/` : ""}${s}`;
  if (location.hash !== canon) history.replaceState(null, "", canon); // the clean address, without spaces. No reload.
  load(s, v).catch((e) => toast(`Could not open ${s}: ${(e as Error).message}`, "err"));
}
// V4: the super admin page (people, invitations, backup).
function showAdmin() {
  noArticle(); onLanding = false; plainHeader("Studio Admin", [{ text: "Home", href: "#/" }, { text: "Studio Admin" }]); $("#saved").textContent = "";
  { const info = h("p", "hero-info"), help = h("a", "", "Help and manual") as HTMLAnchorElement; help.href = "./help.html#admin"; help.target = "_blank"; help.rel = "noopener"; help.insertAdjacentHTML("beforeend", svg("arrowUpRight", 14));
    info.append(document.createTextNode("Manage people, roles and tasks. Back up and restore the work. Only the super admin sees this page."), h("br"), help); $("#hero").append(info); }
  const box = $("#content"); box.replaceChildren();
  if (!amAdmin() || viewAs) { box.append(h("p", "", "Only the super admin can open this page. Connect GitHub with the admin account.")); return; }
  void renderAdmin(box, { owner: owner(), me: ghLogin, team: () => team, setTeam: (t) => { team = t; applyRole(); }, toast, confirm: confirmBox, guidelines: () => guidelines.filter((g) => !g.draft),
    viewAs: (role) => { viewAs = role; applyRole(); location.hash = "#/"; toast(role ? `You now see Studio as ${ROLE_NAMES[role]}. Nothing can be changed.` : "Back to your own view.", "ok"); } });
}
// All guidelines: the published ones (content/index.json) and new ones that exist only on a version branch (draft).
let guidelines: { slug: string; title: string; draft?: boolean }[] = [];
const prettyName = (s: string) => s.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
// Adds the guidelines that exist only on a version branch (new, not merged yet).
async function addBranchGuidelines() {
  const names = await gh.listBranches().catch(() => [] as string[]);
  for (const n of names) { const s = n.match(/^v\d[\w.-]*\/([a-z0-9-]+)$/)?.[1]; if (s && !guidelines.some((g) => g.slug === s)) guidelines.push({ slug: s, title: prettyName(s), draft: true }); }
}

// ---------- your history (per GitHub user, kept in this browser) ----------
// The history belongs to the GitHub user of the saved token. Without a token it is kept as "guest".
interface Act { slug: string; title: string; version: string; action: string; role: string; time: string }
let ghLogin = store.get("ghlogin");
const histKey = () => "hist:" + (ghLogin || "guest");
const readHist = (): Act[] => { try { return JSON.parse(store.get(histKey()) || "[]"); } catch { return []; } };
const ACT_LABEL: Record<string, string> = { sent: "sent to UX writer", "to-writer": "sent to UX writer", "to-editor": "sent to editor", returned: "returned to designer", back: "sent back to designer", approved: "approved", uploaded: "marked uploaded to AEM" };
function logAct(action: string) {
  if (!slug || !model) return;
  const list = readHist(), role = $<HTMLSelectElement>("#role").value;
  const a: Act = { slug, title: title(), version, action, role, time: now() };
  const last = list[0];
  // The same action on the same file within 5 minutes is one entry, so opening it again does not fill the list.
  if (last && last.slug === a.slug && last.version === a.version && last.action === a.action && Date.parse(a.time) - Date.parse(last.time) < 300000) list[0] = a; else list.unshift(a);
  store.set(histKey(), JSON.stringify(list.slice(0, 60)));
}
// v3: work that is only in this browser (not on GitHub yet), and how far it is.
interface LocalDraft { slug: string; version: string; title: string; done: number; time: string }
function localDrafts(): LocalDraft[] {
  const out: LocalDraft[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? ""; const m = k.match(/^draft:([^:]+):([^:]+)$/); if (!m || m[2] === "main") continue;
      const raw = localStorage.getItem(k); if (!raw) continue;
      try { const d = JSON.parse(raw); if (!d?.model?.sections) continue; out.push({ slug: m[1], version: m[2], title: d.model.pageTitle ?? prettyName(m[1]), done: FL.doneCount(d.model, d.review?.state?.skipped ?? []), time: localStorage.getItem(`${k}:t`) ?? "" }); } catch { /* bad draft */ }
    }
  } catch { /* storage blocked */ }
  return out.sort((a, b) => b.time.localeCompare(a.time));
}
/** Guidelines that exist only in this browser are in the list, so the start screen finds them after a restart. */
function addLocalDrafts() { for (const d of localDrafts()) if (!guidelines.some((g) => g.slug === d.slug)) guidelines.push({ slug: d.slug, title: d.title, draft: true }); }
/** "5 of 12 steps · changes kept in this browser (not on GitHub yet)" or "... · saved on GitHub". */
async function progressLine(slugX: string, v: string): Promise<string> {
  const d = localDrafts().find((x) => x.slug === slugX && x.version === v);
  if (d) return `${d.done} of ${TOTAL} steps · changes kept in this browser, not on GitHub yet${d.time ? ` (${ago(d.time)})` : ""}`;
  if (!v) return "";
  try {
    const r = await fetch(`${gh.rawBase(gh.branchName(v, slugX))}/content/${slugX}/guideline.json`); if (!r.ok) return "";
    const doc = await r.json(); const st = await stateOf(slugX, v);
    return `${FL.doneCount(doc.model, st.skipped ?? [])} of ${TOTAL} steps · saved on GitHub`;
  } catch { return ""; }
}
const actHref = (a: Act) => (a.version ? "#/" + a.version + "/" + a.slug : "#/" + a.slug);
const actName = (a: Act) => a.title + " · " + (a.version ? toDisplayVersion(a.version) + " update" : "published");
function ago(t: string): string {
  const m = Math.round((Date.now() - Date.parse(t)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + " min ago";
  const hr = Math.round(m / 60); if (hr < 24) return hr + " h ago";
  const d = Math.round(hr / 24); return d < 8 ? d + " day" + (d === 1 ? "" : "s") + " ago" : when(t);
}
// The menu behind "Components" in the breadcrumb: every guideline, one click to open it.
function openGuidelinesMenu(anchor: HTMLElement) {
  const m = $("#vermenu");
  if (!m.hidden) { closeVersionMenu(); return; }
  closeRoleMenu();
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 260)) + "px"; m.style.top = r.bottom + 6 + "px"; m.style.bottom = "auto";
  m.replaceChildren(); m.classList.add("gmenu");
  for (const g of [...guidelines].sort((x, y) => x.title.localeCompare(y.title))) {
    const b = h("button", "", g.title + (g.draft ? " (new)" : "")) as HTMLButtonElement;
    b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(!onLanding && g.slug === slug));
    b.addEventListener("click", () => { closeVersionMenu(); location.hash = "#/" + g.slug; }); m.append(b);
  }
  m.append(h("hr"));
  const home = h("button", "homeitem") as HTMLButtonElement; home.innerHTML = `${svg("home", 18)}<span>Home</span>`; home.title = "Start screen"; home.addEventListener("click", () => { closeVersionMenu(); location.hash = "#/"; }); m.append(home);
  m.hidden = false;
}
// ---------- start screen ----------
// Three ways to start (update, new, import) and one list of every guideline with its versions and who has it.
const labelled = (text: string, control: HTMLElement): HTMLElement => { const l = h("label"); l.append(h("span", "", text), control); return l; };
function selectOf(opts: { value: string; text: string }[], id: string): HTMLSelectElement {
  const s = h("select") as HTMLSelectElement; s.id = id; opts.forEach((o) => s.add(new Option(o.text, o.value))); return s;
}
const guidelineOptions = () => guidelines.map((g) => ({ value: g.slug, text: g.draft ? `${g.title} (new, not published)` : g.title }));
// Fills a version list: the published version (main) first, then every version on GitHub.
async function fillVersions(sel: HTMLSelectElement, s: string) {
  sel.replaceChildren(new Option("Loading…", "")); sel.disabled = true;
  const [pub, list] = await Promise.all([publishedOf(s), versionsOf(s)]);
  sel.replaceChildren();
  if (!guidelines.find((g) => g.slug === s)?.draft) sel.add(new Option(`Published ${pub || "—"}`, ""));
  for (const v of list) sel.add(new Option(`${toDisplayVersion(v)} · update`, v));
  sel.disabled = false;
}
// The version to offer for a new update: the newest release other guidelines already use, else the published version + 0.1.
async function suggestVersion(s: string): Promise<string> {
  const [pub, mine, all] = await Promise.all([s ? publishedOf(s) : Promise.resolve(""), s ? versionsOf(s) : Promise.resolve([] as string[]), allVersions()]);
  const pb = pub ? toBranchVersion(pub) : "";
  const ok = (v: string) => !mine.includes(v) && v !== pb && (!pb || newestFirst(v, pb) < 0);
  const hit = all.find(ok); if (hit) return toDisplayVersion(hit);
  if (pub && isVersion(pub)) { const [a, b] = vParts(toBranchVersion(pub)); return `${a}.${b + 1}`; }
  return all[0] ? toDisplayVersion(all[0]) : "";
}
// The team of a version: set once at the start, saved in the version's review state.
type Team = { designer: string; writer: string; editor: string };
const readTeam = (): Team => { try { return { designer: "", writer: "", editor: "", ...JSON.parse(store.get("team") || "{}") }; } catch { return { designer: "", writer: "", editor: "" }; } };
// After a version is opened: write the team, and create the branch on GitHub at once (when a token is saved).
async function startVersion(team: Team, text: string) {
  store.set("team", JSON.stringify(team));
  review.state.team = team; review.state.status ??= "draft";
  const nm = $<HTMLInputElement>("#name"); if (!nm.value.trim() && team.designer) { nm.value = team.designer; store.set("name", team.designer); }
  if (!gh.getToken()) { save(); toast(`${text} is ready in this browser. Paste your GitHub token (bottom right) and click Save to create it on GitHub.`, "ok"); renderBar(); return; }
  try { await commitVersion(`${title()}: ${text} by ${me()}`); } catch (e) { saveFailed(e); }
}
// The stage of a version, read from review/state.json on its branch (once per version).
const stateCache = new Map<string, Promise<State>>();
function stateOf(s: string, bv: string): Promise<State> {
  const k = s + "|" + bv; let p = stateCache.get(k);
  if (!p) { p = fetch(`${gh.rawBase(gh.branchName(bv, s))}/content/${s}/review/state.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})); stateCache.set(k, p); }
  return p;
}
const stageOf = (st: State): Stage => { const raw = (st.status ?? "draft") as string; return (LEGACY[raw] ?? raw) as Stage; };
const STEPS = ["Design", "Writer", "Editor", "AEM"];
const stepAt = (st: Stage) => ({ draft: 0, designer: 0, writer: 1, editor: 2, approved: 3, uploaded: 4 } as Record<string, number>)[st] ?? 0;
const roleOfStage = (st: Stage) => (st === "writer" ? "writer" : st === "editor" || st === "approved" ? "editor" : st === "uploaded" ? "" : "designer");
const nameOfRole = (st: State, role: string) => (st.team as any)?.[role] || "";
function tracker(st: Stage | "published"): HTMLElement {
  const t = h("span", "ws-track"), at = st === "published" ? 5 : stepAt(st);
  STEPS.forEach((n, i) => t.append(h("span", "ws-step " + (i < at ? "done" : i === at ? "now" : "todo"), n)));
  t.title = st === "published" ? "Published on the portal" : `Now: ${STATUS[st] ?? st}`; return t;
}
// Runs async jobs a few at a time, so the list does not open 40 connections at once.
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) { const q = [...items]; await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()!).catch(() => undefined); })); }
// What a Figma export holds, before anything is opened: sections, pictures found, captions missing.
async function peekImport(files: File[]): Promise<{ name: string; version: string; lines: { ok: boolean; text: string }[] } | null> {
  const json = files.find((f) => /\.json$/i.test(f.name)), md = files.find((f) => /\.md$/i.test(f.name));
  if (!json && !md) return null;
  let m: any, meta: any = {};
  try {
    if (json) { const o = JSON.parse(await json.text()); m = o?.model ?? o; meta = o?.model ? o.meta ?? {} : {}; }
    else { const p = parseGuidelineMd(await md!.text()); m = p.model; meta = p.meta; }
  } catch (e) { return { name: "", version: "", lines: [{ ok: false, text: `${(json ?? md)!.name} cannot be read: ${(e as Error).message}` }] }; }
  if (!Array.isArray(m?.sections)) return { name: "", version: "", lines: [{ ok: false, text: `${(json ?? md)!.name} has no sections. Use the guideline.json or guideline.md from the Figma export.` }] };
  const imgs = imagesOf(m) as any[], keys = new Set(imgs.map((b) => imageFile(b).slice("images/".length, -4)));
  const pngs = files.filter((f) => /\.png$/i.test(f.name)), matched = new Set(pngs.map((f) => slugOf(f.name.replace(/\.png$/i, ""))).filter((k) => keys.has(k))).size;
  const noCap = imgs.filter((b) => !(b.caption ?? "").trim()).length;
  const lines = [{ ok: true, text: `${m.sections.length} section${m.sections.length === 1 ? "" : "s"} found` }];
  if (imgs.length) lines.push({ ok: matched === imgs.length, text: `${matched} of ${imgs.length} images matched${pngs.length ? "" : " (add the PNG files too, or add the pictures in the page)"}` });
  if (noCap) lines.push({ ok: false, text: `${noCap} caption${noCap === 1 ? "" : "s"} missing` });
  return { name: m.pageTitle ?? "", version: meta.version ?? "", lines };
}
const tile = (id: string, ico: string, head: string, text: string) => {
  const b = h("button", "ws-tile") as HTMLButtonElement; b.type = "button"; b.dataset.panel = id; b.setAttribute("aria-expanded", "false");
  b.innerHTML = `<span class="ws-ico">${svg(ico, 26)}</span><span class="ws-t"><b>${head}</b><span>${text}</span></span>`; return b;
};
function showLanding() {
  onLanding = true; document.body.classList.add("landing"); document.body.classList.remove("drawer-open"); selBid = selSid = ""; chip.hidden = bar.hidden = bmenu.hidden = true; selFrame.hidden = true; document.body.classList.remove("editing");
  closeVersionMenu(); syncVerChip(); $("#saved").textContent = "";
  const hero = $("#hero"); hero.replaceChildren();
  hero.append(icon("anvil-grid", 555, 172, "anvil"), crumbs([{ text: "Home" }]), h("h1", "", "Guideline Studio"));
  const info = h("p", "hero-info"); const hl = h("a") as HTMLAnchorElement; hl.href = "./help.html"; hl.target = "_blank"; hl.rel = "noopener"; hl.title = "Roles, token, work flow, statuses, questions and answers (opens in a new tab)"; hl.append(document.createTextNode("Help and manual")); hl.insertAdjacentHTML("beforeend", svg("arrowUpRight", 14)); info.append(hl); if (amAdmin() && !viewAs) { const ad = h("a", "", "Admin: people and backup") as HTMLAnchorElement; ad.href = "#/admin"; info.append(ad); }
  if (viewAs) { info.append(btn(`Stop viewing as ${ROLE_NAMES[viewAs]}`, () => { viewAs = ""; applyRole(); showLanding(); }, "small")); }
  else if (!myRoles().length) info.append(h("span", "", ghLogin ? "You have no role yet. Ask the admin." : "Read only. Connect GitHub at the top right."));
  hero.append(info);
  $("#onpage-list").replaceChildren();
  const box = $("#content"); box.replaceChildren();
  const ws = h("div", "ws"); box.append(ws);
  const first = guidelines.find((g) => g.slug === store.get("slug"))?.slug ?? guidelines[0]?.slug ?? "";

  // The one item that waits for you.
  const cont = h("section", "ws-cont"); cont.hidden = true; ws.append(cont);
  const showCont = (a: { title: string; line: string; href: string }) => {
    cont.replaceChildren(); const t = h("div", "ws-cont-t"); t.append(h("span", "ws-kicker", "Continue where you stopped"), h("b", "", a.title), h("span", "muted", a.line));
    const go = h("a", "ws-go", "Continue") as HTMLAnchorElement; go.href = a.href; cont.append(t, go); cont.hidden = false;
  };
  // The last thing you opened, if it still exists (a deleted version is dropped from the history).
  void (async () => {
    await gh.listBranches().catch(() => [] as string[]);
    const list = readHist(); let keep = list.slice();
    for (const a of myRoles().length ? list : []) {
      if (a.version) { const st = stageOf(await stateOf(a.slug, a.version).catch(() => ({} as State))); if (st === "approved" || st === "uploaded" || !myRoles().includes(stageRole(st))) continue; }
      const exists = !guidelines.some((g) => g.slug === a.slug) ? false : a.version ? ((await versionsOf(a.slug)).includes(a.version) || !!store.get(draftKey(a.slug, a.version))) : true;
      if (!exists) { keep = keep.filter((x) => x !== a); continue; }
      if (cont.dataset.mine !== "1") {
        showCont({ title: actName(a), line: `${a.action} · ${ago(a.time)}`, href: actHref(a) });
        // v3: how far it is, and where the latest work is (GitHub or only this browser).
        void progressLine(a.slug, a.version).then((txt) => { const m = cont.querySelector<HTMLElement>(".ws-cont-t .muted"); if (m && txt) m.textContent = `${txt} · ${a.action} ${ago(a.time)}`; });
      }
      break;
    }
    if (keep.length !== list.length) store.set(histKey(), JSON.stringify(keep));
  })();

  // v3: "Unfinished work" and "Since your last visit" (or "Your tasks") sit side by side on one row, for every role.
  // The editor's "What do you want to do?" comes after this row.
  const feed = h("div", "v3-feed"); ws.append(feed);
  // v3: work that is only in this browser. Open it and continue; Save puts it on GitHub.
  { const ds = localDrafts();
    if (ds.length) {
      const box = h("section", "v3-box v3-unf"); box.append(h("h2", "ws-h", "Unfinished work"));
      const ul = h("ul", "v3-tlist");
      for (const d of ds.slice(0, 6)) {
        const li = h("li", "v3-ti"); const a = h("a", "") as HTMLAnchorElement; a.href = `#/${d.version}/${d.slug}`;
        const main = h("span", "v3-tmain"); main.append(h("span", "v3-tname", `${d.title} ${toDisplayVersion(d.version)}`), (() => { const c = h("span", "v3-tc"); c.append(h("span", "v3-tg", `${d.done} of ${TOTAL} steps`)); if (d.time) c.append(h("span", "v3-tg", ago(d.time))); return c; })());
        a.append(main, h("span", "v3-topen", "Continue"));
        li.append(a); ul.append(li);
      }
      box.append(ul); feed.append(box);
    } }
  // v3: what changed since your last visit, and the latest suggestions and edits. Filled while the versions are read.
  const role0 = roleNow(), isEd = role0 === "editor";
  // "Suggestions and edits" is the quick overview for the designer and the UX writer. The editor does not get it.
  // Editor: "Since your last visit". Designer and UX writer: one short line per task (the full list is in the task, Suggestions tab).
  const sinceBox = h("section", "v3-box"), editsBox = h("section", "v3-box"); feed.append(sinceBox);
  sinceBox.append(h("h2", "ws-h", isEd ? "Since your last visit" : "Your tasks"), h("p", "muted", "Reading the versions…"));
  // Editor: the box shows only when there is something new. It stays hidden while the versions are read.
  sinceBox.hidden = isEd;
  editsBox.append(h("h2", "ws-h", "Suggestions and edits"), h("p", "muted", "Reading the versions…"));
  feedItems = []; homeVersions = []; homeTasks = [];
  // The editor starts the work: a new version of a guideline, or a new guideline. Each is a short wizard.
  if (isEd && may("approve")) {
    ws.append(h("h2", "ws-h", "What do you want to do?"));
    const tiles = h("div", "ws-tiles v3-two"), panels = h("div", "ws-panels");
    const tV = tile("version", "edit", "New version of a guideline", "The guideline exists. Start its next version and pick the designer.");
    const tN = tile("new", "newfile", "New guideline", "The guideline does not exist yet. It starts empty, with a guide.");
    tiles.append(tV, tN); ws.append(tiles, panels);
    const pv = h("section", "ws-panel"); pv.dataset.panel = "version"; pv.hidden = true;
    const pn = h("section", "ws-panel"); pn.dataset.panel = "new"; pn.hidden = true; panels.append(pv, pn);
    const open = (id: string) => { tiles.querySelectorAll<HTMLElement>(".ws-tile").forEach((t) => { const on = t.dataset.panel === id; t.classList.toggle("on", on); t.setAttribute("aria-expanded", String(on)); }); panels.querySelectorAll<HTMLElement>(".ws-panel").forEach((p) => (p.hidden = p.dataset.panel !== id)); };
    tiles.addEventListener("click", (e) => { const t = (e.target as HTMLElement).closest<HTMLElement>(".ws-tile"); if (!t) return; const id = t.classList.contains("on") ? "" : t.dataset.panel!; open(id); if (id === "version") newVersionWizard(pv); if (id === "new") newGuidelineWizard(pn); });
  }

  // The list: every guideline with its versions, who has it, and where it is in the chain.
  // Designer and UX writer: the task lines on top are their list. The full Guidelines list is for the editor.
  if (isEd) ws.append(h("h2", "ws-h", "Guidelines"));
  const bar2 = h("div", "ws-filter"), fchips = h("div", "ws-chips");
  const FIL = [["mine", "My tasks"], ["wip", "In progress"], ["st:approved", "Approved"], ["st:uploaded", "In AEM"], ["pub", "Published"], ["all", "All"]] as const;
  const STAGES: [string, string][] = ROLES.map((r) => [r, ROLE_NAMES[r]]);
  const CHIPST: [string, string][] = [["approved", "Approved"], ["uploaded", "In AEM"]]; let filter: string = isEd ? "all" : "mine", touched = !isEd, q = "";
  const fb = new Map<string, HTMLButtonElement>();
  for (const [k, t] of FIL) { const c = h("button", "ws-chip", t) as HTMLButtonElement; c.type = "button"; c.addEventListener("click", () => { filter = filter === k && k !== "all" ? "all" : k; touched = true; apply(); }); fb.set(k, c); fchips.append(c); }
  const search = h("input") as HTMLInputElement; search.type = "search"; search.id = "l-search"; search.placeholder = "Search guidelines"; search.setAttribute("aria-label", "Search guidelines");
  search.addEventListener("input", () => { q = search.value.trim().toLowerCase(); apply(); });
  const sel = h("select", "ws-status") as HTMLSelectElement; sel.setAttribute("aria-label", "Filter by who has it"); sel.add(new Option("Assigned to", "all"));
  for (const [k, t] of STAGES) sel.add(new Option(t, "st:" + k));
  sel.addEventListener("change", () => { filter = sel.value; touched = true; apply(); });
  const left = h("div", "ws-fleft"); left.append(fchips, sel);
  bar2.append(left, search); if (isEd) ws.append(bar2);
  const ul = h("ul", "ws-list"); if (isEd) ws.append(ul);
  const role = () => $<HTMLSelectElement>("#role").value;
  const items = new Map<string, HTMLElement>();
  for (const g of [...guidelines].sort((x, y) => x.title.localeCompare(y.title))) {
    const li = h("li", "ws-g"); li.dataset.name = (g.title + " " + g.slug).toLowerCase(); li.dataset.loaded = "";
    const head = h("div", "ws-gh"), a = h("a", "name") as HTMLAnchorElement; a.href = "#/" + g.slug; a.innerHTML = `${esc(g.title)}${svg("arrowUpRight", 16)}`; a.title = "Open the published guideline"; head.append(a, h("span", "muted ws-slug", g.slug));
    const rows = h("ul", "ws-v"); rows.append(h("li", "ws-load muted", "Loading versions…")); li.append(head, rows); ul.append(li); items.set(g.slug, li);
  }
  const addRow = (li: HTMLElement, o: { kind: "pub" | "wip"; label: string; href: string; stage: Stage | "published"; who: string; mine: boolean }) => {
    const r = h("li", "ws-vrow"); r.dataset.kind = o.kind; r.dataset.mine = o.mine ? "1" : ""; r.dataset.stage = o.stage;
    const done = o.stage === "approved" || o.stage === "uploaded";
    const stat = h("span", "ws-stat " + (done ? "done" : o.stage === "published" ? "pub" : "now"), o.stage === "uploaded" ? "In AEM" : o.stage === "published" ? "On the portal" : STATUS[o.stage] ?? o.stage);
    const ver = h("a", "ws-ver", o.label) as HTMLAnchorElement; ver.href = o.href; ver.title = o.mine ? "Continue" : "Open";
    r.append(ver, stat, h("span", "ws-who muted", o.who)); li.querySelector(".ws-v")!.append(r);
  };
  const apply = () => {
    fb.forEach((c, k) => c.classList.toggle("on", k === filter));
    let n = { mine: 0, wip: 0, pub: 0 }; const sc: Record<string, number> = {};
    ul.querySelectorAll<HTMLElement>(":scope > li").forEach((li) => {
      const hit = !q || (li.dataset.name ?? "").includes(q); let shown = 0;
      li.querySelectorAll<HTMLElement>(".ws-vrow").forEach((r) => {
        const k0 = r.dataset.kind!, mine = !!r.dataset.mine; const finished = r.dataset.stage === "approved" || r.dataset.stage === "uploaded"; const k = k0 === "wip" && finished ? "done" : k0; /* In progress: work that is not approved yet */ if (hit) { const sg = r.dataset.stage === "draft" ? "designer" : r.dataset.stage!; sc[sg] = (sc[sg] ?? 0) + 1; if (mine) n.mine++; if (k === "wip") n.wip++; if (k === "pub") n.pub++; }
        const stg = r.dataset.stage === "draft" ? "designer" : r.dataset.stage; const on = filter === "all" || (filter === "mine" && mine) || (filter === "wip" && k === "wip") || (filter === "pub" && k === "pub") || (filter === "st:" + stg); r.hidden = !on; if (on) shown++;
      });
      const vis = [...li.querySelectorAll<HTMLElement>(".ws-vrow")].filter((r) => !r.hidden); li.querySelectorAll(".ws-vrow").forEach((r) => r.classList.remove("last")); vis[vis.length - 1]?.classList.add("last");
      li.hidden = !hit || (!!li.dataset.loaded && !shown);
      const load2 = li.querySelector<HTMLElement>(".ws-load"); if (load2) load2.hidden = filter !== "all" && !!li.dataset.loaded;
    });
    fb.get("mine")!.textContent = `My tasks · ${n.mine}`; fb.get("wip")!.textContent = `In progress · ${n.wip}`; fb.get("pub")!.textContent = `Published · ${n.pub}`; fb.get("all")!.textContent = "All"; for (const [k, t] of CHIPST) { const c = fb.get("st:" + k)!; c.textContent = `${t} · ${sc[k] ?? 0}`; c.classList.toggle("on", filter === "st:" + k); } STAGES.forEach(([k, t], i) => { sel.options[i + 1].text = `${t} · ${sc[k] ?? 0}`; }); const inSel = STAGES.some(([k]) => filter === "st:" + k); sel.value = inSel ? filter : "all"; sel.classList.toggle("on", inSel);
  };
  apply();
  void (async () => {
    await gh.listBranches().catch(() => [] as string[]);
    await pool(guidelines, 6, async (g) => {
      const li = items.get(g.slug)!; const [pub, vs] = await Promise.all([publishedOf(g.slug), versionsOf(g.slug)]);
      const sts = await Promise.all(vs.map((v) => stateOf(g.slug, v)));
      await feedCollect(g, vs, sts);
      li.querySelector(".ws-v")!.replaceChildren();
      vs.forEach((v, i) => {
        const st = stageOf(sts[i]), r = roleOfStage(st), mine = !!r && r === role() && myRoles().length > 0;
        addRow(li, { kind: "wip", label: `${toDisplayVersion(v)} update`, href: `#/${v}/${g.slug}`, stage: st, who: ((l) => (l ? `${st === "approved" || st === "uploaded" ? "by" : "sent by"} ${l.name}` : ""))((sts[i].signoffs ?? []).slice(-1)[0]), mine });
        if (mine && cont.dataset.mine !== "1") { cont.dataset.mine = "1"; showCont({ title: `${g.title} · ${toDisplayVersion(v)} update`, line: `Waits for you as ${ROLE_NAMES[role()] ?? role()} · ${STATUS[st] ?? st}`, href: `#/${v}/${g.slug}` }); }
      });
      if (!g.draft && pub) addRow(li, { kind: "pub", label: `Published ${pub}`, href: `#/${g.slug}`, stage: "published", who: "", mine: false });
      if (!li.querySelector(".ws-vrow")) li.querySelector(".ws-v")!.append(h("li", "ws-load muted", "No version yet"));
      li.dataset.loaded = "1"; apply();
    });
    if (!touched && fb.get("mine")!.textContent !== "My tasks · 0") filter = "mine"; apply();
    const offline = await gh.listBranches().then(() => false).catch(() => true);
    if (offline) sinceBox.hidden = false;
    if (offline) sinceBox.replaceChildren(h("h2", "ws-h", isEd ? "Since your last visit" : "Your tasks"), h("p", "muted", "GitHub did not answer (too many calls without a token). Paste your GitHub token at the bottom right, then open the start screen again."));
    else if (isEd) renderSinceTasks(sinceBox);
    else renderTaskPreview(sinceBox);
    if (!isEd && !ul.querySelector('.ws-vrow[data-mine="1"]')) { const e = h("li", "v3-empty"); e.append(h("strong", "", "No task for you now."), h("span", "muted", " The editor gives you the next task. You get an email when it comes.")); ul.append(e); }
  })();
}
// Builds a new guideline in this browser. The first Save creates its branch on GitHub.
async function createGuideline(o: { name: string; slug: string; version: string; mode: "blank" | "copy" | "import" | "guided"; copySlug: string; copyVersion: string; files: File[] }) {
  const d = o.version.replace(/^v/i, "");
  if (!isVersion(d)) throw new Error("Type the version as numbers with a dot, for example 1.158.");
  const images = new Map<string, ArrayBuffer>();
  let model: GuidelineModel; let meta: Record<string, unknown> = {};
  if (o.mode === "import") {
    const json = o.files.find((f) => /\.json$/i.test(f.name)), md = o.files.find((f) => /\.md$/i.test(f.name));
    if (!json && !md) throw new Error("Add a guideline.json or a guideline.md file to import.");
    if (json) {
      let obj: any; try { obj = JSON.parse(await json.text()); } catch { throw new Error(`${json.name} is not valid JSON.`); }
      const m = obj?.model ?? obj; if (!Array.isArray(m?.sections)) throw new Error(`${json.name} has no "sections" list. Use the guideline.json from the Figma export.`);
      model = m; meta = obj?.model ? { ...(obj.meta ?? {}) } : {};
    } else {
      try { const p = parseGuidelineMd(await md!.text()); model = p.model; meta = { ...p.meta }; }
      catch (e) { throw new Error(`${md!.name}: ${(e as Error).message}`); }
    }
    try { model = normalizeToReference(model); } catch { /* keep the imported layout */ }
  } else if (o.mode === "guided") {
    // v3: a new guideline starts empty. The guide adds the sections one after the other.
    model = { component: "", source: "figma", sections: [] }; meta = { guided: true };
  } else if (o.mode === "copy") {
    if (!o.copySlug) throw new Error("Pick the guideline to copy.");
    const ref = o.copyVersion ? gh.branchName(o.copyVersion, o.copySlug) : gh.MAIN;
    const src = await gh.readJson<any>(`content/${o.copySlug}/guideline.json`, ref, undefined as any);
    if (!src?.model) throw new Error(`Could not read the guideline to copy (${o.copySlug}).`);
    model = JSON.parse(JSON.stringify(src.model));
    toast("Copying the images…", "busy");
    for (const b of imagesOf(model)) { const buf = await gh.readBinary(`content/${o.copySlug}/${imageFile(b)}`, ref); if (buf) images.set(imageFile(b), buf); }
  } else {
    // The main guideline template: a copy of the AEM template page (docs/templates/guideline-template.json),
    // with placeholder pictures. The user replaces the text and the pictures.
    const tpl = await fetch(`../templates/guideline-template.json?v=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (tpl?.model?.sections) {
      model = JSON.parse(JSON.stringify(tpl.model));
      toast("Copying the template pictures…", "busy");
      const ph = new Map<string, ArrayBuffer | null>();
      for (const b of imagesOf(model) as any[]) {
        const key = b.placeholder as string | undefined; delete b.placeholder; if (!key) continue;
        if (!ph.has(key)) ph.set(key, await fetch(`../templates/images/${key}.png`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null));
        const buf = ph.get(key); if (buf) images.set(imageFile(b), buf);
      }
    } else {
      model = { component: "", source: "figma", sections: rules.requiredSections.map((t) => ({ title: t, titleLevel: "h2" as const, blocks: [{ type: "text" as const, html: "<p></p>" }] })) };
      try { model = normalizeToReference(model); } catch { /* blank stays plain */ }
    }
  }
  const name = o.name || model.pageTitle || "";
  if (!name) throw new Error("Type the name of the guideline.");
  const s = slugOf(o.slug || name);
  if (!s) throw new Error("Type a short name with letters or numbers.");
  if (guidelines.some((g) => g.slug === s)) throw new Error(`A guideline "${s}" exists already. To make the next version of it, use "Update a guideline". For a separate new guideline, type another name and address.`);
  model.component = s; model.pageTitle = name;
  // Imported pictures: matched to the images of the article by name (Figma layer name or file name).
  const notes: string[] = [];
  if (o.mode === "import") {
    const wanted = new Map(imagesOf(model).map((b) => [imageFile(b).slice("images/".length, -4), imageFile(b)]));
    for (const f of o.files.filter((x) => /\.png$/i.test(x.name))) {
      const key = slugOf(f.name.replace(/\.png$/i, "")), path = wanted.get(key);
      if (path) images.set(path, await f.arrayBuffer()); else notes.push(`${f.name} matches no image in the article`);
    }
    const missing = [...wanted.values()].filter((p) => !images.has(p)).length;
    if (missing) notes.push(`${missing} image${missing === 1 ? "" : "s"} still missing: add them in the page`);
  }
  const bv = toBranchVersion(d);
  newDraft = { slug: s, version: bv, doc: { meta: { ...meta, version: d }, model }, images };
  guidelines.push({ slug: s, title: name, draft: true });
  history.replaceState(null, "", `#/${bv}/${s}`);
  await load(s, bv, true);
  save(); // kept in this browser until Save version
  toast(`New guideline "${name}" ${d} is ready in this browser. Click Save to create it on GitHub.${notes.length ? ` ${notes.join(". ")}.` : ""}`, notes.length ? "err" : "ok");
}
// Shown when the address names no guideline. Lists the ones that exist.
// Breadcrumb: every part that has an address is a link (the start screen, or the guideline).
type Crumb = { text: string; href?: string; menu?: boolean };
function crumbs(parts: Crumb[]): HTMLElement {
  const bc = h("div", "breadcrumb");
  parts.forEach((p, i) => {
    if (i) bc.append(h("span", "", "/"));
    if (p.menu) {
      // "Components": a menu with every guideline.
      const b = h("button", "", p.text + " ▾") as HTMLButtonElement; b.type = "button"; b.title = "All guidelines: click one to open it";
      b.setAttribute("aria-haspopup", "true"); b.addEventListener("click", (e) => { e.stopPropagation(); openGuidelinesMenu(b); }); bc.append(b);
    } else if (p.href) { const a = h("a", "", p.text) as HTMLAnchorElement; a.href = p.href; bc.append(a); }
    else bc.append(h("span", "", p.text));
  });
  return bc;
}
// The header with the title and the pattern stays on every screen. Only the content below it changes.
function plainHeader(text = "Guideline Studio", parts: Crumb[] = [{ text: "Home", href: "#/" }, { text: "Components", menu: true }]) {
  const hero = $("#hero"); hero.replaceChildren();
  const bc = crumbs(parts);
  hero.append(icon("anvil-grid", 555, 172, "anvil"), bc, h("h1", "", text));
  $("#onpage-list").replaceChildren();
}
/** V4: a page without an article. The old article is let go, so nothing can be saved or assigned from here. */
function noArticle() {
  model = undefined as any; version = ""; slug = ""; dirty = false; document.body.classList.add("landing"); document.body.classList.remove("drawer-open", "editing");
  document.querySelector("#assignbtn")?.remove(); chip.hidden = bar.hidden = bmenu.hidden = true; selFrame.hidden = true;
}
function showUnknown(name: string, v: string) {
  noArticle(); plainHeader(); $("#saved").textContent = "";
  const box = $("#content"); box.replaceChildren(); const card = h("div", "missing");
  card.append(h("h2", "", `No guideline named "${name}"`), h("p", "", "Pick one of these:"));
  for (const g of guidelines) { const a = h("a", "", g.title) as HTMLAnchorElement; a.href = `#/${v ? `${v}/` : ""}${g.slug}`; card.append(a); }
  box.append(card);
}
// Shown instead of a 404 when a version is not started yet. Starting it copies the latest published version.
function showMissing(s: string, v: string, pub: string) {
  noArticle(); plainHeader("Guideline Studio", [{ text: "Home", href: "#/" }, { text: "Components", menu: true }, { text: guidelines.find((g) => g.slug === s)?.title ?? prettyName(s), href: "#/" + s }]); $("#saved").textContent = "";
  const box = $("#content"); box.replaceChildren();
  const card = h("div", "missing");
  const dv = toDisplayVersion(v), dp = toDisplayVersion(pub) || "—";
  card.append(h("h2", "", `Version ${dv} is not started yet`),
    h("p", "", `This guideline has no update for ${dv}. The published version is ${dp}. Starting ${dv} copies the published version. Nothing changes on GitHub until you click Save.`));
  const start = btn(`Start ${dv} from ${dp}`, () => { load(s, v, true).catch((e) => toast(`Could not start ${dv}: ${(e as Error).message}`, "err")); }, "primary");
  const latest = h("a", "", `Show the published version (${dp})`) as HTMLAnchorElement; latest.href = `#/${s}`;
  const home = h("a", "", "Go to the start screen") as HTMLAnchorElement; home.href = "#/";
  card.append(start, latest, home); box.append(card);
}
// How many one-click fixes were applied, and when the text last changed. Used by the check mark and the question before AEM.
const fixesMade = () => review.history.filter((x) => x.kind === "fix").length;
const lastEdit = () => review.history.reduce((m, x) => (x.time > m ? x.time : m), "");
const checkIsStale = () => !!review.state.lastCheck && lastEdit() > review.state.lastCheck.time;
// A person says: I checked this myself. The mark in the bar then shows who skipped the check, and when.
function skipCheck(reason = "") {
  review.state.dismissed = undefined;
  review.state.lastCheck = { by: me(), role: $<HTMLSelectElement>("#role").value, time: now(), errors: errors(), hints: findings.filter((f) => f.severity === "warning").length, fixes: fixesMade(), copilot: `skipped, checked by a person${reason ? `: ${reason}` : ""}`, skipped: true };
  renderBar(); renderSide(); save();
}
// Before the article is marked uploaded to AEM: if no check passed on this version, ask. The person decides: run it, or skip it.
function gateReason(): string {
  const lc = review.state.lastCheck, fc = finalCheck;
  if (fc?.state === "success" || (lc && !checkIsStale() && (lc.skipped || lcErr(lc) === 0))) return "";
  if (!lc && review.state.dismissed) return ""; // v3: the checks were ignored on purpose
  if (!lc && fc?.state === "failure") return `The automatic final check found errors: ${fc.description}`;
  if (!lc) return "Nobody has run the check on this version.";
  if (checkIsStale()) return `The text changed after the last check (${lc.by}, ${when(lc.time)}).`;
  return `The last check found ${lcErr(lc)} error${lcErr(lc) === 1 ? "" : "s"} (${lc.by}, ${when(lc.time)}).`;
}
function askCheck(reason: string): Promise<boolean> {
  return new Promise((resolve) => {
    const d = $<HTMLDialogElement>("#gate"); d.replaceChildren(); let done = false;
    const end = (ok: boolean) => { if (done) return; done = true; if (d.open) d.close(); resolve(ok); };
    d.onclose = () => end(false);
    d.append(h("h3", "", "Before this goes to AEM"), h("p", "", reason), h("p", "muted", "You decide: run the check now, or skip it if you checked the article yourself. Skipping is written in the record with your name."));
    const row = h("div", "row");
    row.append(btn("Run check now", () => { end(false); runCheck().catch((e) => toast(`Check failed: ${(e as Error).message}`, "err")); }, "small primary"),
      btn("Skip: I checked it myself", () => { end(false); void askText("Why is the check skipped?", "One short reason").then((why) => { if (why) { skipCheck(why); toast("Skipped. Click the button again to continue.", "ok"); } }); }, "small"), btn("Cancel", () => end(false), "small"));
    d.append(row); d.showModal();
  });
}
async function gateOk(): Promise<boolean> { const why = gateReason(); return why ? askCheck(why) : true; }
// Copilot chat (works with Copilot on your GitHub account): copies a ready prompt and opens Copilot.
async function askCopilotChat() {
  const ref = branch === gh.MAIN ? gh.MAIN : branch;
  const url = `https://raw.githubusercontent.com/${gh.REPO}/${ref}/content/${slug}/guideline.md`;
  const prompt = `Review the guideline article at ${url}. Use the rules in .github/copilot-instructions.md of the repository ${gh.REPO}. List each problem with: where it is, what is wrong, and the corrected text. Check wording, full stops, commas, terms, and alt text.`;
  try { await navigator.clipboard.writeText(prompt); toast("Prompt copied. Paste it in Copilot (the new tab).", "ok"); }
  catch { toast(`Could not copy. Use this prompt in Copilot: ${prompt}`, "err"); }
  window.open("https://github.com/copilot", "_blank", "noopener");
}
// Run check: rules, wording, full stops, commas, alt text, links. Anyone can run it at any time. The report shows the fixes.
// Where Copilot review is available (company GitHub), the same click also asks Copilot to review the pull request.
// ----- AI check (Claude), in the background -----
function replaceOnce(v: string, kind: Kind, original: string, fix: string): string | null {
  if (kind === "plain") return v.includes(original) ? v.replace(original, fix) : null;
  const doc = new DOMParser().parseFromString(`<body>${v}</body>`, "text/html"); const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT); let n: Node | null;
  while ((n = w.nextNode())) { const s = n.nodeValue ?? ""; if (s.includes(original)) { n.nodeValue = s.replace(original, fix); return clean(doc.body.innerHTML, kind === "inline"); } }
  return null;
}
// The article field that holds the AI finding's text. Used to jump to it.
function aiKeyOf(f: AiFinding): string | undefined {
  const hits = [...F.values()].filter((fl) => toText(fl.get(), fl.kind).includes(f.original));
  const tail = f.where.split(">").pop()?.trim().toLowerCase() ?? "";
  return (hits.length === 1 ? hits[0] : hits.find((fl) => tail && fl.section.toLowerCase().includes(tail)) ?? hits[0])?.key;
}
function applyAiFix(f: AiFinding) {
  const hits = [...F.values()].filter((fl) => toText(fl.get(), fl.kind).includes(f.original));
  const tail = f.where.split(">").pop()?.trim().toLowerCase() ?? "";
  const pick = hits.length === 1 ? hits[0] : hits.find((fl) => tail && fl.section.toLowerCase().includes(tail)) ?? hits[0];
  const nv = pick ? replaceOnce(pick.get(), pick.kind, f.original, f.fix) : null;
  if (!pick || nv === null) { toast("This fix cannot be applied by itself (the text is split by bold or a link). Change it by hand.", "err"); return; }
  (review.state.aiDone ??= []).push(aiKey(f));
  commit(pick.key, nv, "fix"); jump(pick.key);
}
// Applies every open AI fix, one after another. Each one is re-read so the next one works on the current text.
function applyAllAi() {
  const done = new Set(review.state.aiDone ?? []);
  const todo = (aiReport?.findings ?? []).filter((f) => !done.has(aiKey(f)) && !aiWritable(f));
  let applied = 0, skipped = 0;
  for (const f of todo) {
    const before = review.state.aiDone?.length ?? 0;
    applyAiFix(f);
    if ((review.state.aiDone?.length ?? 0) > before) applied++; else skipped++;
  }
  toast(`Applied ${applied} fix${applied === 1 ? "" : "es"}${skipped ? `. ${skipped} could not be applied by itself: change those by hand.` : "."}`, skipped ? "err" : "ok");
  renderSide();
}
// Dismisses every open AI finding and resets the check, so the badge says "No check run yet".
function dismissAllAi() {
  recordNow(() => { if (aiReport) review.state.aiDone = aiReport.findings.map(aiKey); });
  review.state.lastCheck = undefined;
  review.state.dismissed = { by: me(), role: $<HTMLSelectElement>("#role").value, time: now() };
  renderBar(); renderSide(); save();
  toast(`Check dismissed by ${me()}.`, "ok");
}
// Hides the AI findings of this report (the rule check stays). Nothing in the article changes.
function dismissAiCheck() {
  if (!aiReport) return;
  recordNow(() => { review.state.aiDone = aiReport!.findings.map(aiKey); });
  save(); renderSide(); toast("AI check dismissed. The rule check is unchanged.", "ok");
}
function dismissAi(f: AiFinding) { recordNow(() => { (review.state.aiDone ??= []).push(aiKey(f)); }); save(); renderSide(); }
function renderAi(p: HTMLElement) {
  const box = h("div", "ai-box"); const done = new Set(review.state.aiDone ?? []);
  if (aiState.phase === "running") box.append(h("p", "", "⏳ AI check (Claude) is running. About a minute."));
  if (aiState.phase === "failed") { box.append(h("p", "", `⚠ AI check: ${aiState.msg}`)); if (aiState.url) { const a = h("a", "", "Open the job on GitHub ↗") as HTMLAnchorElement; a.href = aiState.url; a.target = "_blank"; a.rel = "noopener"; box.append(a); } }
  const open = aiReport ? aiReport.findings.filter((f) => !done.has(aiKey(f))) : [];
  if (aiReport) box.append(h("p", "ai-line", `AI check (${aiReport.model}) · ${when(aiReport.time)} · ${aiReport.errors} errors, ${aiReport.hints} hints · ${open.length} still open`));
  // v3: the AI check is optional. Nothing runs it for you: click the button when you want it.
  const running = aiState.phase === "running";
  const go = btn(aiReport ? "Run AI check again" : "Run AI check", () => { void startAiCheck(); }, aiReport ? "small" : "small primary") as HTMLButtonElement; go.id = "runai"; go.disabled = running; go.title = "Claude reads the saved version and suggests fixes. Optional. It takes about a minute.";
  if (!aiReport && aiState.phase === "none") box.append(h("p", "muted", "AI check (optional): not run. It starts only when you click the button."));
  // v3: one click ignores all checks (the rule check and the AI check). Run check starts them again.
  const off = review.state.dismissed && !review.state.lastCheck;
  const ign = btn(off ? "Checks are ignored" : "Ignore all checks", () => { void askText("Why are the checks ignored?", "One short reason").then((why) => { if (why) { review.history.push({ key: "", label: "Checks ignored", section: "", old: "", new: why, author: me(), time: now(), kind: "assign" }); dismissAllAi(); } }); }, "small") as HTMLButtonElement; ign.id = "ignoreall"; ign.disabled = !!off;
  ign.title = off ? "All checks are ignored. Click Run check in the bar to check again." : "Ignores every check and every finding, with one click. You can run the check again at any time.";
  const brow = h("div", "row"); brow.append(go, ign); box.append(brow);
  p.append(box);
  if (aiReport) {
    const all = h("div", "row ai-all"); all.append(
      btn(open.filter((f) => !aiWritable(f)).length ? `Apply ${open.filter((f) => !aiWritable(f)).length} exact fixes` : "No exact fixes", () => applyAllAi(), "small primary"),
      btn("Dismiss AI check", () => dismissAiCheck(), "small"));
    if (!open.some((f) => !aiWritable(f))) (all.firstChild as HTMLButtonElement).disabled = true;
    p.append(all);
  }
  for (const f of open) {
    const c = card([h("span", `sev ${f.severity === "error" ? "error" : "warning"}`, f.severity === "error" ? "AI error" : "AI hint"), f.where], document.createTextNode(`${f.problem}\nNow: ${f.original}\nFix: ${f.fix}`), aiKeyOf(f));
    const r = h("div", "row"); const key = aiKeyOf(f);
    if (aiWritable(f)) r.append(btn("Write it yourself", () => { if (key) jump(key); }, "small primary"));
    else r.append(btn("Apply fix", () => applyAiFix(f), "small primary"));
    r.append(btn("Dismiss", () => dismissAi(f), "small")); c.append(r); p.append(c);
  }
}
async function startAiCheck(): Promise<void> {
  if (!gh.getToken() || !version || branch === gh.MAIN) {
    aiState = { phase: "failed", msg: !gh.getToken() ? "Paste your GitHub token first." : "Save the version first. The AI reads the saved version on GitHub." }; renderSide(); toast(`The AI check did not start. ${aiState.msg}`, "err"); return;
  }
  try {
    if (dirty) await commitVersion(`${title()}: saved before the AI check by ${me()}`);
    const since = Date.now() - 60000;
    await gh.startAiCheck(slug, targetBranch());
    aiState = { phase: "running" }; renderSide(); toast("The AI check is running. The report arrives in about a minute.", "busy");
    pollAi(since);
  } catch (e) {
    const m = (e as Error).message, hint = /not accessible|forbidden|Not Found|403|404/i.test(m) ? " Add Actions: read and write to your GitHub token." : "";
    aiState = { phase: "failed", msg: m + hint }; renderSide(); toast(`The AI check did not start. ${m}${hint}`, "err");
  }
}
function pollAi(since: number, round = 0) {
  clearTimeout(aiTimer);
  aiTimer = window.setTimeout(async () => {
    try {
      const run = await gh.aiRunFor(targetBranch());
      if (run && Date.parse(run.created) >= since && run.status === "completed") {
        if (run.conclusion === "success") {
          aiReport = await gh.readJson<AiReport | null>(`content/${slug}/review/ai-report.json`, `reports/${targetBranch()}`, null);
          aiState = { phase: "done" };
          const lc = review.state.lastCheck;
          if (lc && aiReport) lc.ai = { errors: aiReport.errors, hints: aiReport.hints, model: aiReport.model, time: aiReport.time };
          renderBar(); renderSide(); save();
          toast(`AI check done: ${aiReport?.errors ?? 0} errors, ${aiReport?.hints ?? 0} hints.`, aiReport?.errors ? "err" : "ok");
        } else {
          aiState = { phase: "failed", msg: "The AI job failed. Most likely the secret ANTHROPIC_API_KEY is missing, or the key has no credit.", url: run.url };
          renderSide(); toast("AI check failed. The Checks tab has the link to the job.", "err");
        }
        return;
      }
    } catch { /* look again */ }
    if (round < 40) pollAi(since, round + 1); else { aiState = { phase: "failed", msg: "No answer after 4 minutes." }; renderSide(); }
  }, 6000);
}
async function runCheck() {
  findings = allFindings();
  const errs = errors(), hints = findings.filter((f) => f.severity === "warning").length;
  let copilot = "not asked (no pull request yet)";
  const n = review.state.pr?.number ?? (version && gh.getToken() ? (await gh.findPR(targetBranch()).catch(() => undefined))?.number : undefined);
  if (n && gh.getToken()) copilot = (await gh.requestCopilot(n).catch(() => false)) ? "review requested on the pull request" : "not available for this GitHub account";
  review.state.lastCheck = { by: me(), role: $<HTMLSelectElement>("#role").value, time: now(), errors: errs, hints, fixes: fixesMade(), copilot };
  if (aiReport) { const done = new Set(review.state.aiDone ?? []); const open = aiReport.findings.filter((f) => !done.has(aiKey(f))); const e = open.filter((f) => f.severity === "error").length; review.state.lastCheck.ai = { errors: e, hints: open.length - e, model: aiReport.model, time: aiReport.time }; }
  review.state.dismissed = undefined;
  tab = "checks"; document.body.classList.add("drawer-open"); renderSide(); renderBar(); save();
  // v3: the AI check never starts by itself. The user starts it with "Run AI check" in the Checks tab.
  toast(`The check finished: ${errs} error${errs === 1 ? "" : "s"} and ${hints} hint${hints === 1 ? "" : "s"} to look at.${copilot.startsWith("review requested") ? " Copilot review requested on the pull request." : ""}`, errs ? "err" : "ok");
}
// from: where a new version is copied from (main, or another version branch of this guideline).
async function load(s: string, v = "", allowStart = false, from = "") {
  // v3: remember when you last saw the version you leave, and what the start screen showed.
  if (model && !onLanding && slug) store.set(seenKey(), now());
  if (onLanding) markHomeSeen();
  // V4: nothing changes until every read worked. A newer click wins.
  const seq = ++loadSeq;
  onLanding = false; document.body.classList.remove("landing"); closeVersionMenu(); selBid = selSid = "";
  // "main" = the published version. A version has its own branch: <version>/<component>.
  // v3: a new guideline made in this browser has no branch yet. No GitHub call is needed for it.
  const exists = v ? (newDraft?.slug === s && newDraft.version === v ? false : await gh.branchExists(gh.branchName(v, s))) : false;
  const fresh = !!v && !exists; // a version that is not on GitHub yet
  const draftNew = fresh && newDraft?.slug === s && newDraft.version === v ? newDraft : null;
  const src = exists ? gh.branchName(v, s) : from || gh.MAIN;
  // The head is read before the files: a save by someone else after this is always seen.
  const head = exists ? (await gh.headOf(src)) ?? "" : "";
  gh.forgetSaved(gh.branchName(v, s));
  // v3: a new guideline from this browser has no published copy on main. Do not ask GitHub for it.
  const mainDoc = draftNew && !guidelines.some((g) => g.slug === s && !g.draft) ? null : await gh.readJson<any>(`content/${s}/guideline.json`, gh.MAIN, undefined as any);
  let doc = draftNew ? draftNew.doc : src === gh.MAIN ? mainDoc : await gh.readJson<any>(`content/${s}/guideline.json`, src, undefined as any);
  // A new guideline that was not saved yet, after a reload: it comes back from the copy in this browser.
  const local = store.get(draftKey(s, v));
  if (!doc && fresh && local) { try { doc = { meta: { version: toDisplayVersion(v) }, model: JSON.parse(local).model }; } catch { /* bad draft */ } }
  if (seq !== loadSeq) return;
  if (!doc) { showUnknown(s, v); return; }
  const pubD = mainDoc ? publishedVersion(mainDoc) : "", pub = pubD ? toBranchVersion(pubD) : "";
  if (fresh && !draftNew && !allowStart && !local && v !== pub) { showMissing(s, v, pub); return; }
  const loaded = fresh ? { suggestions: [] as Sug[], history: [] as Hist[], state: {} as State } : {
    suggestions: await gh.readJson<Sug[]>(`content/${s}/review/suggestions.json`, src, []),
    history: await gh.readJson<Hist[]>(`content/${s}/review/history.json`, src, []),
    state: await gh.readJson<State>(`content/${s}/review/state.json`, src, {}),
  };
  const report = exists ? await gh.readJson<AiReport | null>(`content/${s}/review/ai-report.json`, `reports/${src}`, null) : null;
  if (seq !== loadSeq) return;
  // From here on there is no waiting: the article, its address and its review change together.
  slug = s; store.set("slug", s); selKey = ""; pending.clear(); version = v; branchMissing = fresh;
  branch = src; baseRef = fresh ? src : gh.MAIN; lastCommitUrl = exists ? store.get(`commit:${branch}`) : "";
  known = new Set(head ? [head] : fresh ? ["-new-"] : []); baseHead = head;
  published = loaded.state.status === "approved" || loaded.state.status === "uploaded" ? publishState(doc.model, publishedVersion(doc), mainDoc?.model, pubD) : "";
  $<HTMLSelectElement>("#guideline").value = s; $<HTMLInputElement>("#version").value = v;
  if (draftNew) for (const [p, buf] of draftNew.images) setPending(`content/${s}/${p}`, { b64: gh.toBase64(buf), url: URL.createObjectURL(new Blob([buf], { type: "image/png" })) });
  docRef = doc; model = doc.model;
  baseline = mainDoc?.model ?? null;
  // A new version starts with an empty review: no old status, sign-offs, suggestions or history.
  review = loaded; aiReport = report; aiState = { phase: "none" };
  { const old = review.state.status as string | undefined; if (old && LEGACY[old]) review.state.status = LEGACY[old]; }
  // Opened from a Jira link (…/fiori-guideline-studio/?jira=FIORIDESIGN-17845): the ticket is filled in, nobody pastes it.
  const fromLink = new URLSearchParams(location.search).get("jira")?.match(JIRA_KEY)?.[0];
  if (fromLink && review.state.jira !== fromLink.toUpperCase()) { review.state.jira = fromLink.toUpperCase(); save(); }
  // A draft from an unsaved session in this browser comes back, so nothing is lost on reload.
  const draft = store.get(draftKey(s, v));
  let note = fresh ? `New ${draftNew || !mainDoc ? "guideline" : "version"} ${toDisplayVersion(v)}: not saved yet. Click Save.`
    : !v ? "Published version. To change it, start a new version." : `Version ${toDisplayVersion(v)}`;
  if (draft) {
    try {
      const d = JSON.parse(draft);
      const old = d.base && head && d.base !== head;
      const use = !old || await confirmBox("Someone saved after your unsaved changes", "Use your changes (they replace the newer text when you save), or open the newest version. Your changes are kept in this browser either way.", "Use my changes");
      if (seq !== loadSeq) return;
      if (use && !wrongArticle(d.model, s)) { model = d.model; review = d.review; dirty = true; note = "Your last unsaved work from this browser is back"; }
      else { store.set(`${draftKey(s, v)}:old`, draft); store.set(draftKey(s, v), ""); }
    } catch { /* bad draft: ignore */ }
    // The pictures that were not saved yet come back too.
    for (const r of await IDB.allImgs(s, v)) if (!pending.has(r.path)) pending.set(r.path, { b64: r.b64, url: b64Url(r.b64) });
  }
  else dirty = fresh; // a version that is not on GitHub yet can be saved at once
  dirtySince = dirty ? Date.parse(store.get(`${draftKey(s, v)}:t`)) || Date.now() : 0;
  assignIds(model); if (baseline) assignIds(baseline);
  applyRole();
  F = collect(model); findings = allFindings();
  undoStack = []; redoStack = []; lastSnap = snap();
  finalCheck = null; renderPage(); renderSide(); renderBar(); $("#saved").textContent = note;
  logAct(fresh ? "started" : "opened");
  // v3: opened from "Suggestions and edits" on the start screen: go to that place. First visit: the short tour.
  changesOn = false; chgIdx = 0;
  { const j = store.get("v3jump"); if (j) { store.set("v3jump", ""); setTimeout(() => { const el = chgEl(j); if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("hl"); } }, 600); } }
  setTimeout(() => startTour(), 800);
  // Opened from the start screen: the Suggestions tab, and the new changes marked on the page (first one in view).
  sinceOverride = store.get("v3since"); store.set("v3since", "");
  { const t = store.get("v3tab"); if (t) { store.set("v3tab", ""); tab = t; document.body.classList.add("drawer-open"); }
    if (t && othersChanges().length) { changesOn = true; renderPage(); setTimeout(() => goChange(othersChanges().length - 1), 400); } else if (t) renderPage();
    if (t) renderSide(); }
  if (review.state.status === "approved" || review.state.status === "uploaded") refreshFinalCheck();
}
// V4: the bar keeps what you need now. The rest is in More; name, role and connection are in the profile.
function popup(id: string, label: string, host: HTMLElement, cls: string): HTMLElement {
  const b = btn(label, () => { const open = pop.hidden; document.querySelectorAll<HTMLElement>(".v4-pop").forEach((x) => (x.hidden = true)); pop.hidden = !open; }, `v4-popbtn ${cls}`);
  b.id = `${id}btn`; b.setAttribute("aria-haspopup", "true");
  const pop = h("div", `v4-pop ${cls}`); pop.id = id; pop.hidden = true;
  document.addEventListener("click", (e) => { const t = e.target as HTMLElement; if (t.isConnected && !t.closest(`#${id}, #${id}btn, #rolemenu`)) pop.hidden = true; });
  host.append(b); document.body.append(pop); return pop;
}
const prof = popup("profile", "Profile", document.body, "v4-prof");
prof.append(h("label", "muted", "Name"), $("#name"), h("label", "muted", "Role"), $(".rolewrap"), h("label", "muted", "GitHub token"), $("#token"),
  h("p", "muted", "If the repository is not yours, use a classic token with the repo and workflow boxes."));

(async () => {
  rules = (await gh.rules()) as Rules;
  const list: { slug: string; title: string }[] = await gh.listGuidelines(); mainIndex = list; guidelines = list.map((g) => ({ ...g }));
  const tokenBox = $<HTMLInputElement>("#token"); tokenBox.placeholder = gh.getToken() ? "Token saved in this browser" : "Paste GitHub token";
  // Paste, then Enter or click away: the token is saved and checked with GitHub. The message says what happened.
  const showToken = (msg: string, ok: boolean) => { $("#saved").textContent = msg; $("#saved").style.color = ok ? "#256f3a" : "#aa0808"; };
  const checkToken = async () => {
    if (!gh.getToken()) { tokenBox.placeholder = "Paste GitHub token"; ghLogin = ""; store.set("ghlogin", ""); return; }
    tokenBox.placeholder = "Token saved ✓"; renderBar();
    try { const login = await gh.whoami(); const was = ghLogin; ghLogin = login; store.set("ghlogin", login); applyRole(); if (was !== login) { if (onLanding) showLanding(); else if (model) { renderPage(); renderBar(); renderSide(); } } showToken(`Connected to GitHub as ${login}.`, true); }
    catch (e) { tokenBox.placeholder = "Token not accepted"; showToken((e as Error).message, false); }
  };
  tokenBox.addEventListener("change", () => { const v = tokenBox.value.trim(); if (!v) return; gh.setToken(v); tokenBox.value = ""; checkToken(); });
  checkToken();
  $("#undo").addEventListener("click", undo); $("#redo").addEventListener("click", redo);
  $("#runcheck").addEventListener("click", () => { runCheck().catch((e) => toast(`Check failed: ${(e as Error).message}`, "err")); });
  $("#commit").addEventListener("click", async () => {
    if (!gh.getToken()) { toast("Connect GitHub first: click your profile at the top right.", "err"); return; }
    try { await commitVersion(`${title()}: saved by ${me()}`); } catch (e) { saveFailed(e); }
  });
  const sel = $<HTMLSelectElement>("#guideline"); list.forEach((g) => sel.add(new Option(g.title, g.slug)));
    await autoRole();
  await addBranchGuidelines(); // new guidelines that exist only on a version branch
  addLocalDrafts(); // and the ones that exist only in this browser (not on GitHub yet)
  // The bare address opens the start screen. An address with a guideline opens it.
  route();
  // Shown only now: the page and its "On this page" list are ready.
  document.body.classList.add("loaded");
  // Read-only tools for the Assistant (Chrome extension). Does nothing without the extension.
  registerStudioTools({
    guidelines: () => guidelines, versionsOf, publishedOf, stageOf, roleOfStage: (st) => roleOfStage(st as Stage),
    STATUS, STATUS_HINT, ROLE_NAMES, rules: () => rules, toDisplayVersion, toBranchVersion,
    current: () => ({ onLanding, slug: onLanding ? "" : slug, title: !onLanding && model ? title() : "", version: onLanding ? "" : version, role: $<HTMLSelectElement>("#role").value, login: ghLogin, name: me() }),
    fields: (m) => { assignIds(m); return [...collect(m).values()].map((f) => ({ key: f.key, label: f.label, section: f.section, text: f.get() })); },
    open: (s, v) => { location.hash = v ? `#/${v}/${s}` : `#/${s}`; },
  });
})();

// =====================================================================================================
// v3: guided editor. A fixed order of 12 sections (flow.ts), ready section blocks from the approved
// template (presets.ts), a guide line that always says the next step, help at any moment,
// and Replace that keeps the text and pictures.
// =====================================================================================================
const roleNow = () => $<HTMLSelectElement>("#role").value;
function isWriter() { return roleNow() === "writer"; }
let tplModel: any = null;
const tplReady: Promise<any> = fetch(`../templates/guideline-template.json?v=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).then((d) => (tplModel = d?.model ?? null)).catch(() => null);
const skippedList = () => review.state.skipped ?? [];
const prog = () => FL.progress(model, skippedList());
const TOTAL = FL.STEPS.length;
function groupOf(sid: string): any[] {
  const si = B.sectionIndex(model, sid); if (si < 0) return [];
  const [a, e] = B.groupRange(model, si); return (model.sections as any[]).slice(a, e);
}
/** The H2 section that holds a section, a sub-section or a block. */
function h2IdOf(o: { sid?: string; bid?: string }): string {
  let si = o.bid ? B.findBlock(model, o.bid)?.si ?? -1 : B.sectionIndex(model, o.sid ?? "");
  while (si > 0 && ["h3", "h4"].includes((model.sections[si] as any).titleLevel)) si--;
  return si >= 0 ? (model.sections[si] as any).id : "";
}
const stepAtSel = (): FL.Step | undefined => { const sid = selSid || selBid ? h2IdOf({ sid: selSid, bid: selBid }) : ""; return sid ? FL.stepOfSection(model.sections[B.sectionIndex(model, sid)]) : undefined; };

// ---------- placeholder pictures for new section blocks ----------
const phCache = new Map<string, Promise<ArrayBuffer | null>>();
function prepImages(sections: any[]): { b: any; key: string }[] {
  const out: { b: any; key: string }[] = [];
  const walk = (b: any) => { if (b.type === "image" && b.placeholder) { out.push({ b, key: b.placeholder }); delete b.placeholder; b.figmaName = imageNameFor(b); } if (b.type === "columns") b.columns.flat().forEach(walk); };
  sections.forEach((s) => s.blocks.forEach(walk));
  return out;
}
async function loadImages(list: { b: any; key: string }[]) {
  for (const { b, key } of list) {
    let p = phCache.get(key); if (!p) { p = fetch(`../templates/images/${key}.png`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null); phCache.set(key, p); }
    const buf = await p; if (buf) setPending(`content/${slug}/${imageFile(b)}`, { b64: gh.toBase64(buf), url: URL.createObjectURL(new Blob([buf], { type: "image/png" })) });
  }
  if (list.length) renderPage();
}

// ---------- add, skip, replace, add another, remove ----------
async function insertStep(stepId: string, variantId?: string) {
  if (!guard()) return;
  if (!tplModel) { toast("The template is loading…", "busy"); await tplReady; if (!tplModel) { toast("Could not read the template (docs/templates/guideline-template.json).", "err"); return; } }
  const st = FL.stepById(stepId)!; const v = variantId ?? st.variants[0].id;
  if (prog().find((p) => p.step.id === stepId)?.state === "done") { toast(`${st.title} is on the page already.`, "err"); return; }
  const group = P.presetFor(tplModel, stepId, v); if (!group.length) return;
  const imgs = prepImages(group);
  const at = FL.insertIndexFor(model, stepId);
  if (!structChange(`added the section "${st.title}"`, st.title, `${group[0].id}:section`, () => { (model.sections as any[]).splice(at, 0, ...group); review.state.skipped = skippedList().filter((x) => x !== stepId); })) return;
  void loadImages(imgs);
  selectSection(group[0].id);
  requestAnimationFrame(() => document.getElementById(`sec-${group[0].id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  const nx = FL.nextStep(model, skippedList());
  toast(`${st.title} is added. Write over the sample text and replace the pictures.${nx ? ` Next step: ${nx.title}.` : " All steps are in."}`, "ok");
}
function skipStep(stepId: string) {
  const st = FL.stepById(stepId); if (!st || !guard()) return;
  if (!st.optional) { toast(`${st.title} is required. It cannot be skipped.`, "err"); return; }
  structChange(`skipped the step "${st.title}"`, st.title, `step:${stepId}`, () => { review.state.skipped = [...new Set([...skippedList(), stepId])]; });
  const nx = FL.nextStep(model, skippedList());
  toast(`${st.title} is skipped. You can add it later from the + list.${nx ? ` Next step: ${nx.title}.` : ""}`, "ok");
}
function replaceGroup(h2: string, next: any[], what: string): boolean {
  const s: any = model.sections[B.sectionIndex(model, h2)]; if (!s) return false;
  return structChange(what, s.title, `${h2}:section`, () => {
    const si = B.sectionIndex(model, h2); const [a, e] = B.groupRange(model, si);
    (model.sections as any[]).splice(a, e - a, ...next);
  });
}
function addAnother(h2: string) {
  if (!guard()) return;
  const g = groupOf(h2); const st = FL.stepOfSection(g[0]); if (!st?.units) return;
  const layout = P.guessLayout(st.id, g); if (!layout) return;
  // The new part is a copy of the template's part of this layout: sample text and a placeholder picture (not an empty text).
  const vid = g[0].variant ?? st.variants.find((v) => v.layout === layout)?.id ?? st.variants[0].id;
  const tplGroup = tplModel ? P.presetFor(tplModel, st.id, vid) : undefined;
  const next = P.addUnit(g, layout, st.units.one, st.units.add, tplGroup);
  const imgs = prepImages(next);
  if (!replaceGroup(h2, next, `added another ${st.units.one} to "${g[0].title}"`)) return;
  void loadImages(imgs);
  toast(`One more ${st.units.one} is added at the end of ${g[0].title}. Undo removes it.`, "ok");
}
/** Another layout of the same section. The text and the pictures are kept (see presets.ts). */
function replaceVariant(h2: string, variantId: string) {
  if (!guard()) return;
  const g = groupOf(h2); const st = FL.stepOfSection(g[0]); const v = st?.variants.find((x) => x.id === variantId);
  if (!st || !v?.layout) return;
  const before = P.contentOf(g);
  const level = st.id === "a11y" ? "h4" : "h3";
  const next = P.relayout(g, v.layout, st.units?.one ?? "part", P.unitsFor(g, v.layout, st.id === "a11y" ? "General" : `${(st.units?.one ?? "part").replace(/^./, (c) => c.toUpperCase())} 1`, level));
  next[0].variant = v.id; next[0].step = st.id;
  // Safety: nothing may be lost. If a piece is missing, nothing changes.
  const after = P.contentOf(next); const lost = before.filter((x) => !after.includes(x));
  if (lost.length) { toast(`Not replaced: ${lost.length} part${lost.length === 1 ? "" : "s"} would not fit. Nothing was changed.`, "err"); return; }
  // A picture that is still the template placeholder (nobody uploaded a picture) gets the placeholder of the new layout:
  // a small one next to the text, a wide one for the full width. Before, the small placeholder was stretched to the full width.
  const phKey = v.layout.startsWith("cols") ? "2-column" : "full-width"; const filesOf = (secs: any[]) => { const o: any[] = []; const walk = (b: any) => { if (b.type === "image") o.push(b); if (b.type === "columns") b.columns.flat().forEach(walk); }; secs.forEach((x) => x.blocks.forEach(walk)); return o; };
  const oldFiles = new Set(filesOf(g).map((b) => `content/${slug}/${imageFile(b)}`));
  for (const b of filesOf(next)) if (!b.file && !b.ref) b.placeholder = phKey;
  const imgs = prepImages(next);
  if (!replaceGroup(h2, next, `replaced the layout of "${g[0].title}" with ${v.name}`)) return;
  // The old placeholder pictures are not needed any more: they are not sent to GitHub.
  const nowFiles = new Set(filesOf(next).map((b) => `content/${slug}/${imageFile(b)}`));
  for (const f of oldFiles) if (!nowFiles.has(f)) pending.delete(f);
  void loadImages(imgs);
  selectSection(h2);
  toast(`${g[0].title} now uses “${v.name}”. Your text and pictures are kept. Undo brings back the old layout.`, "ok");
}
function removeUnitAt(h2: string, index: number) {
  if (!guard()) return;
  const g = groupOf(h2); const st = FL.stepOfSection(g[0]); if (!st?.units) return;
  const layout = P.guessLayout(st.id, g); if (!layout) return;
  const name = P.unitNames(g, st.units.one)[index];
  replaceGroup(h2, P.removeUnit(g, layout, index, st.units.one), `removed "${name}" from "${g[0].title}"`);
  toast(`“${name}” is removed. Undo brings it back.`, "ok");
}
/** Single blocks: Replace with keeps the text (same id, so suggestions stay) or the picture. */
type BlockTo = "image-large" | "image-small" | "text" | "ms-information" | "ms-warning" | "info-toptip" | "columns-2" | "columns-3";
const BLOCK_TO_NAME: Record<BlockTo, string> = { "image-large": "Image – wide", "image-small": "Image – small", text: "Text", "ms-information": "Message Strip – information", "ms-warning": "Message Strip – warning", "info-toptip": "Info – Top tips", "columns-2": "Columns – 2", "columns-3": "Columns – 3" };
function blockOptions(b: any, bid = ""): BlockTo[] {
  // The Intro picture is always wide. Wide <-> small is for the pictures of the other sections.
  if (b.type === "image") return bid && FL.stepOfSection(model.sections[B.sectionIndex(model, h2IdOf({ bid }))])?.id === "intro" ? [] : [b.variant === "small" ? "image-large" : "image-small"];
  if (b.type === "text") return ["ms-information", "ms-warning", "info-toptip"];
  if (b.type === "message-strip") return ["text", b.style === "warning" ? "ms-information" : "ms-warning", "info-toptip"];
  if (b.type === "info") return ["text", "ms-information", "ms-warning"];
  if (b.type === "columns") return [b.columnCount === 3 ? "columns-2" : "columns-3"];
  return [];
}
function replaceBlock(bid: string, to: BlockTo) {
  const hit = B.findBlock(model, bid); if (!hit) return; const b = hit.block;
  structChange(`replaced a ${KIND_LABEL[b.type] ?? "block"} with ${BLOCK_TO_NAME[to]}`, secName(model.sections[hit.si]), `${bid}:block`, () => {
    const html = b.html ?? "<p></p>";
    if (to === "image-large" || to === "image-small") { b.variant = to === "image-large" ? "large" : "small"; return; }
    if (to === "columns-2" || to === "columns-3") {
      const n = to === "columns-2" ? 2 : 3;
      if (n < b.columnCount) { const extra = b.columns.splice(n).flat(); b.columns[n - 1].push(...extra); }
      else while (b.columns.length < n) b.columns.push([{ id: B.uid(), type: "text", html: "<p></p>" }]);
      b.columnCount = n; return;
    }
    for (const k of ["style", "infoClass", "html"]) delete b[k];
    if (to === "text") { b.type = "text"; b.html = html; }
    else if (to === "info-toptip") { b.type = "info"; b.infoClass = "toptip"; b.html = html; }
    else { b.type = "message-strip"; b.style = to === "ms-warning" ? "warning" : "information"; b.html = html; }
  });
  selectBlock(bid);
  toast(`Replaced with ${BLOCK_TO_NAME[to]}. The content is kept.`, "ok");
}

// ---------- a small choice box (Replace, Remove) ----------
function choiceBox(title: string, intro: string, items: { name: string; desc?: string; tag?: string; on?: boolean; act: () => void; danger?: boolean }[], foot = "") {
  const d = document.createElement("dialog"); d.className = "gate v3-choice";
  const end = () => { d.close(); d.remove(); };
  const list = h("div", "v3-clist");
  for (const it of items) {
    const b = h("button", `v3-citem${it.on ? " on" : ""}${it.danger ? " danger" : ""}`) as HTMLButtonElement; b.type = "button"; b.disabled = !!it.on;
    const t = h("span", "v3-ct"); t.append(h("strong", "", it.name)); if (it.desc) t.append(h("span", "muted", it.desc)); b.append(t);
    if (it.tag || it.on) b.append(h("span", "v3-tag", it.on ? "Now" : it.tag!));
    b.addEventListener("click", () => { end(); it.act(); }); list.append(b);
  }
  const row = h("div", "row"); row.append(btn("Close", end, "small"));
  d.append(h("h3", "", title), h("p", "muted", intro), list); if (foot) d.append(h("p", "v3-foot", foot)); d.append(row);
  d.addEventListener("cancel", end); d.addEventListener("click", (e) => { if (e.target === d) end(); });
  document.body.append(d); d.showModal();
}
function openReplaceBox(h2: string) {
  const g = groupOf(h2); const st = FL.stepOfSection(g[0]); if (!st) return;
  const cur = P.guessLayout(st.id, g); const curId = g[0].variant ?? st.variants.find((v) => v.layout === cur)?.id;
  choiceBox(`Replace the layout of ${g[0].title}`, "Pick another layout. Your text and pictures stay. Nothing is typed again.",
    st.variants.filter((v) => v.layout).map((v) => ({ name: v.name, desc: v.desc, on: v.id === curId, act: () => replaceVariant(h2, v.id) })),
    "Undo (⌘Z) brings back the old layout.");
}
function openBlockReplaceBox(bid: string) {
  const b = B.findBlock(model, bid)?.block; if (!b) return;
  choiceBox(`Replace this ${(KIND_LABEL[b.type] ?? "block").toLowerCase()}`, "The text or the picture stays. Only the kind of block changes.",
    blockOptions(b, bid).map((to) => ({ name: BLOCK_TO_NAME[to], act: () => replaceBlock(bid, to) })));
}
const plain = (x: string) => String(x ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const cut = (x: string, n = 48) => (x.length > n ? x.slice(0, n - 1) + "…" : x);
function blockName(b: any): string {
  if (b.type === "info") return `${INFO_TITLE[b.infoClass] ?? "Info"} box`;
  if (b.type === "image") return `Image${b.caption ? `: ${cut(plain(b.caption), 36)}` : ""}`;
  if (b.type === "when-to-use") return "Do and Don't lists";
  if (b.type === "table") return `Table: ${cut(plain(b.rows[0]?.join(" · ") ?? ""), 36)}`;
  if (b.type === "columns") return `${b.columnCount} columns`;
  const t = plain(b.html ?? b.text ?? ""); return `${KIND_LABEL[b.type] ?? "Block"}${t ? `: ${cut(t, 40)}` : " (empty)"}`;
}
function openRemoveBox(h2: string) {
  const g = groupOf(h2); const st = FL.stepOfSection(g[0]); if (!g.length) return;
  const items: { name: string; desc?: string; act: () => void; danger?: boolean }[] = [];
  if (st?.units && P.guessLayout(st.id, g)) {
    P.unitNames(g, st.units.one).forEach((n, i) => items.push({ name: n, desc: `This ${st.units!.one}: heading, text and picture`, act: () => removeUnitAt(h2, i), danger: true }));
  } else {
    g.forEach((s: any, i: number) => {
      if (i > 0) items.push({ name: `Sub-section: ${plain(s.title)}`, desc: "The sub-section and all its content", danger: true, act: () => { if (!guard()) return; structChange(`removed the sub-section "${s.title}"`, g[0].title, `${s.id}:section`, () => { B.removeSection(model, s.id); }); toast(`“${plain(s.title)}” is removed. Undo brings it back.`, "ok"); } });
      for (const b of s.blocks) if (!B.isMarker(b)) items.push({ name: blockName(b), desc: i > 0 ? `In ${plain(s.title)}` : "", danger: true, act: () => { if (!guard()) return; structChange(`removed ${blockName(b)}`, g[0].title, `${b.id}:block`, () => { B.removeBlock(model, b.id); }); toast(`${blockName(b)} is removed. Undo brings it back.`, "ok"); } });
    });
  }
  choiceBox(`Remove a part of ${g[0].title}`, "Click the part you do not need. Undo (⌘Z) brings it back.", items);
}

// ---------- the guide line on top of the page ----------
function guideEl(): HTMLElement {
  const g = h("div", "v3-guide editonly"); g.id = "guide";
  if (!model || readOnly()) { g.hidden = true; return g; }
  fillGuide(g); return g;
}
function stepBar(currentId = ""): HTMLElement {
  const bar2 = h("div", "v3-steps"); bar2.setAttribute("aria-hidden", "true");
  for (const p of prog()) { const d = h("span", `v3-seg${p.state === "done" ? (p.left ? " started" : " done") : p.state === "skipped" ? " done" : ""}${p.step.id === currentId ? " now" : ""}`); d.title = `${p.n}. ${p.step.title}${p.state === "done" && p.left ? `: ${p.left} sample left` : ""}`; bar2.append(d); }
  return bar2;
}
/** The note of the editor: its own grey line above the guide, with a close icon. Closing hides it for this version in this browser. */
const noteKey = () => `v3note:${ghLogin || "guest"}:${slug}:${version}`;
function noteEl(): HTMLElement {
  const n = h("div", "v3-tnote"); const text = review.state.note;
  if (!model || !text || store.get(noteKey()) === text) { n.hidden = true; return n; }
  const x = h("button", "v3-nx") as HTMLButtonElement; x.type = "button"; x.title = "Remove this message"; x.setAttribute("aria-label", "Remove this message"); x.innerHTML = svg("close", 16);
  x.addEventListener("click", () => { store.set(noteKey(), text); n.hidden = true; });
  const t = h("p", ""); t.append(document.createTextNode(text)); n.append(t, x); return n;
}
function fillGuide(g: HTMLElement) {
  if (!model) return;
  g.replaceChildren();
  const pr = prog(); const done = pr.filter((p) => (p.state === "done" && !p.left) || p.state === "skipped").length; const nx = pr.find((p) => p.state === "next");
  const left = h("div", "v3-gl"), right = h("div", "v3-gr");
  const at = isWriter() ? undefined : stepAtSel();
  const cur = at ?? nx?.step;
  const head = h("div", "v3-gh"); head.append(h("span", "v3-count", `${done} of ${TOTAL} steps`), stepBar(cur?.id)); left.append(head);
  const line = h("p", "v3-line");
  if (isWriter()) {
    line.append(h("strong", "", `${ROLE_NAMES.writer}. `), document.createTextNode("Click a text and type your new wording. It becomes a suggestion. The designer accepts or rejects it."));
    left.append(line); g.append(left); return;
  }
  if (at) {
    line.append(h("strong", "", `${at.title}. `), document.createTextNode(at.what));
    left.append(line);
    if (at.variants.some((v) => v.layout) && at.variants.length > 1) right.append(btn("Replace layout", () => openReplaceBox(h2IdOf({ sid: selSid, bid: selBid })), "small"));
    if (nx) right.append(btn(`Next: Add ${nx.step.title}`, () => openStep(nx.step.id), "small primary"));
    right.append(infoBtn(at.id));
  } else if (nx) {
    line.append(h("strong", "", `${nx.step.title}. `), document.createTextNode(nx.step.what));
    left.append(line);
    if (nx.step.optional) right.append(btn("Skip", () => skipStep(nx.step.id), "small"));
    right.append(btn(`Add ${nx.step.title}`, () => openStep(nx.step.id), "small primary"), infoBtn(nx.step.id));
  } else {
    line.append(h("strong", "", "All steps are done. "), document.createTextNode(`Next: run the check, then use Assign to give the guideline to the ${ROLE_NAMES.writer}.`));
    left.append(line);
    right.append(btn("Run check", () => $<HTMLButtonElement>("#runcheck").click(), "small primary"));
  }
  g.append(left, right);
}
function placeholderLeft(h2: string): number { return h2 ? FL.placeholderCount(groupOf(h2)) : 0; }
function helpBtn(): HTMLButtonElement { const b = btn("", () => openHelp(), "small v3-help"); b.innerHTML = `${svg("help", 16)}<span>Guide</span>`; b.title = "The full structure, what each section needs, and how the work goes (?)"; return b; }
/** A step with one layout is added at once. A step with more layouts opens the + list to pick one. */
function openStep(stepId: string) {
  const st = FL.stepById(stepId)!;
  if (st.variants.length === 1) void insertStep(stepId); else openPicker({ afterSection: "" }, "Next step", stepId);
}
function startCard(): HTMLElement {
  const c = h("section", "v3-start editonly");
  if (isWriter()) { c.append(h("h2", "", "Nothing to read yet"), h("p", "", "The designer has not added sections yet. The editor or the designer will send it to you when it is ready.")); return c; }
  c.append(h("span", "v3-kicker", "Start here"), h("h2", "", "Make your guideline in 12 steps"));
  const ol = h("ol", "v3-olist");
  ol.append(h("li", "", "Check the name of the component at the top of the page. Click it to change it."), h("li", "", "Add the first section: Intro. It comes with sample text and a picture."), h("li", "", "Write over the sample text. Replace the pictures."), h("li", "", "The line at the top always tells you the next step. Click Guide at any time to see the full structure."));
  const row = h("div", "row"); row.append(btn("Add Intro", () => openStep("intro"), "primary"), btn("See the 12 steps", () => openHelp(), "small"));
  c.append(ol, row); return c;
}
function nextCard(): HTMLElement {
  const c = h("section", "v3-next editonly"); if (readOnly()) { c.hidden = true; return c; }
  const pr = prog(); const nx = pr.find((p) => p.state === "next"); const sk = pr.filter((p) => p.state === "skipped");
  // The UX writer changes wording only, so the page ends here for them. Say so, and say who adds the next part.
  if (isWriter()) {
    const w = h("section", "v3-next");
    w.append(h("span", "v3-kicker", "End of the guideline"), h("h3", "", "You see all the parts that are ready"),
      h("p", "", nx ? `As ${ROLE_NAMES.writer} you change the wording only. The ${ROLE_NAMES.designer} adds the next part: ${nx.step.title}.` : `As ${ROLE_NAMES.writer} you change the wording only. All parts are added.`));
    const row = h("div", "row"); row.append(btn("Switch to Designer to add parts", () => { const r = $<HTMLSelectElement>("#role"); r.value = "designer"; r.dispatchEvent(new Event("change", { bubbles: true })); }, "small"));
    w.append(row); return w;
  }
  if (nx) {
    c.append(h("span", "v3-kicker", "What's next"), h("h3", "", `Step ${nx.n} of ${TOTAL}: ${nx.step.title}`), h("p", "", nx.step.what));
    const ul = h("ul", "v3-needs"); nx.step.needs.slice(0, 3).forEach((x) => ul.append(h("li", "", x))); c.append(ul);
    const row = h("div", "row"); row.append(btn(`Add ${nx.step.title}`, () => openStep(nx.step.id), "primary"));
    if (nx.step.optional) row.append(btn("Skip this step", () => skipStep(nx.step.id), "small"));
    c.append(row); c.append(infoBtn(nx.step.id, "card-i"));
  } else {
    c.append(h("span", "v3-kicker", "What's next"), h("h3", "", `All ${TOTAL} steps are done`), h("p", "", "Run the check. Fix what it finds. Then use Assign at the bottom to give it to the next person."));
    const row = h("div", "row"); row.append(btn("Run check", () => $<HTMLButtonElement>("#runcheck").click(), "primary")); c.append(row);
  }
  if (sk.length) {
    const p = h("p", "v3-skipped muted"); p.append(document.createTextNode("Skipped: "));
    sk.forEach((x, i) => { const a = btn(x.step.title, () => openStep(x.step.id), "linklike"); a.title = `Add ${x.step.title} now`; p.append(a); if (i < sk.length - 1) p.append(document.createTextNode(", ")); });
    p.append(document.createTextNode(". Click one to add it.")); c.append(p);
  }
  return c;
}
// "On this page": the sections on the page, and the steps that are not on the page yet (dimmed), in the right order.
function renderMap() {
  const nav = $("#onpage-list"); nav.replaceChildren();
  const pr = prog(); const todo = readOnly() ? [] : pr.filter((p) => p.state !== "done"); let ti = 0;
  const counts = changeCounts();
  const emit = (upto: number) => { while (ti < todo.length && FL.stepIndex(todo[ti].step.id) < upto) nav.append(todoItem(todo[ti++])); };
  for (const s of model.sections as any[]) {
    if (s.noTitle || s.titleLevel === "h3" || s.titleLevel === "h4") continue;
    const st = FL.stepOfSection(s); if (st) emit(FL.stepIndex(st.id));
    const a = h("a", "op-item", s.title) as HTMLAnchorElement; a.href = `#sec-${s.id}`; a.dataset.sid = s.id; a.draggable = !readOnly();
    const n = counts.get(s.id); if (n && changesOn) { const d = h("span", "op-dot", String(n)); d.title = `${n} change${n === 1 ? "" : "s"} in this section`; a.append(d); }
    nav.append(a);
  }
  emit(999);
}
function todoItem(p: FL.StepProgress): HTMLElement {
  const b = h("button", `op-todo ${p.state}`) as HTMLButtonElement; b.type = "button";
  b.append(h("span", "", p.step.title), h("span", "op-st", p.state === "next" ? "Next" : p.state === "skipped" ? "Skipped" : ""));
  const prev = FL.STEPS[FL.stepIndex(p.step.id) - 1];
  b.title = p.state === "next" ? `Next step: add ${p.step.title}` : p.state === "skipped" ? `Skipped. Click to add ${p.step.title}.` : `Comes after ${prev?.title ?? "the step before"}`;
  b.disabled = p.state === "later" || isWriter();
  b.addEventListener("click", () => openStep(p.step.id));
  return b;
}

// ---------- info icon and popover ----------
function infoBtn(stepId: string, cls = ""): HTMLButtonElement {
  const st = FL.stepById(stepId)!;
  const b = h("button", `v3-i ${cls}`) as HTMLButtonElement; b.type = "button"; b.dataset.info = stepId; b.innerHTML = svg("info", 16);
  b.setAttribute("aria-label", `What ${st.title} needs`); b.title = `What ${st.title} needs`; return b;
}
const pop = h("div", "v3-pop"); pop.hidden = true; pop.setAttribute("role", "dialog"); document.body.append(pop);
function openInfo(stepId: string, anchor: HTMLElement) {
  const st = FL.stepById(stepId); if (!st) return;
  pop.replaceChildren();
  const x = btn("✕", () => (pop.hidden = true), "small v3-x"); x.setAttribute("aria-label", "Close");
  pop.append(x, h("h3", "", st.title), h("p", "", st.what), h("h4", "", "What to add"));
  const ul = h("ul", ""); st.needs.forEach((n) => ul.append(h("li", "", n))); pop.append(ul);
  pop.append(h("p", "v3-ex", `Example: ${st.example}`), h("p", "muted", `Tip: ${st.tip}`));
  const more = btn("Open the full guide", () => { pop.hidden = true; openHelp(); }, "linklike"); pop.append(more);
  pop.hidden = false;
  const r = anchor.getBoundingClientRect(); const w = Math.min(360, innerWidth - 24);
  pop.style.width = `${w}px`; pop.style.left = `${Math.max(12, Math.min(r.left, innerWidth - w - 12))}px`;
  const below = r.bottom + 8 + pop.offsetHeight < innerHeight; pop.style.top = below ? `${r.bottom + 8}px` : `${Math.max(12, r.top - pop.offsetHeight - 8)}px`;
  x.focus();
}
document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement; const i = t.closest<HTMLElement>("[data-info]");
  if (i) { e.preventDefault(); e.stopPropagation(); if (!pop.hidden && pop.dataset.for === i.dataset.info) { pop.hidden = true; return; } pop.dataset.for = i.dataset.info; openInfo(i.dataset.info!, i); return; }
  if (!pop.hidden && !t.closest(".v3-pop")) pop.hidden = true;
}, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") pop.hidden = true; });

// ---------- Guide tab (help panel) ----------
function openHelp() { tab = "guide"; document.body.classList.add("drawer-open"); renderSide(); }
function renderGuideTab(p: HTMLElement) {
  if (onLanding || !model) { p.append(h("p", "muted", "Open a guideline to see its steps.")); return; }
  const pr = prog(); const done = pr.filter((x) => x.state === "done" || x.state === "skipped").length;
  p.append(h("h3", "v3-h", "Your guideline"), h("p", "muted", `${done} of ${TOTAL} steps done. A guideline has these sections, in this order.`));
  const ol = h("ol", "v3-check");
  for (const x of pr) {
    const li = h("li", x.state); const b = h("button", "v3-crow") as HTMLButtonElement; b.type = "button";
    const ic = h("span", "v3-ci"); ic.innerHTML = x.state === "skipped" ? svg("skip", 14) : String(x.n);
    b.append(ic, h("span", "v3-cn", x.step.title), h("span", "v3-cs", x.state === "done" ? "Added" : x.state === "next" ? "Next" : x.state === "skipped" ? "Skipped" : x.step.optional ? "Optional" : ""));
    b.title = x.step.what;
    b.addEventListener("click", () => { if (x.sid) { document.getElementById(`sec-${x.sid}`)?.scrollIntoView({ block: "start", behavior: "smooth" }); selectSection(x.sid); } else if (x.state !== "later" && !isWriter()) openStep(x.step.id); else openInfo(x.step.id, b); });
    li.append(b, infoBtn(x.step.id)); ol.append(li);
  }
  p.append(ol);
  const at = stepAtSel() ?? pr.find((x) => x.state === "next")?.step;
  if (at) {
    p.append(h("h3", "v3-h", `${stepAtSel() ? "This section" : "Next step"}: ${at.title}`), h("p", "", at.what));
    const ul = h("ul", "v3-needs"); at.needs.forEach((n) => ul.append(h("li", "", n))); p.append(ul, h("p", "v3-ex", `Example: ${at.example}`), h("p", "muted", `Tip: ${at.tip}`));
  }
  p.append(h("h3", "v3-h", "How to change a section"));
  const how = h("ul", "v3-needs");
  how.append(h("li", "", "Click a section heading. A menu opens at its top left: Add, Clone and add, Remove section, Replace layout."), h("li", "", "Double-click a text to edit it with bullets, bold and links."), h("li", "", "Replace layout keeps your text and pictures. Undo (⌘Z) brings back anything."));
  p.append(how);
  p.append(h("h3", "v3-h", "How the work goes"));
  const flow = h("ol", "v3-needs");
  flow.append(h("li", "", "Editor: creates the task and picks the designer."), h("li", "", "Designer: adds the sections, writes, then sends to the UX writer."), h("li", "", "UX writer: suggests better wording, then sends back to the designer or on to the editor."), h("li", "", "Designer: accepts or rejects each suggestion."), h("li", "", "Editor: approves and sends the guideline to AEM."));
  p.append(flow);
  const links = h("div", "row");
  const a = h("a", "", "Open the full manual") as HTMLAnchorElement; a.href = "./help.html"; a.target = "_blank"; a.rel = "noopener";
  links.append(a, btn("Show the tour again", () => { document.body.classList.remove("drawer-open"); startTour(true); }, "small"));
  p.append(links);
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement; if (t.closest?.("[contenteditable=true], input, textarea, select, dialog")) return;
  if (onLanding) return; e.preventDefault(); openHelp();
});

// ---------- first-time tour ----------
const TOUR = [
  { sel: "#guide", title: "This line tells you the next step", text: "It shows how many steps are done and what to add next. Click the blue button to add the next section." },
  { sel: "#onpage-list", title: "The map of your guideline", text: "All 12 sections in their order. Grey ones come later. Click a section to go to it." },
  { sel: "#content .sec h2, .v3-start .primary", title: "Click a section to change it", text: "A menu opens: add parts, add another type or state, remove a part, or replace the layout. Your text is kept." },
  { sel: ".v3-help", title: "Help at any moment", text: "Click Guide (or press ?) to see the full structure and what each section needs." },
];
function startTour(force = false) {
  if (!force && store.get("v3tour") === "done") return;
  if (onLanding || !model || readOnly() || isWriter()) return;
  let i = 0;
  const box = h("div", "v3-tour"); box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Tour");
  const end = () => { box.remove(); document.querySelectorAll(".tour-on").forEach((x) => x.classList.remove("tour-on")); store.set("v3tour", "done"); };
  const show = () => {
    document.querySelectorAll(".tour-on").forEach((x) => x.classList.remove("tour-on"));
    const s = TOUR[i]; const target = document.querySelector<HTMLElement>(s.sel);
    box.replaceChildren(h("span", "v3-kicker", `${i + 1} of ${TOUR.length}`), h("h3", "", s.title), h("p", "", s.text));
    const row = h("div", "row"); row.append(btn("Skip tour", end, "small"), btn(i < TOUR.length - 1 ? "Next" : "Done", () => { if (++i >= TOUR.length) end(); else show(); }, "small primary")); box.append(row);
    if (target) { target.classList.add("tour-on"); target.scrollIntoView({ block: "nearest" }); }
    const r = target?.getBoundingClientRect(); const w = 320;
    box.style.left = `${r ? Math.max(12, Math.min(r.left, innerWidth - w - 12)) : (innerWidth - w) / 2}px`;
    box.style.top = `${r ? (r.bottom + 12 + 180 < innerHeight ? r.bottom + 12 : Math.max(12, r.top - 200)) : innerHeight / 3}px`;
  };
  document.body.append(box); show();
}

// ---------- v3: what the others changed, and where ----------
// "Since" = your last hand-off of this version (Assign / Send), else your last visit of it.
let changesOn = false, chgIdx = 0, bannerHidden = "", sinceOverride = "";
interface Chg { key: string; who: string; time: string; what: string; label: string; section: string; old: string; new: string; sug: boolean }
const seenKey = () => `v3seenv:${ghLogin || "guest"}:${slug}:${version}`;
function sinceFor(): { time: string; why: string } {
  if (sinceOverride) return { time: sinceOverride, why: `since your last visit on ${when(sinceOverride)}` };
  const mine = (review.state.signoffs ?? []).filter((x) => x.role === roleNow()).pop();
  if (mine) return { time: mine.time, why: `since you sent it on ${when(mine.time)}` };
  const seen = store.get(seenKey()); if (seen) return { time: seen, why: `since your last visit on ${when(seen)}` };
  return { time: "", why: "" };
}
const VERB: Record<string, string> = { edit: "changed", suggestion: "suggested", fix: "fixed", restore: "brought back", image: "replaced a picture in", structure: "changed the structure of" };
function othersChanges(): Chg[] {
  const { time } = sinceFor(); if (!time) return [];
  const mine = me();
  const hs: Chg[] = review.history.filter((x) => x.time > time && x.author !== mine && x.kind !== "assign" && x.key && !x.key.startsWith("step:"))
    .map((x) => ({ key: x.key, who: x.author, time: x.time, what: x.kind === "structure" ? x.new : VERB[x.kind] ?? "changed", label: x.label, section: x.section, old: x.old, new: x.new, sug: false }));
  const ss: Chg[] = review.suggestions.filter((x) => x.time > time && x.author !== mine)
    .map((x) => ({ key: x.key, who: x.author, time: x.time, what: x.status === "open" ? "suggested new text for" : `suggested new text (${x.status} by the designer) for`, label: x.label, section: x.section, old: x.old, new: x.new, sug: true }));
  // The editor needs only the text suggestions (old and new wording, open or decided by the designer), not every small
  // edit, move or delete. Those stay in the side panel (Suggestions tab, "Changes by others").
  if (roleNow() === "editor") return ss.sort((a, b) => a.time.localeCompare(b.time));
  return [...hs, ...ss].sort((a, b) => a.time.localeCompare(b.time));
}
/** The element on the page for a change key (a text, a heading, a block or a section). */
function chgEl(key: string): HTMLElement | null {
  const id = key.split(":")[0];
  return document.querySelector<HTMLElement>(`#content [data-key="${CSS.escape(key)}"]`)
    ?? (key.endsWith(":section") ? document.querySelector<HTMLElement>(`#content [data-key="${CSS.escape(`${id}:title`)}"]`) : null)
    ?? document.querySelector<HTMLElement>(`#content [data-bid="${CSS.escape(id)}"]`)
    ?? (key.endsWith(":alt") ? document.querySelector<HTMLElement>(`#content [data-bid="${CSS.escape(id)}"]`) : null);
}
function changeCounts(): Map<string, number> {
  const m = new Map<string, number>(); if (!model) return m;
  for (const c of othersChanges()) {
    const id = c.key.split(":")[0]; const h2 = B.sectionIndex(model, id) >= 0 ? h2IdOf({ sid: id }) : B.findBlock(model, id) ? h2IdOf({ bid: id }) : "";
    if (h2) m.set(h2, (m.get(h2) ?? 0) + 1);
  }
  return m;
}
function changesBanner(): HTMLElement {
  const b = h("div", "v3-banner"); b.hidden = true;
  if (!model || !version) return b;
  const list = othersChanges(); if (!list.length || bannerHidden === `${slug}:${version}`) return b;
  const { why } = sinceFor(); const people = [...new Set(list.map((x) => x.who))];
  const nEdit = list.filter((x) => !x.sug).length, nSug = list.filter((x) => x.sug).length;
  const parts = [nEdit ? `${nEdit} change${nEdit === 1 ? "" : "s"}` : "", nSug ? `${nSug} suggestion${nSug === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  const t = h("p", ""); t.append(h("strong", "", people.join(", ")), document.createTextNode(` made ${parts} ${why}.`));
  const row = h("div", "row");
  row.append(btn(changesOn ? "Hide the marks" : "Show where", () => { changesOn = !changesOn; chgIdx = 0; renderPage(); if (changesOn) goChange(0); }, "small primary"), btn("Close", () => { bannerHidden = `${slug}:${version}`; changesOn = false; renderPage(); }, "small"));
  b.append(h("span", "v3-ico", ""), t, row); b.querySelector(".v3-ico")!.innerHTML = svg("eye", 20); b.hidden = false; return b;
}
const chgBar = h("div", "v3-chgbar"); chgBar.hidden = true; chgBar.setAttribute("role", "status"); document.body.append(chgBar);
function renderChangesBar() {
  document.querySelectorAll(".v3-chg").forEach((x) => { x.classList.remove("v3-chg", "v3-chg-now"); x.removeAttribute("data-who"); });
  const list = changesOn ? othersChanges() : []; chgBar.hidden = !list.length || onLanding;
  if (!list.length) return;
  for (const c of list) { const el = chgEl(c.key); if (el) { el.classList.add("v3-chg"); el.dataset.who = `${c.who} · ${when(c.time)}`; } }
  chgIdx = Math.min(chgIdx, list.length - 1); const c = list[chgIdx];
  chgBar.replaceChildren();
  const txt = h("div", "v3-ct"); txt.append(h("strong", "", `Change ${chgIdx + 1} of ${list.length}`), h("span", "", ` · ${c.who} ${c.what}${c.label === "Structure" ? "" : ` ${c.label.toLowerCase()}`} · ${c.section} · ${when(c.time)}`));
  if (!c.key.endsWith(":section") && !c.key.endsWith(":block") && (c.old || c.new)) { const d = h("div", "v3-cd"); const f = F.get(c.key); d.append(diffNode(toText(c.old, f?.kind ?? "plain"), toText(c.new, f?.kind ?? "plain"))); txt.append(d); }
  const prev = btn("Previous", () => goChange(chgIdx - 1), "small"), next = btn("Next", () => goChange(chgIdx + 1), "small primary");
  prev.disabled = chgIdx === 0; next.disabled = chgIdx === list.length - 1;
  const hide = btn("", () => { changesOn = false; renderPage(); }, "small v3-x") as HTMLButtonElement; hide.innerHTML = svg("close", 18); hide.title = "Hide the changes"; hide.setAttribute("aria-label", "Hide the changes");
  chgBar.append(txt, prev, next, hide);
}
function goChange(i: number) {
  const list = othersChanges(); if (!list.length) return; chgIdx = Math.max(0, Math.min(i, list.length - 1)); renderChangesBar();
  const el = chgEl(list[chgIdx].key); document.querySelectorAll(".v3-chg-now").forEach((x) => x.classList.remove("v3-chg-now"));
  if (el) { el.classList.add("v3-chg-now"); el.scrollIntoView({ block: "center", behavior: "smooth" }); } else toast("This change is in a part that was removed later.", "err");
}

// ---------- v3: suggestions: reason and replies ----------
function sugBody(sg: Sug, kind: Kind): Node {
  const f = document.createDocumentFragment(); f.append(diffNode(toText(sg.old, kind), toText(sg.new, kind)));
  if (sg.reason) f.append(h("div", "v3-why", `Why: ${sg.reason}`));
  if (sg.replies?.length) f.append(commentsEl(sg.id, sg.replies));
  return f;
}
function askText(title: string, label: string, value = ""): Promise<string | null> {
  return new Promise((resolve) => {
    const d = document.createElement("dialog"); d.className = "gate v3-ask";
    const ta = h("textarea") as HTMLTextAreaElement; ta.rows = 3; ta.value = value; ta.setAttribute("aria-label", label);
    const end = (v: string | null) => { d.close(); d.remove(); resolve(v); };
    const row = h("div", "row"); row.append(btn("Cancel", () => end(null), "small"), btn("Save", () => end(ta.value.trim()), "small primary"));
    d.append(h("h3", "", title), h("label", "muted", label), ta, row); d.addEventListener("cancel", () => end(null));
    document.body.append(d); d.showModal(); ta.focus();
  });
}
async function noteOnSuggestion(id: string, what: "reply" | "reason") {
  const sg = review.suggestions.find((x) => x.id === id); if (!sg) return;
  const v = await askText(what === "reply" ? "Reply to the suggestion" : "Why this change?", what === "reply" ? "Your reply. The UX writer and the editor see it." : "A short reason, for example: Shorter. Style guide. Clearer verb.", what === "reason" ? sg.reason ?? "" : "");
  if (v === null || (what === "reply" && !v)) return;
  recordNow(() => { if (what === "reason") sg.reason = v || undefined; else (sg.replies ??= []).push({ by: me(), role: roleNow(), time: now(), text: v }); });
  renderPage(); renderSide(); save();
}

// ---------- v3 home: "Since your last visit" and "Suggestions and edits" ----------
const SIGN_SAID: Record<string, string> = { "assign-designer": "sent to the designer", "assign-writer": "moved to With UX writer", "assign-editor": "moved to In editor review", "assign-back": "taken back", sent: "sent to UX writer", "to-writer": "sent to UX writer", "to-editor": "sent to editor", returned: "returned to designer", back: "sent back to designer", approved: "approved", uploaded: "uploaded to AEM" };
interface FeedItem { slug: string; title: string; v: string; who: string; time: string; text: string; where: string; key: string; mine: boolean; kind: "new" | "move" | "edit" | "sug" }
let feedItems: FeedItem[] = [], homeVersions: string[] = [];
// The tasks that wait for this role now (designer / UX writer start screen).
let homeTasks: { slug: string; title: string; v: string; stage: Stage; edits: number; sugs: number; open: number; times: string[] }[] = [];
const homeSeenKey = () => `v3seen:${ghLogin || "guest"}`;
function readHomeSeen(): { time: string; versions: string[] } | null { try { return JSON.parse(store.get(homeSeenKey()) || "null"); } catch { return null; } }
function markHomeSeen() { if (homeVersions.length) store.set(homeSeenKey(), JSON.stringify({ time: now(), versions: homeVersions })); }
const reviewCache = new Map<string, Promise<{ history: Hist[]; suggestions: Sug[] }>>();
function reviewOf(s: string, bv: string) {
  const k = `${s}|${bv}`; let p = reviewCache.get(k);
  if (!p) {
    const base = `${gh.rawBase(gh.branchName(bv, s))}/content/${s}/review`;
    const get = (f: string) => fetch(`${base}/${f}`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    p = Promise.all([get("history.json"), get("suggestions.json")]).then(([history, suggestions]) => ({ history, suggestions })); reviewCache.set(k, p);
  }
  return p;
}
async function feedCollect(g: { slug: string; title: string }, vs: string[], sts: State[]) {
  const myName = me(), role = roleNow();
  await Promise.all(vs.map(async (v, i) => {
    const st = sts[i]; const stage = stageOf(st); const id = `${g.slug}/${v}`; homeVersions.push(id);
    const rv = await reviewOf(g.slug, v);
    const mine = role === "editor" || roleOfStage(stage) === role || rv.history.some((x) => x.author === myName) || (st.signoffs ?? []).some((x) => x.name === myName);
    const dv = toDisplayVersion(v); const base = { slug: g.slug, title: g.title, v, mine };
    if (myRoles().length && (role === "editor" || roleOfStage(stage) === role)) {
      const others = rv.history.filter((x) => x.author !== myName && x.kind !== "assign" && x.key && !x.key.startsWith("step:"));
      const sg = rv.suggestions.filter((x) => x.author !== myName);
      homeTasks.push({ slug: g.slug, title: g.title, v, stage, edits: others.length, sugs: sg.length, open: rv.suggestions.filter((x) => x.status === "open").length, times: [...others, ...sg].map((x) => x.time) });
    }
    const first = (st.signoffs ?? [])[0]?.time ?? rv.history[0]?.time ?? "";
    feedItems.push({ ...base, who: (st.signoffs ?? [])[0]?.name ?? "", time: first, text: `${g.title} ${dv} is new · ${STATUS[stage] ?? stage}`, where: "", key: "", kind: "new" });
    for (const sg of st.signoffs ?? []) feedItems.push({ ...base, who: sg.name, time: sg.time, text: `${g.title} ${dv}: ${SIGN_SAID[sg.action] ?? sg.action}`, where: "", key: "", kind: "move" });
    for (const x of rv.history) if (x.kind !== "assign" && x.key && !x.key.startsWith("step:")) feedItems.push({ ...base, who: x.author, time: x.time, text: x.kind === "structure" ? x.new : x.kind === "image" ? "replaced a picture" : `${VERB[x.kind] ?? "changed"} ${x.label.toLowerCase()}${x.old || x.new ? `: ${snippet(x.old, x.new)}` : ""}`, where: `${g.title} ${dv} · ${x.section}`, key: x.key, kind: "edit" });
    for (const x of rv.suggestions) feedItems.push({ ...base, who: x.author, time: x.time, text: `suggested for ${x.label.toLowerCase()}: ${snippet(x.old, x.new)}${x.status !== "open" ? ` (${x.status}${x.by ? ` by ${x.by}` : ""})` : ""}`, where: `${g.title} ${dv} · ${x.section}`, key: x.key, kind: "sug" });
  }));
}
/** Only the words that changed, with a few words around them: “…old words…” → “…new words…”. */
function snippet(oldH: string, newH: string): string {
  const a = plain(oldH), b = plain(newH);
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let e = 0; while (e < a.length - p && e < b.length - p && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const from = Math.max(0, a.lastIndexOf(" ", Math.max(0, p - 12)) + 1);
  const part = (t: string) => { const end = t.length - e; const to = Math.min(t.length, (t.indexOf(" ", end + 8) + 1 || t.length + 1) - 1); const x = t.slice(from, Math.max(to, end)); return `${from > 0 ? "…" : ""}${cut(x, 60)}${to < t.length ? "…" : ""}`; };
  if (!a) return `added “${cut(b, 60)}”`; if (!b) return `removed “${cut(a, 60)}”`;
  return `“${part(a)}” → “${part(b)}”`;
}
function feedRow(x: FeedItem, showWhere: boolean): HTMLElement {
  const li = h("li", `v3-fi k-${x.kind}`); const a = h("a", "") as HTMLAnchorElement; a.href = `#/${x.v}/${x.slug}`;
  a.addEventListener("click", () => { if (x.key) store.set("v3jump", x.key); });
  const top = h("span", "v3-fwho"); top.append(h("strong", "", x.who || "Someone"), h("span", "muted", ` · ${x.time ? when(x.time) : ""}`));
  if (x.who || x.time) a.append(top); a.append(h("span", "v3-ftext", x.text)); if (showWhere && x.where) a.append(h("span", "v3-fwhere muted", x.where));
  li.append(a); return li;
}
/** Opens a task from the start screen: the Suggestions tab, and the marks on what is new since the last visit. */
function openFromHome(since: string) { store.set("v3tab", "history"); store.set("v3since", since); }
/** One task line: name, version, status → counts, "N new", Open. */
function taskRow(t: typeof homeTasks[number], since: string, onlyNew: boolean): HTMLElement {
  const li = h("li", "v3-ti"); const a = h("a", "") as HTMLAnchorElement; a.href = `#/${t.v}/${t.slug}`;
  a.addEventListener("click", () => openFromHome(since));
  const n = since ? t.times.filter((x) => x > since).length : 0;
  const parts: string[] = onlyNew ? [n ? `${n} new change${n === 1 ? "" : "s"} or suggestion${n === 1 ? "" : "s"}` : "new version"] : [`${t.edits} change${t.edits === 1 ? "" : "s"}`, `${t.sugs} suggestion${t.sugs === 1 ? "" : "s"}${t.open ? ` (${t.open} open)` : ""}`];
  // The text is one block that wraps inside itself. "Open" always stays at the right, on the same line as the name.
  const main = h("span", "v3-tmain");
  // The editor sees where each task is (With designer, With UX writer...): it is written under the name.
  // The designer and the UX writer only see their own tasks, so no status.
  const nameCol = h("span", "v3-tcol"); nameCol.append(h("span", "v3-tname", `${t.title} ${toDisplayVersion(t.v)}`));
  if (onlyNew) nameCol.append(h("span", "muted v3-tstat", STATUS[t.stage] ?? t.stage));
  main.append(nameCol);
  const tc = h("span", "v3-tc"); parts.forEach((x) => tc.append(h("span", "v3-tg", x))); if (n && !onlyNew) tc.append(h("span", "v3-tnew", `${n} new`));
  main.append(tc);
  a.append(main, h("span", "v3-topen", "Open")); li.append(a); return li;
}
/** Editor: "Since your last visit" = only the tasks with new changes or suggestions, with a counter and a link. */
function renderSinceTasks(box: HTMLElement) {
  const seen = readHomeSeen();
  box.replaceChildren(h("h2", "ws-h", "Since your last visit"));
  // Nothing new (or the first visit in this browser): the box is not shown at all.
  const list = seen ? homeTasks.filter((t) => t.times.some((x) => x > seen.time) || !seen.versions.includes(`${t.slug}/${t.v}`)) : [];
  box.hidden = !seen || !list.length; if (!seen || !list.length) return;
  const ul = h("ul", "v3-tlist"); for (const t of list.sort((a, b) => a.title.localeCompare(b.title))) ul.append(taskRow(t, seen.time, true)); box.append(ul);
}
/** Designer and UX writer: one line per task. "Expandable Text 1.161 → 5 changes · 2 suggestions (1 open)". */
function renderTaskPreview(box: HTMLElement) {
  const seen = readHomeSeen();
  box.replaceChildren(h("h2", "ws-h", "Your tasks"));
  if (!homeTasks.length) { box.append(h("p", "muted", "No task for you now. The editor gives you the next task.")); return; }
  const ul = h("ul", "v3-tlist");
  for (const t of homeTasks.sort((a, b) => a.title.localeCompare(b.title))) ul.append(taskRow(t, seen?.time ?? "", false));
  box.append(ul);
}
function renderFeed(sinceBox: HTMLElement, editsBox: HTMLElement, isEd: boolean) {
  const seen = readHomeSeen(); const mine = feedItems.filter((x) => isEd || x.mine);
  sinceBox.replaceChildren(h("h2", "ws-h", "Since your last visit"));
  if (!seen) sinceBox.append(h("p", "muted", "This is your first visit in this browser. From now on, this list shows what is new and what moved since you were here."));
  else {
    const items = mine.filter((x) => (x.kind === "new" && !seen.versions.includes(`${x.slug}/${x.v}`)) || (x.kind === "move" && x.time > seen.time));
    // Many edits in one version: one line with the count, not one line per edit.
    const edits = new Map<string, { n: number; who: Set<string>; x: FeedItem }>();
    for (const x of mine.filter((y) => (y.kind === "edit" || y.kind === "sug") && y.time > seen.time && y.who !== me())) { const k = `${x.slug}/${x.v}`; const e = edits.get(k) ?? { n: 0, who: new Set<string>(), x }; e.n++; e.who.add(x.who); edits.set(k, e); }
    const ul = h("ul", "v3-flist");
    for (const x of items.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 12)) ul.append(feedRow(x, false));
    for (const e of edits.values()) ul.append(feedRow({ ...e.x, kind: "edit", key: "", who: [...e.who].join(", "), text: `${e.x.title} ${toDisplayVersion(e.x.v)}: ${e.n} change${e.n === 1 ? "" : "s"} and suggestion${e.n === 1 ? "" : "s"}` }, false));
    if (!ul.children.length) sinceBox.append(h("p", "muted", `Nothing new since ${when(seen.time)}.`)); else sinceBox.append(ul);
  }
  editsBox.replaceChildren(h("h2", "ws-h", "Suggestions and edits"));
  const list = mine.filter((x) => x.kind === "edit" || x.kind === "sug").sort((a, b) => b.time.localeCompare(a.time));
  if (!list.length) { editsBox.append(h("p", "muted", "No suggestions or edits yet.")); return; }
  editsBox.append(h("p", "muted v3-sub", "Who changed what, and where. Click one to open the page at that place."));
  const ul = h("ul", "v3-flist"); let shown = 6;
  const draw = () => { ul.replaceChildren(...list.slice(0, shown).map((x) => feedRow(x, true))); more.hidden = shown >= list.length; };
  const more = btn("Show more", () => { shown += 10; draw(); }, "small"); editsBox.append(ul, more); draw();
}

// ---------- v3 editor wizards: one question per screen, Back and Next ----------
interface WStep { label: string; build(body: HTMLElement, update: () => void): void; ok(): true | string }
function wizard(host: HTMLElement, steps: WStep[], finishLabel: () => string, finish: () => Promise<void>) {
  let i = 0;
  const bar3 = h("ol", "v3-wbar"), body = h("div", "v3-wbody"), hint = h("p", "v3-whint muted"), foot = h("div", "v3-wfoot");
  host.replaceChildren(bar3, body, hint, foot);
  const back = btn("Back", () => { if (i > 0) { i--; draw(); } }, "small"), next = btn("Next", async () => {
    if (steps[i].ok() !== true) return;
    if (i < steps.length - 1) { i++; draw(); return; }
    next.disabled = true; next.textContent = "Working…";
    try { await finish(); } catch (e) { toast((e as Error).message, "err"); next.disabled = false; next.textContent = finishLabel(); }
  }, "go");
  foot.append(back, next);
  const update = () => { const r = steps[i].ok(); next.disabled = r !== true; hint.textContent = r === true ? "" : r; if (i === steps.length - 1) next.textContent = finishLabel(); };
  const draw = () => {
    bar3.replaceChildren(...steps.map((s, k) => { const li = h("li", k < i ? "done" : k === i ? "now" : ""); li.append(h("span", "v3-wn", String(k + 1)), h("span", "", s.label)); return li; }));
    body.replaceChildren(h("h3", "v3-wq", steps[i].label)); steps[i].build(body, update);
    back.hidden = i === 0; next.textContent = i === steps.length - 1 ? finishLabel() : "Next"; update();
    body.querySelector<HTMLElement>("input, select, textarea, button")?.focus();
  };
  draw();
}
function ownerStep(o: { owner: string; note: string }, what: string): WStep {
  return {
    label: "Owner",
    build(body, update) {
      body.append(h("p", "muted", `Who works on ${what}? The designer gets the task and an email.`));
      const sel = h("select") as HTMLSelectElement; sel.id = "w-owner"; const other = h("input") as HTMLInputElement; other.type = "text"; other.placeholder = "Name of the designer"; other.hidden = true;
      sel.replaceChildren(...(team.designer ?? []).map((l) => new Option(team.people?.[l.toLowerCase()] || l, team.people?.[l.toLowerCase()] || l)), new Option("Someone else…", "")); if (!o.owner) o.owner = sel.value; else if (![...sel.options].some((x) => x.value === o.owner)) { sel.value = ""; other.hidden = false; other.value = o.owner; } if (!sel.value) other.hidden = false; setTimeout(update, 0);
      sel.addEventListener("change", () => { other.hidden = !!sel.value; o.owner = sel.value || other.value.trim(); update(); });
      other.addEventListener("input", () => { o.owner = other.value.trim(); update(); });
      const note = h("textarea") as HTMLTextAreaElement; note.rows = 3; note.id = "w-note"; note.placeholder = "What is new, for example: add the new size S, fix the Do and Don't lists."; note.value = o.note;
      note.addEventListener("input", () => { o.note = note.value.trim(); });
      body.append(labelled(ROLE_NAMES.designer, sel), other, labelled("What is new (the designer sees it)", note));
    },
    ok: () => (o.owner ? true : "Pick the designer."),
  };
}
async function assignNew(owner: string, note: string, text: string) {
  review.state.note = note || undefined; review.state.assignee = (team.designer ?? []).find((l) => (team.people?.[l.toLowerCase()] || l) === owner) || undefined; renderPage();
  await startVersion({ ...readTeam(), designer: owner }, text);
  if (gh.getToken()) await assignTo("designer", false);
  else toast(`${text}. It is kept in this browser. Paste your GitHub token and click Save, then use Assign.`, "ok");
}
function newVersionWizard(host: HTMLElement) {
  const o = { slug: "", from: "", v: "", owner: "", note: "", versions: [] as string[], pub: "" };
  const known = () => o.versions.includes(toBranchVersion(o.v));
  wizard(host, [
    {
      label: "Guideline",
      build(body, update) {
        body.append(h("p", "muted", "Which guideline gets a new version?"));
        const q = h("input") as HTMLInputElement; q.type = "search"; q.placeholder = "Search guidelines"; q.id = "w-g-search";
        const list = h("div", "v3-wlist");
        const draw = () => {
          list.replaceChildren();
          for (const g of guidelines.filter((x) => !x.draft && (!q.value || x.title.toLowerCase().includes(q.value.toLowerCase()))).sort((a, b) => a.title.localeCompare(b.title))) {
            const l = h("label", `v3-wopt${o.slug === g.slug ? " on" : ""}`); const r = h("input") as HTMLInputElement; r.type = "radio"; r.name = "w-g"; r.checked = o.slug === g.slug;
            r.addEventListener("change", () => { o.slug = g.slug; o.from = ""; o.v = ""; draw(); update(); void Promise.all([versionsOf(g.slug), publishedOf(g.slug)]).then(([vs, pub]) => { o.versions = vs; o.pub = pub; }); });
            l.append(r, h("span", "", g.title)); list.append(l);
          }
          if (!list.children.length) list.append(h("p", "muted", "No guideline with this name. For a new one, use New guideline."));
        };
        q.addEventListener("input", draw); body.append(q, list); draw();
      },
      ok: () => (o.slug ? true : "Pick a guideline."),
    },
    {
      label: "Start from",
      build(body, update) {
        body.append(h("p", "muted", "The new version starts as a copy of this one. The published version is the usual choice."));
        const list = h("div", "v3-wlist"); body.append(list);
        const draw = async () => {
          const [vs, pub] = await Promise.all([versionsOf(o.slug), publishedOf(o.slug)]); o.versions = vs; o.pub = pub;
          list.replaceChildren();
          const opt = (val: string, text: string, sub: string) => { const l = h("label", `v3-wopt${o.from === val ? " on" : ""}`); const r = h("input") as HTMLInputElement; r.type = "radio"; r.name = "w-from"; r.checked = o.from === val; r.addEventListener("change", () => { o.from = val; void draw(); update(); }); const t = h("span", ""); t.append(h("strong", "", text), h("span", "muted", sub)); l.append(r, t); list.append(l); };
          opt("", `Published ${pub || ""}`.trim(), " · on the portal now (recommended)");
          for (const v of [...vs].sort(newestFirst)) opt(v, `${toDisplayVersion(v)} update`, " · work in progress");
        };
        void draw();
      },
      ok: () => true,
    },
    {
      label: "New version",
      build(body, update) {
        body.append(h("p", "muted", "Type the number of the new version, or pick one from the list."));
        const inp = h("input") as HTMLInputElement; inp.type = "text"; inp.id = "w-version"; inp.placeholder = "for example 1.163"; inp.value = o.v;
        // The next number after the newest version of this guideline (published or in work).
        if (!o.v) { const all = [...o.versions, ...(o.pub ? [toBranchVersion(o.pub)] : [])].sort(newestFirst); if (all[0]) { const [x, y] = vParts(all[0]); o.v = `${x}.${y + 1}`; inp.value = o.v; } else void suggestVersion(o.slug).then((v) => { if (!o.v) { o.v = v; inp.value = v; update(); } }); }
        inp.addEventListener("input", () => { o.v = inp.value.trim().replace(/^v/i, ""); update(); });
        const chips = h("div", "v3-chips");
        if (o.versions.length) { chips.append(h("span", "muted", "Versions that exist: ")); for (const v of [...o.versions].sort(newestFirst)) chips.append(btn(toDisplayVersion(v), () => { o.v = toDisplayVersion(v); inp.value = o.v; update(); }, "small chip")); }
        body.append(labelled("Version", inp), chips);
      },
      ok: () => !isVersion(o.v) ? "Type the version as numbers with a dot, for example 1.163." : o.pub && toBranchVersion(o.pub) === toBranchVersion(o.v) ? `${o.v} is the published version. Use the next number.` : true,
    },
    ownerStep(o, "this version"),
  ], () => (known() ? `Open ${o.v}` : "Create and assign"), async () => {
    const bv = toBranchVersion(o.v);
    if (known()) { toast(`Version ${o.v} exists already. It is opened.`, "ok"); location.hash = `#/${bv}/${o.slug}`; return; }
    history.replaceState(null, "", `#/${bv}/${o.slug}`);
    await load(o.slug, bv, true, o.from ? gh.branchName(o.from, o.slug) : gh.MAIN);
    await assignNew(o.owner, o.note, `Started ${o.v}`);
  });
}
/** The next release number: from the versions on GitHub, else one after the newest published guideline. */
async function nextRelease(): Promise<string> {
  const v = await suggestVersion(""); if (v) return v;
  const pubs = (await Promise.all(guidelines.filter((g) => !g.draft).map((g) => publishedOf(g.slug)))).filter((x) => isVersion(x)).map(toBranchVersion).sort(newestFirst);
  if (!pubs[0]) return ""; const [a, b] = vParts(pubs[0]); return `${a}.${b + 1}`;
}
function newGuidelineWizard(host: HTMLElement) {
  const o = { name: "", v: "", owner: "", note: "" };
  wizard(host, [
    {
      label: "Name",
      build(body, update) {
        body.append(h("p", "muted", "The name of the component, as on the portal."));
        const inp = h("input") as HTMLInputElement; inp.type = "text"; inp.id = "w-name"; inp.placeholder = "for example Rating Indicator"; inp.value = o.name;
        const addr = h("p", "muted v3-addr");
        const show = () => { addr.textContent = o.name ? `Address: ${slugOf(o.name)}` : ""; };
        inp.addEventListener("input", () => { o.name = inp.value.trim(); show(); update(); }); show();
        body.append(labelled("Name", inp), addr);
      },
      ok: () => !o.name ? "Type the name." : !/[a-z]/i.test(o.name) ? "Use a name with letters." : !slugOf(o.name) ? "Use letters or numbers." : guidelines.some((g) => g.slug === slugOf(o.name)) ? `“${o.name}” exists already. Use New version of a guideline.` : true,
    },
    {
      label: "Version",
      build(body, update) {
        body.append(h("p", "muted", "The release the guideline is for."));
        const inp = h("input") as HTMLInputElement; inp.type = "text"; inp.id = "w-gversion"; inp.placeholder = "for example 1.163"; inp.value = o.v;
        if (!o.v) void nextRelease().then((v) => { if (!o.v && v) { o.v = v; inp.value = v; update(); } });
        inp.addEventListener("input", () => { o.v = inp.value.trim().replace(/^v/i, ""); update(); });
        body.append(labelled("Version", inp), h("p", "muted v3-addr", "The next release number is filled in. Change it if needed."));
      },
      ok: () => (isVersion(o.v) ? true : "Type the version as numbers with a dot, for example 1.163."),
    },
    ownerStep(o, "the new guideline"),
  ], () => "Create and assign", async () => {
    await createGuideline({ name: o.name, slug: "", version: o.v, mode: "guided", copySlug: "", copyVersion: "", files: [] });
    await assignNew(o.owner, o.note, `Created ${o.v}`);
  });
}
