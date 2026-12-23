// Structure changes on the article model: add, copy, delete and move blocks and sections.
// Pure functions on the model (no page, no GitHub). The editor (main.ts) calls them and then re-draws.
import type { GuidelineModel, Block } from "../src/model";

export const uid = () => Math.random().toString(36).slice(2, 10);

// What the picker can add. The 8 block types the GitHub→AEM sender supports, with their common variants.
export type AddKind =
  | "section-h2" | "section-h3" | "title" | "text" | "image-large" | "image-small" | "table"
  | "ms-information" | "ms-warning" | "info-toptip" | "columns-2" | "columns-3" | "dodont";

const emptyText = () => "<p></p>";

/** A new, empty block of the given kind. Every block (and every block inside columns) gets its own id. */
export function newBlock(kind: AddKind): any {
  let b: any;
  switch (kind) {
    case "title": b = { type: "title", level: 4, text: "" }; break;
    case "text": b = { type: "text", html: emptyText() }; break;
    case "image-large": case "image-small": b = { type: "image", ref: "", caption: "", alt: "", variant: kind === "image-large" ? "large" : "small" }; break;
    case "table": b = { type: "table", rows: [["Header 1", "Header 2"], ["", ""]] }; break;
    case "ms-information": case "ms-warning": b = { type: "message-strip", style: kind === "ms-information" ? "information" : "warning", html: emptyText() }; break;
    case "info-toptip": b = { type: "info", infoClass: "toptip", html: emptyText() }; break;
    case "columns-2": case "columns-3": {
      const n = kind === "columns-2" ? 2 : 3;
      b = { type: "columns", columnCount: n, columns: Array.from({ length: n }, () => [{ type: "text", html: emptyText() }]) }; break;
    }
    case "dodont": b = { type: "when-to-use", items: [{ doOrDont: "do", html: emptyText(), showDivider: false }, { doOrDont: "dont", html: emptyText(), showDivider: false }] }; break;
    default: throw new Error(`Not a block kind: ${kind}`);
  }
  return reId(b);
}

/** Gives the block, and every block inside it, a new id. */
export function reId(b: any): any {
  b.id = uid();
  if (b.type === "columns") b.columns.forEach((col: any[]) => col.forEach(reId));
  return b;
}
/** A deep copy with new ids. */
export const cloneBlock = (b: any): any => reId(JSON.parse(JSON.stringify(b)));

/** Every id inside a block (itself and the blocks in its columns). */
export function idsIn(b: any): string[] {
  return [b.id, ...(b.type === "columns" ? b.columns.flat().flatMap(idsIn) : [])];
}

export interface Hit { list: any[]; index: number; si: number; block: any; inColumns: boolean }
/** Where a block is: the list that holds it (a section or a column), its index, and its section. */
export function findBlock(m: GuidelineModel, id: string): Hit | null {
  for (let si = 0; si < m.sections.length; si++) {
    const walk = (list: any[], inColumns: boolean): Hit | null => {
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b.id === id) return { list, index: i, si, block: b, inColumns };
        if (b.type === "columns") for (const col of b.columns) { const r = walk(col, true); if (r) return r; }
      }
      return null;
    };
    const r = walk(m.sections[si].blocks as any[], false); if (r) return r;
  }
  return null;
}

export const sectionIndex = (m: GuidelineModel, sid: string) => (m.sections as any[]).findIndex((s) => s.id === sid);
const isSub = (s: any) => s.titleLevel === "h3" || s.titleLevel === "h4";
/** An H2 section together with the H3/H4 sub-sections after it: [start, end). Other sections: just themselves. */
export function groupRange(m: GuidelineModel, si: number): [number, number] {
  const s: any = m.sections[si];
  if (!s || s.noTitle || isSub(s)) return [si, si + 1];
  let e = si + 1; while (e < m.sections.length && isSub(m.sections[e])) e++;
  return [si, e];
}

/** Puts a block right after another block (in the same list), or at the start of a section. */
export function insertAfter(m: GuidelineModel, afterId: string, b: any): boolean {
  const hit = findBlock(m, afterId); if (!hit) return false;
  hit.list.splice(hit.index + 1, 0, b); return true;
}
export function insertAtStart(m: GuidelineModel, sid: string, b: any): boolean {
  const si = sectionIndex(m, sid); if (si < 0) return false;
  (m.sections[si].blocks as any[]).unshift(b); return true;
}
export function removeBlock(m: GuidelineModel, id: string): any | null {
  const hit = findBlock(m, id); if (!hit) return null;
  return hit.list.splice(hit.index, 1)[0];
}

/**
 * Moves a block one step or to the end of its list. At the edge of a section, a block in the section itself
 * moves into the section before or after (it does not leave a column).
 */
export function moveBlock(m: GuidelineModel, id: string, dir: "up" | "down" | "top" | "bottom"): boolean {
  const hit = findBlock(m, id); if (!hit) return false;
  const { list, index } = hit; const b = list[index];
  if (dir === "top") { if (index === 0) return false; list.splice(index, 1); list.unshift(b); return true; }
  if (dir === "bottom") { if (index === list.length - 1) return false; list.splice(index, 1); list.push(b); return true; }
  const to = dir === "up" ? index - 1 : index + 1;
  if (to >= 0 && to < list.length) { list.splice(index, 1); list.splice(to, 0, b); return true; }
  if (hit.inColumns) return false;
  // Across sections: the last block of the section before, or the first block of the section after.
  const next = dir === "up" ? hit.si - 1 : hit.si + 1;
  const target: any = m.sections[next]; if (!target) return false;
  list.splice(index, 1);
  if (dir === "up") target.blocks.push(b); else target.blocks.unshift(b);
  return true;
}

/** Drag and drop: moves a block before or after another block, or to the end of a section. */
export function moveBlockTo(m: GuidelineModel, id: string, to: { beforeId?: string; afterId?: string; sectionEnd?: string }): boolean {
  const hit = findBlock(m, id); if (!hit) return false;
  const targetId = to.beforeId ?? to.afterId;
  // A columns block cannot go inside itself.
  if (targetId && idsIn(hit.block).includes(targetId)) return false;
  const b = hit.list.splice(hit.index, 1)[0];
  if (to.sectionEnd) { const si = sectionIndex(m, to.sectionEnd); if (si < 0) { hit.list.splice(hit.index, 0, b); return false; } (m.sections[si].blocks as any[]).push(b); return true; }
  const t = findBlock(m, targetId!); if (!t) { hit.list.splice(hit.index, 0, b); return false; }
  t.list.splice(to.beforeId ? t.index : t.index + 1, 0, b); return true;
}

export function newSection(level: "h2" | "h3", title: string): any {
  return { id: uid(), title, titleLevel: level, blocks: [newBlock("text")] };
}
/** A new section after a section. An H2 goes after the whole H2 group (with its sub-sections). An H3 goes right after the section. */
export function insertSectionAfter(m: GuidelineModel, sid: string, s: any): boolean {
  const si = sectionIndex(m, sid); if (si < 0) return false;
  const at = s.titleLevel === "h2" ? groupRange(m, si)[1] : si + 1;
  (m.sections as any[]).splice(at, 0, s); return true;
}
export function removeSection(m: GuidelineModel, sid: string): any | null {
  const si = sectionIndex(m, sid); if (si < 0) return null;
  return (m.sections as any[]).splice(si, 1)[0];
}
export function duplicateSection(m: GuidelineModel, sid: string): any | null {
  const si = sectionIndex(m, sid); if (si < 0) return null;
  const [a, e] = groupRange(m, si);
  const copies = (m.sections as any[]).slice(a, e).map((s) => { const c = JSON.parse(JSON.stringify(s)); c.id = uid(); c.blocks.forEach(reId); delete c.aemPath; delete c.titlePath; delete c.childPaths; delete c.parentAemPath; return c; });
  copies[0].title = `${copies[0].title} (copy)`;
  (m.sections as any[]).splice(e, 0, ...copies); return copies[0];
}
/** Moves an H2 section with its sub-sections (or one sub-section) one step up or down. */
export function moveSection(m: GuidelineModel, sid: string, dir: "up" | "down"): boolean {
  const si = sectionIndex(m, sid); if (si < 0) return false;
  const secs = m.sections as any[]; const [a, e] = groupRange(m, si); const s = secs[si];
  if (isSub(s)) {
    const to = dir === "up" ? si - 1 : si + 1;
    if (to < 0 || to >= secs.length || secs[to].noTitle) return false;
    secs.splice(si, 1); secs.splice(to, 0, s); return true;
  }
  const group = secs.slice(a, e);
  if (dir === "up") {
    // The H2 group before this one.
    let p = a - 1; while (p >= 0 && isSub(secs[p])) p--;
    if (p < 0 || secs[p].noTitle) return false;
    secs.splice(a, group.length); secs.splice(p, 0, ...group); return true;
  }
  if (e >= secs.length) return false;
  const [, ne] = groupRange(m, e);
  secs.splice(a, group.length); secs.splice(ne - group.length, 0, ...group); return true;
}
/** Drag and drop of a section group before another section. */
export function moveSectionTo(m: GuidelineModel, sid: string, beforeSid: string | null): boolean {
  const si = sectionIndex(m, sid); if (si < 0 || sid === beforeSid) return false;
  const secs = m.sections as any[]; const [a, e] = groupRange(m, si);
  const group = secs.splice(a, e - a);
  if (beforeSid && group.some((g) => g.id === beforeSid)) { secs.splice(a, 0, ...group); return false; }
  const at = beforeSid ? secs.findIndex((s) => s.id === beforeSid) : secs.length;
  secs.splice(at < 0 ? secs.length : at, 0, ...group); return true;
}

/** The marker texts of the Related Links layout. They must stay where they are. */
export const isMarker = (b: any) => b?.type === "text" && /^\s*(<p>)?\s*\[\/?(internal|external)_only\]\s*(<\/p>)?\s*$/i.test(b.html ?? "");
