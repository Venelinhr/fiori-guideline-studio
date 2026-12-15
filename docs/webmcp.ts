// Read-only tools for the Assistant (the "SAP Design chat" Chrome extension), offered with WebMCP.
// The extension adds document.modelContext (a WebMCP polyfill). Without the extension nothing happens.
// Every tool only reads GitHub. None commits, assigns, merges or deletes.
// The GitHub token stays in this page: the extension gets only the results, never the token.
import * as gh from "./gh";
import { auditModel, type Rules } from "../src/export/ruleAudit";
import { patternFindings } from "../checks/rules";

interface Field { key: string; label: string; section: string; text: string }
export interface StudioHooks {
  guidelines(): { slug: string; title: string; draft?: boolean }[];
  versionsOf(slug: string): Promise<string[]>;
  publishedOf(slug: string): Promise<string>;
  stageOf(state: any): string;
  roleOfStage(stage: string): string;
  STATUS: Record<string, string>;
  STATUS_HINT: Record<string, string>;
  ROLE_NAMES: Record<string, string>;
  current(): { onLanding: boolean; slug: string; title: string; version: string; role: string; login: string; name: string };
  fields(model: any): Field[];
  rules(): Rules;
  toDisplayVersion(v: string): string;
  toBranchVersion(d: string): string;
  open(slug: string, version: string): void;
}

const PAGE = "https://venelinhr.github.io/fiori-guideline-studio/";
const plain = (s: string) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const cut = (s: string, n = 220) => { const t = plain(s); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
// Fresh reads: the raw cache can be minutes old, so a time stamp is added.
const rawJson = async <T>(ref: string, path: string, fallback: T): Promise<T> => {
  try { const r = await fetch(`${gh.rawBase(ref)}/${path}?t=${Date.now()}`, { cache: "no-store" }); return r.ok ? ((await r.json()) as T) : fallback; } catch { return fallback; }
};
let teamCache: any = null;
const team = async () => (teamCache ??= await rawJson<any>(gh.MAIN, "content/team.json", {}));

export function registerStudioTools(H: StudioHooks): void {
  const ctx: any = (document as any).modelContext;
  if (!ctx || typeof ctx.registerTool !== "function" || (window as any).__studioTools) return;
  (window as any).__studioTools = true;

  // "1.159", "v1-159" or "" all work. "" or "published" means the published version (main).
  const bv = (v: unknown) => { const s = String(v ?? "").trim(); if (!s || /^(published|main)$/i.test(s)) return ""; return /^v\d/i.test(s) ? s.toLowerCase() : H.toBranchVersion(s); };
  const ref = (slug: string, v: string) => (v ? gh.branchName(v, slug) : gh.MAIN);
  const titleOf = (slug: string) => H.guidelines().find((g) => g.slug === slug)?.title ?? slug;
  const link = (slug: string, v: string) => `${PAGE}#/${v ? v + "/" : ""}${slug}`;
  // The task the question is about: the given one, else the version open in the editor.
  const pick = (a: any): { slug: string; v: string } => {
    const c = H.current();
    let slug = String(a?.slug ?? "").trim().toLowerCase();
    if (!slug) slug = c.slug;
    else if (!H.guidelines().some((g) => g.slug === slug)) { const t = H.guidelines().find((g) => g.title.toLowerCase() === slug || g.slug.includes(slug.replace(/\s+/g, "-"))); if (t) slug = t.slug; }
    if (!slug) throw new Error("Which guideline? Give slug (for example tab-bar) or open a version first.");
    const v = a?.version !== undefined && a?.version !== null && String(a.version) !== "" ? bv(a.version) : slug === c.slug ? c.version : "";
    return { slug, v };
  };
  const stateOf = (slug: string, v: string) => (v ? rawJson<any>(ref(slug, v), `content/${slug}/review/state.json`, {}) : Promise.resolve({}));
  const holderName = async (st: any, role: string) => (st?.team?.[role] || (await team())?.names?.[role] || "");

  const tools: { name: string; description: string; inputSchema: any; execute: (a: any) => Promise<unknown> }[] = [];
  const add = (name: string, description: string, properties: Record<string, any>, execute: (a: any) => Promise<unknown>) =>
    tools.push({ name, description, inputSchema: { type: "object", properties }, execute });
  const SV = { slug: { type: "string", description: "Guideline slug, for example tab-bar. Empty: the one open in the editor." }, version: { type: "string", description: "Version such as 1.159. Empty: the open version. 'published' for the published one." } };

  add("studio_context", "What the user has open in Guideline Studio now: start screen or a guideline and version, their role, name and GitHub login.", {}, async () => {
    const c = H.current();
    return { onStartScreen: c.onLanding, slug: c.slug || null, title: c.slug ? c.title || titleOf(c.slug) : null, version: c.version ? H.toDisplayVersion(c.version) : c.slug ? "published" : null, role: H.ROLE_NAMES[c.role] ?? c.role, name: c.name, githubLogin: c.login || null, link: c.slug ? link(c.slug, c.version) : PAGE };
  });

  add("studio_board", "The task list of Guideline Studio: every guideline version with its stage, who has it now, the last step and when. Same data as the start screen list. Use it for 'my tasks', 'what waits for the writer', 'what is in AEM', 'what is stale'.",
    { filter: { type: "string", enum: ["mine", "wip", "approved", "in_aem", "published", "stale", "all"], description: "mine = waits for the user's role. wip = not approved yet. stale = no step for 5 days or more." },
      assignee: { type: "string", enum: ["designer", "writer", "editor"], description: "Only versions that wait for this role. Editor includes Approved versions (the editor uploads them to AEM). Use it without filter, or with filter all." },
      search: { type: "string", description: "Part of a guideline name." }, limit: { type: "number" } },
    async (a) => {
      const c = H.current(), q = String(a?.search ?? "").toLowerCase(), rows: any[] = [];
      const list = H.guidelines().filter((g) => !q || (g.title + " " + g.slug).toLowerCase().includes(q));
      const jobs = list.map(async (g) => {
        const [pub, vs] = await Promise.all([H.publishedOf(g.slug), H.versionsOf(g.slug)]);
        const sts = await Promise.all(vs.map((v) => stateOf(g.slug, v)));
        for (let i = 0; i < vs.length; i++) {
          const st = sts[i], stage = H.stageOf(st), role = H.roleOfStage(stage), last = (st.signoffs ?? []).slice(-1)[0];
          const days = last ? Math.floor((Date.now() - Date.parse(last.time)) / 864e5) : null;
          rows.push({ slug: g.slug, title: g.title, version: H.toDisplayVersion(vs[i]), stage, status: H.STATUS[stage] ?? stage, meaning: H.STATUS_HINT[stage] ?? "", waitsFor: H.ROLE_NAMES[role] ?? (role || "nobody"), holder: await holderName(st, role), mine: !!role && role === c.role,
            lastStep: last ? `${last.action} by ${last.name}` : null, lastTime: last?.time ?? null, daysSinceLastStep: days, link: link(g.slug, vs[i]) });
        }
        if (!g.draft && pub) rows.push({ slug: g.slug, title: g.title, version: pub, stage: "published", status: "Published on the portal", waitsFor: "nobody", holder: "", mine: false, lastStep: null, lastTime: null, daysSinceLastStep: null, link: link(g.slug, "") });
      });
      await Promise.all(jobs);
      const f = String(a?.filter ?? "all");
      let out = rows.filter((r) => f === "all" || (f === "mine" && r.mine) || (f === "wip" && !["approved", "uploaded", "published"].includes(r.stage)) || (f === "approved" && r.stage === "approved") || (f === "in_aem" && r.stage === "uploaded") || (f === "published" && r.stage === "published") || (f === "stale" && r.stage !== "published" && r.stage !== "uploaded" && (r.daysSinceLastStep === null || r.daysSinceLastStep >= 5)));
      if (a?.assignee) out = out.filter((r) => r.waitsFor === H.ROLE_NAMES[a.assignee]);
      out.sort((x, y) => Number(y.mine) - Number(x.mine) || (Date.parse(y.lastTime ?? "") || 0) - (Date.parse(x.lastTime ?? "") || 0));
      const counts = { mine: rows.filter((r) => r.mine).length, wip: rows.filter((r) => !["approved", "uploaded", "published"].includes(r.stage)).length, approved: rows.filter((r) => r.stage === "approved").length, in_aem: rows.filter((r) => r.stage === "uploaded").length, published: rows.filter((r) => r.stage === "published").length };
      return { you: { role: H.ROLE_NAMES[c.role] ?? c.role, name: c.name }, counts, total: out.length, rows: out.slice(0, Math.max(1, Math.min(Number(a?.limit) || 40, 80))) };
    });

  add("studio_status", "Status of one guideline version: stage, who has it now, the team, all sign-offs, pull request, last check and Jira.", SV, async (a) => {
    const { slug, v } = pick(a);
    if (!v) return { slug, title: titleOf(slug), version: await H.publishedOf(slug), stage: "published", status: "Published on the portal", link: link(slug, "") };
    const st = await stateOf(slug, v), stage = H.stageOf(st), role = H.roleOfStage(stage), lc = st.lastCheck;
    const pr = await gh.prOf(ref(slug, v)).catch(() => undefined);
    return { slug, title: titleOf(slug), version: H.toDisplayVersion(v), branch: ref(slug, v), stage, status: H.STATUS[stage] ?? stage, meaning: H.STATUS_HINT[stage] ?? "",
      waitsFor: H.ROLE_NAMES[role] ?? (role || "nobody"), holder: await holderName(st, role),
      signoffs: (st.signoffs ?? []).slice(-12).map((s: any) => ({ role: H.ROLE_NAMES[s.role] ?? s.role, name: s.name, action: s.action, time: s.time })),
      pullRequest: pr ?? st.pr ?? null, jira: st.jira ? { key: st.jira, url: `https://jira.tools.sap/browse/${st.jira}` } : null,
      lastCheck: lc ? { by: lc.by, time: lc.time, errors: lc.errors + (lc.ai?.errors ?? 0), hints: lc.hints + (lc.ai?.hints ?? 0), skipped: !!lc.skipped } : null,
      link: link(slug, v), github: `https://github.com/${gh.REPO}/tree/${encodeURI(ref(slug, v))}` };
  });

  add("studio_team", "Who is who for one guideline version: designer, UX writer and editor (names), the GitHub users that get the emails, and who has it now.", SV, async (a) => {
    const { slug, v } = pick(a); const st = await stateOf(slug, v), t = await team(), stage = H.stageOf(st), role = H.roleOfStage(stage);
    const out: any = { slug, title: titleOf(slug), version: v ? H.toDisplayVersion(v) : "published", waitsFor: H.ROLE_NAMES[role] ?? (role || "nobody"), roles: {} };
    for (const r of ["designer", "writer", "editor"]) out.roles[H.ROLE_NAMES[r]] = { name: st?.team?.[r] || t?.names?.[r] || "", githubUsers: t?.[r] ?? [] };
    return out;
  });

  add("studio_history", "Who changed what and when in one version: the text history (old and new text per change) and the GitHub commits. 'text' finds the changes of one sentence or section.",
    { ...SV, text: { type: "string", description: "Optional: words of a sentence, a heading or a section name to trace." }, limit: { type: "number" } },
    async (a) => {
      const { slug, v } = pick(a); const r = ref(slug, v), q = plain(String(a?.text ?? "")).toLowerCase().replace(/[….]+$/, ""), n = Math.max(1, Math.min(Number(a?.limit) || 15, 40));
      const hist = v ? await gh.readJson<any[]>(`content/${slug}/review/history.json`, r, []).catch(() => []) : [];
      const hit = (h: any) => !q || [h.section, h.label, h.old, h.new].some((x) => plain(x).toLowerCase().includes(q));
      const changes = hist.filter(hit).slice(-n).reverse().map((h) => ({ time: h.time, author: h.author, kind: h.kind, section: h.section, field: h.label, old: cut(h.old), new: cut(h.new), acceptedBy: h.acceptedBy }));
      const commits = await gh.listCommits(r, `content/${slug}`, n).catch(() => []);
      return { slug, title: titleOf(slug), version: v ? H.toDisplayVersion(v) : "published", search: q || null, changes, commits, githubHistory: `https://github.com/${gh.REPO}/commits/${encodeURI(r)}/content/${slug}` };
    });

  const readModel = async (slug: string, v: string) => (await gh.readJson<any>(`content/${slug}/guideline.json`, ref(slug, v), null))?.model ?? null;
  add("studio_diff", "What changed in the text between two versions of one guideline (by default: the version against the published one). Gives changed, added and removed fields with old and new text.",
    { slug: SV.slug, from: { type: "string", description: "Older version, or 'published' (default)." }, to: { type: "string", description: "Newer version. Default: the open version." }, section: { type: "string", description: "Optional: only this section." } },
    async (a) => {
      const { slug, v } = pick({ slug: a?.slug, version: a?.to }); const from = bv(a?.from ?? "");
      const [mo, mn] = await Promise.all([readModel(slug, from), readModel(slug, v)]);
      if (!mn) throw new Error(`No guideline.json for ${slug} ${v || "published"}.`);
      const O = new Map((mo ? H.fields(mo) : []).map((f) => [f.key, f])), N = H.fields(mn), sec = String(a?.section ?? "").toLowerCase();
      const inSec = (f: Field) => !sec || f.section.toLowerCase().includes(sec);
      const changed = N.filter((f) => inSec(f) && O.has(f.key) && plain(O.get(f.key)!.text) !== plain(f.text)).map((f) => ({ section: f.section, field: f.label, old: cut(O.get(f.key)!.text, 300), new: cut(f.text, 300) }));
      const added = N.filter((f) => inSec(f) && !O.has(f.key)).map((f) => ({ section: f.section, field: f.label, text: cut(f.text) }));
      const nk = new Set(N.map((f) => f.key)); const removed = [...O.values()].filter((f) => inSec(f) && !nk.has(f.key)).map((f) => ({ section: f.section, field: f.label, text: cut(f.text) }));
      return { slug, title: titleOf(slug), from: from ? H.toDisplayVersion(from) : "published", to: v ? H.toDisplayVersion(v) : "published", counts: { changed: changed.length, added: added.length, removed: removed.length }, changed: changed.slice(0, 30), added: added.slice(0, 15), removed: removed.slice(0, 15) };
    });

  add("studio_guideline", "The text of one guideline version: the list of sections, the full text of one section, or every place where some words appear ('text', searches all sections).", { ...SV, section: { type: "string", description: "Optional section name. Without it: only the section list." }, text: { type: "string", description: "Optional: words to find in all sections. Returns each field that contains them." } }, async (a) => {
    const { slug, v } = pick(a); const m = await readModel(slug, v); if (!m) throw new Error(`No guideline.json for ${slug} ${v || "published"}.`);
    const F = H.fields(m), sec = String(a?.section ?? "").toLowerCase(), q = plain(String(a?.text ?? "")).toLowerCase().replace(/[….]+$/, "");
    if (q) { const hits = F.filter((f) => plain(f.text).toLowerCase().includes(q)); return { slug, version: v ? H.toDisplayVersion(v) : "published", text: q, found: hits.length, matches: hits.slice(0, 10).map((f) => ({ section: f.section, field: f.label, text: cut(f.text, 600) })) }; }
    if (!sec) return { slug, title: titleOf(slug), version: v ? H.toDisplayVersion(v) : "published", sections: [...new Set(F.map((f) => f.section))] };
    return { slug, version: v ? H.toDisplayVersion(v) : "published", section: a.section, fields: F.filter((f) => f.section.toLowerCase().includes(sec)).slice(0, 40).map((f) => ({ field: f.label, text: cut(f.text, 1200) })) };
  });

  add("studio_suggestions", "Text suggestions of the UX writer on one version: open, accepted or rejected, with old and proposed text.", { ...SV, state: { type: "string", enum: ["open", "accepted", "rejected", "all"] } }, async (a) => {
    const { slug, v } = pick(a); if (!v) return { slug, open: 0, suggestions: [] };
    const list = await gh.readJson<any[]>(`content/${slug}/review/suggestions.json`, ref(slug, v), []).catch(() => []);
    const s = String(a?.state ?? "open");
    return { slug, title: titleOf(slug), version: H.toDisplayVersion(v), counts: { open: list.filter((x) => x.status === "open").length, accepted: list.filter((x) => x.status === "accepted").length, rejected: list.filter((x) => x.status === "rejected").length },
      suggestions: list.filter((x) => s === "all" || x.status === s).slice(-20).map((x) => ({ status: x.status, section: x.section, field: x.label, old: cut(x.old), proposed: cut(x.new), author: x.author, time: x.time, decidedBy: x.by })) };
  });

  add("studio_checks", "Errors and hints of one version: the rule check run now on the saved text, the last AI check report, the last check that was run in the editor, and the final check on GitHub.", SV, async (a) => {
    const { slug, v } = pick(a); const r = ref(slug, v); const m = await readModel(slug, v);
    const f = m ? [...auditModel(m, H.rules()), ...patternFindings(m)] : [];
    const st = await stateOf(slug, v); const ai = v ? await gh.readJson<any>(`content/${slug}/review/ai-report.json`, `reports/${r}`, null).catch(() => null) : null;
    const fin = await gh.finalCheck(slug).catch(() => null);
    return { slug, title: titleOf(slug), version: v ? H.toDisplayVersion(v) : "published",
      rules: { errors: f.filter((x) => x.severity === "error").length, hints: f.filter((x) => x.severity === "warning").length, list: f.filter((x) => x.severity !== "info").slice(0, 25).map((x) => ({ severity: x.severity === "error" ? "error" : "hint", where: x.where, problem: cut(x.message, 200), fix: x.suggestion ? cut(x.suggestion, 160) : undefined })) },
      ai: ai ? { time: ai.time, model: ai.model, errors: ai.errors, hints: ai.hints, list: (ai.findings ?? []).slice(0, 15).map((x: any) => ({ severity: x.severity, where: x.where, problem: cut(x.problem, 200), fix: cut(x.fix, 160) })) } : null,
      lastCheckInEditor: st.lastCheck ? { by: st.lastCheck.by, time: st.lastCheck.time, errors: st.lastCheck.errors, hints: st.lastCheck.hints, skipped: !!st.lastCheck.skipped } : null,
      finalCheckOnMain: fin && fin.state !== "none" ? fin : null };
  });

  add("studio_task_thread", "The GitHub task issue of a version ('<Title> <version> · tasks'): the assign messages and comments, newest last.", SV, async (a) => {
    const { slug, v } = pick(a); if (!v) return { slug, issue: null, comments: [] };
    const t = `${titleOf(slug)} ${H.toDisplayVersion(v)} · tasks`; const is = await gh.findIssue(t).catch(() => undefined);
    return { slug, version: H.toDisplayVersion(v), issueTitle: t, issue: is ?? null, comments: is ? await gh.issueComments(is.number).catch(() => []) : [] };
  });

  add("studio_open", "Open a guideline version in the Studio editor (only moves the page, changes nothing).", SV, async (a) => {
    const { slug, v } = pick(a); H.open(slug, v); return { opened: link(slug, v) };
  });

  void (async () => {
    for (const t of tools) {
      // A failed read comes back as { error } with the reason. A thrown error would reach the Assistant only as "Tool execution failed".
      const run = async (x: any) => { try { return await t.execute(x ?? {}); } catch (e) { return { error: (e as Error).message || String(e) }; } };
      try { await ctx.registerTool({ ...t, annotations: { readOnlyHint: true }, execute: run }); } catch (e) { console.warn("Studio tool not registered:", t.name, e); }
    }
  })();
}
