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

type Kind = "html" | "inline" | "plain";
interface Field { key: string; kind: Kind; label: string; section: string; where: string; get(): string; set(v: string): void }
interface Sug { id: string; key: string; label: string; section: string; old: string; new: string; author: string; time: string; status: "open" | "accepted" | "rejected"; by?: string; byTime?: string }
interface Hist { key: string; label: string; section: string; old: string; new: string; author: string; time: string; kind: "edit" | "suggestion" | "fix" | "restore" | "image" | "structure"; acceptedBy?: string }
interface Sign { role: string; name: string; action: string; time: string }
type Stage = "draft" | "writer" | "designer" | "editor" | "approved" | "uploaded";
interface State { dismissed?: { by: string; role: string; time: string }; aiDone?: string[]; status?: Stage; lastCheck?: { by: string; role: string; time: string; errors: number; hints: number; fixes: number; copilot: string; skipped?: boolean; ai?: { errors: number; hints: number; model: string; time: string } }; jira?: string; signoffs?: Sign[]; pr?: { number: number; url: string } }

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const h = (tag: string, cls = "", text = ""): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const store = { get: (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };
const now = () => new Date().toISOString();
const when = (t: string) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const uid = () => Math.random().toString(36).slice(2, 10);

// Where this update lives on GitHub. "main" until the first save creates update/<slug>.
let branch = gh.MAIN, version = "", docRef: any = {}, dirty = false;
// Link to the last saved change on this branch. It is kept after a reload.
let lastCommitUrl = "";
// Result of the final check (rules and writing patterns) that GitHub runs after the editor approves.
let finalCheck: gh.CheckResult | null = null, finalTimer = 0;
// AI check (Claude) in the background: the report the GitHub Action saved on the version branch.
interface AiFinding { where: string; severity: "error" | "hint"; problem: string; original: string; fix: string }
interface AiReport { time: string; model: string; errors: number; hints: number; dropped?: number; findings: AiFinding[] }
let aiReport: AiReport | null = null, aiTimer = 0;
let aiState: { phase: "none" | "running" | "done" | "failed"; msg?: string; url?: string } = { phase: "none" };
type LastCheck = NonNullable<State["lastCheck"]>;
const lcErr = (lc: LastCheck) => lc.errors + (lc.ai?.errors ?? 0);
const lcHints = (lc: LastCheck) => lc.hints + (lc.ai?.hints ?? 0);
const aiKey = (f: AiFinding) => `${f.original}→${f.fix}`;
async function refreshFinalCheck(): Promise<void> {
  try { finalCheck = await gh.finalCheck(slug); } catch (e) { finalCheck = { state: "error", description: (e as Error).message }; }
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
let F = new Map<string, Field>(), findings: Finding[] = [], tab = store.get("tab") || "checks", selKey = "", before = "", imgBust = Date.now();

// Rules and writing checks. The same code runs in GitHub Actions as the final check.
function allFindings(): Finding[] { return [...auditModel(model, rules), ...patternFindings(model)]; }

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
    if (n.nodeType === 3) return esc((n.nodeValue ?? "").replace(/\u00a0/g, " "));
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
  doc.body.querySelectorAll("li").forEach((li) => { li.prepend("• "); li.append("\n"); });
  doc.body.querySelectorAll("p").forEach((p) => p.append("\n"));
  doc.body.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
  return (doc.body.textContent ?? "").replace(/\n+$/, "");
}
const serialize = (el: HTMLElement, kind: Kind) => kind === "plain" ? (el.textContent ?? "").replace(/\s+/g, " ").trim() : clean(el.innerHTML, kind === "inline");

// Word diff: old words struck through, new words marked.
function diffNode(a: string, b: string): DocumentFragment {
  const A = a.split(/(\s+)/).filter(Boolean), B = b.split(/(\s+)/).filter(Boolean), n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const f = document.createDocumentFragment(); let i = 0, j = 0;
  const put = (tag: string, t: string) => { const last = f.lastChild as HTMLElement | null; if (tag && last?.nodeName.toLowerCase() === tag) last.textContent += t; else if (!tag && last?.nodeType === 3) last.nodeValue += t; else f.append(tag ? h(tag, "", t) : document.createTextNode(t)); };
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { put("", A[i]); i++; j++; }
    // Old words first (struck through), then the new words, the way tracked changes read.
    else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) put("del", A[i++]);
    else put("ins", B[j++]);
  }
  return f;
}

// ---------- the article ----------
const locked = () => review.state.status === "uploaded" || review.state.status === "approved";
const openSug = (key: string) => review.suggestions.find((s) => s.key === key && s.status === "open");
function fieldEl(key: string, tag: string, ph = ""): HTMLElement {
  const f = F.get(key)!; const sug = openSug(key);
  const el = h(tag); el.dataset.key = key; el.dataset.tag = tag; el.dataset.ph = ph;
  if (sug) {
    el.classList.add("sug");
    const t = h("div", "txt"); t.append(diffNode(toText(sug.old, f.kind), toText(sug.new, f.kind)));
    const meta = h("div", "meta"); meta.append(h("span", "", `Suggested by ${sug.author} · ${when(sug.time)}`));
    const role = $<HTMLSelectElement>("#role").value;
    if (role === "designer") {
      const ok = h("button", "small ok", "Accept"); ok.dataset.act = "accept"; ok.dataset.id = sug.id;
      const no = h("button", "small", "Reject"); no.dataset.act = "reject"; no.dataset.id = sug.id;
      meta.append(ok, no);
    } else if (sug.author === me()) {
      // The writer can change or cancel their own suggestion until the designer decides.
      const ed = h("button", "small", "Edit"); ed.dataset.act = "edit"; ed.dataset.id = sug.id;
      const cx = h("button", "small", "Cancel"); cx.dataset.act = "cancel"; cx.dataset.id = sug.id;
      meta.append(ed, cx);
    } else meta.append(h("span", "muted", "Waiting for the designer"));
    el.append(t, meta); return el;
  }
  if (f.kind === "plain") el.textContent = f.get(); else el.innerHTML = clean(f.get(), f.kind === "inline");
  if (!locked()) { el.contentEditable = "true"; el.spellcheck = true; }
  el.classList.toggle("empty", !f.get().trim());
  return el;
}
const imgSrc = (b: ImageBlock) => { const p = `content/${slug}/${imageFile(b)}`; return pending.get(p)?.url ?? `${gh.rawBase(branch)}/${p}?t=${imgBust}`; };
// Template parts follow the approved AEM template (design-system-portal_* blocks) and the Figma "Guideline Template" frame.
const icon = (name: string, w: number, hgt: number, cls = "") => { const i = h("img", cls) as HTMLImageElement; i.src = `./assets/${name}.svg`; i.width = w; i.height = hgt; i.alt = ""; return i; };
const INFO_TITLE: Record<string, string> = { toptip: "Top Tips", information: "Information", warning: "Warning", guideline: "Guideline", hint: "Hint", changes: "Changes" };
// AEM table badge token, for example ":badge, info, large, _, SAPUI5:". Shown as the template's Tag, not as text.
function badgeEl(raw: string): HTMLElement | null {
  const m = raw.replace(/<[^>]+>/g, "").trim().match(/^:badge,([^:]*):$/); if (!m) return null;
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
      const img = h("img") as HTMLImageElement; img.src = imgSrc(b); img.alt = b.alt ?? ""; img.loading = "lazy"; box.append(img);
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
    body.append(insLine({ start: s.id }));
    s.blocks.forEach((b: Block) => body!.append(blockEl(b), insLine({ after: (b as any).id })));
    content.append(sec);
    const a = h("a", "op-item", s.title) as HTMLAnchorElement; a.href = `#sec-${s.id}`; a.dataset.sid = s.id; a.draggable = !locked(); nav.append(a);
  }
  // The last line: a new section at the end of the page.
  const lastSec = (model.sections as any[]).filter((x) => !x.noTitle).pop(); if (lastSec) content.append(insLine({ afterSection: lastSec.id }, true));
  window.scrollTo(0, y); flag(); spy(); markSel();
}
// A thin "+" line between blocks. It shows on hover and opens the component picker for that place.
function insLine(t: Target, section = false): HTMLElement {
  const d = h("div", section ? "ins sec editonly" : "ins editonly"); if (locked()) { d.hidden = true; return d; }
  const b = h("button") as HTMLButtonElement; b.type = "button"; b.title = section ? "Add a section or block here" : "Add a block here";
  b.innerHTML = section ? `${svg("plus", 16)}<span>Add a section or block</span>` : svg("plus", 14);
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
function flag() {
  const worst = new Map<string, string>();
  for (const f of findings) if (f.severity !== "info") for (const [k, fl] of F) if (fl.where === f.where && worst.get(k) !== "error") worst.set(k, f.severity);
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
  const f = F.get(key); if (!f || locked()) return; const old = f.get(); if (old === val) return refreshField(key);
  if (suggesting() && kind !== "restore") review.suggestions.push({ id: uid(), key, label: f.label, section: f.section, old, new: val, author: me(), time: now(), status: "open" });
  else { f.set(val); log(f, old, val, kind); }
  changed(key);
}
// Undo and redo: the last 50 states of the text, the suggestions and the history. Each change is one step.
let undoStack: string[] = [], redoStack: string[] = [], lastSnap = "";
const snap = () => JSON.stringify({ model, suggestions: review.suggestions, history: review.history, aiDone: review.state.aiDone ?? [] });
function restore(s: string) {
  const o = JSON.parse(s); model = o.model; review.suggestions = o.suggestions; review.history = o.history; review.state.aiDone = o.aiDone; lastSnap = s;
  F = collect(model); findings = allFindings(); renderPage(); renderSide(); renderBar(); save();
}
function undo() { if (!undoStack.length || locked()) return; redoStack.push(snap()); restore(undoStack.pop()!); }
function redo() { if (!redoStack.length || locked()) return; undoStack.push(snap()); restore(redoStack.pop()!); }
// For changes that do not go through changed(): remember the state before, run the change, remember the state after.
function recordNow(mutate: () => void) { undoStack.push(snap()); if (undoStack.length > 50) undoStack.shift(); redoStack = []; mutate(); lastSnap = snap(); }
function changed(key?: string) {
  if (lastSnap) { undoStack.push(lastSnap); if (undoStack.length > 50) undoStack.shift(); }
  redoStack = []; lastSnap = snap();
  F = collect(model); findings = allFindings();
  if (key) refreshField(key); else renderPage();
  renderSide(); renderBar(); save();
}
// The writer changes the new wording of their own open suggestion.
function editSuggestion(id: string) {
  const s = review.suggestions.find((x) => x.id === id); if (!s || s.status !== "open") return;
  const f = F.get(s.key); const cur = toText(s.new, f?.kind ?? "plain");
  const v = window.prompt("Change your suggestion:", cur); if (v === null) return;
  const text = v.trim(); if (!text) return;
  s.new = f?.kind === "plain" ? text : `<p>${esc(text)}</p>`; s.time = now();
  changed(s.key);
}
// The writer removes their own open suggestion.
function cancelSuggestion(id: string) {
  const s = review.suggestions.find((x) => x.id === id); if (!s || s.status !== "open") return;
  review.suggestions = review.suggestions.filter((x) => x.id !== id);
  changed(s.key);
}
function decide(id: string, accept: boolean) {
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
  dirty = true; store.set(draftKey(), JSON.stringify({ model, review }));
  $("#saved").textContent = "Changes not saved to GitHub yet";
  renderBar();
}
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
  const r = await gh.commitFiles(target, files, message, baseRef);
  branch = r.branch; baseRef = gh.MAIN; pending.clear(); dirty = false; store.set(draftKey(), "");
  if (newDraft?.slug === slug) newDraft = null;
  const g = guidelines.find((x) => x.slug === slug); if (g) g.draft = false;
  imgBust = Date.now(); logAct("saved");
  $("#saved").textContent = `Saved to GitHub ${stamp()} · ${branch}`;
  const short = r.sha.slice(0, 7);
  lastCommitUrl = `https://github.com/${gh.REPO}/commit/${r.sha}`; store.set(`commit:${branch}`, lastCommitUrl);
  toast(`Saved to GitHub at ${stamp()}. Version ${short} is on branch ${branch}.`, "ok",
    { href: `https://github.com/${gh.REPO}/commit/${r.sha}`, text: "See the change on GitHub" });
  renderBar();
}
// Shows a failed save in the message box, and sets the button back so it can be tried again.
function saveFailed(e: unknown) { const msg = `Could not save. ${(e as Error).message}`; toast(msg, "err"); $("#saved").textContent = msg; renderBar(); }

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

// ---------- side panel ----------
const errors = () => findings.filter((f) => f.severity === "error").length;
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
  const ch = changesVsBaseline();
  const counts: Record<string, [number, boolean]> = { checks: [findings.filter((f) => f.severity !== "info").length, errors() > 0], changes: [approvedAt() ? review.history.filter((x) => x.time > approvedAt()!).length : ch.length, false], history: [opens().length, false], jira: [0, false], aem: [0, false], image: [0, false] };
  document.querySelectorAll<HTMLElement>("#tabs button").forEach((b) => {
    const id = b.dataset.tab!; b.classList.toggle("on", id === tab); b.querySelector(".n")?.remove();
    if (counts[id][0]) b.append(h("span", counts[id][1] ? "n bad" : "n", String(counts[id][0])));
  });
  const db = $("#drawerBtn"); const dic = h("span", "dic"); dic.innerHTML = svg("panelRight", 20); db.replaceChildren(dic);
  db.title = "Review panel: checks, suggestions, changes"; db.setAttribute("aria-label", "Review panel");
  if (errors()) db.append(h("span", "n bad", String(errors()))); else if (opens().length) db.append(h("span", "n", String(opens().length)));
  const p = $("#panel"); p.replaceChildren();
  if (tab === "checks") {
    { const top = review.state.lastCheck, dis = review.state.dismissed; p.append(h("p", "muted", top ? `${top.skipped ? "Check skipped" : "Last check"}: ${top.by} (${top.role}) · ${when(top.time)}` : dis ? `Check dismissed by ${dis.by} (${dis.role}) · ${when(dis.time)}` : "Nobody has run the check yet. Click Run check in the bar.")); }
    // The headline counts the rule check and the AI check that are still open, so it never says "No errors" while the AI finds some.
    const doneAi = new Set(review.state.aiDone ?? []);
    const aiOpen = aiReport ? aiReport.findings.filter((f) => !doneAi.has(aiKey(f))) : [];
    const aiErr = aiOpen.filter((f) => f.severity === "error").length, aiHint = aiOpen.length - aiErr;
    const allErr = errors() + aiErr, allWarn = findings.filter((f) => f.severity === "warning").length + aiHint;
    const s = h("div", "sum"); s.append(h("strong", "", allErr ? `${allErr} to fix` : "No errors"), h("span", "muted", `${allWarn} to look at · ${findings.filter((f) => f.severity === "info").length} notes`)); p.append(s);
    const order = { error: 0, warning: 1, info: 2 };
    const lc = review.state.lastCheck;
    renderAi(p);
    for (const f of [...findings].sort((a, b) => order[a.severity] - order[b.severity])) {
      const keys = keysAt(f); const c = card([h("span", `sev ${f.severity}`, f.severity === "error" ? "Fix" : f.severity === "warning" ? "Look" : "Note"), f.where], document.createTextNode(f.message + (f.suggestion ? `\n→ ${f.suggestion}` : "")), keys[0]);
      if (fixOf(f) && keys.length && !locked()) { const r = h("div", "row"); r.append(btn(suggesting() ? "Suggest this fix" : "Fix", () => applyFix(f), "small primary")); c.append(r); }
      p.append(c);
    }
  }
  if (tab === "changes") {
    const at = approvedAt();
    if (at) {
      // After the editor approved the text: every change since then, with the old text, who made it and when.
      const after = review.history.filter((x) => x.time > at).slice().reverse();
      const s = h("div", "sum"); s.append(h("strong", "", `${after.length} change${after.length === 1 ? "" : "s"} after approval`), h("span", "muted", `approved ${when(at)}`)); p.append(s);
      if (!after.length) p.append(h("p", "muted", "No changes since the approval."));
      for (const x of after) {
        const f = F.get(x.key);
        const body = x.kind === "image" ? document.createTextNode(x.old ? "A new picture was put in. The old picture is kept." : "A picture was added.") : diffNode(toText(x.old, f?.kind ?? "plain"), toText(x.new, f?.kind ?? "plain"));
        const c = card([h("strong", "", x.label), `changed by ${x.author}`, `· ${when(x.time)}`], body, x.key);
        c.append(h("p", "muted", "Old text: " + (x.kind === "image" ? "(picture)" : toText(x.old, f?.kind ?? "plain") || "(empty)")));
        p.append(c);
      }
    } else {
      const s = h("div", "sum"); s.append(h("strong", "", `${ch.length} changed`), h("span", "muted", "compared with the last published version in git. Suggestions wait in the Suggestions tab until the text is approved.")); p.append(s);
      if (!baseline) p.append(h("p", "muted", "No earlier version to compare with."));
      if (ch.length) p.append(h("h5", "", "Changed in the article"));
      for (const { f, old } of ch) p.append(card([h("strong", "", f.label), f.section], diffNode(toText(old, f.kind), toText(f.get(), f.kind)), f.key));
    }
  }
  if (tab === "history") {
    // Before approval: the open suggestions (accept, reject, edit, cancel) and the decisions already made.
    const s0 = h("div", "sum"); s0.append(h("strong", "", `${opens().length} open suggestion${opens().length === 1 ? "" : "s"}`), h("span", "muted", "Waiting for the designer. Changes go to the Changes tab after approval.")); p.append(s0);
    for (const sg of opens()) { const f = F.get(sg.key); const c = card([h("strong", "", sg.label), sg.section, `· ${sg.author}`, `· ${when(sg.time)}`], diffNode(toText(sg.old, f?.kind ?? "plain"), toText(sg.new, f?.kind ?? "plain")), sg.key); const r = h("div", "row"); const role = $<HTMLSelectElement>("#role").value; if (role === "designer") r.append(btn("Accept", () => decide(sg.id, true), "small ok"), btn("Reject", () => decide(sg.id, false))); if (role === "writer" && sg.author === me()) r.append(btn("Edit", () => editSuggestion(sg.id), "small"), btn("Cancel", () => cancelSuggestion(sg.id), "small")); c.append(r); p.append(c); }
    if (opens().length > 1 && $<HTMLSelectElement>("#role").value === "designer") p.append(btn("Accept all suggestions", () => opens().forEach((x) => decide(x.id, true)), "small ok"));
    p.append(h("h5", "", "Decided"));
    const list = review.history.filter((x) => !selKey || x.key === selKey).slice().reverse();
    const s = h("div", "sum"); s.append(h("strong", "", selKey ? `${F.get(selKey)?.label ?? "Block"} · ${F.get(selKey)?.section ?? ""}` : "All changes")); if (selKey) s.append(btn("Show all", () => { selKey = ""; flag(); renderSide(); })); p.append(s);
    if (!list.length) p.append(h("p", "muted", selKey ? "No changes to this text yet. Click another text, or Show all." : "No changes yet."));
    const W: Record<string, string> = { edit: "changed by", suggestion: "suggested by", fix: "check fix by", restore: "brought back by", image: "image replaced by", structure: "structure change by" };
    for (const x of list) {
      const f = F.get(x.key); const body = x.kind === "image" ? document.createTextNode(x.old ? "A new picture was put in. The old picture is kept." : "A picture was added.") : diffNode(toText(x.old, f?.kind ?? "plain"), toText(x.new, f?.kind ?? "plain"));
      const c = card([h("strong", "", x.label), `${W[x.kind]} ${x.author}`, x.acceptedBy ? `· accepted by ${x.acceptedBy}` : "", `· ${when(x.time)}`], body, x.key);
      if (x.kind === "image" && x.old) { const a = h("a", "", "See the old picture") as HTMLAnchorElement; a.href = x.old; a.target = "_blank"; c.append(a); }
      else if (f && x.kind !== "image" && f.get() !== x.old && !locked()) { const r = h("div", "row"); r.append(btn("Bring this old wording back", () => { const cur = f.get(); f.set(x.old); log(f, cur, x.old, "restore"); changed(f.key); })); c.append(r); }
      p.append(c);
    }
  }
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
// Final check: rules and writing patterns, run by GitHub after the editor approves. Upload to AEM waits for it.
function renderFinalCheck(p: HTMLElement, ready: boolean) {
  p.append(h("h5", "", "Final check before AEM"));
  if (!ready) { p.append(h("p", "muted", "Runs by itself after the editor clicks Approve. It checks the rules, wording, full stops, commas, alt text and links.")); return; }
  const fc = finalCheck, wrap = h("div", "fc");
  const say = (icon: string, text: string) => wrap.append(h("p", "", `${icon} ${text}`));
  if (!fc || fc.state === "none" || fc.state === "pending") say("⏳", "Running. This takes about a minute.");
  else if (fc.state === "success") say("✅", `Passed. ${fc.description}`);
  else if (fc.state === "failure") say("❌", `Not passed. ${fc.description}`);
  else say("⚠️", `Could not read the result. ${fc.description}`);
  if (fc?.url) { const a = h("a", "", "Open the full report ↗") as HTMLAnchorElement; a.href = fc.url; a.target = "_blank"; a.rel = "noopener"; wrap.append(a); }
  const again = h("button", "small", "Refresh"); again.addEventListener("click", () => { finalCheck = null; renderSide(); refreshFinalCheck(); }); wrap.append(again);
  if (fc?.state === "failure") wrap.append(h("p", "muted", "Fix the problems yourself, or click Send back to designer. You can also skip the check if you checked the article by hand: you are asked before the upload."));
  p.append(wrap);
}
// The AEM tab: where the approved article goes, and the approved files to take there.
function renderAem(p: HTMLElement) {
  const stage = ((review.state.status as Stage | undefined) ?? "draft");
  const ready = stage === "approved" || stage === "uploaded";
  const base = store.get("aem:base"), section = store.get("aem:section") || "ui-elements";
  const link = (text: string, href: string) => { const a = h("a", "", text) as HTMLAnchorElement; a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };
  const line = (...n: Node[]) => { const d = h("div", "aem-line"); d.append(...n); return d; };
  p.append(h("h5", "", "Status"), h("p", "", ready ? "✅ Approved in GitHub. Ready for AEM." : `Not ready yet. The article is "${STATUS[stage]}". The editor approves first.`));
  renderFinalCheck(p, ready);
  // The push: two links to copy into the AEM connector (Chrome extension), then Compare and Apply there.
  p.append(h("h5", "", "Send to AEM (the editor)"));
  const rawMain = `https://raw.githubusercontent.com/${gh.REPO}/${gh.MAIN}/content/${slug}/guideline.json`;
  const target = store.get("aem:target");
  const copyRow = (label: string, value: string, off: boolean) => {
    const row = h("div", "aem-copy"); row.append(h("span", "", label));
    const b = btn("Copy", async () => { try { await navigator.clipboard.writeText(value); toast(`Copied: ${label}`, "ok"); } catch { toast(`Could not copy. Select it: ${value}`, "err"); } }, "small");
    if (off) { (b as HTMLButtonElement).disabled = true; } row.append(b); return row;
  };
  const targetIn = h("input", "jirakey") as HTMLInputElement; targetIn.placeholder = "AEM page to overwrite: paste its link once"; targetIn.value = target;
  targetIn.addEventListener("change", () => { store.set("aem:target", targetIn.value.trim()); renderSide(); });
  p.append(h("p", "muted", ready ? "Open the AEM connector in Chrome. Paste these two links. Click Compare with Dry run on. Check the plan. Then turn Dry run off and click Apply." : "Approve first. The link below reads main. Until the editor approves, main still has the old text."),
    copyRow("1. Source: the approved article in GitHub", rawMain, false), copyRow("2. Target: the AEM page that will be overwritten", target, !/^https:\/\//.test(target)), targetIn);
  p.append(h("p", "muted", "The AEM connector saves a backup of the target page before any real write. The source stays read-only."));
  p.append(h("h5", "", "Where it goes in AEM (new page path)"));
  const baseIn = h("input", "jirakey") as HTMLInputElement; baseIn.placeholder = "AEM folder link of the guidelines (paste once)"; baseIn.value = base;
  baseIn.addEventListener("change", () => { store.set("aem:base", baseIn.value.trim()); renderSide(); });
  const secIn = h("input", "jirakey") as HTMLInputElement; secIn.placeholder = "Section folder, for example ui-elements"; secIn.value = section;
  secIn.addEventListener("change", () => { store.set("aem:section", secIn.value.trim() || "ui-elements"); renderSide(); });
  p.append(baseIn, secIn);
  if (!version) p.append(h("p", "muted", "Set the version in the bar first, for example v1-157."));
  else {
    const path = `${version}/${section}/${slug}`;
    p.append(h("p", "", `AEM page: ${path}`));
    if (/^https:\/\//.test(base)) p.append(link("Open this place in AEM ↗", `${base.replace(/\/+$/, "")}/${path}`));
    else p.append(h("p", "muted", "Paste the AEM folder link above to get a link to this place."));
  }
  p.append(h("h5", "", "Approved content in GitHub (main)"));
  const rawBase = `https://raw.githubusercontent.com/${gh.REPO}/${gh.MAIN}/content/${slug}`;
  p.append(line(link("Content (guideline.json) ↗", `${rawBase}/guideline.json`)), line(link("Text (guideline.md) ↗", `${rawBase}/guideline.md`)),
    line(link("Images folder ↗", `https://github.com/${gh.REPO}/tree/${gh.MAIN}/content/${slug}/images`)));
  p.append(h("h5", "", "Upload to AEM"));
  p.append(h("p", "muted", "When the page is in AEM, click Mark uploaded to AEM in the bar."));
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
    `Checks         ${errors() ? `❌ ${errors()} to fix` : `✅ 0 errors · ${warn} hints`}`,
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
  if (action === "approved" && $<HTMLSelectElement>("#role").value !== "editor") { toast("Only the editor can approve. Approve opens the pull request and merges it.", "err"); return; }
  if (!$<HTMLInputElement>("#name").value.trim()) { $("#name").focus(); $("#saved").textContent = "Type your name first"; return; }
  const who = me(), prevStatus = review.state.status, n0 = review.state.signoffs?.length ?? 0;
  try {
    (review.state.signoffs ??= []).push({ role: $<HTMLSelectElement>("#role").value, name: who, action, time: now() });
    review.state.status = status;
    // Before the editor approves, every send is a commit on the version branch. Nothing else.
    const said: Record<string, string> = { sent: "sent to UX writer", "to-writer": "sent to UX writer", "to-editor": "sent to editor", returned: "returned to designer", back: "sent back to designer", approved: "approved", uploaded: "marked uploaded to AEM" };
    await commitVersion(`${title()}: ${said[action] ?? action} by ${who}`);
    // The editor's Approve is the decision. It opens the pull request (if there is none) and merges it to main.
    if (action === "approved") {
      const lc = review.state.lastCheck;
      let pr = review.state.pr ?? (await gh.findPR(targetBranch())); const created = !pr;
      if (!pr) pr = await gh.openPR(targetBranch(), `${title()} update${review.state.jira ? ` (${review.state.jira})` : ""}`,
        `Approved by ${who} (editor).\n\n${lc ? `${lc.skipped ? "Check skipped" : "Check run"} by ${lc.by} on ${lc.time}: ${lcErr(lc)} errors, ${lcHints(lc)} recommendations, ${lc.fixes} fixes made.` : "No check was run."}`);
      review.state.pr = pr;
      // Only a new pull request gets its own commit (to record its number). The merge itself is the approval.
      if (created) await commitVersion(`${title()}: pull request #${pr.number}`);
      try { await gh.merge(pr.number); }
      catch (e) { throw new Error(`The merge into main failed: ${(e as Error).message}. Pull request: https://github.com/${gh.REPO}/pull/${pr.number}`); }
    }
  } catch (e) {
    review.state.signoffs = (review.state.signoffs ?? []).slice(0, n0); review.state.status = prevStatus;
    saveFailed(e); return;
  }
  logAct(ACT_LABEL[action] ?? action);
  if (status === "approved") { finalCheck = null; pollFinalCheck(); }
  // Back and forth between the designer and the UX writer needs no Jira comment: only a short confirmation.
  // The Jira text and the AEM block open only at the real hand-offs: to the editor, approved, uploaded.
  const handoff = status === "editor" || status === "approved" || status === "uploaded";
  if (handoff) { tab = status === "approved" ? "aem" : "jira"; document.body.classList.add("drawer-open"); }
  else toast(`${status === "writer" ? "Sent to the UX writer" : "Sent to the designer"}. Saved to GitHub. No Jira comment needed yet.`, "ok");
  renderPage(); renderSide(); renderBar();
}
function renderBar() {
  syncVerChip();
  const raw = (review.state.status ?? "draft") as string, st = (LEGACY[raw] ?? raw) as Stage, role = $<HTMLSelectElement>("#role").value;
  const pill = $("#status"); pill.textContent = version ? STATUS[st] : ""; pill.className = version ? `pill ${st}` : "pill published"; pill.hidden = !version; pill.title = version ? `Status: ${STATUS_HINT[st] ?? STATUS[st]}` : "";
  // The check mark: who ran the check, when, how many errors, fixes and recommendations.
  const lc = review.state.lastCheck, mark = $("#checkbadge"), stale = checkIsStale();
  queueMicrotask(() => { mark.hidden = !mark.textContent || !version; }); // the published version shows no check state (it belongs to work in progress)
  const nice = (x: string) => new Date(x).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const setMark = (cls: string, icon: string, text: string, title: string) => { mark.className = `checkbadge ${cls}`; mark.innerHTML = text ? `${svg(icon, 16)}<span>${esc(text)}</span>` : ""; mark.title = title; };
  const n = lc ? lcErr(lc) : 0;
  if (aiState.phase === "running") setMark("none", "sparkles", "AI check running", "Claude is checking the article. About a minute.");
  else if (!lc && review.state.dismissed) setMark("none", "minus", "Check dismissed", `Dismissed ${when(review.state.dismissed.time)}. Click Run check to check again.`);
  else if (!lc && aiReport) setMark("pass", "sparkles", "AI checked", `The AI check ran ${when(aiReport.time)}: ${aiReport.errors} errors, ${aiReport.hints} hints. Click to see the report.`);
  else if (!lc) setMark("none", "", "", "");
  else if (stale && !lc.skipped) setMark("none", "replace", "Check again", "The text changed after the last check. Click Run check.");
  else if (lc.skipped) setMark("skipped", "userCheck", "Checked by hand", `${lc.by} checked the article by hand (${nice(lc.time)}).`);
  else if (n === 0) setMark("pass", "checkCircle", "Check passed", `Checked by ${lc.by}, ${nice(lc.time)}. Click to see the report.`);
  else setMark("fail", "alert", `${n} error${n === 1 ? "" : "s"}`, `The last check found ${n} error${n === 1 ? "" : "s"}. Click to see them.`);
  const c = $<HTMLButtonElement>("#commit"); c.disabled = !dirty; c.textContent = "Save"; c.title = branch === gh.MAIN ? "Save: the first save creates this version on GitHub" : `Save to ${branch} on GitHub`;
  $<HTMLButtonElement>("#undo").disabled = !undoStack.length || locked(); $<HTMLButtonElement>("#redo").disabled = !redoStack.length || locked();
  const cl = $<HTMLAnchorElement>("#commitlink"); if (!cl.querySelector("svg")) { cl.innerHTML = svg("history", 20); cl.setAttribute("aria-label", "History: all commits on GitHub"); } cl.href = `https://github.com/${gh.REPO}/commits/${encodeURI(branch)}`; cl.title = `History: all saved changes (commits) on ${branch}`;
  const a = $("#actions"); a.replaceChildren();
  const add = (text: string, fn: () => void, cls: string, off = "") => { const b = btn(text, fn, cls); if (off) { b.disabled = true; b.title = off; } a.append(b); };
  // Flow: designer <-> UX writer as often as needed -> either sends to the editor -> the editor reviews, fixes it or sends it back -> Approve -> upload to AEM.
  const stage = (st as string) in LEGACY ? LEGACY[st as string] : st;
  const toEditorBlock = opens().length ? "Open suggestions are waiting for the designer to accept or reject" : errors() ? "Run the check and fix the errors first" : "";
  // The designer and the UX writer can pass the article back and forth, and either can send it to the editor, at any time before the editor has it.
  const open3 = stage === "draft" || stage === "writer" || stage === "designer";
  if (role === "designer" && open3) {
    if (stage !== "writer") add("Send to UX writer", () => sign(stage === "draft" ? "sent" : "to-writer", "writer"), stage === "draft" ? "primary" : "", stage === "draft" && errors() ? "Fix the errors in Checks first" : "");
    add("Send to editor", () => sign("to-editor", "editor"), "ok", toEditorBlock);
  }
  if (role === "writer" && open3 && stage !== "draft") {
    if (stage === "writer") add("Return to designer", () => sign("returned", "designer"), "primary");
    add("Send to editor", () => sign("to-editor", "editor"), "ok", toEditorBlock);
  }
  if (role === "editor" && stage === "editor") {
    add("Send back to designer", () => sign("back", "designer"), "");
    add("Approve", async () => { if (await gateOk()) sign("approved", "approved"); }, "ok", opens().length ? "Open suggestions are still waiting for the designer" : "");
  }
  if (role === "editor" && stage === "approved") {
    const fc = finalCheck?.state;
    if (fc === "failure") add("Send back to designer", () => sign("back", "designer"), "");
    add("Mark uploaded to AEM", async () => { if (await gateOk()) sign("uploaded", "uploaded"); }, "primary");
  }
  if (stage === "uploaded") add("Start a new update", () => { review.state.status = "draft"; renderPage(); renderBar(); renderSide(); save(); }, "");
}

// ---------- events ----------
const page = $("#page");
page.addEventListener("focusin", (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>("[data-key][contenteditable=true]"); if (!el) return; before = serialize(el, F.get(el.dataset.key!)!.kind); selKey = el.dataset.key!; flag(); if (tab === "history") renderSide(); });
page.addEventListener("focusout", (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>("[data-key][contenteditable=true]"); if (!el) return; const f = F.get(el.dataset.key!)!; const after = serialize(el, f.kind); if (after !== before) commit(f.key, after); else el.classList.toggle("empty", !after); });
page.addEventListener("input", (e) => (e.target as HTMLElement).closest?.("[data-key]")?.classList.remove("empty"));
page.addEventListener("keydown", (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>("[data-key][contenteditable=true]"); if (!el) return; if (e.key === "Escape") { el.blur(); } if (e.key === "Enter" && F.get(el.dataset.key!)!.kind !== "html") { e.preventDefault(); el.blur(); } });
page.addEventListener("paste", (e) => { if (!(e.target as HTMLElement).closest("[contenteditable=true]")) return; e.preventDefault(); document.execCommand("insertText", false, e.clipboardData?.getData("text/plain") ?? ""); });
page.addEventListener("click", (e) => {
  const t = e.target as HTMLElement; const act = t.closest<HTMLElement>("[data-act]");
  if (act) { if (act.dataset.act === "edit") return editSuggestion(act.dataset.id!); if (act.dataset.act === "cancel") return cancelSuggestion(act.dataset.id!); return decide(act.dataset.id!, act.dataset.act === "accept"); }
  const a = t.closest("a"); if (a && t.closest("[contenteditable=true]")) e.preventDefault();
  const ins = t.closest<HTMLElement>(".ins"); if (ins) { openPicker(JSON.parse(ins.dataset.t!) as Target); return; }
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
  const name = imageFile(b).split("/").pop()!; const path = `content/${slug}/${imageFile(b)}`;
  // The old picture stays in git. The history keeps its link so it can be compared.
  const oldUrl = pending.get(path) ? "" : `${gh.rawBase(branch)}/${path}`;
  pending.set(path, { b64: gh.toBase64(await file.arrayBuffer()), url: URL.createObjectURL(file) });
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
const selBox = (): HTMLElement | null => { const el = selEl(); if (!el || !selSid) return el; return el.querySelector<HTMLElement>(`[data-key="${CSS.escape(selSid + ":title")}"]`) ?? el; };
const secOf = (bid: string) => { const hit = B.findBlock(model, bid); return hit ? (model.sections[hit.si] as any) : null; };
const secName = (s: any) => (s ? (s.noTitle ? "Top of the page" : s.title) : "");
// The H2 section a section belongs to (itself, or the H2 before a sub-section).
function h2Of(sid: string): any {
  let i = B.sectionIndex(model, sid); const secs = model.sections as any[];
  while (i > 0 && (secs[i].titleLevel === "h3" || secs[i].titleLevel === "h4")) i--;
  return secs[i];
}
function selectBlock(bid: string) { selBid = bid; selSid = ""; showSel(); }
function selectSection(sid: string) { selSid = sid; selBid = ""; showSel(); }
function clearSel() { selBid = selSid = ""; showSel(); }
// Outline and position only (used after each re-draw).
function markSel() {
  document.querySelectorAll("#content .selected").forEach((x) => x.classList.remove("selected"));
  const el = selBox();
  // While a block or section is selected, the bar shows only the editing tools (no Commit, Run check or hand-off buttons).
  document.body.classList.toggle("editing", !!el);
  if (!el) { if (selBid || selSid) { selBid = selSid = ""; } chip.hidden = bar.hidden = true; return; }
  el.classList.add("selected"); place(); followSel();
}
function showSel() {
  bmenu.hidden = true;
  if (onLanding || !model) { chip.hidden = bar.hidden = true; return; }
  const el = selEl();
  if (!el) { selBid = selSid = ""; markSel(); if (tab === "image") renderSide(); return; }
  let label = "Section";
  if (selBid) { const hit = B.findBlock(model, selBid); label = hit ? KIND_LABEL[hit.block.type] ?? hit.block.type : "Block"; }
  else { const s: any = model.sections[B.sectionIndex(model, selSid)]; label = s && (s.titleLevel === "h3" || s.titleLevel === "h4") ? "Sub-section" : "Section"; }
  chipBtn.innerHTML = `<span>${label}</span>${svg("chevron", 14)}`;
  buildBar(); glide(); markSel();
  const img = selBid && B.findBlock(model, selBid)?.block.type === "image";
  if (img) { tab = "image"; document.body.classList.add("drawer-open"); renderSide(); }
  else if (tab === "image") renderSide();
}
// The bar stays level with the block. For a tall block it slides down with the scroll and stops at the block's end.
let placing = 0;
function place() {
  const el = selBox(); if (!el) { chip.hidden = bar.hidden = true; return; }
  const r = el.getBoundingClientRect(), vh = window.innerHeight - 64; // above the work bar
  const off = r.bottom < 20 || r.top > vh || locked();
  chip.hidden = bar.hidden = off; if (off) return;
  chip.style.transform = `translate3d(${Math.round(Math.max(4, r.left))}px, ${Math.round(Math.max(4, r.top - 30))}px, 0)`;
  const bh = bar.offsetHeight || 260, bw = bar.offsetWidth || 44;
  const edge = document.body.classList.contains("drawer-open") ? window.innerWidth - 410 : window.innerWidth - 8;
  const op = document.querySelector<HTMLElement>(".onpage"); const opr = op && op.offsetParent ? op.getBoundingClientRect() : null;
  const gapMid = opr && opr.left > r.right + bw + 24 ? (r.right + opr.left) / 2 - bw / 2 : r.right + 24;
  const bx = Math.min(Math.max(r.right + 12, gapMid), edge - bw);
  // Level with the block's top; while the block scrolls up, it stays 12px from the top; at the block's end it goes up with it.
  const top = Math.min(Math.max(r.top, 12), Math.max(r.top, r.bottom - bh));
  bar.style.transform = `translate3d(${Math.round(bx)}px, ${Math.round(Math.min(top, vh - bh))}px, 0)`;
}
// A short glide when the selection moves to another block. While scrolling, the bar sticks to the block without delay.
let glideTimer = 0;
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
      barBtn("add", "Add below", () => openPicker({ after: selBid })),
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
      barBtn("add", "Add a block at the start of this section", () => openPicker({ start: selSid })),
      barBtn("addSection", "Add a section below", () => openPicker({ afterSection: selSid }, "Default Content")),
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
  if (locked()) { toast("This version is approved and locked. Start a new update to change its structure.", "err"); return false; }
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
function confirmBox(title: string, msg: string, ok = "Delete"): Promise<boolean> {
  return new Promise((resolve) => {
    const d = document.createElement("dialog"); d.className = "gate confirm";
    const row = h("div", "row");
    const end = (v: boolean) => { d.close(); d.remove(); resolve(v); };
    const no = btn("Cancel", () => end(false), "small"), yes = btn(ok, () => end(true), "small dangerfill");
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
  pending.set(p, have ? { ...have } : { b64: gh.toBase64(buf!), url: URL.createObjectURL(new Blob([buf!], { type: "image/png" })) });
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
  bmenu.replaceChildren(h("div", "mhead", "Actions"));
  const item = (icon: string, text: string, keys: string, fn: () => void, cls = "") => {
    const b = h("button", cls) as HTMLButtonElement; b.type = "button";
    const ic = h("span", "mi"); ic.innerHTML = svg(icon, 18);
    b.append(ic, h("span", "mt", text), h("kbd", "", keys));
    b.addEventListener("click", (e) => { e.stopPropagation(); bmenu.hidden = true; fn(); }); bmenu.append(b);
  };
  if (selBid) {
    const bid = selBid, b = B.findBlock(model, bid)?.block;
    item("add", "Add below…", "", () => openPicker({ after: bid }));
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
    item("add", "Add a block at the start…", "", () => openPicker({ start: sid }));
    item("addSection", "Add a section below…", "", () => openPicker({ afterSection: sid }, "Default Content"));
    if (clip()) item("paste", "Paste at the end", "⌘V", () => pasteBlock({ afterSection: sid }));
    bmenu.append(h("hr"));
    item("rename", "Rename", "", () => { const el = $("#content").querySelector<HTMLElement>(`[data-key="${CSS.escape(`${sid}:title`)}"]`); el?.focus(); });
    item("edit", "Edit heading", "2× click", () => openTextDialog(`${sid}:title`));
    item("duplicate", "Duplicate section", "", () => dupSection(sid));
    item("trash", "Delete section", "", () => void delSection(sid), "danger");
    bmenu.append(h("hr"));
    item("up", "Move section up", "⌥↑", () => moveSec(sid, "up")); item("down", "Move section down", "⌥↓", () => moveSec(sid, "down"));
  }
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
  if ((selBid || selSid) && !t.closest("#content, .blkbar, .blkchip, .blkmenu, dialog, #bar, #side, .rolemenu, .toast")) clearSel();
});

// ---------- component picker (AEM style: search, All / Default Content / Blocks) ----------
const picker = document.createElement("dialog"); picker.className = "picker"; document.body.append(picker);
function openPicker(t: Target, group: "All" | "Default Content" | "Blocks" = "All") {
  if (!guard()) return;
  let g = group, q = "";
  const search = h("input") as HTMLInputElement; search.type = "search"; search.placeholder = "Search component"; search.id = "pick-search"; search.setAttribute("aria-label", "Search component");
  const tabs = h("div", "ptabs"), list = h("div", "plist");
  const draw = () => {
    const match = (c: typeof COMPONENTS[number]) => !q || c.name.toLowerCase().includes(q);
    tabs.replaceChildren();
    for (const name of ["All", "Default Content", "Blocks"] as const) {
      const n = COMPONENTS.filter((c) => (name === "All" || c.group === name) && match(c)).length;
      const b = h("button", name === g ? "on" : "") as HTMLButtonElement; b.type = "button"; b.append(h("span", "", name), h("span", "cnt", String(n)));
      b.addEventListener("click", () => { g = name; draw(); }); tabs.append(b);
    }
    list.replaceChildren();
    const c0 = clip();
    if (c0 && (!q || "paste".includes(q))) { const p = h("button", "pitem") as HTMLButtonElement; p.type = "button"; p.append(h("strong", "", `Paste copied ${KIND_LABEL[c0.block.type] ?? "block"}`), h("span", "phint", "From your last Copy")); p.addEventListener("click", () => { picker.close(); pasteBlock(t); }); list.append(p); }
    for (const c of COMPONENTS.filter((x) => (g === "All" || x.group === g) && match(x))) {
      const b = h("button", c.kind ? "pitem" : "pitem off") as HTMLButtonElement; b.type = "button";
      b.append(h("strong", "", c.name), h("span", "phint", c.kind ? c.hint ?? "" : "Not in the AEM sender yet"));
      if (c.kind) b.addEventListener("click", () => { picker.close(); addKind(c.kind!, c.name, t); });
      else { b.disabled = true; b.title = "The GitHub→AEM sender cannot write this component yet."; }
      list.append(b);
    }
    if (!list.children.length) list.append(h("p", "muted", "No component with this name."));
  };
  search.addEventListener("input", () => { q = search.value.trim().toLowerCase(); draw(); });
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
  const f = F.get(key); if (!f || !guard()) return;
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
  const ro = locked();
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
  const open = h("a", "iopen") as HTMLAnchorElement; open.href = imgSrc(b); open.target = "_blank"; open.rel = "noopener"; open.innerHTML = `<span>Open the picture</span>${svg("external", 14)}`;
  acts.append(rep, open);
  if (!alt.value.trim()) p.append(h("p", "ialert", "This picture has no alt text yet. Write it in the box below."));
  p.append(altL, alt, cnt, capL, cap, h("span", "ilabel", "Size"), size, acts);
}
// One name per role. The box shows the name of the role you are in.
const DEFAULT_NAMES: Record<string, string> = { designer: "Veni", writer: "Alex", editor: "Krisi" };
const namesByRole = (): Record<string, string> => { try { return { ...DEFAULT_NAMES, ...JSON.parse(store.get("names") || "{}") }; } catch { return { ...DEFAULT_NAMES }; } };
const shownName = (role: string) => namesByRole()[role] ?? "";
$("#name").addEventListener("change", () => { const r = $<HTMLSelectElement>("#role").value; const all = namesByRole(); all[r] = $<HTMLInputElement>("#name").value.trim(); store.set("names", JSON.stringify(all)); });
$("#role").addEventListener("change", () => { const r = $<HTMLSelectElement>("#role").value; store.set("role", r); $<HTMLInputElement>("#name").value = shownName(r); $<HTMLInputElement>("#suggest").checked = r === "writer"; if (onLanding || !model) return; renderPage(); renderBar(); renderSide(); });
$("#suggest").addEventListener("change", renderSide);
// Role chip: a badge that opens a small menu. It drives the hidden role list, so the rest of the editor stays the same.
const ROLE_NAMES: Record<string, string> = { designer: "Designer", writer: "UX writer", editor: "Editor" };
function syncRoleChip() {
  const r = $<HTMLSelectElement>("#role").value;
  const chip = $<HTMLButtonElement>("#rolechip");
  chip.textContent = `${ROLE_NAMES[r] ?? r} ▾`; chip.className = `rolechip ${r}`;
  document.querySelectorAll<HTMLButtonElement>("#rolemenu [data-role]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.role === r)));
}
function closeRoleMenu() { $("#rolemenu").hidden = true; $("#rolechip").setAttribute("aria-expanded", "false"); }
$("#rolechip").addEventListener("click", (e) => { e.stopPropagation(); const m = $("#rolemenu"); m.hidden = !m.hidden; $("#rolechip").setAttribute("aria-expanded", String(!m.hidden)); });
$("#rolemenu").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-role]"); if (!b) return;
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
  const m = $("#vermenu");
  if (!m.hidden) { closeVersionMenu(); return; }
  closeRoleMenu();
  const r = anchor.getBoundingClientRect();
  m.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 260))}px`;
  m.style.top = dir === "down" ? `${r.bottom + 6}px` : "auto";
  m.style.bottom = dir === "up" ? `${window.innerHeight - r.top + 6}px` : "auto";
  m.replaceChildren(h("div", "mhead", title()), h("div", "mhead muted", "Loading versions…")); m.hidden = false;
  const [pub, list] = await Promise.all([publishedOf(slug), versionsOf(slug)]);
  const item = (text: string, hash: string, on: boolean) => { const b = h("button", "", text) as HTMLButtonElement; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(on)); b.addEventListener("click", () => { closeVersionMenu(); location.hash = hash; }); return b; };
  m.replaceChildren(h("div", "mhead", title()));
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
  // A link that was cut at a space ("…/Expandable") still finds "expandable-text" when only one guideline starts that way.
  if (guidelines.length && !guidelines.some((g) => g.slug === s)) {
    const near = guidelines.filter((g) => g.slug.startsWith(s) || slugOf(g.title).startsWith(s));
    if (near.length !== 1) { showUnknown(s, v); return; }
    s = near[0].slug;
  }
  const canon = `#/${v ? `${v}/` : ""}${s}`;
  if (location.hash !== canon) history.replaceState(null, "", canon); // the clean address, without spaces. No reload.
  load(s, v).catch((e) => toast(`Could not open ${s}: ${(e as Error).message}`, "err"));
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
  m.replaceChildren(h("div", "mhead", "All guidelines"));
  for (const g of [...guidelines].sort((x, y) => x.title.localeCompare(y.title))) {
    const b = h("button", "", g.title + (g.draft ? " (new)" : "")) as HTMLButtonElement;
    b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(!onLanding && g.slug === slug));
    b.addEventListener("click", () => { closeVersionMenu(); location.hash = "#/" + g.slug; }); m.append(b);
  }
  m.append(h("hr"));
  const home = h("button", "homeitem") as HTMLButtonElement; home.innerHTML = `${svg("home", 18)}<span>Home</span>`; home.title = "Start screen"; home.addEventListener("click", () => { closeVersionMenu(); location.hash = "#/"; }); m.append(home);
  m.hidden = false;
}
// Under the three cards on the start screen: your recent work, and every guideline with its versions.
function landingExtras(): HTMLElement {
  const grid = h("div", "lgrid two");
  const mine = h("section", "lcard");
  mine.append(h("h2", "", "Your recent work"), h("p", "muted", ghLogin ? "Signed in as " + ghLogin + ". This history is yours." : "Paste your GitHub token (bottom right) to get your own history. Until then it is kept for this browser (guest)."));
  const hist = readHist(), seen = new Set<string>(), recent: Act[] = [];
  for (const a of hist) { const k = a.slug + "|" + a.version; if (seen.has(k)) continue; seen.add(k); recent.push(a); if (recent.length === 3) break; }
  const meta = (a: Act, when2: string) => a.action + " · " + (ROLE_NAMES[a.role] ?? a.role) + " · " + when2;
  if (!recent.length) mine.append(h("p", "muted", "Nothing yet. Open a guideline and it shows here."));
  else {
    const ul = h("ul", "worklist");
    for (const a of recent) { const li = h("li"), link = h("a", "name", actName(a)) as HTMLAnchorElement; link.href = actHref(a); li.append(link, h("span", "muted", meta(a, ago(a.time)))); ul.append(li); }
    mine.append(ul);
  }
  if (hist.length > recent.length) {
    const det = h("details", "activity"); det.append(h("summary", "", "Show all activity (" + hist.length + ")"));
    const ul = h("ul", "worklist small");
    for (const a of hist.slice(0, 20)) { const li = h("li"), link = h("a", "name", actName(a)) as HTMLAnchorElement; link.href = actHref(a); li.append(link, h("span", "muted", meta(a, when(a.time)))); ul.append(li); }
    det.append(ul); mine.append(det);
  }
  const all = h("section", "lcard");
  all.append(h("h2", "", "All guidelines"));
  const q = h("input") as HTMLInputElement; q.type = "text"; q.id = "l-search"; q.placeholder = "Search by name"; q.setAttribute("aria-label", "Search guidelines");
  const ul = h("ul", "glist"); const rows = new Map<string, HTMLElement>();
  for (const g of [...guidelines].sort((x, y) => x.title.localeCompare(y.title))) {
    const li = h("li"); li.dataset.name = (g.title + " " + g.slug).toLowerCase();
    const link = h("a", "name", g.title) as HTMLAnchorElement; link.href = "#/" + g.slug;
    const pills = h("span", "pills"); li.append(link, pills); rows.set(g.slug, pills); ul.append(li);
  }
  q.addEventListener("input", () => { const t = q.value.trim().toLowerCase(); ul.querySelectorAll<HTMLElement>("li").forEach((li) => { li.hidden = !!t && !(li.dataset.name ?? "").includes(t); }); });
  all.append(q, ul);
  // The versions come from GitHub. One branch list for all rows.
  void (async () => {
    await gh.listBranches().catch(() => [] as string[]);
    for (const g of guidelines) {
      const pills = rows.get(g.slug); if (!pills) continue;
      const [pub, vs] = await Promise.all([publishedOf(g.slug), versionsOf(g.slug)]);
      if (!g.draft && pub) { const a = h("a", "vpill pub", "Published " + pub) as HTMLAnchorElement; a.href = "#/" + g.slug; pills.append(a); }
      for (const v of vs) { const a = h("a", "vpill upd", toDisplayVersion(v) + " update") as HTMLAnchorElement; a.href = "#/" + v + "/" + g.slug; pills.append(a); }
    }
  })();
  grid.append(mine, all); return grid;
}

// ---------- start screen ----------
// One place to begin: open a guideline, prepare a new version, or create a new guideline (blank, copy, import).
let landingPrefill: { mode?: "version"; slug?: string } = {};
function landingCard(head: string, intro: string): HTMLElement {
  const c = h("section", "lcard"); c.append(h("h2", "", head), h("p", "muted", intro)); return c;
}
function labelled(text: string, control: HTMLElement): HTMLElement { const l = h("label"); l.append(h("span", "", text), control); return l; }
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
function showLanding() {
  onLanding = true; document.body.classList.add("landing"); document.body.classList.remove("drawer-open"); selBid = selSid = ""; chip.hidden = bar.hidden = bmenu.hidden = true; document.body.classList.remove("editing");
  closeVersionMenu(); syncVerChip(); $("#saved").textContent = "";
  const hero = $("#hero"); hero.replaceChildren();
  const bc = crumbs([{ text: "Home" }]);
  hero.append(icon("anvil-grid", 555, 172, "anvil"), bc, h("h1", "", "Guideline Studio"));
  $("#onpage-list").replaceChildren();
  const box = $("#content"); box.replaceChildren();
  const grid = h("div", "lgrid"); box.append(grid);
  const first = guidelines.find((g) => g.slug === (landingPrefill.slug || store.get("slug")))?.slug ?? guidelines[0]?.slug ?? "";

  // 1. Open a guideline and a version.
  const edit = landingCard("Edit a guideline", "Open the published version or an update that is in progress.");
  const eG = selectOf(guidelineOptions(), "l-edit-guide"); eG.value = first;
  const eV = h("select") as HTMLSelectElement; eV.id = "l-edit-version";
  eG.addEventListener("change", () => fillVersions(eV, eG.value)); void fillVersions(eV, first);
  const eGo = btn("Open", () => { if (!eG.value) return; location.hash = eV.value ? `#/${eV.value}/${eG.value}` : `#/${eG.value}`; }, "go");
  edit.append(labelled("Guideline", eG), labelled("Version", eV), eGo);

  // 2. Prepare a new version of an existing guideline.
  const nv = landingCard("Prepare a new version", "Copies a version as the start of the next one. Nothing is on GitHub until you click Save.");
  const nG = selectOf(guidelineOptions(), "l-new-guide"); nG.value = first;
  const nFrom = h("select") as HTMLSelectElement; nFrom.id = "l-new-from";
  const nV = h("input") as HTMLInputElement; nV.type = "text"; nV.id = "l-new-version"; nV.placeholder = "for example 1.158"; nV.setAttribute("list", "l-versions");
  const dl = h("datalist") as HTMLDataListElement; dl.id = "l-versions";
  void allVersions().then((vs) => { vs.forEach((v) => dl.append(new Option(toDisplayVersion(v)))); });
  nG.addEventListener("change", () => fillVersions(nFrom, nG.value)); void fillVersions(nFrom, first);
  const nGo = btn("Create version", async () => {
    const s = nG.value, d = nV.value.trim().replace(/^v/i, "");
    if (!s) return;
    if (!isVersion(d)) { toast("Type the new version as numbers with a dot, for example 1.158.", "err"); nV.focus(); return; }
    const bv = toBranchVersion(d);
    if ((await versionsOf(s)).includes(bv)) { toast(`Version ${d} already exists. It is opened.`, "ok"); location.hash = `#/${bv}/${s}`; return; }
    const pub = await publishedOf(s);
    if (pub && toBranchVersion(pub) === bv) { toast(`${d} is the published version. Type the next version.`, "err"); nV.focus(); return; }
    const from = nFrom.value ? gh.branchName(nFrom.value, s) : gh.MAIN;
    history.replaceState(null, "", `#/${bv}/${s}`);
    // Keep the new version in this browser at once, so a reload does not lose it (it is still not on GitHub).
    load(s, bv, true, from).then(() => save()).catch((e) => toast(`Could not start ${d}: ${(e as Error).message}`, "err"));
  }, "go");
  nv.append(labelled("Guideline", nG), labelled("Copy from", nFrom), labelled("New version", nV), dl, nGo);

  // 3. A new guideline: blank, copy of another one, or import of a Figma export (guideline.json and/or guideline.md, PNG images).
  const ng = landingCard("Create a new guideline", "Start blank, copy an existing guideline, or import files from the Figma export.");
  const gName = h("input") as HTMLInputElement; gName.type = "text"; gName.id = "l-g-name"; gName.placeholder = "for example Rating Indicator";
  const gSlug = h("input") as HTMLInputElement; gSlug.type = "text"; gSlug.id = "l-g-slug"; gSlug.placeholder = "rating-indicator";
  let slugTouched = false;
  gName.addEventListener("input", () => { if (!slugTouched) gSlug.value = slugOf(gName.value); });
  gSlug.addEventListener("input", () => { slugTouched = true; });
  const gV = h("input") as HTMLInputElement; gV.type = "text"; gV.id = "l-g-version"; gV.placeholder = "for example 1.158"; gV.setAttribute("list", "l-versions");
  const radios = h("div", "radios"); const modes = [["blank", "Blank page"], ["copy", "Copy a guideline"], ["import", "Import files"]] as const;
  let mode: "blank" | "copy" | "import" = "blank";
  const copyBox = h("div", "sub"); const importBox = h("div", "sub");
  modes.forEach(([val, text], i) => {
    const l = h("label", "radio"); const r = h("input") as HTMLInputElement; r.type = "radio"; r.name = "l-g-mode"; r.id = `l-g-mode-${val}`; r.value = val; r.checked = i === 0;
    r.addEventListener("change", () => { mode = val; copyBox.hidden = val !== "copy"; importBox.hidden = val !== "import"; });
    l.append(r, document.createTextNode(` ${text}`)); radios.append(l);
  });
  const cG = selectOf(guidelineOptions(), "l-copy-guide"); cG.value = first;
  const cV = h("select") as HTMLSelectElement; cV.id = "l-copy-version";
  cG.addEventListener("change", () => fillVersions(cV, cG.value)); void fillVersions(cV, first);
  copyBox.append(labelled("Copy this guideline", cG), labelled("Version", cV)); copyBox.hidden = true;
  // Import: browse or drop. guideline.json and/or guideline.md, and the PNG images.
  const files: File[] = [];
  const list = h("ul", "filelist");
  const showFiles = () => { list.replaceChildren(...files.map((f, i) => { const li = h("li", "", `${f.name} `); const x = btn("✕", () => { files.splice(i, 1); showFiles(); }, "small"); x.title = `Remove ${f.name}`; li.append(x); return li; })); };
  const addFiles = (fl: FileList | null | undefined) => { for (const f of Array.from(fl ?? [])) if (/\.(json|md|png)$/i.test(f.name) && !files.some((x) => x.name === f.name)) files.push(f); showFiles(); };
  const pick = h("input") as HTMLInputElement; pick.type = "file"; pick.multiple = true; pick.accept = ".json,.md,.png,image/png"; pick.hidden = true; pick.id = "l-import-files";
  pick.addEventListener("change", () => { addFiles(pick.files); pick.value = ""; });
  const drop = h("div", "dropzone"); drop.append(h("p", "", "Drop guideline.json, guideline.md and PNG images here"), btn("Browse files…", () => pick.click(), "small"));
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("drop"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("drop"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("drop"); addFiles(e.dataTransfer?.files); });
  importBox.append(drop, pick, list); importBox.hidden = true;
  const gGo = btn("Create guideline", () => {
    createGuideline({ name: gName.value.trim(), slug: gSlug.value.trim(), version: gV.value.trim(), mode, copySlug: cG.value, copyVersion: cV.value, files: [...files] })
      .catch((e) => toast((e as Error).message, "err"));
  }, "go");
  ng.append(labelled("Name", gName), labelled("Short name (address)", gSlug), labelled("Version", gV), radios, copyBox, importBox, gGo);

  grid.append(edit, nv, ng);
  box.append(landingExtras());
  if (landingPrefill.mode === "version") { nv.classList.add("focus"); nv.scrollIntoView({ block: "center" }); nV.focus(); }
  landingPrefill = {};
}
// Builds a new guideline in this browser. The first Save creates its branch on GitHub.
async function createGuideline(o: { name: string; slug: string; version: string; mode: "blank" | "copy" | "import"; copySlug: string; copyVersion: string; files: File[] }) {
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
  } else if (o.mode === "copy") {
    if (!o.copySlug) throw new Error("Pick the guideline to copy.");
    const ref = o.copyVersion ? gh.branchName(o.copyVersion, o.copySlug) : gh.MAIN;
    const src = await gh.readJson<any>(`content/${o.copySlug}/guideline.json`, ref, undefined as any);
    if (!src?.model) throw new Error(`Could not read the guideline to copy (${o.copySlug}).`);
    model = JSON.parse(JSON.stringify(src.model));
    toast("Copying the images…", "busy");
    for (const b of imagesOf(model)) { const buf = await gh.readBinary(`content/${o.copySlug}/${imageFile(b)}`, ref); if (buf) images.set(imageFile(b), buf); }
  } else {
    model = { component: "", source: "figma", sections: rules.requiredSections.map((t) => ({ title: t, titleLevel: "h2" as const, blocks: [{ type: "text" as const, html: "<p></p>" }] })) };
    try { model = normalizeToReference(model); } catch { /* blank stays plain */ }
  }
  const name = o.name || model.pageTitle || "";
  if (!name) throw new Error("Type the name of the guideline.");
  const s = slugOf(o.slug || name);
  if (!s) throw new Error("Type a short name with letters or numbers.");
  if (guidelines.some((g) => g.slug === s)) throw new Error(`A guideline "${s}" exists already. Use "Prepare a new version" for it, or pick another name.`);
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
function showUnknown(name: string, v: string) {
  plainHeader(); $("#saved").textContent = "";
  const box = $("#content"); box.replaceChildren(); const card = h("div", "missing");
  card.append(h("h2", "", `No guideline named "${name}"`), h("p", "", "Pick one of these:"));
  for (const g of guidelines) { const a = h("a", "", g.title) as HTMLAnchorElement; a.href = `#/${v ? `${v}/` : ""}${g.slug}`; card.append(a); }
  box.append(card);
}
// Shown instead of a 404 when a version is not started yet. Starting it copies the latest published version.
function showMissing(s: string, v: string, pub: string) {
  plainHeader("Guideline Studio", [{ text: "Home", href: "#/" }, { text: "Components", menu: true }, { text: guidelines.find((g) => g.slug === s)?.title ?? prettyName(s), href: "#/" + s }]); $("#saved").textContent = "";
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
function skipCheck() {
  review.state.dismissed = undefined;
  review.state.lastCheck = { by: me(), role: $<HTMLSelectElement>("#role").value, time: now(), errors: errors(), hints: findings.filter((f) => f.severity === "warning").length, fixes: fixesMade(), copilot: "skipped, checked by a person", skipped: true };
  renderBar(); renderSide(); save();
}
// Before the article is marked uploaded to AEM: if no check passed on this version, ask. The person decides: run it, or skip it.
function gateReason(): string {
  const lc = review.state.lastCheck, fc = finalCheck;
  if (fc?.state === "success" || (lc && !checkIsStale() && (lc.skipped || lcErr(lc) === 0))) return "";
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
      btn("Skip: I checked it myself", () => { skipCheck(); end(true); }, "small"), btn("Cancel", () => end(false), "small"));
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
  const todo = (aiReport?.findings ?? []).filter((f) => !done.has(aiKey(f)));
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
  else if (aiState.phase === "none") box.append(h("p", "muted", "AI check: not run yet. Click Run check in the bar."));
  p.append(box);
  if (aiReport) {
    const all = h("div", "row ai-all"); all.append(
      btn(open.length ? `Apply all ${open.length} fixes` : "Apply all fixes", () => applyAllAi(), "small primary"),
      btn("Dismiss AI check", () => dismissAiCheck(), "small"));
    if (!open.length) (all.firstChild as HTMLButtonElement).disabled = true;
    p.append(all);
  }
  for (const f of open) {
    const c = card([h("span", `sev ${f.severity === "error" ? "error" : "warning"}`, f.severity === "error" ? "AI error" : "AI hint"), f.where], document.createTextNode(`${f.problem}\nNow: ${f.original}\nFix: ${f.fix}`), aiKeyOf(f));
    const r = h("div", "row"); r.append(btn("Apply fix", () => applyAiFix(f), "small primary"), btn("Dismiss", () => dismissAi(f), "small")); c.append(r); p.append(c);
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
      const run = await gh.latestAiRun();
      if (run && Date.parse(run.created) >= since && run.status === "completed") {
        if (run.conclusion === "success") {
          aiReport = await gh.readJson<AiReport | null>(`content/${slug}/review/ai-report.json`, `reports/${targetBranch()}`, null);
          aiState = { phase: "done" }; review.state.aiDone = [];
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
  review.state.dismissed = undefined;
  tab = "checks"; document.body.classList.add("drawer-open"); renderSide(); renderBar(); save();
  void startAiCheck();
  toast(`The check finished: ${errs} error${errs === 1 ? "" : "s"} and ${hints} hint${hints === 1 ? "" : "s"} to look at.${copilot.startsWith("review requested") ? " Copilot review requested on the pull request." : ""}`, errs ? "err" : "ok");
}
// from: where a new version is copied from (main, or another version branch of this guideline).
async function load(s: string, v = "", allowStart = false, from = "") {
  onLanding = false; document.body.classList.remove("landing"); closeVersionMenu(); selBid = selSid = "";
  slug = s; store.set("slug", s); selKey = ""; pending.clear();
  $<HTMLSelectElement>("#guideline").value = s; $<HTMLInputElement>("#version").value = v;
  version = v;
  // "main" = the published version. A version has its own branch: <version>/<component>.
  const exists = v ? await gh.branchExists(gh.branchName(v, s)) : false;
  const fresh = !!v && !exists; // a version that is not on GitHub yet
  const draftNew = fresh && newDraft?.slug === s && newDraft.version === v ? newDraft : null;
  const src = exists ? gh.branchName(v, s) : from || gh.MAIN;
  branch = src; baseRef = fresh ? src : gh.MAIN;
  lastCommitUrl = exists ? store.get(`commit:${branch}`) : "";
  const mainDoc = await gh.readJson<any>(`content/${s}/guideline.json`, gh.MAIN, undefined as any);
  let doc = draftNew ? draftNew.doc : src === gh.MAIN ? mainDoc : await gh.readJson<any>(`content/${s}/guideline.json`, src, undefined as any);
  // A new guideline that was not saved yet, after a reload: it comes back from the copy in this browser.
  const local = store.get(draftKey(s, v));
  if (!doc && fresh && local) { try { doc = { meta: { version: toDisplayVersion(v) }, model: JSON.parse(local).model }; } catch { /* bad draft */ } }
  if (!doc) { showUnknown(s, v); return; }
  const pubD = mainDoc ? publishedVersion(mainDoc) : "", pub = pubD ? toBranchVersion(pubD) : "";
  if (fresh && !draftNew && !allowStart && !local && v !== pub) { showMissing(s, v, pub); return; }
  if (draftNew) for (const [p, buf] of draftNew.images) pending.set(`content/${s}/${p}`, { b64: gh.toBase64(buf), url: URL.createObjectURL(new Blob([buf], { type: "image/png" })) });
  docRef = doc; model = doc.model;
  baseline = mainDoc?.model ?? null;
  // A new version starts with an empty review: no old status, sign-offs, suggestions or history.
  review = fresh ? { suggestions: [], history: [], state: {} } : {
    suggestions: await gh.readJson(`content/${s}/review/suggestions.json`, branch, []),
    history: await gh.readJson(`content/${s}/review/history.json`, branch, []),
    state: await gh.readJson(`content/${s}/review/state.json`, branch, {}),
  };
  aiReport = exists ? await gh.readJson<AiReport | null>(`content/${s}/review/ai-report.json`, `reports/${branch}`, null) : null; aiState = { phase: "none" };
  { const old = review.state.status as string | undefined; if (old && LEGACY[old]) review.state.status = LEGACY[old]; }
  // Opened from a Jira link (…/fiori-guideline-studio/?jira=FIORIDESIGN-17845): the ticket is filled in, nobody pastes it.
  const fromLink = new URLSearchParams(location.search).get("jira")?.match(JIRA_KEY)?.[0];
  if (fromLink && review.state.jira !== fromLink.toUpperCase()) { review.state.jira = fromLink.toUpperCase(); save(); }
  // A draft from an unsaved session in this browser comes back, so nothing is lost on reload.
  const draft = store.get(draftKey(s, v));
  let note = fresh ? `New ${draftNew || !mainDoc ? "guideline" : "version"} ${toDisplayVersion(v)}: not on GitHub yet. Save creates ${gh.branchName(v, s)}.`
    : !v ? "Published version. To change it, click the version chip and choose New version." : `Open update: ${branch}`;
  if (draft) { try { const d = JSON.parse(draft); model = d.model; review = d.review; dirty = true; note = "Unsaved draft from this browser restored"; } catch { /* bad draft: ignore */ } }
  else dirty = fresh; // a version that is not on GitHub yet can be saved at once
  assignIds(model); if (baseline) assignIds(baseline);
  F = collect(model); findings = allFindings();
  undoStack = []; redoStack = []; lastSnap = snap();
  finalCheck = null; renderPage(); renderSide(); renderBar(); $("#saved").textContent = note;
  logAct(fresh ? "started" : "opened");
  if (review.state.status === "approved" || review.state.status === "uploaded") refreshFinalCheck();
}
(async () => {
  rules = (await gh.rules()) as Rules;
  const list: { slug: string; title: string }[] = await gh.listGuidelines(); mainIndex = list; guidelines = list.map((g) => ({ ...g }));
  const tokenBox = $<HTMLInputElement>("#token"); tokenBox.placeholder = gh.getToken() ? "Token saved in this browser" : "Paste GitHub token";
  // Paste, then Enter or click away: the token is saved and checked with GitHub. The message says what happened.
  const showToken = (msg: string, ok: boolean) => { $("#saved").textContent = msg; $("#saved").style.color = ok ? "#256f3a" : "#aa0808"; };
  const checkToken = async () => {
    if (!gh.getToken()) { tokenBox.placeholder = "Paste GitHub token"; ghLogin = ""; store.set("ghlogin", ""); return; }
    tokenBox.placeholder = "Token saved ✓"; renderBar();
    try { const who = await gh.whoami(); const was = ghLogin; ghLogin = who; store.set("ghlogin", who); if (was !== who && onLanding) showLanding(); showToken(`Connected to GitHub as ${who}. You can save versions now.`, true); }
    catch (e) { tokenBox.placeholder = "Token not accepted"; showToken((e as Error).message, false); }
  };
  tokenBox.addEventListener("change", () => { const v = tokenBox.value.trim(); if (!v) return; gh.setToken(v); tokenBox.value = ""; checkToken(); });
  checkToken();
  $("#undo").addEventListener("click", undo); $("#redo").addEventListener("click", redo);
  $("#runcheck").addEventListener("click", () => { runCheck().catch((e) => toast(`Check failed: ${(e as Error).message}`, "err")); });
  $("#commit").addEventListener("click", async () => {
    if (!gh.getToken()) { toast("Paste your GitHub token in the token box (bottom right), then press Enter.", "err"); return; }
    try { await commitVersion(`${title()}: saved by ${me()}`); } catch (e) { saveFailed(e); }
  });
  const sel = $<HTMLSelectElement>("#guideline"); list.forEach((g) => sel.add(new Option(g.title, g.slug)));
  const role = store.get("role") || "designer"; $<HTMLSelectElement>("#role").value = role; syncRoleChip(); $<HTMLInputElement>("#suggest").checked = role === "writer"; $<HTMLInputElement>("#name").value = shownName(role);
  await addBranchGuidelines(); // new guidelines that exist only on a version branch
  // The bare address opens the start screen. An address with a guideline opens it.
  route();
})();
