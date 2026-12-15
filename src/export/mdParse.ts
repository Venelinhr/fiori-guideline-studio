// GitHub layer (new file): reads an edited guideline.md back into the connector's GuidelineModel.
//
// Rule that keeps diffs small: a block that nobody edited keeps its ORIGINAL content from the previous
// model (exact HTML, image node id, image size). Only a block whose Markdown changed gets new HTML.
// So after one edited sentence, exactly one section is "changed" for the connector's matcher.
import type { GuidelineModel, Section, Block } from "../model";
import { renderBlock, pathKeys } from "./mdRender";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function inlineToHtml(md: string): string {
  let h = esc(md);
  h = h.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => `<a href="${u.replace(/"/g, "&quot;")}">${t}</a>`);
  h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/(^|[\s(])_([^_\s](?:[^_]*[^_\s])?)_(?=$|[\s.,;:)!?])/g, "$1<em>$2</em>");
  return h;
}

// One chunk = the lines between two blank lines.
function chunkToHtml(lines: string[]): string {
  if (lines.every((l) => /^- /.test(l))) return `<ul>${lines.map((l) => `<li>${inlineToHtml(l.slice(2))}</li>`).join("")}</ul>`;
  if (lines.every((l) => /^\d+\. /.test(l))) return `<ol>${lines.map((l) => `<li>${inlineToHtml(l.replace(/^\d+\. /, ""))}</li>`).join("")}</ol>`;
  return `<p>${lines.map((l) => inlineToHtml(l.trim().replace(/\\$/, ""))).join("<br>")}</p>`;
}
function chunks(lines: string[]): string[][] {
  const out: string[][] = []; let cur: string[] = [];
  for (const l of lines) { if (l.trim()) cur.push(l); else if (cur.length) { out.push(cur); cur = []; } }
  if (cur.length) out.push(cur);
  return out;
}
const linesToHtml = (lines: string[]) => chunks(lines).map(chunkToHtml).join("");
const splitRow = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => inlineToHtml(c.trim().replace(/\\\|/g, "|")));

const FENCE = /^::: (dont|do|info|message-strip|columns)\b\s*(.*)$/;
const IMAGE = /^!\[(.*)\]\((\S+?)(?: "([^"]*)")?\)$/;

export function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = []; let i = 0;
  const fenced = () => { const inner: string[] = []; i++; while (i < lines.length && lines[i].trim() !== ":::") inner.push(lines[i++]); i++; return inner; };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m: RegExpMatchArray | null;
    if ((m = line.match(FENCE))) {
      const [, kind, arg] = m; const inner = fenced();
      if (kind === "do" || kind === "dont") {
        const item = { doOrDont: kind as "do" | "dont", html: linesToHtml(inner), showDivider: false };
        const last = out[out.length - 1];
        if (last?.type === "when-to-use" && (last as { open?: boolean }).open) last.items.push(item);
        else out.push(Object.assign({ type: "when-to-use" as const, items: [item] }, { open: true }));
      } else if (kind === "info") out.push({ type: "info", infoClass: arg.trim(), html: linesToHtml(inner) });
      else if (kind === "message-strip") out.push({ type: "message-strip", style: arg.trim() === "warning" ? "warning" : "information", html: linesToHtml(inner) });
      else {
        const cols: string[][] = [[]];
        for (const l of inner) { if (l.trim() === "--- column ---") cols.push([]); else cols[cols.length - 1].push(l); }
        out.push({ type: "columns", columnCount: Number(arg) || cols.length, columns: cols.map(parseBlocks) });
      }
      continue;
    }
    // Anything that is not a do/dont fence ends an open do/dont group.
    const lastW = out[out.length - 1] as { open?: boolean } | undefined; if (lastW?.open) delete lastW.open;
    if ((m = line.match(IMAGE))) {
      const name = m[3] ?? m[2];
      const img: Block = { type: "image", ref: name, caption: "", variant: "large", figmaName: m[3], ...(m[1] ? { alt: m[1] } : {}) };
      i++;
      if (lines[i]?.startsWith("Caption: ")) { img.caption = lines[i].slice(9).trim(); i++; }
      out.push(img); continue;
    }
    if ((m = line.match(/^(#{2,6}) (.+)$/))) { out.push({ type: "title", level: m[1].length, text: m[2].trim() }); i++; continue; }
    if (line.startsWith("|")) {
      const rows: string[] = []; while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      out.push({ type: "table", rows: rows.filter((_r, k) => !(k === 1 && /^\|[\s:|-]+$/.test(_r.trim()))).map(splitRow) }); continue;
    }
    const chunk: string[] = [];
    while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !IMAGE.test(lines[i]) && !lines[i].startsWith("|") && !/^#{2,6} /.test(lines[i])) chunk.push(lines[i++]);
    out.push({ type: "text", html: chunkToHtml(chunk) });
  }
  for (const b of out) delete (b as { open?: boolean }).open;
  return out;
}

// Replace freshly parsed blocks by the previous blocks wherever the Markdown is the same.
// A previous text block can cover several chunks (paragraph + list), so try runs of chunks.
function reuse(fresh: Block[], prev: Block[]): Block[] {
  const pool = prev.map((b) => ({ b, md: renderBlock(b), used: false }));
  const out: Block[] = []; let i = 0;
  while (i < fresh.length) {
    let hit = false;
    const maxRun = fresh[i].type === "text" ? Math.min(8, fresh.length - i) : 1;
    for (let k = maxRun; k >= 1 && !hit; k--) {
      const run = fresh.slice(i, i + k);
      if (k > 1 && !run.every((b) => b.type === "text")) continue;
      const md = run.map(renderBlock).join("\n\n");
      const p = pool.find((x) => !x.used && x.md === md);
      if (p) { p.used = true; out.push(p.b); i += k; hit = true; }
    }
    if (!hit) out.push(fresh[i++]);
  }
  return out;
}

export interface ParsedGuideline { model: GuidelineModel; meta: Record<string, unknown>; }

export function parseGuidelineMd(md: string, prev?: GuidelineModel): ParsedGuideline {
  const fmMatch = md.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!fmMatch) throw new Error("guideline.md has no front matter (the --- block at the top).");
  const fm: Record<string, unknown> = {};
  for (const l of fmMatch[1].split("\n")) { const k = l.indexOf(": "); if (k > 0) fm[l.slice(0, k)] = JSON.parse(l.slice(k + 2)); }

  // Split into sections at ##, ### and #### headings, but not inside a ":::" block.
  const parts: { title?: string; level?: "h2" | "h3" | "h4"; lines: string[] }[] = [{ lines: [] }];
  let inFence = false;
  for (const line of fmMatch[2].split("\n")) {
    if (FENCE.test(line)) inFence = true; else if (line.trim() === ":::") inFence = false;
    const h = !inFence && line.match(/^(#{2,4}) (.+)$/);
    if (h) parts.push({ title: h[2].trim(), level: (["h2", "h3", "h4"] as const)[h[1].length - 2], lines: [] });
    else parts[parts.length - 1].lines.push(line);
  }
  const sections: Section[] = [];
  const lead = parseBlocks(parts[0].lines);
  if (lead.length) sections.push({ title: "Message Strip", noTitle: true, blocks: lead });
  for (const p of parts.slice(1)) sections.push({ title: p.title!, titleLevel: p.level, blocks: parseBlocks(p.lines) });

  if (prev) {
    const prevByKey = new Map<string, Section>();
    pathKeys(prev.sections).forEach((k, i) => { if (!prevByKey.has(k)) prevByKey.set(k, prev.sections[i]); });
    pathKeys(sections).forEach((k, i) => {
      const old = prevByKey.get(k); if (!old) return;
      const s = sections[i];
      s.blocks = reuse(s.blocks, old.blocks);
      // The Markdown cannot show "no heading level" (it prints ##). Keep what the previous model had.
      if (!old.titleLevel && s.titleLevel === "h2") delete s.titleLevel;
      // The Markdown has no ids. Keep the section's fixed id (set by Guideline Studio) so text history stays attached.
      const id = (old as { id?: string }).id;
      if (id) (s as { id?: string }).id = id;
    });
  }
  const { title, component, ...meta } = fm as { title?: string; component?: string };
  return { model: { component: component ?? prev?.component ?? "guideline", source: "figma", pageTitle: title ?? prev?.pageTitle, sections }, meta };
}
