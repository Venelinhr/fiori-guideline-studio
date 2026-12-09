// v3: ready section blocks, cut from the approved template (docs/templates/guideline-template.json),
// and the layout change that keeps the content (big images <-> small images, and so on).
// Pure functions on plain objects (no page, no GitHub). The template model is passed in.
import { uid, reId } from "./blocks";
import { stepById, type Variant } from "./flow";

type Sec = any;
type Blk = any;
export type Layout = NonNullable<Variant["layout"]>;

const isSub = (s: Sec) => s.titleLevel === "h3" || s.titleLevel === "h4";
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const strip = (h: string) => String(h ?? "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
const deco = (h: string) => strip(h).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** The H2 section with the given title and its H3/H4 sub-sections. */
export function templateGroup(tpl: { sections: Sec[] }, title: string): Sec[] {
  const i = tpl.sections.findIndex((s) => !isSub(s) && s.title === title);
  if (i < 0) return [];
  let e = i + 1; while (e < tpl.sections.length && isSub(tpl.sections[e])) e++;
  return tpl.sections.slice(i, e);
}

/** New ids for the sections and every block in them. */
function fresh(group: Sec[]): Sec[] {
  return clone(group).map((s: Sec) => { s.id = uid(); s.blocks.forEach(reId); return s; });
}

/** A ready section block: a copy of the template part, with new ids, a short title and its step and variant. */
export function presetFor(tpl: { sections: Sec[] }, stepId: string, variantId: string): Sec[] {
  const step = stepById(stepId); const v = step?.variants.find((x) => x.id === variantId) ?? step?.variants[0];
  if (!step || !v) return [];
  let group = fresh(templateGroup(tpl, v.tpl));
  if (!group.length) return [];
  // A layout that the template does not have as its own part (Types with small images): built from the template units.
  if (v.layout && guessLayout(stepId, group) !== v.layout) group = relayout(group, v.layout, step.units?.one ?? "part");
  group[0].title = step.title; group[0].step = step.id; group[0].variant = v.id;
  return group;
}

// ---------- pieces and units ----------
// A piece is one thing the user wrote or added: a heading, a text, an image, or another block (table, info box …).
export type Piece =
  | { k: "head"; level: "h3" | "h4"; html: string; sid?: string }
  | { k: "text"; html: string; bid?: string }
  | { k: "image"; block: Blk }
  | { k: "other"; block: Blk };
export interface Unit { head?: Extract<Piece, { k: "head" }>; body: Piece[] }

const HEAD = /(<h([34])[^>]*>[\s\S]*?<\/h\2>)/i;
function textPieces(b: Blk): Piece[] {
  const html = String(b.html ?? "");
  if (!HEAD.test(html)) return [{ k: "text", html, bid: b.id }];
  const out: Piece[] = [];
  for (const part of html.split(/(<h[34][^>]*>[\s\S]*?<\/h[34]>)/i)) {
    const m = part.match(/^<h([34])[^>]*>([\s\S]*?)<\/h[34]>$/i);
    if (m) out.push({ k: "head", level: m[1] === "3" ? "h3" : "h4", html: m[2].trim() });
    else if (part.trim()) out.push({ k: "text", html: part.trim() });
  }
  return out;
}
function blockPieces(b: Blk): Piece[] {
  switch (b.type) {
    case "text": return textPieces(b);
    case "image": return [{ k: "image", block: b }];
    case "title": return [{ k: "head", level: "h4", html: b.text }];
    case "columns": return b.columns.flat().flatMap(blockPieces);
    default: return [{ k: "other", block: b }];
  }
}
/** Everything the user put in a section group, in reading order (columns: left, then right). */
export function readPieces(group: Sec[]): Piece[] {
  const out: Piece[] = [];
  group.forEach((s, i) => {
    if (i > 0) out.push({ k: "head", level: s.titleLevel === "h4" ? "h4" : "h3", html: s.title, sid: s.id });
    s.blocks.forEach((b: Blk) => out.push(...blockPieces(b)));
  });
  return out;
}
/** Intro (the pieces before the first heading) and the units (each starts with a heading). */
export function toUnits(pieces: Piece[]): { intro: Piece[]; units: Unit[] } {
  const intro: Piece[] = [], units: Unit[] = [];
  for (const p of pieces) {
    if (p.k === "head") units.push({ head: p, body: [] });
    else if (units.length) units[units.length - 1].body.push(p);
    else intro.push(p);
  }
  // A section without headings (Anatomy, big component): the first text stays the intro, the rest is one unit.
  if (!units.length && intro.length > 1) {
    const first = intro.findIndex((p) => p.k === "text");
    const keep = first >= 0 ? intro.splice(first, 1) : [];
    units.push({ body: intro.splice(0) }); intro.push(...keep);
  }
  return { intro, units };
}

/** The layout a section group has now. */
export function guessLayout(stepId: string, group: Sec[]): Layout | undefined {
  const step = stepById(stepId); if (!step?.units) return undefined;
  const subs = group.slice(1); const has = (bs: Blk[], t: string) => bs.some((b) => b.type === t);
  const v = step.variants.find((x) => x.id === group[0]?.variant);
  if (v?.layout) {
    // The saved variant is right unless the content says otherwise (the user can move blocks).
    const cols = group.some((s) => has(s.blocks, "columns"));
    if ((v.layout.startsWith("cols") && cols) || (!v.layout.startsWith("cols") && !cols)) return v.layout;
  }
  if (subs.length && subs.some((s) => has(s.blocks, "columns"))) return "cols-sub";
  if (has(group[0].blocks, "columns")) return "cols-nosub";
  if (subs.length) return "full-sub";
  return stepId === "anatomy" ? "big" : "full-inline";
}

// ---------- building a layout from units ----------
function builder() {
  const used = new Set<string>();
  const id = (want?: string) => (want && !used.has(want) ? (used.add(want), want) : (() => { const n = uid(); used.add(n); return n; })());
  const text = (html: string, bid?: string): Blk => ({ id: id(bid), type: "text", html });
  const image = (b: Blk, cols: boolean): Blk => {
    const x = { ...b, id: id(b.id), variant: "large" };
    if (x.placeholder) x.placeholder = cols ? "2-column" : "full-width";
    return x;
  };
  const body = (ps: Piece[], cols: boolean): { texts: Blk[]; images: Blk[]; others: Blk[] } => {
    const texts: Blk[] = [], images: Blk[] = [], others: Blk[] = [];
    for (const p of ps) {
      if (p.k === "text") texts.push(text(p.html, p.bid));
      else if (p.k === "image") images.push(image(p.block, cols));
      else if (p.k === "head") texts.push(text(`<${p.level}>${p.html}</${p.level}>`));
      else others.push({ ...p.block, id: id(p.block.id) });
    }
    return { texts, images, others };
  };
  const columns = (left: Blk[], right: Blk[]): Blk => ({ id: id(), type: "columns", columnCount: 2, columns: [left.length ? left : [text("<p></p>")], right.length ? right : [text("<p></p>")]] });
  return { id, text, body, columns };
}

/**
 * The same content in another layout. Nothing is lost: every heading, text, image (same picture, caption and alt)
 * and table is put in the new layout in the same order. Kept ids keep open suggestions and history on their text.
 */
export function relayout(group: Sec[], layout: Layout, one = "part", units?: { intro: Piece[]; units: Unit[] }): Sec[] {
  const head = group[0];
  const { intro, units: us } = units ?? toUnits(readPieces(group));
  const k = builder(); k.id(head.id);
  const top: Sec = { ...clone({ ...head, blocks: [] }), blocks: [] };
  const subs: Sec[] = [];
  const introB = k.body(intro, false);
  // Intro order as written: text, images and other blocks one after the other.
  for (const p of intro) {
    if (p.k === "text") top.blocks.push(introB.texts.shift()!);
    else if (p.k === "image") top.blocks.push(introB.images.shift()!);
    else if (p.k === "head") top.blocks.push(introB.texts.shift()!);
    else top.blocks.push(introB.others.shift()!);
  }
  const cap = one.charAt(0).toUpperCase() + one.slice(1);
  us.forEach((u, i) => {
    const title = u.head ? deco(u.head.html) || `${cap} ${i + 1}` : `${cap} ${i + 1}`;
    const cols = layout.startsWith("cols");
    const b = k.body(u.body, cols);
    if (layout === "full-inline" || layout === "big") {
      if (u.head) top.blocks.push(k.text(`<${u.head.level}>${u.head.html}</${u.head.level}>`));
      // Text and images in the order they were written.
      for (const p of u.body) top.blocks.push(p.k === "text" || p.k === "head" ? b.texts.shift()! : p.k === "image" ? b.images.shift()! : b.others.shift()!);
      return;
    }
    if (layout === "cols-nosub") {
      if (u.head) top.blocks.push(k.text(`<${u.head.level}>${u.head.html}</${u.head.level}>`));
      top.blocks.push(k.columns(b.texts, b.images), ...b.others);
      return;
    }
    const sub: Sec = { id: k.id(u.head?.sid), title, titleLevel: u.head?.level === "h4" ? "h4" : "h3", blocks: [] };
    if (layout === "full-sub") for (const p of u.body) sub.blocks.push(p.k === "text" || p.k === "head" ? b.texts.shift()! : p.k === "image" ? b.images.shift()! : b.others.shift()!);
    else { sub.blocks.push(b.images.length ? k.columns(b.texts, b.images) : (b.texts.length ? b.texts : [k.text("<p></p>")])); sub.blocks = sub.blocks.flat(); sub.blocks.push(...b.others); }
    subs.push(sub);
  });
  if (!top.blocks.length) top.blocks.push(k.text("<p></p>"));
  return [top, ...subs];
}

/** One more unit (type, state, part), empty, with a placeholder picture. */
export function addUnit(group: Sec[], layout: Layout, one = "part", kind?: "table", tplGroup?: Sec[]): Sec[] {
  // With the template part of the same layout: the new part is a copy of the template's first part (with its sample text
  // and a placeholder picture), so it looks like the others at once. Without it: an empty text and a placeholder picture.
  if (tplGroup?.length && kind !== "table") {
    const cap = one.charAt(0).toUpperCase() + one.slice(1); const n = unitNames(group, one).length + 1; const out: Sec[] = clone(group);
    if (layout === "full-sub" || layout === "cols-sub") {
      const src = tplGroup[1];
      if (src) { const sub: Sec = clone(src); sub.id = uid(); sub.blocks.forEach(reId); sub.title = `${cap} ${n}`; out.push(sub); return out; }
    } else {
      const blocks: Blk[] = tplGroup[0].blocks; const isHead = (b: Blk) => b.type === "text" && /^\s*<h[34]/i.test(b.html ?? "");
      const i = blocks.findIndex(isHead);
      if (i >= 0) {
        let j = blocks.findIndex((b, k) => k > i && isHead(b)); if (j < 0) j = blocks.length;
        const unit: Blk[] = clone(blocks.slice(i, j)); unit.forEach(reId);
        unit[0].html = String(unit[0].html).replace(/(<h[34][^>]*>)[\s\S]*?(<\/h[34]>)/i, `$1${cap} ${n}$2`);
        out[0].blocks.push(...unit); return out;
      }
    }
  }
  // The parts that are there stay as they are. Only the new part is added: at the end of the section,
  // or (Accessibility) after the last sub-section with a table.
  const out: Sec[] = clone(group);
  const cap = one.charAt(0).toUpperCase() + one.slice(1);
  const n = unitNames(group, one).length + 1;
  const subs = out.slice(1); const level: "h3" | "h4" = subs[subs.length - 1]?.titleLevel === "h4" ? "h4" : "h3";
  const cols = layout.startsWith("cols");
  const text = (): Blk => ({ id: uid(), type: "text", html: "<p></p>" });
  const image = (): Blk => ({ id: uid(), type: "image", ref: "", caption: "", alt: "", variant: "large", placeholder: cols ? "2-column" : "full-width" });
  const body: Blk[] = kind === "table"
    ? [{ id: uid(), type: "table", rows: [["<p>Key combination</p>", "<p>What it does</p>"], ["", ""]] }]
    : cols ? [{ id: uid(), type: "columns", columnCount: 2, columns: [[text()], [image()]] }] : [text(), image()];
  if (layout === "full-sub" || layout === "cols-sub") {
    const sub = { id: uid(), title: `${cap} ${n}`, titleLevel: level, blocks: body };
    let at = out.length;
    if (kind === "table") { for (let i = out.length - 1; i > 0; i--) if (out[i].blocks.some((b: Blk) => b.type === "table")) { at = i + 1; break; } }
    out.splice(at, 0, sub);
  } else {
    out[0].blocks.push({ id: uid(), type: "text", html: `<h3>${cap} ${n}</h3>` }, ...body);
  }
  return out;
}
/** Before a change to a layout with sub-sections: blocks after the intro text (a table, an image) become the first sub-section. */
export function unitsFor(group: Sec[], layout: Layout, firstHead: string, level: "h3" | "h4" = "h3"): { intro: Piece[]; units: Unit[] } {
  const u = toUnits(readPieces(group));
  if (layout === "full-sub" || layout === "cols-sub") {
    const i = u.intro.findIndex((p, k) => k > 0 && p.k !== "text") ;
    const j = i >= 0 ? i : u.intro.findIndex((p) => p.k !== "text");
    if (j >= 0) u.units.unshift({ head: { k: "head", level, html: firstHead }, body: u.intro.splice(j) });
  }
  return u;
}
/** The same section without one unit. */
export function removeUnit(group: Sec[], layout: Layout, index: number, one = "part"): Sec[] {
  const u = toUnits(readPieces(group)); u.units.splice(index, 1);
  return relayout(group, layout, one, u);
}
/** Names of the units, for the Remove menu. */
export function unitNames(group: Sec[], one = "part"): string[] {
  const cap = one.charAt(0).toUpperCase() + one.slice(1);
  // The library tag (":badge, info, large, _, SAPUI5 Only:") is shown as "(SAPUI5 Only)".
  const tag = (t: string) => t.replace(/:badge,[^:]*?,\s*([^,:]+):/g, "($1)").trim();
  return toUnits(readPieces(group)).units.map((u, i) => (u.head ? tag(deco(u.head.html)) : "") || `${cap} ${i + 1}`);
}

/** What a group holds, to compare before and after a layout change (tests and the "nothing lost" check). */
export function contentOf(group: Sec[]): string[] {
  return readPieces(group).map((p) => p.k === "head" ? `H:${deco(p.html)}` : p.k === "text" ? `T:${strip(p.html)}` : p.k === "image" ? `I:${p.block.id}|${p.block.file ?? p.block.figmaName ?? ""}|${strip(p.block.caption)}` : `O:${p.block.type}:${JSON.stringify(p.block.rows ?? p.block.html ?? "")}`).filter((x) => x !== "T:");
}
