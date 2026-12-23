// src/export/mdRender.ts
var slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
var ENT = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
var decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m]);
function htmlToMd(html) {
  let h3 = html;
  h3 = h3.replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, u, t) => `[${t.replace(/<[^>]+>/g, "")}](${decode(u)})`);
  h3 = h3.replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, (_m, _t, inner) => {
    const core = inner.trim();
    if (!core) return inner;
    return `${inner.match(/^\s*/)?.[0] ?? ""}**${core}**${inner.match(/\s*$/)?.[0] ?? ""}`;
  });
  h3 = h3.replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, "_$2_");
  h3 = h3.replace(/<br\s*\/?>/gi, "\\\n");
  h3 = h3.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_m, inner) => {
    let n = 0;
    return "\n" + inner.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_x, t) => `${++n}. ${t.trim()}
`) + "\n";
  });
  h3 = h3.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (_m, inner) => "\n" + inner.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_x, t) => `- ${t.trim()}
`) + "\n");
  h3 = h3.replace(/<h([2-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n, t) => `

${"#".repeat(Number(n))} ${t.replace(/<[^>]+>/g, "").trim()}

`);
  h3 = h3.replace(/<\/p>\s*<p[^>]*>/gi, "\n\n").replace(/<\/?p[^>]*>/gi, "\n");
  h3 = h3.replace(/<[^>]+>/g, "");
  return decode(h3).split("\n").map((l) => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
var cell = (s) => htmlToMd(s).replace(/\n+/g, " ").replace(/\|/g, "\\|");
var imageFile = (b) => b.file ? `images/${b.file}` : `images/${slug(b.figmaName ?? b.ref)}.png`;
function renderColumnBlock(b) {
  if (b.type !== "text") return renderBlock(b);
  return htmlToMd(b.html.replace(/<\/p>\s*<p[^>]*>/gi, "<br>"));
}
function renderBlock(b) {
  switch (b.type) {
    case "text":
      return htmlToMd(b.html);
    case "title":
      return `${"#".repeat(Math.min(Math.max(b.level, 2), 6))} ${b.text}`;
    case "image": {
      if (!isGuidelineImage(b)) return "";
      const cap = b.caption ? `
Caption: ${b.caption}` : "";
      return `![${(b.alt ?? "").replace(/[\[\]]/g, "")}](${imageFile(b)} "${b.figmaName ?? b.ref}")${cap}`;
    }
    case "table": {
      const [head, ...rows] = b.rows;
      if (!head) return "";
      return [`| ${head.map(cell).join(" | ")} |`, `|${" --- |".repeat(head.length)}`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");
    }
    case "message-strip":
      return `::: message-strip ${b.style}
${htmlToMd(b.html)}
:::`;
    case "info":
      return `::: info ${b.infoClass}
${htmlToMd(b.html)}
:::`;
    case "columns":
      return `::: columns ${b.columnCount}
${b.columns.map((col) => col.map(renderColumnBlock).join("\n\n")).join("\n\n--- column ---\n\n")}
:::`;
    case "when-to-use":
      return b.items.map((i) => `::: ${i.doOrDont}
${htmlToMd(i.html)}
:::`).join("\n\n");
    default:
      return `<!-- unsupported block -->`;
  }
}
var LEVEL = { h2: 2, h3: 3, h4: 4 };
function renderSection(s) {
  const head = s.noTitle ? "" : `${"#".repeat(LEVEL[s.titleLevel ?? "h2"])} ${s.title}

`;
  return head + s.blocks.map(renderBlock).filter(Boolean).join("\n\n");
}
var imagesOf = (m) => {
  const out = [];
  const walk = (bs) => bs.forEach((b) => {
    if (b.type === "image") {
      if (isGuidelineImage(b)) out.push(b);
    } else if (b.type === "columns") b.columns.forEach(walk);
  });
  m.sections.forEach((s) => walk(s.blocks));
  return out;
};
function renderGuidelineMd(m, meta = {}) {
  const fm = { title: m.pageTitle ?? m.component, component: m.component, ...meta };
  const head = ["---", ...Object.entries(fm).filter(([, v]) => v !== void 0).map(([k, v]) => `${k}: ${JSON.stringify(v)}`), "---", ""].join("\n");
  return head + "\n" + m.sections.map(renderSection).join("\n\n") + "\n";
}
var sectionKey = (t) => t.replace(/&/g, " and ").replace(/\s+/g, " ").trim().toLowerCase();
function pathKeys(sections) {
  let parent = "";
  return sections.map((s) => {
    if (s.noTitle) return `__${s.title}`;
    const k = sectionKey(s.title);
    if (s.titleLevel === "h3" || s.titleLevel === "h4") return `${parent}/${k}`;
    parent = k;
    return k;
  });
}
var isGuidelineImage = (b) => !!b.file || /^\d{2}_/.test(b.figmaName ?? "");

// src/export/reference.ts
var CA = /^component availability$/i;
var isRelated = (t) => /^related links$/i.test(t.trim());
var isRelatedExternal = (t) => /^related links\s*\(\s*external only\s*\)$/i.test(t.trim());
var marker = (word, id) => ({ type: "text", html: `<p>[${word}]</p>`, ...id ? { id } : {} });
var level = (s) => s.titleLevel ?? "h2";
var isSub = (s) => level(s) === "h3" || level(s) === "h4";
function inlineAvailability(sections) {
  const out = [];
  for (const s of sections) {
    const top = [...out].reverse().find((x) => !isSub(x));
    if (!CA.test(s.title.trim()) || s.noTitle || !top) {
      out.push(s);
      continue;
    }
    const heading = `<h3>${s.title.trim()}</h3>`;
    let blocks = s.blocks.map((b) => ({ ...b }));
    const first = blocks[0];
    if (first?.type === "text") blocks[0] = { ...first, html: `${heading}${first.html}` };
    else blocks = [{ type: "text", html: heading }, ...blocks];
    const tables = blocks.map((b, i) => b.type === "table" ? i : -1).filter((i) => i >= 0);
    if (tables.length === 2) {
      blocks.splice(tables[1] + 1, 0, marker("/external_only"));
      blocks.splice(tables[1], 0, marker("external_only"));
      blocks.splice(tables[0] + 1, 0, marker("/internal_only"));
      blocks.splice(tables[0], 0, marker("internal_only"));
    }
    const sid = top.id;
    if (sid) blocks.forEach((b, i) => {
      b.id ??= `${sid}a${i}`;
    });
    top.blocks = [...top.blocks, ...blocks];
  }
  return out;
}
function linksColumns(subs, idBase) {
  const cols = subs.length <= 3 ? subs.map(() => []) : [[], [], []];
  subs.forEach((s, i) => {
    const col = cols[Math.min(i, cols.length - 1)];
    col.push({ type: "title", level: 4, text: s.title.trim() }, ...s.blocks.map((b) => ({ ...b })));
  });
  const block = { type: "columns", columnCount: cols.length, columns: cols };
  if (idBase) {
    block.id = idBase;
    cols.forEach((c, ci) => c.forEach((b, bi) => {
      b.id ??= `${idBase}c${ci}b${bi}`;
    }));
  }
  return block;
}
function relatedLinks(sections) {
  const out = [];
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (!isRelated(s.title) || s.noTitle) {
      out.push(s);
      continue;
    }
    const takeSubs = (from) => {
      const subs = [];
      let j = from;
      while (j < sections.length && isSub(sections[j])) subs.push(sections[j++]);
      return { subs, next: j };
    };
    const internal = takeSubs(i + 1);
    let next = internal.next, ext, extSubs = [];
    if (sections[next] && isRelatedExternal(sections[next].title)) {
      ext = sections[next];
      const t = takeSubs(next + 1);
      extSubs = t.subs;
      next = t.next;
    }
    const alreadyColumns = s.blocks.some((b) => b.type === "columns");
    if (alreadyColumns || !internal.subs.length && !extSubs.length) {
      out.push(s);
      continue;
    }
    const sid = s.id;
    const blocks = [...s.blocks];
    const both = internal.subs.length > 0 && extSubs.length > 0;
    let n = 0;
    const id = () => sid ? `${sid}r${n++}` : void 0;
    if (internal.subs.length) {
      if (both) blocks.push(marker("internal_only", id()));
      blocks.push(linksColumns(internal.subs, id()));
      if (both) blocks.push(marker("/internal_only", id()));
    }
    if (extSubs.length) {
      if (both) blocks.push(marker("external_only", id()));
      blocks.push(linksColumns(extSubs, id()));
      if (both) blocks.push(marker("/external_only", id()));
    }
    if (ext?.blocks.length) blocks.push(...ext.blocks);
    out.push({ ...s, blocks });
    i = next - 1;
  }
  return out;
}
function normalizeToReference(m) {
  const copy = { ...m, sections: m.sections.map((s) => ({ ...s, blocks: [...s.blocks] })) };
  copy.sections = relatedLinks(inlineAvailability(copy.sections));
  return copy;
}
function referenceProblems(m) {
  const out = [];
  for (const s of m.sections) {
    if (CA.test(s.title.trim())) out.push({
      rule: "component-availability-layout",
      where: s.title,
      message: "Component availability is its own section. In the reference it is an inline heading inside the Intro section, followed by its table (and info box)."
    });
    if (isRelatedExternal(s.title)) out.push({
      rule: "related-links-layout",
      where: s.title,
      message: '"Related Links (external only)" is its own section. In the reference there is one Related Links section with an [external_only] block inside.'
    });
  }
  const rl = m.sections.find((s) => isRelated(s.title));
  if (rl) {
    const hasSubs = isSub(m.sections[m.sections.indexOf(rl) + 1] ?? { titleLevel: "h2" });
    if (hasSubs) out.push({
      rule: "related-links-layout",
      where: rl.title,
      message: "Related Links has sub-sections (Guidelines, Implementation, \u2026). In the reference these are the columns of one columns block, with titles inside."
    });
    if (!hasSubs && !rl.blocks.some((b) => b.type === "columns"))
      out.push({ rule: "related-links-layout", where: rl.title, message: "Related Links has no columns block. In the reference the links sit in a columns block." });
    const texts = rl.blocks.filter((b) => b.type === "text").map((b) => b.html.replace(/<[^>]+>/g, "").trim());
    const cols = rl.blocks.filter((b) => b.type === "columns").length;
    const has2 = (w) => texts.includes(w);
    if (cols >= 2 && !(has2("[internal_only]") && has2("[/internal_only]") && has2("[external_only]") && has2("[/external_only]")))
      out.push({ rule: "related-links-layout", where: rl.title, message: "Related Links has two sets of links but not the marker lines [internal_only] [/internal_only] [external_only] [/external_only]." });
  }
  return out;
}

// src/export/ruleAudit.ts
var ENT2 = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
var plain = (h3) => h3.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT2[m]).replace(/\s+/g, " ").trim();
var linksIn = (h3) => [...h3.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({ text: plain(m[2]), url: m[1].replace(/&amp;/g, "&") }));
var esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
var sectionKey2 = (t) => t.replace(/&/g, " and ").replace(/\s+/g, " ").trim().toLowerCase();
function htmlItems(html) {
  const out = [];
  const re = /<(li|p)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  let any = false;
  while (m = re.exec(html)) {
    any = true;
    const t = plain(m[2]);
    if (t) out.push({ kind: m[1].toLowerCase(), text: t, links: linksIn(m[2]) });
  }
  if (!any) {
    const t = plain(html);
    if (t) out.push({ kind: "p", text: t, links: linksIn(html) });
  }
  return out;
}
function flatten(m) {
  const items = [];
  const images = [];
  let parent = "";
  for (const s of m.sections) {
    if (s.noTitle) {
    } else if (s.titleLevel !== "h3" && s.titleLevel !== "h4") parent = s.title;
    const base = { section: s.title, parent: s.noTitle ? s.title : parent };
    if (!s.noTitle) items.push({ ...base, where: "heading", kind: s.titleLevel ?? "h2", text: s.title, links: [] });
    let n = 0;
    const visit = (b, prefix) => {
      const where = `${prefix}block ${++n} (${b.type})`;
      const add = (kind, text, links = []) => {
        if (text) items.push({ ...base, where, kind, text, links });
      };
      switch (b.type) {
        case "text":
          htmlItems(b.html).forEach((i) => add(i.kind, i.text, i.links));
          break;
        case "title":
          add(b.level <= 2 ? "h2" : b.level === 3 ? "h3" : "h4", b.text);
          break;
        case "image":
          images.push({ block: b, section: s.title });
          add("caption", b.caption);
          add("alt", b.alt ?? "");
          break;
        case "table":
          b.rows.forEach((r, ri) => r.forEach((c) => add(ri === 0 ? "th" : "td", plain(c), linksIn(c))));
          break;
        case "info":
        case "message-strip":
          htmlItems(b.html).forEach((i) => add(i.kind, i.text, i.links));
          break;
        case "when-to-use":
          b.items.forEach((it) => htmlItems(it.html).forEach((i) => add(i.kind, i.text, i.links)));
          break;
        case "columns":
          b.columns.forEach((col) => col.forEach((c) => visit(c, "column > ")));
          break;
      }
    };
    s.blocks.forEach((b) => visit(b, ""));
  }
  return { items, images };
}
function auditModel(m, R) {
  const F2 = [];
  const add = (severity, agent, rule, message, where, suggestion) => F2.push({ severity, agent, rule, message, where, ...suggestion ? { suggestion } : {} });
  const { items, images } = flatten(m);
  const skip = (t) => (R.style.skipTextStartingWith ?? []).some((p) => t.startsWith(p));
  const at2 = (i) => `${i.parent === i.section ? i.section : `${i.parent} > ${i.section}`} > ${i.where}`;
  const top = m.sections.filter((s) => !s.noTitle && s.titleLevel !== "h3" && s.titleLevel !== "h4");
  const have = new Set(top.map((s) => sectionKey2(s.title)));
  for (const req of R.requiredSections) if (!have.has(sectionKey2(req))) add("error", "structure", "required-section", `Required section "${req}" is missing.`, "page");
  const order = R.sectionOrder.map(sectionKey2);
  const known2 = top.map((s) => sectionKey2(s.title)).filter((k) => order.includes(k));
  const sorted = [...known2].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (known2.join("|") !== sorted.join("|")) add("warning", "structure", "section-order", `Sections are not in the standard order. Found: ${known2.join(" > ")}.`, "page", `Use: ${sorted.join(" > ")}.`);
  for (const s of top) if (!order.includes(sectionKey2(s.title))) add("info", "structure", "unknown-section", `Section "${s.title}" is not in the standard section list.`, s.title);
  m.sections.forEach((s, i) => {
    if (s.noTitle || s.blocks.length) return;
    const next = m.sections[i + 1];
    const hasChildren = (s.titleLevel === "h2" || !s.titleLevel) && next && (next.titleLevel === "h3" || next.titleLevel === "h4");
    if (!hasChildren && s.titleLevel !== "h3") add("error", "structure", "empty-section", "The section has no content.", s.title);
    else if (!hasChildren) add("warning", "structure", "empty-section", "The sub-section has no content.", s.title);
  });
  for (const it of items) if (!skip(it.text)) {
    for (const ph of R.placeholders) if (new RegExp(`\\b${esc(ph)}\\b`, "i").test(it.text)) add("error", "structure", "placeholder", `Placeholder text "${ph}" in: "${it.text.slice(0, 80)}".`, at2(it));
  }
  if (R.style.requireReferenceLayout !== false)
    for (const p of referenceProblems(m)) add("error", "structure", p.rule, p.message, p.where, "Run the Figma export again: it writes the reference layout. Or move the content by hand in the editor.");
  const real = images.filter((i) => isGuidelineImage(i.block));
  const captionLine = (blocks, i) => {
    const nx = blocks[i + 1];
    if (nx?.type !== "text") return void 0;
    const ps = htmlItems(nx.html);
    return ps.length === 1 && ps[0].kind === "p" && ps[0].text.split(/\s+/).length <= 14 && !/[.!?]$/.test(ps[0].text) ? ps[0].text : void 0;
  };
  const sepCaption = /* @__PURE__ */ new Set();
  for (const s of m.sections) s.blocks.forEach((b, i) => {
    if (b.type === "image" && !b.caption.trim() && captionLine(s.blocks, i)) sepCaption.add(b.figmaName ?? b.ref);
  });
  const isFlowText = (html) => {
    const text = html.replace(/<\/p>|<\/li>|<br\s*\/?>/gi, "\n").replace(/[\u2028\u2029]/g, "\n").replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (x) => ENT2[x]).replace(/[ \t\u00a0]+/g, " ");
    const marks = [];
    const re = /(^|\n|[.!?]\s)\s*([A-Z])\.\s+(?=\S)/g;
    let m2;
    while (m2 = re.exec(text)) marks.push({ letter: m2[2].charCodeAt(0), at: m2.index, end: m2.index + m2[0].length });
    if (marks.length < 2 || !marks.every((x, i) => i === 0 || x.letter === marks[i - 1].letter + 1)) return false;
    return !marks.some((x, i) => {
      const body = text.slice(x.end, marks[i + 1]?.at ?? text.length).trimStart();
      const colon = body.indexOf(":"), stop = body.search(/[.!?]/);
      const label = body.slice(0, colon).trim();
      return colon > 0 && colon <= 40 && label.split(/\s+/).length <= 4 && !/^(the|a|an|this|these|when|after|before|if|once)\b/i.test(label) && (stop === -1 || colon < stop);
    });
  };
  const afterFlow = /* @__PURE__ */ new Set();
  if (R.style.noCaptionAfterFlowText !== false)
    for (const s of m.sections) s.blocks.forEach((b, i) => {
      const pv = s.blocks[i - 1];
      if (b.type === "image" && pv?.type === "text" && isFlowText(pv.html)) afterFlow.add(b.figmaName ?? b.ref);
    });
  const optional = new Set((R.style.imageCaptionOptional ?? []).map((x) => x.trim().toLowerCase()));
  const looksLikeParagraph = (c) => /^for more information\b/i.test(c.trim()) || /[.!?]$/.test(c.trim()) && c.trim().split(/\s+/).length > 14;
  for (const { block, section: section2 } of real) {
    const name = block.figmaName ?? block.ref;
    const exempt = optional.has(name.toLowerCase()) || optional.has(section2.toLowerCase()) || afterFlow.has(name);
    if (R.style.imagesNeedCaption && !block.caption.trim() && !exempt) {
      if (sepCaption.has(name)) add("warning", "structure", "image-caption-separate", `Image "${name}": the caption is a separate text line after the image. Move it into the image caption.`, section2, "Put that line in the caption field of the image.");
      else add("error", "structure", "image-caption", `Image "${name}" has no caption.`, section2, "Add the caption in Figma (the text under the image), or list this image in standards/rules.json > style > imageCaptionOptional if it needs none.");
    }
    if (R.style.imagesNeedCaption && block.caption.trim() && looksLikeParagraph(block.caption))
      add("warning", "structure", "image-caption-is-paragraph", `Image "${name}": the caption "${block.caption.trim().slice(0, 60)}" reads like a paragraph or a pointer, not a description of the image.`, section2, "Use a short label for the picture as the caption. Keep this line as its own text below the image.");
    if (!block.alt?.trim()) add("error", "structure", "image-alt", `Image "${name}" has no alt text.`, section2, "Add the alt text in the Alt Tag frame under the image in Figma.");
  }
  const ownLetters = (m.component || m.pageTitle || "").toLowerCase().replace(/[^a-z]/g, "");
  const numbered = real.filter((i) => !ownLetters || (i.block.figmaName ?? "").replace(/^\d{2}_/, "").toLowerCase().replace(/[^a-z]/g, "").includes(ownLetters));
  numbered.forEach((i, k) => {
    const n = Number(i.block.figmaName?.match(/^(\d{2})_/)?.[1]);
    if (n !== k + 1) add("warning", "structure", "image-number", `Image "${i.block.figmaName}" is number ${n} but is image ${k + 1} on the page.`, i.section, "Renumber the image frames in reading order.");
  });
  const versions = [...new Set(real.map((i) => i.block.figmaName?.match(/_v([\d.]+)$/)?.[1]).filter(Boolean))];
  if (versions.length > 1) add("warning", "structure", "image-version", `Image frames have different versions: ${versions.join(", ")}.`, "page");
  for (const it of items) {
    if (skip(it.text)) continue;
    for (const t of R.terminology) if (new RegExp(`\\b${esc(t.wrong)}\\b`, "i").test(it.text)) add(t.severity ?? "warning", "content", "terminology", `Use "${t.right}", not "${t.wrong}". ${t.why ?? ""}`.trim(), at2(it), it.text.replace(new RegExp(`\\b${esc(t.wrong)}\\b`, "gi"), t.right).slice(0, 160));
    for (const b of R.bannedPhrases) if (new RegExp(`(^|\\W)${esc(b.phrase)}(\\W|$)`, "i").test(it.text)) add("warning", "content", "banned-phrase", `Do not use "${b.phrase}". ${b.why}`, at2(it));
    const bad = [...it.text.matchAll(/[A-Za-z]*[Ͱ-ϿЀ-ӿ]+[A-Za-z]*/g)].filter((x) => /[A-Za-z]/.test(x[0]) || x[0].length === 1).map((x) => x[0]);
    if (bad.length && !/[؀-ۿ]/.test(it.text)) add("error", "content", "look-alike-letter", `Non-Latin look-alike letter in: ${bad.map((w) => `"${w}"`).join(", ")}.`, at2(it), "Type the word again with the Latin keyboard layout.");
    if (["h2", "h3", "h4"].includes(it.kind)) {
      if (!R.style.headingAmpersand && it.text.includes("&")) add("warning", "content", "heading-ampersand", `Heading "${it.text}" uses "&".`, at2(it), it.text.replace(/\s*&\s*/g, " and "));
      if (/[.:;,]$/.test(it.text)) add("warning", "content", "heading-punctuation", `Heading "${it.text}" ends with punctuation.`, at2(it));
    }
    if (it.kind === "p" || it.kind === "li") for (const sen of it.text.split(/(?<=[.!?])\s+/)) {
      const w = sen.split(/\s+/).length;
      if (w > R.style.maxSentenceWords) add("info", "content", "long-sentence", `Sentence has ${w} words (limit ${R.style.maxSentenceWords}): "${sen.slice(0, 80)}\u2026"`, at2(it), "Split it into two sentences.");
    }
  }
  const h3 = items.filter((i) => i.kind === "h3" && !/^related links/i.test(i.parent) && i.text.split(/\s+/).length > 1);
  const isTitle = (t) => t.split(/[\s/]+/).slice(1).filter((w) => w.length > 3 && /^[A-Za-z]/.test(w)).every((w) => /^[A-Z]/.test(w));
  const tc = h3.filter((i) => isTitle(i.text)), sc = h3.filter((i) => !isTitle(i.text));
  if (tc.length && sc.length) {
    const [minor, style] = tc.length <= sc.length ? [tc, "sentence case"] : [sc, "title case"];
    add("warning", "content", "heading-case", `Sub-headings mix title case (${tc.length}) and sentence case (${sc.length}). Different from the majority: ${minor.map((i) => `"${i.text}"`).join(", ")}.`, "page", `Use ${style} for all sub-headings.`);
  }
  const L = R.links;
  const verRe = new RegExp(L.versionedPathPattern);
  const pinned = /* @__PURE__ */ new Map();
  let unpinned = 0;
  for (const it of items) for (const l of it.links) {
    const inRelated = /^related links/i.test(it.parent);
    if (L.workingToolHosts.some((h4) => l.url.includes(h4)) && !(it.kind === "td" || inRelated)) add(L.workingLinkSeverity ?? "error", "technical", "working-link", `Link "${l.text}" goes to a Figma working file: ${l.url}${L.workingLinkNote ? ` (${L.workingLinkNote})` : ""}`, at2(it));
    if (L.internalHosts.some((h4) => l.url.includes(h4)) && /external/i.test(it.parent)) add("error", "technical", "internal-link", `Internal link "${l.text}" in an external section: ${l.url}`, at2(it));
    else if (L.internalHosts.some((h4) => l.url.includes(h4)) && !inRelated) add("warning", "technical", "internal-link", `Internal link "${l.text}" in public content: ${l.url}`, at2(it));
    const v = l.url.match(verRe);
    if (v) pinned.set(`${v[1]}.${v[2]}`, (pinned.get(`${v[1]}.${v[2]}`) ?? 0) + 1);
    else if (l.url.includes("/fiori-design-web/")) unpinned++;
    if (!/^https:\/\//.test(l.url)) add("warning", "technical", "link-protocol", `Link "${l.text}" does not use https: ${l.url}`, at2(it));
  }
  if (pinned.size && (pinned.size > 1 || unpinned)) add("warning", "technical", "link-version", `Guideline links point to different versions: ${[...pinned].map(([v, n]) => `v${v} (${n} links)`).join(", ")}${unpinned ? `, and ${unpinned} links with no version` : ""}.`, "page", "Use one rule for all links: no version, or the version of this guideline.");
  return F2;
}

// src/export/mdParse.ts
var esc2 = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function inlineToHtml(md) {
  let h3 = esc2(md);
  h3 = h3.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t, u) => `<a href="${u.replace(/"/g, "&quot;")}">${t}</a>`);
  h3 = h3.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  h3 = h3.replace(/(^|[\s(])_([^_\s](?:[^_]*[^_\s])?)_(?=$|[\s.,;:)!?])/g, "$1<em>$2</em>");
  return h3;
}
function chunkToHtml(lines) {
  if (lines.every((l) => /^- /.test(l))) return `<ul>${lines.map((l) => `<li>${inlineToHtml(l.slice(2))}</li>`).join("")}</ul>`;
  if (lines.every((l) => /^\d+\. /.test(l))) return `<ol>${lines.map((l) => `<li>${inlineToHtml(l.replace(/^\d+\. /, ""))}</li>`).join("")}</ol>`;
  return `<p>${lines.map((l) => inlineToHtml(l.trim().replace(/\\$/, ""))).join("<br>")}</p>`;
}
function chunks(lines) {
  const out = [];
  let cur = [];
  for (const l of lines) {
    if (l.trim()) cur.push(l);
    else if (cur.length) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}
var linesToHtml = (lines) => chunks(lines).map(chunkToHtml).join("");
var splitRow = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => inlineToHtml(c.trim().replace(/\\\|/g, "|")));
var FENCE = /^::: (dont|do|info|message-strip|columns)\b\s*(.*)$/;
var IMAGE = /^!\[(.*)\]\((\S+?)(?: "([^"]*)")?\)$/;
function parseBlocks(lines) {
  const out = [];
  let i = 0;
  const fenced = () => {
    const inner = [];
    i++;
    while (i < lines.length && lines[i].trim() !== ":::") inner.push(lines[i++]);
    i++;
    return inner;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    let m;
    if (m = line.match(FENCE)) {
      const [, kind, arg] = m;
      const inner = fenced();
      if (kind === "do" || kind === "dont") {
        const item = { doOrDont: kind, html: linesToHtml(inner), showDivider: false };
        const last = out[out.length - 1];
        if (last?.type === "when-to-use" && last.open) last.items.push(item);
        else out.push(Object.assign({ type: "when-to-use", items: [item] }, { open: true }));
      } else if (kind === "info") out.push({ type: "info", infoClass: arg.trim(), html: linesToHtml(inner) });
      else if (kind === "message-strip") out.push({ type: "message-strip", style: arg.trim() === "warning" ? "warning" : "information", html: linesToHtml(inner) });
      else {
        const cols = [[]];
        for (const l of inner) {
          if (l.trim() === "--- column ---") cols.push([]);
          else cols[cols.length - 1].push(l);
        }
        out.push({ type: "columns", columnCount: Number(arg) || cols.length, columns: cols.map(parseBlocks) });
      }
      continue;
    }
    const lastW = out[out.length - 1];
    if (lastW?.open) delete lastW.open;
    if (m = line.match(IMAGE)) {
      const name = m[3] ?? m[2];
      const img = { type: "image", ref: name, caption: "", variant: "large", figmaName: m[3], ...m[1] ? { alt: m[1] } : {} };
      i++;
      if (lines[i]?.startsWith("Caption: ")) {
        img.caption = lines[i].slice(9).trim();
        i++;
      }
      out.push(img);
      continue;
    }
    if (m = line.match(/^(#{2,6}) (.+)$/)) {
      out.push({ type: "title", level: m[1].length, text: m[2].trim() });
      i++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      out.push({ type: "table", rows: rows.filter((_r, k) => !(k === 1 && /^\|[\s:|-]+$/.test(_r.trim()))).map(splitRow) });
      continue;
    }
    const chunk = [];
    while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !IMAGE.test(lines[i]) && !lines[i].startsWith("|") && !/^#{2,6} /.test(lines[i])) chunk.push(lines[i++]);
    out.push({ type: "text", html: chunkToHtml(chunk) });
  }
  for (const b of out) delete b.open;
  return out;
}
function reuse(fresh2, prev) {
  const pool2 = prev.map((b) => ({ b, md: renderBlock(b), used: false }));
  const out = [];
  let i = 0;
  while (i < fresh2.length) {
    let hit = false;
    const maxRun = fresh2[i].type === "text" ? Math.min(8, fresh2.length - i) : 1;
    for (let k = maxRun; k >= 1 && !hit; k--) {
      const run = fresh2.slice(i, i + k);
      if (k > 1 && !run.every((b) => b.type === "text")) continue;
      const md = run.map(renderBlock).join("\n\n");
      const p = pool2.find((x) => !x.used && x.md === md);
      if (p) {
        p.used = true;
        out.push(p.b);
        i += k;
        hit = true;
      }
    }
    if (!hit) out.push(fresh2[i++]);
  }
  return out;
}
function parseGuidelineMd(md, prev) {
  const fmMatch = md.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!fmMatch) throw new Error("guideline.md has no front matter (the --- block at the top).");
  const fm = {};
  for (const l of fmMatch[1].split("\n")) {
    const k = l.indexOf(": ");
    if (k > 0) fm[l.slice(0, k)] = JSON.parse(l.slice(k + 2));
  }
  const parts = [{ lines: [] }];
  let inFence = false;
  for (const line of fmMatch[2].split("\n")) {
    if (FENCE.test(line)) inFence = true;
    else if (line.trim() === ":::") inFence = false;
    const h3 = !inFence && line.match(/^(#{2,4}) (.+)$/);
    if (h3) parts.push({ title: h3[2].trim(), level: ["h2", "h3", "h4"][h3[1].length - 2], lines: [] });
    else parts[parts.length - 1].lines.push(line);
  }
  const sections = [];
  const lead = parseBlocks(parts[0].lines);
  if (lead.length) sections.push({ title: "Message Strip", noTitle: true, blocks: lead });
  for (const p of parts.slice(1)) sections.push({ title: p.title, titleLevel: p.level, blocks: parseBlocks(p.lines) });
  if (prev) {
    const prevByKey = /* @__PURE__ */ new Map();
    pathKeys(prev.sections).forEach((k, i) => {
      if (!prevByKey.has(k)) prevByKey.set(k, prev.sections[i]);
    });
    pathKeys(sections).forEach((k, i) => {
      const old = prevByKey.get(k);
      if (!old) return;
      const s = sections[i];
      s.blocks = reuse(s.blocks, old.blocks);
      if (!old.titleLevel && s.titleLevel === "h2") delete s.titleLevel;
      const id = old.id;
      if (id) s.id = id;
    });
  }
  const { title: title2, component, ...meta } = fm;
  return { model: { component: component ?? prev?.component ?? "guideline", source: "figma", pageTitle: title2 ?? prev?.pageTitle, sections }, meta };
}

// studio-v4/flow.ts
var STEPS = [
  {
    id: "intro",
    title: "Intro",
    optional: false,
    match: /^intro/i,
    what: "Say what the component is and show it.",
    needs: ["1 or 2 sentences: what the component is and what it does.", "1 wide image of the component.", "A caption under the image.", "Component availability: fill in the technical names and links in the 2 tables (internal and external)."],
    example: "The expandable text shows a short part of a long text. Users can show the full text when they need it.",
    tip: "Keep it short. The details come in the next sections.",
    variants: [{ id: "intro", name: "Intro", desc: "Text, a wide image, and the Component availability tables", tpl: "Intro" }]
  },
  {
    id: "when",
    title: "When to Use",
    optional: false,
    match: /^when to use/i,
    what: "Tell when to use the component and when not to.",
    needs: ["3 to 5 Do bullets.", "3 to 5 Don't bullets.", "Top Tips: up to 5 short tips. Remove the box if you have none."],
    example: "Do: Use the expandable text to show a long description in a list.",
    tip: "Start each bullet with a verb. Remove Top Tips from the section menu if you do not need them.",
    variants: [{ id: "when", name: "When to Use", desc: "Do and Don't lists, and a Top Tips box", tpl: "When to Use" }]
  },
  {
    id: "anatomy",
    title: "Anatomy",
    optional: false,
    match: /^anatomy/i,
    units: { one: "part" },
    what: "Show the parts of the component, with letters or numbers on the image.",
    needs: ["1 sentence that introduces the parts.", "A numbered list: one line for each part.", "1 image with the same numbers.", "Small component: put the list and the image side by side."],
    example: "1. Text: The visible part of the text.  2. Link: Shows or hides the rest of the text.",
    tip: "Pick Big component for a wide image. Pick Small component when the image is small. You can switch later without losing your text.",
    variants: [
      { id: "big", name: "Big component", desc: "Intro, numbered list, one wide image", tpl: "Anatomy / Big Components", layout: "big" },
      { id: "small-sub", name: "Small component, with sub-sections", desc: "Each sub-section: list and small image side by side", tpl: "Anatomy / Small Components (With Subsections)", layout: "cols-sub" },
      { id: "small", name: "Small component", desc: "Intro, then list and small image side by side", tpl: "Anatomy / Small Components (No Subsections)", layout: "cols-nosub" }
    ]
  },
  {
    id: "types",
    title: "Types",
    optional: false,
    match: /^types/i,
    units: { one: "type" },
    what: "Show the kinds of the component (for example sizes or styles).",
    needs: ["1 sentence that introduces the types.", "For each type: a heading, 1 or 2 sentences, an image with a caption.", "Add a library tag (SAPUI5 Only, Web Components Only) to a type heading if needed."],
    example: "Type 1: Standard. Use the standard type in most cases.",
    tip: "Big images: one under the other. Small images: text and image side by side. You can switch later without losing your text.",
    variants: [
      { id: "big", name: "Big images", desc: "Each type: heading, text, wide image", tpl: "Types (Without Subdivisions)", layout: "full-inline" },
      { id: "small", name: "Small images", desc: "Each type: heading, then text and small image side by side", tpl: "Types (Without Subdivisions)", layout: "cols-sub" },
      { id: "sub", name: "With subdivisions", desc: "Groups of types (content, size), some with a table", tpl: "Types (With Subdivisions)", layout: "full-inline" }
    ]
  },
  {
    id: "states",
    title: "States",
    optional: false,
    match: /^states/i,
    units: { one: "state" },
    what: "Show the states the component supports.",
    needs: ["1 sentence that introduces the states.", "For each state group (component, interaction, value, focus, selection): a lettered list and an image.", "Remove the state groups the component does not have."],
    example: "A. Enabled: The user can use the component.  B. Disabled: The user cannot use it.",
    tip: "Use the same letters in the list and on the image.",
    variants: [
      { id: "cols", name: "2 columns", desc: "Each state: list and small image side by side", tpl: "States (2-column layout)", layout: "cols-sub" },
      { id: "full", name: "Full width", desc: "Each state: list, then a wide image", tpl: "States (Full Width)", layout: "full-sub" }
    ]
  },
  {
    id: "behavior",
    title: "Behavior and Interaction",
    optional: false,
    match: /^behavio(u)?r/i,
    what: "Explain how the component reacts when the user works with it.",
    needs: ["1 sentence that introduces the behavior.", "One sub-section for each behavior, with text and an image.", "Use Do and Don't examples where they help."],
    example: "Expanding the text: The user clicks More. The full text shows.",
    tip: "The template shows 4 ways to write a sub-section. Keep the ones you need and remove the others.",
    variants: [{ id: "behavior", name: "Behavior and Interaction", desc: "Sub-sections: full width, 2 columns, text only, Do and Don't", tpl: "Behavior and Interaction" }]
  },
  {
    id: "responsive",
    title: "Responsiveness",
    optional: false,
    match: /^responsive/i,
    units: { one: "sub-section" },
    what: "Show how the component changes on small and large screens.",
    needs: ["1 sentence that introduces the topic.", "One sub-section for each screen size or change, with text and an image."],
    example: "Size S: The text wraps after 2 lines.",
    tip: "Show the same content on each screen size, so the change is easy to see.",
    variants: [{ id: "responsive", name: "Responsiveness", desc: "Sub-sections with text and a wide image", tpl: "Responsiveness", layout: "full-sub" }]
  },
  {
    id: "a11y",
    title: "Accessibility",
    optional: false,
    match: /^accessibility/i,
    units: { one: "keyboard table", add: "table" },
    what: "Tell how keyboard and screen reader users use the component.",
    needs: ["Keep the standard first paragraph.", "A keyboard table: key combination and what it does.", "Many keys: one table per group.", "Keep the Screen reader support links."],
    example: "Tab: Moves the focus to the next element.",
    tip: 'Write keys in Title Case with a space around "+", for example Ctrl + C.',
    variants: [
      { id: "one", name: "One table", desc: "One keyboard table", tpl: "Accessibility (one table)", layout: "full-inline" },
      { id: "many", name: "Many tables", desc: "One keyboard table for each group", tpl: "Accessibility (multiple subsections/tables)", layout: "full-sub" }
    ]
  },
  {
    id: "content",
    title: "Content",
    optional: false,
    match: /^content/i,
    what: "Tell how to write the text inside the component.",
    needs: ["Text: how to write labels and messages.", "Truncation: what happens when the text is too long.", "Localization: left-to-right and right-to-left images."],
    example: "Use sentence case for the label.",
    tip: "Remove a topic from the section menu if the component has no text of that kind.",
    variants: [{ id: "content", name: "Content", desc: "Text, Truncation, Localization with 2 images", tpl: "Content" }]
  },
  {
    id: "specific",
    title: "Component-Specific Section",
    optional: true,
    match: /^component-specific|^features/i,
    what: "Add a topic that does not fit in the standard sections.",
    needs: ["Rename the heading to your topic.", "Text, and images if needed."],
    example: "Heading: Overflow.",
    tip: "Skip this step if all your content fits in the other sections.",
    variants: [{ id: "specific", name: "Component-specific topic", desc: "A free section with your own heading", tpl: "Component-Specific Section (Optional)" }]
  },
  {
    id: "framework",
    title: "Framework Comparison",
    optional: true,
    match: /^framework/i,
    what: "List what is different between SAPUI5 and SAP Web Components.",
    needs: ["1 sentence that introduces the table.", "A table: feature, SAPUI5, SAP Web Components."],
    example: "Feature: Wrapping. SAPUI5: Available. SAP Web Components: Not available.",
    tip: "Skip this step when both frameworks work the same way.",
    variants: [{ id: "framework", name: "Framework Comparison", desc: "Intro and a comparison table", tpl: "Framework Comparison" }]
  },
  {
    id: "links",
    title: "Related Links",
    optional: false,
    match: /^related links/i,
    what: "Link to related guidelines, implementation and design files.",
    needs: ["Guidelines: links to related components.", "Implementation: SAPUI5 and SAP Web Components links.", "Specifications and SAP Web UI Kit: the Figma links.", "Fill both the internal and the external layout."],
    example: "Guidelines: Text, Link, Label.",
    tip: "This is the last section. After it, run the check and assign to the UX writer.",
    variants: [{ id: "links", name: "Related Links", desc: "3 columns of links, internal and external", tpl: "Related Links" }]
  }
];
var stepById = (id) => STEPS.find((s) => s.id === id);
var stepIndex = (id) => STEPS.findIndex((s) => s.id === id);
var isTop = (s) => !s.noTitle && s.titleLevel !== "h3" && s.titleLevel !== "h4";
function stepOfSection(s) {
  if (!s || !isTop(s)) return void 0;
  if (s.step) return stepById(s.step);
  const t = String(s.title ?? "").replace(/<[^>]+>/g, "").trim();
  return STEPS.find((x) => x.match.test(t));
}
function progress(m, skipped = []) {
  const on = /* @__PURE__ */ new Map();
  for (const s of m.sections) {
    const st = stepOfSection(s);
    if (st && !on.has(st.id)) on.set(st.id, s.id);
  }
  let nextSet = false;
  const all = m.sections;
  const leftOf = (sid) => {
    const at2 = all.findIndex((s) => s.id === sid);
    let end = at2 + 1;
    while (end < all.length && !isTop(all[end])) end++;
    return placeholderCount(all.slice(at2, end));
  };
  return STEPS.map((step, i) => {
    if (on.has(step.id)) return { step, state: "done", sid: on.get(step.id), n: i + 1, left: leftOf(on.get(step.id)) };
    if (skipped.includes(step.id) && step.optional) return { step, state: "skipped", n: i + 1 };
    if (!nextSet) {
      nextSet = true;
      return { step, state: "next", n: i + 1 };
    }
    return { step, state: "later", n: i + 1 };
  });
}
var nextStep = (m, skipped = []) => progress(m, skipped).find((p) => p.state === "next")?.step ?? null;
var doneCount = (m, skipped = []) => progress(m, skipped).filter((p) => p.state === "done" && !p.left || p.state === "skipped").length;
function insertIndexFor(m, stepId) {
  const want = stepIndex(stepId);
  const secs = m.sections;
  let at2 = -1, inEarlier = false;
  for (let i2 = 0; i2 < secs.length; i2++) {
    const s = secs[i2];
    if (isTop(s)) {
      const st = stepOfSection(s);
      const k = st ? stepIndex(st.id) : -1;
      if (st && k > want) return at2 >= 0 ? at2 : i2;
      inEarlier = st ? k < want : inEarlier;
    }
    if (inEarlier) at2 = i2 + 1;
  }
  if (at2 >= 0) return at2;
  let i = 0;
  while (i < secs.length && secs[i].noTitle) i++;
  return i;
}
var PLACEHOLDER = /lorem ipsum|placeholder|your (introduction|image|anatomy|type|component)|&lt;component|<component|do bullet|don.?t bullet|top tip \d|subheading \d|&lt;link to|&lt;key combination|&lt;sapui5 component|&lt;web component|&lt;your component|description of the (feature|behavior|recommended)|introductory paragraph|type \d\b|element:\s*<\/strong>\s*lorem/i;
function placeholderCount(sections) {
  let n = 0;
  const txt = (v) => {
    if (typeof v === "string" && PLACEHOLDER.test(v)) n++;
  };
  const walk = (b) => {
    if (b.type === "text" || b.type === "info" || b.type === "message-strip") txt(b.html);
    if (b.type === "title") txt(b.text);
    if (b.type === "image") {
      txt(b.caption);
      if (b.placeholder || !b.file && !b.ref) n++;
    }
    if (b.type === "table") b.rows.flat().forEach(txt);
    if (b.type === "when-to-use") b.items.forEach((i) => txt(i.html));
    if (b.type === "columns") b.columns.flat().forEach(walk);
  };
  for (const s of sections) {
    txt(s.title);
    (s.blocks ?? []).forEach(walk);
  }
  return n;
}
var isPlaceholderText = (v) => PLACEHOLDER.test(v);

// studio-v4/trust.ts
var wrongArticle = (model2, slug3) => !!model2.component && model2.component.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") !== slug3;
var saveClash = (head, known2) => known2.size > 0 && !known2.has(head);
var newer = (a, b) => {
  const [a1, a2] = a.split(".").map(Number), [b1, b2] = b.split(".").map(Number);
  return a1 > b1 || a1 === b1 && a2 > b2;
};
function publishState(mine, myVersion, main, mainVersion) {
  if (mainVersion && myVersion && newer(mainVersion, myVersion)) return "older";
  return mainVersion === myVersion && JSON.stringify(mine) === JSON.stringify(main) ? "published" : "unfinished";
}
var aiWritable = (f) => f.type === "write" || isPlaceholderText(f.original) || /^(describe|write|add|replace|move|put|insert|remove|explain|list)\b/i.test(f.fix.trim());
var noticeText = (role, logins, label = "") => {
  const name = label || (role === "writer" ? "UX writer" : role === "editor" ? "Editor" : "Designer");
  return logins.length ? `${logins.map((l) => "@" + l).join(", ")} gets an email in about a minute.` : `No email: the ${name} has no GitHub name. Ask the admin to add one.`;
};

// studio-v4/gh.ts
var REPO = "Venelinhr/fiori-guideline-studio";
var MAIN = "main";
var OWNER = REPO.split("/")[0];
var API = `https://api.github.com/repos/${REPO}`;
var rawBase = (ref) => `https://raw.githubusercontent.com/${REPO}/${ref}`;
var TOKEN_KEY = "gh-token";
var getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
};
var setToken = (t) => {
  try {
    t.trim() ? localStorage.setItem(TOKEN_KEY, t.trim()) : localStorage.removeItem(TOKEN_KEY);
  } catch {
  }
};
var SaveClash = class extends Error {
  constructor(branch2, head) {
    super("Someone else saved this version after you opened it.");
    this.branch = branch2;
    this.head = head;
  }
};
var GhError = class extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
};
async function api(path, init = {}, needToken = false) {
  const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  const tok = getToken();
  if (tok) headers.authorization = `Bearer ${tok}`;
  if (needToken && !tok) throw new GhError(401, "Paste your GitHub token first (top right).");
  let body = init.body;
  if (init.json !== void 0) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  const r = await fetch(`${API}${path}`, { ...init, headers, body });
  if (r.status === 204) return void 0;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new GhError(r.status, j.message ? `GitHub: ${j.message}` : `GitHub error ${r.status}`);
  return j;
}
async function readText(path, ref) {
  try {
    const j = await api(`/contents/${path}?ref=${encodeURIComponent(ref)}`);
    return decodeURIComponent(escape(atob(j.content.replace(/\n/g, ""))));
  } catch (e) {
    if (e instanceof GhError && e.status === 404) return void 0;
    throw e;
  }
}
var readJson = async (path, ref, fallback) => {
  const t = await readText(path, ref);
  return t === void 0 ? fallback : JSON.parse(t);
};
async function listGuidelines() {
  return (await fetch(`${rawBase(MAIN)}/content/index.json`)).json();
}
async function rules() {
  return (await fetch(`${rawBase(MAIN)}/standards/rules.json`)).json();
}
var branchName = (version2, slug3) => `${version2}/${slug3}`;
async function branchExists(branch2) {
  try {
    await api(`/git/ref/heads/${branch2}`);
    return true;
  } catch (e) {
    if (e instanceof GhError && e.status === 404) return false;
    throw e;
  }
}
var branchCache = null;
async function listBranches(fresh2 = false) {
  if (!fresh2 && branchCache && Date.now() - branchCache.at < 6e4) return branchCache.names;
  const names = [];
  for (let page2 = 1; page2 <= 10; page2++) {
    const j = await api(`/branches?per_page=100&page=${page2}`);
    names.push(...j.map((b) => b.name));
    if (j.length < 100) break;
  }
  branchCache = { at: Date.now(), names };
  return names;
}
async function readBinary(path, ref) {
  const r = await fetch(`${rawBase(ref)}/${path.split("/").map(encodeURIComponent).join("/")}`);
  return r.ok ? r.arrayBuffer() : void 0;
}
async function commitFiles(branch2, files, message, base = MAIN, known2) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await commitOnce(branch2, files, message, base, known2);
    } catch (e) {
      const stale = e instanceof GhError && /fast.forward/i.test(e.message);
      if (!stale || attempt >= 4) throw e;
      await new Promise((ok) => setTimeout(ok, 1500 * attempt));
    }
  }
}
var savedText = /* @__PURE__ */ new Map();
var savedKey = (branch2, path) => `${branch2}\0${path}`;
var forgetBranch = (branch2) => {
  for (const k of [...savedText.keys()]) if (k.startsWith(branch2 + "\0")) savedText.delete(k);
};
var BLOB_PARALLEL = 6;
async function uploadBlobs(files) {
  const out = new Array(files.length);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++, f = files[i];
      const b = await api(`/git/blobs`, { method: "POST", json: f.base64 !== void 0 ? { content: f.base64, encoding: "base64" } : { content: f.content ?? "", encoding: "utf-8" } }, true);
      out[i] = { path: f.path, mode: "100644", type: "blob", sha: b.sha };
    }
  };
  await Promise.all(Array.from({ length: Math.min(BLOB_PARALLEL, files.length) }, worker));
  return out;
}
async function commitOnce(branch2, files, message, base, known2) {
  let head, created = false;
  try {
    head = (await api(`/git/ref/heads/${branch2}`, {}, true)).object.sha;
  } catch (e) {
    if (!(e instanceof GhError) || e.status !== 404) throw e;
    const from = await api(`/git/ref/heads/${base}`, {}, true);
    await api(`/git/refs`, { method: "POST", json: { ref: `refs/heads/${branch2}`, sha: from.object.sha } }, true);
    head = from.object.sha;
    created = true;
    known2?.add(head);
    branchCache = null;
    forgetBranch(branch2);
  }
  if (!created && known2 && saveClash(head, known2)) throw new SaveClash(branch2, head);
  const todo = files.filter((f) => f.base64 !== void 0 || savedText.get(savedKey(branch2, f.path)) !== (f.content ?? ""));
  if (!todo.length) return { branch: branch2, sha: head, changed: false };
  const [parent, tree] = await Promise.all([api(`/git/commits/${head}`, {}, true), uploadBlobs(todo)]);
  const t = await api(`/git/trees`, { method: "POST", json: { base_tree: parent.tree.sha, tree } }, true);
  const c = await api(`/git/commits`, { method: "POST", json: { message, tree: t.sha, parents: [head] } }, true);
  await api(`/git/refs/heads/${branch2}`, { method: "PATCH", json: { sha: c.sha } }, true);
  for (const f of todo) if (f.base64 === void 0) savedText.set(savedKey(branch2, f.path), f.content ?? "");
  return { branch: branch2, sha: c.sha, changed: true };
}
async function findPR(branch2) {
  const open2 = await api(`/pulls?state=open&head=${encodeURIComponent(`${REPO.split("/")[0]}:${branch2}`)}`);
  return open2[0] ? { number: open2[0].number, url: open2[0].html_url } : void 0;
}
async function whoami() {
  const tok = getToken();
  if (!tok) throw new GhError(401, "No token saved yet.");
  const r = await fetch("https://api.github.com/user", { headers: { accept: "application/vnd.github+json", authorization: `Bearer ${tok}` } });
  if (r.status === 401) throw new GhError(401, "GitHub did not accept this token. Check that you copied all of it.");
  if (!r.ok) throw new GhError(r.status, `GitHub answered ${r.status}. Try again.`);
  return (await r.json()).login;
}
async function startAiCheck(slug3, branch2) {
  await api(`/actions/workflows/ai-check.yml/dispatches`, { method: "POST", json: { ref: MAIN, inputs: { slug: slug3, ref: branch2 } } }, true);
}
async function dispatchNotify(inputs) {
  await api(`/actions/workflows/notify.yml/dispatches`, { method: "POST", json: { ref: MAIN, inputs } }, true);
}
async function requestCopilot(prNumber) {
  await api(`/pulls/${prNumber}/requested_reviewers`, { method: "POST", json: { reviewers: ["copilot-pull-request-reviewer[bot]"] } }, true);
  const pr = await api(`/pulls/${prNumber}`);
  return (pr.requested_reviewers ?? []).some((r) => /copilot/i.test(r.login));
}
async function finalCheck(slug3) {
  const list = await api(`/commits/${MAIN}/statuses?per_page=100`);
  const hit = list.find((x) => x.context === `final-check/${slug3}`);
  return hit ? { state: hit.state, description: hit.description ?? "", url: hit.target_url ?? void 0, time: hit.updated_at } : { state: "none", description: "" };
}
function toBase64(buf) {
  let s = "";
  const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return btoa(s);
}
async function taskIssue(title2, body) {
  const list = await api(`/issues?state=open&per_page=100`, {}, true);
  const hit = list.find((i) => i.title === title2 && !i.pull_request);
  if (hit) return { number: hit.number, url: hit.html_url };
  const j = await api(`/issues`, { method: "POST", json: { title: title2, body } }, true);
  return { number: j.number, url: j.html_url };
}
async function commentIssue(n, body) {
  const j = await api(`/issues/${n}/comments`, { method: "POST", json: { body } }, true);
  return j.html_url;
}
async function listCommits(branch2, path = "", n = 15) {
  const j = await api(`/commits?sha=${encodeURIComponent(branch2)}&per_page=${n}${path ? `&path=${encodeURIComponent(path)}` : ""}`);
  return j.map((c) => ({ sha: c.sha.slice(0, 7), message: String(c.commit?.message ?? "").split("\n")[0], author: c.author?.login ?? c.commit?.author?.name ?? "", time: c.commit?.author?.date ?? "", url: c.html_url }));
}
async function findIssue(title2) {
  const list = await api(`/issues?state=all&per_page=100`);
  const hit = list.find((i) => i.title === title2 && !i.pull_request);
  return hit ? { number: hit.number, url: hit.html_url, state: hit.state } : void 0;
}
async function issueComments(n, last = 10) {
  const j = await api(`/issues/${n}/comments?per_page=100`);
  return j.slice(-last).map((c) => ({ author: c.user?.login ?? "", time: c.created_at, body: String(c.body ?? "").slice(0, 600), url: c.html_url }));
}
async function prOf(branch2) {
  const j = await api(`/pulls?state=all&head=${encodeURIComponent(`${REPO.split("/")[0]}:${branch2}`)}`);
  const p = j[0];
  return p ? { number: p.number, url: p.html_url, state: p.state, merged: !!p.merged_at, title: p.title } : void 0;
}
async function readBinaryFresh(path, ref) {
  const tok = getToken();
  const headers = { accept: "application/vnd.github.raw" };
  if (tok) headers.authorization = `Bearer ${tok}`;
  const r = await fetch(`${API}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`, { headers });
  return r.ok ? r.blob() : void 0;
}
var forgetSaved = (branch2) => forgetBranch(branch2);
async function headOf(branch2) {
  try {
    return (await api(`/git/ref/heads/${branch2}`)).object.sha;
  } catch {
    return void 0;
  }
}
async function mergeToMain(branch2, message) {
  await api(`/merges`, { method: "POST", json: { base: MAIN, head: branch2, commit_message: message } }, true);
}
async function deleteBranch(branch2) {
  await api(`/git/refs/heads/${branch2}`, { method: "DELETE" }, true);
  branchCache = null;
}
async function closeIssue(n) {
  await api(`/issues/${n}`, { method: "PATCH", json: { state: "closed", state_reason: "not_planned" } }, true);
}
async function finalCheckOf(slug3) {
  const commits = await api(`/commits?sha=${MAIN}&path=content/${slug3}&per_page=5`);
  for (const c of commits) {
    const hit = (await api(`/commits/${c.sha}/statuses?per_page=100`)).find((x) => x.context === `final-check/${slug3}`);
    if (hit) return { state: hit.state, description: hit.description ?? "", url: hit.target_url ?? void 0, time: hit.updated_at };
  }
  return { state: "none", description: "" };
}
async function aiRunFor(branch2) {
  const j = await api(`/actions/workflows/ai-check.yml/runs?event=workflow_dispatch&per_page=15`, {}, true);
  const r = (j.workflow_runs ?? []).find((x) => String(x.display_title ?? "").includes(branch2) || x.display_title === "AI check");
  return r ? { status: r.status, conclusion: r.conclusion, url: r.html_url, created: r.created_at } : void 0;
}
async function dispatch(workflow, inputs = {}) {
  try {
    await api(`/actions/workflows/${workflow}/dispatches`, { method: "POST", json: { ref: MAIN, inputs } }, true);
    return true;
  } catch (e) {
    if (e instanceof GhError && e.status === 404) return false;
    throw e;
  }
}
async function runsOf(workflow, n = 10) {
  try {
    const j = await api(`/actions/workflows/${workflow}/runs?per_page=${n}`);
    return (j.workflow_runs ?? []).map((r) => ({ id: r.id, status: r.status, conclusion: r.conclusion, url: r.html_url, created: r.created_at, title: r.display_title ?? "" }));
  } catch (e) {
    if (e instanceof GhError && e.status === 404) return [];
    throw e;
  }
}
var findUser = async (login) => {
  const tok = getToken();
  const r = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers: { accept: "application/vnd.github+json", ...tok ? { authorization: `Bearer ${tok}` } : {} } });
  if (r.status === 404) return void 0;
  if (!r.ok) throw new GhError(r.status, `GitHub answered ${r.status}. Try again.`);
  const u = await r.json();
  return { login: u.login, name: u.name ?? "", avatar: u.avatar_url };
};
var collaborators = async () => (await api(`/collaborators?per_page=100`, {}, true)).map((c) => c.login);
var invitations = async () => (await api(`/invitations?per_page=100`, {}, true)).map((i) => ({ id: i.id, login: i.invitee?.login ?? "" }));
async function invite(login) {
  await api(`/collaborators/${encodeURIComponent(login)}`, { method: "PUT", json: { permission: "push" } }, true);
}
async function cancelInvitation(id) {
  await api(`/invitations/${id}`, { method: "DELETE" }, true);
}
async function removeAccess(login) {
  await api(`/collaborators/${encodeURIComponent(login)}`, { method: "DELETE" }, true);
}
async function runSteps(id) {
  const [run, jobs] = await Promise.all([api(`/actions/runs/${id}`), api(`/actions/runs/${id}/jobs`)]);
  const steps = (jobs.jobs ?? []).flatMap((j) => j.steps ?? []);
  const done2 = run.status === "completed", n = steps.filter((x) => x.status === "completed").length;
  return { percent: done2 ? 100 : steps.length ? Math.min(95, Math.round(n / steps.length * 90) + 5) : 5, step: steps.find((x) => x.status === "in_progress")?.name ?? "", done: done2, ok: run.conclusion === "success" };
}
async function allIssues() {
  return (await api(`/issues?state=all&per_page=100`)).filter((i) => !i.pull_request).map((i) => ({ title: i.title, url: i.html_url }));
}

// studio-v4/blocks.ts
var uid = () => Math.random().toString(36).slice(2, 10);
var emptyText = () => "<p></p>";
function newBlock(kind) {
  let b;
  switch (kind) {
    case "title":
      b = { type: "title", level: 4, text: "" };
      break;
    case "text":
      b = { type: "text", html: emptyText() };
      break;
    case "image-large":
    case "image-small":
      b = { type: "image", ref: "", caption: "", alt: "", variant: kind === "image-large" ? "large" : "small" };
      break;
    case "table":
      b = { type: "table", rows: [["Header 1", "Header 2"], ["", ""]] };
      break;
    case "ms-information":
    case "ms-warning":
      b = { type: "message-strip", style: kind === "ms-information" ? "information" : "warning", html: emptyText() };
      break;
    case "info-toptip":
      b = { type: "info", infoClass: "toptip", html: emptyText() };
      break;
    case "columns-2":
    case "columns-3": {
      const n = kind === "columns-2" ? 2 : 3;
      b = { type: "columns", columnCount: n, columns: Array.from({ length: n }, () => [{ type: "text", html: emptyText() }]) };
      break;
    }
    case "dodont":
      b = { type: "when-to-use", items: [{ doOrDont: "do", html: emptyText(), showDivider: false }, { doOrDont: "dont", html: emptyText(), showDivider: false }] };
      break;
    default:
      throw new Error(`Not a block kind: ${kind}`);
  }
  return reId(b);
}
function reId(b) {
  b.id = uid();
  if (b.type === "columns") b.columns.forEach((col) => col.forEach(reId));
  return b;
}
var cloneBlock = (b) => reId(JSON.parse(JSON.stringify(b)));
function idsIn(b) {
  return [b.id, ...b.type === "columns" ? b.columns.flat().flatMap(idsIn) : []];
}
function findBlock(m, id) {
  for (let si = 0; si < m.sections.length; si++) {
    const walk = (list, inColumns) => {
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b.id === id) return { list, index: i, si, block: b, inColumns };
        if (b.type === "columns") for (const col of b.columns) {
          const r2 = walk(col, true);
          if (r2) return r2;
        }
      }
      return null;
    };
    const r = walk(m.sections[si].blocks, false);
    if (r) return r;
  }
  return null;
}
var sectionIndex = (m, sid) => m.sections.findIndex((s) => s.id === sid);
var isSub2 = (s) => s.titleLevel === "h3" || s.titleLevel === "h4";
function groupRange(m, si) {
  const s = m.sections[si];
  if (!s || s.noTitle || isSub2(s)) return [si, si + 1];
  let e = si + 1;
  while (e < m.sections.length && isSub2(m.sections[e])) e++;
  return [si, e];
}
function insertAfter(m, afterId, b) {
  const hit = findBlock(m, afterId);
  if (!hit) return false;
  hit.list.splice(hit.index + 1, 0, b);
  return true;
}
function insertAtStart(m, sid, b) {
  const si = sectionIndex(m, sid);
  if (si < 0) return false;
  m.sections[si].blocks.unshift(b);
  return true;
}
function removeBlock(m, id) {
  const hit = findBlock(m, id);
  if (!hit) return null;
  return hit.list.splice(hit.index, 1)[0];
}
function moveBlock(m, id, dir) {
  const hit = findBlock(m, id);
  if (!hit) return false;
  const { list, index } = hit;
  const b = list[index];
  if (dir === "top") {
    if (index === 0) return false;
    list.splice(index, 1);
    list.unshift(b);
    return true;
  }
  if (dir === "bottom") {
    if (index === list.length - 1) return false;
    list.splice(index, 1);
    list.push(b);
    return true;
  }
  const to = dir === "up" ? index - 1 : index + 1;
  if (to >= 0 && to < list.length) {
    list.splice(index, 1);
    list.splice(to, 0, b);
    return true;
  }
  if (hit.inColumns) return false;
  const next = dir === "up" ? hit.si - 1 : hit.si + 1;
  const target = m.sections[next];
  if (!target) return false;
  list.splice(index, 1);
  if (dir === "up") target.blocks.push(b);
  else target.blocks.unshift(b);
  return true;
}
function moveBlockTo(m, id, to) {
  const hit = findBlock(m, id);
  if (!hit) return false;
  const targetId = to.beforeId ?? to.afterId;
  if (targetId && idsIn(hit.block).includes(targetId)) return false;
  const b = hit.list.splice(hit.index, 1)[0];
  if (to.sectionEnd) {
    const si = sectionIndex(m, to.sectionEnd);
    if (si < 0) {
      hit.list.splice(hit.index, 0, b);
      return false;
    }
    m.sections[si].blocks.push(b);
    return true;
  }
  const t = findBlock(m, targetId);
  if (!t) {
    hit.list.splice(hit.index, 0, b);
    return false;
  }
  t.list.splice(to.beforeId ? t.index : t.index + 1, 0, b);
  return true;
}
function newSection(level2, title2) {
  return { id: uid(), title: title2, titleLevel: level2, blocks: [newBlock("text")] };
}
function insertSectionAfter(m, sid, s) {
  const si = sectionIndex(m, sid);
  if (si < 0) return false;
  const at2 = s.titleLevel === "h2" ? groupRange(m, si)[1] : si + 1;
  m.sections.splice(at2, 0, s);
  return true;
}
function removeSection(m, sid) {
  const si = sectionIndex(m, sid);
  if (si < 0) return null;
  return m.sections.splice(si, 1)[0];
}
function duplicateSection(m, sid) {
  const si = sectionIndex(m, sid);
  if (si < 0) return null;
  const [a, e] = groupRange(m, si);
  const copies = m.sections.slice(a, e).map((s) => {
    const c = JSON.parse(JSON.stringify(s));
    c.id = uid();
    c.blocks.forEach(reId);
    delete c.aemPath;
    delete c.titlePath;
    delete c.childPaths;
    delete c.parentAemPath;
    return c;
  });
  copies[0].title = `${copies[0].title} (copy)`;
  m.sections.splice(e, 0, ...copies);
  return copies[0];
}
function moveSection(m, sid, dir) {
  const si = sectionIndex(m, sid);
  if (si < 0) return false;
  const secs = m.sections;
  const [a, e] = groupRange(m, si);
  const s = secs[si];
  if (isSub2(s)) {
    const to = dir === "up" ? si - 1 : si + 1;
    if (to < 0 || to >= secs.length || secs[to].noTitle) return false;
    secs.splice(si, 1);
    secs.splice(to, 0, s);
    return true;
  }
  const group = secs.slice(a, e);
  if (dir === "up") {
    let p = a - 1;
    while (p >= 0 && isSub2(secs[p])) p--;
    if (p < 0 || secs[p].noTitle) return false;
    secs.splice(a, group.length);
    secs.splice(p, 0, ...group);
    return true;
  }
  if (e >= secs.length) return false;
  const [, ne] = groupRange(m, e);
  secs.splice(a, group.length);
  secs.splice(ne - group.length, 0, ...group);
  return true;
}
function moveSectionTo(m, sid, beforeSid) {
  const si = sectionIndex(m, sid);
  if (si < 0 || sid === beforeSid) return false;
  const secs = m.sections;
  const [a, e] = groupRange(m, si);
  const group = secs.splice(a, e - a);
  if (beforeSid && group.some((g) => g.id === beforeSid)) {
    secs.splice(a, 0, ...group);
    return false;
  }
  const at2 = beforeSid ? secs.findIndex((s) => s.id === beforeSid) : secs.length;
  secs.splice(at2 < 0 ? secs.length : at2, 0, ...group);
  return true;
}
var isMarker = (b) => b?.type === "text" && /^\s*(<p>)?\s*\[\/?(internal|external)_only\]\s*(<\/p>)?\s*$/i.test(b.html ?? "");

// studio-v4/components.ts
var COMPONENTS = [
  { name: "Section heading (H2)", group: "Default Content", kind: "section-h2", hint: "AEM Section: a new section with its own entry in On this page" },
  { name: "Sub-heading (H3)", group: "Default Content", kind: "section-h3", hint: "A sub-section inside the current section" },
  { name: "Title (H4)", group: "Default Content", kind: "title", hint: "AEM Title: a small heading inside a section or a column" },
  { name: "Image \u2013 wide", group: "Default Content", kind: "image-large", hint: "AEM Image: full width, with caption and alt text" },
  { name: "Image \u2013 small", group: "Default Content", kind: "image-small", hint: "AEM Image: smaller, with caption and alt text" },
  { name: "Text", group: "Blocks", kind: "text", hint: "Paragraphs, headings, lists and links" },
  { name: "Table", group: "Blocks", kind: "table", hint: "Header row and rows" },
  { name: "Message Strip \u2013 information", group: "Blocks", kind: "ms-information" },
  { name: "Message Strip \u2013 warning", group: "Blocks", kind: "ms-warning" },
  { name: "Info \u2013 Top tips", group: "Blocks", kind: "info-toptip", hint: "AEM Info box" },
  { name: "Columns \u2013 2", group: "Blocks", kind: "columns-2" },
  { name: "Columns \u2013 3", group: "Blocks", kind: "columns-3" },
  { name: "When to use (Do / Don't)", group: "Blocks", kind: "dodont" },
  // Other AEM components of the design-system section. The sender cannot write them yet.
  { name: "Button", group: "Default Content" },
  { name: "Accordion", group: "Blocks" },
  { name: "Annotations", group: "Blocks" },
  { name: "Cards", group: "Blocks" },
  { name: "Carousel", group: "Blocks" },
  { name: "Code Examples", group: "Blocks" },
  { name: "Design System Hero", group: "Blocks" },
  { name: "Embed", group: "Blocks" },
  { name: "Error", group: "Blocks" },
  { name: "Figma Embed", group: "Blocks" },
  { name: "Hero", group: "Blocks" },
  { name: "Lightbox", group: "Blocks" },
  { name: "Link List", group: "Blocks" },
  { name: "Overview Page List", group: "Blocks" },
  { name: "Page Tabs", group: "Blocks" },
  { name: "Product List", group: "Blocks" },
  { name: "Promo Tiles", group: "Blocks" },
  { name: "Quote", group: "Blocks" },
  { name: "Search", group: "Blocks" },
  { name: "Search Global", group: "Blocks" },
  { name: "Tiles", group: "Blocks" }
];

// studio-v4/icons.ts
var P = {
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  skip: '<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" x2="19" y1="5" y2="19"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  add: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="M12 8v8"/>',
  addSection: '<path d="M11 12H3"/><path d="M16 6H3"/><path d="M16 18H3"/><path d="M18 9v6"/><path d="M21 12h-6"/>',
  duplicate: '<line x1="15" x2="15" y1="12" y2="18"/><line x1="12" x2="18" y1="15" y2="15"/><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  paste: '<path d="M15 2H9a1 1 0 0 0-1 1v2c0 .6.4 1 1 1h6c.6 0 1-.4 1-1V3c0-.6-.4-1-1-1Z"/><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M16 4h2a2 2 0 0 1 2 2v2M11 14h10"/><path d="m17 10 4 4-4 4"/>',
  up: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  top: '<path d="M5 3h14"/><path d="m18 13-6-6-6 6"/><path d="M12 7v14"/>',
  bottom: '<path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/>',
  edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  rename: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  grip: '<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  bullets: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  numbers: '<path d="M10 12h11"/><path d="M10 18h11"/><path d="M10 6h11"/><path d="M4 10h2"/><path d="M4 6h1v4"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  indent: '<polyline points="3 8 7 12 3 16"/><line x1="21" x2="11" y1="12" y2="12"/><line x1="21" x2="11" y1="6" y2="6"/><line x1="21" x2="11" y1="18" y2="18"/>',
  outdent: '<polyline points="7 8 3 12 7 16"/><line x1="21" x2="11" y1="12" y2="12"/><line x1="21" x2="11" y1="6" y2="6"/><line x1="21" x2="11" y1="18" y2="18"/>',
  bold: '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>',
  italic: '<line x1="19" x2="10" y1="4" y2="4"/><line x1="14" x2="5" y1="20" y2="20"/><line x1="15" x2="9" y1="4" y2="20"/>',
  underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/>',
  superscript: '<path d="m4 19 8-8"/><path d="m12 19-8-8"/><path d="M20 12h-4c0-1.5.442-2 1.5-2.5S20 8.334 20 7.002c0-.472-.17-.93-.484-1.29a2.105 2.105 0 0 0-2.617-.436c-.42.239-.738.614-.899 1.06"/>',
  subscript: '<path d="m4 5 8 8"/><path d="m12 5-8 8"/><path d="M20 19h-4c0-1.5.44-2 1.5-2.5S20 15.33 20 14c0-.47-.17-.93-.48-1.29a2.11 2.11 0 0 0-2.62-.44c-.42.24-.74.62-.9 1.07"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  omega: '<path d="M3 20h4.5a.5.5 0 0 0 .5-.5v-.282a.52.52 0 0 0-.247-.437 8 8 0 1 1 8.494-.001.52.52 0 0 0-.247.438v.282a.5.5 0 0 0 .5.5H21"/>',
  clear: '<path d="M4 7V4h16v3"/><path d="M5 20h6"/><path d="M13 4 8 20"/><path d="m15 15 5 5"/><path d="m20 15-5 5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  replace: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  commit: '<circle cx="12" cy="12" r="3"/><line x1="3" x2="9" y1="12" y2="12"/><line x1="15" x2="21" y1="12" y2="12"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  panelRight: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
  checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  userCheck: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/>',
  minus: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>',
  arrowUpRight: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  newfile: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="M9 15h6"/>',
  import: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M12 11v7"/><path d="m9 15 3 3 3-3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>'
};
var svg = (name, size = 22) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[name] ?? ""}</svg>`;
var chevronUrl = `url("data:image/svg+xml,${encodeURIComponent(svg("chevron", 18).replace("currentColor", "#354a5f"))}")`;

// checks/rules.ts
var ENT3 = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
var plain2 = (h3) => h3.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENT3[m]).replace(/&nbsp;/g, "\xA0").trim();
function htmlItems2(html, where) {
  const out = [];
  const re = /<(li|p)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  let any = false;
  while (m = re.exec(html)) {
    any = true;
    const t = plain2(m[2]);
    if (t) out.push({ where, kind: m[1].toLowerCase(), text: t });
  }
  if (!any) {
    const t = plain2(html);
    if (t) out.push({ where, kind: "p", text: t });
  }
  return out;
}
function bodyItems(m) {
  const out = [];
  let parent = "";
  for (const s of m.sections) {
    if (!s.noTitle && s.titleLevel !== "h3" && s.titleLevel !== "h4") parent = s.title;
    const base = s.noTitle || parent === s.title ? s.title : `${parent} > ${s.title}`;
    if (/^related links/i.test(parent)) continue;
    let n = 0;
    const visit = (b, prefix, prev) => {
      const where = `${base} > ${prefix}block ${++n} (${b.type})`;
      if (b.type === "text" && prev?.type === "image") {
        const items = htmlItems2(b.html, where);
        if (items.length === 1 && items[0].kind === "p" && items[0].text.split(/\s+/).length <= 14) return;
      }
      if (b.type === "text" || b.type === "info" || b.type === "message-strip") out.push(...htmlItems2(b.html, where));
      else if (b.type === "when-to-use") b.items.forEach((it) => out.push(...htmlItems2(it.html, where)));
      else if (b.type === "columns") b.columns.forEach((col) => col.forEach((c, i) => visit(c, "column > ", col[i - 1])));
    };
    s.blocks.forEach((b, i) => visit(b, "", s.blocks[i - 1]));
  }
  return out;
}
var OPENERS = ["However", "Therefore", "Moreover", "Furthermore", "For example", "For instance", "In addition"];
function patternFindings(m) {
  const F2 = [];
  const add = (severity, rule, message, where, text) => F2.push({ severity, agent: "content", rule, message, where, suggestion: text.length > 120 ? `${text.slice(0, 117)}\u2026` : text });
  for (const it of bodyItems(m)) {
    const t = it.text;
    const words = t.split(/\s+/).length;
    if (t.startsWith(":badge")) continue;
    if (words >= 4 && !/[.!?:)"”’]$/.test(t.replace(/ /g, " ").trim()) && !/^https?:\/\//.test(t))
      add(it.kind === "p" ? "error" : "warning", "missing-full-stop", `Missing full stop at the end: "\u2026${t.slice(-40)}"`, it.where, t);
    if (/\s[,;.!?](?=\s|$)/.test(t.replace(/ /g, " "))) add("warning", "space-before-punctuation", "A space before , ; . ! or ?", it.where, t);
    if (/[a-z][,;][A-Za-z]/.test(t)) add("warning", "missing-space-after-comma", "A comma or semicolon without a space after it.", it.where, t);
    if (/[^\s ] {2,}[^\s]/.test(t)) add("warning", "double-space", "Two spaces in a row.", it.where, t);
    const rep = t.match(/\b([A-Za-z]{2,})\s+\1\b/i);
    if (rep) add("warning", "repeated-word", `The word "${rep[1]}" is repeated.`, it.where, t);
    for (const o of OPENERS) if (new RegExp(`(^|[.!?]\\s+)${o}\\s+(?!,)[a-z]`).test(t)) add("warning", "missing-comma-after-opener", `Add a comma after "${o}".`, it.where, t);
  }
  return F2;
}

// studio-v4/webmcp.ts
var PAGE = "https://venelinhr.github.io/fiori-guideline-studio/";
var plain3 = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
var cut = (s, n = 220) => {
  const t = plain3(s);
  return t.length > n ? t.slice(0, n - 1) + "\u2026" : t;
};
var rawJson = async (ref, path, fallback) => {
  try {
    const r = await fetch(`${rawBase(ref)}/${path}?t=${Date.now()}`, { cache: "no-store" });
    return r.ok ? await r.json() : fallback;
  } catch {
    return fallback;
  }
};
var teamCache = null;
var team = async () => teamCache ??= await rawJson(MAIN, "content/team.json", {});
function registerStudioTools(H) {
  const ctx = document.modelContext;
  if (!ctx || typeof ctx.registerTool !== "function" || window.__studioTools) return;
  window.__studioTools = true;
  const bv = (v) => {
    const s = String(v ?? "").trim();
    if (!s || /^(published|main)$/i.test(s)) return "";
    return /^v\d/i.test(s) ? s.toLowerCase() : H.toBranchVersion(s);
  };
  const ref = (slug3, v) => v ? branchName(v, slug3) : MAIN;
  const titleOf = (slug3) => H.guidelines().find((g) => g.slug === slug3)?.title ?? slug3;
  const link2 = (slug3, v) => `${PAGE}#/${v ? v + "/" : ""}${slug3}`;
  const pick = (a) => {
    const c = H.current();
    let slug3 = String(a?.slug ?? "").trim().toLowerCase();
    if (!slug3) slug3 = c.slug;
    else if (!H.guidelines().some((g) => g.slug === slug3)) {
      const t = H.guidelines().find((g) => g.title.toLowerCase() === slug3 || g.slug.includes(slug3.replace(/\s+/g, "-")));
      if (t) slug3 = t.slug;
    }
    if (!slug3) throw new Error("Which guideline? Give slug (for example tab-bar) or open a version first.");
    const v = a?.version !== void 0 && a?.version !== null && String(a.version) !== "" ? bv(a.version) : slug3 === c.slug ? c.version : "";
    return { slug: slug3, v };
  };
  const stateOf2 = (slug3, v) => v ? rawJson(ref(slug3, v), `content/${slug3}/review/state.json`, {}) : Promise.resolve({});
  const holderName = async (st, role) => st?.team?.[role] || (await team())?.names?.[role] || "";
  const tools = [];
  const add = (name, description, properties, execute) => tools.push({ name, description, inputSchema: { type: "object", properties }, execute });
  const SV = { slug: { type: "string", description: "Guideline slug, for example tab-bar. Empty: the one open in the editor." }, version: { type: "string", description: "Version such as 1.159. Empty: the open version. 'published' for the published one." } };
  add("studio_context", "What the user has open in Guideline Studio now: start screen or a guideline and version, their role, name and GitHub login.", {}, async () => {
    const c = H.current();
    return { onStartScreen: c.onLanding, slug: c.slug || null, title: c.slug ? c.title || titleOf(c.slug) : null, version: c.version ? H.toDisplayVersion(c.version) : c.slug ? "published" : null, role: H.ROLE_NAMES[c.role] ?? c.role, name: c.name, githubLogin: c.login || null, link: c.slug ? link2(c.slug, c.version) : PAGE };
  });
  add(
    "studio_board",
    "The task list of Guideline Studio: every guideline version with its stage, who has it now, the last step and when. Same data as the start screen list. Use it for 'my tasks', 'what waits for the writer', 'what is in AEM', 'what is stale'.",
    {
      filter: { type: "string", enum: ["mine", "wip", "approved", "in_aem", "published", "stale", "all"], description: "mine = waits for the user's role. wip = not approved yet. stale = no step for 5 days or more." },
      assignee: { type: "string", enum: ["designer", "writer", "editor"], description: "Only versions that wait for this role. Editor includes Approved versions (the editor uploads them to AEM). Use it without filter, or with filter all." },
      search: { type: "string", description: "Part of a guideline name." },
      limit: { type: "number" }
    },
    async (a) => {
      const c = H.current(), q = String(a?.search ?? "").toLowerCase(), rows = [];
      const list = H.guidelines().filter((g) => !q || (g.title + " " + g.slug).toLowerCase().includes(q));
      const jobs = list.map(async (g) => {
        const [pub, vs] = await Promise.all([H.publishedOf(g.slug), H.versionsOf(g.slug)]);
        const sts = await Promise.all(vs.map((v) => stateOf2(g.slug, v)));
        for (let i = 0; i < vs.length; i++) {
          const st = sts[i], stage = H.stageOf(st), role = H.roleOfStage(stage), last = (st.signoffs ?? []).slice(-1)[0];
          const days = last ? Math.floor((Date.now() - Date.parse(last.time)) / 864e5) : null;
          rows.push({
            slug: g.slug,
            title: g.title,
            version: H.toDisplayVersion(vs[i]),
            stage,
            status: H.STATUS[stage] ?? stage,
            meaning: H.STATUS_HINT[stage] ?? "",
            waitsFor: H.ROLE_NAMES[role] ?? (role || "nobody"),
            holder: await holderName(st, role),
            mine: !!role && role === c.role,
            lastStep: last ? `${last.action} by ${last.name}` : null,
            lastTime: last?.time ?? null,
            daysSinceLastStep: days,
            link: link2(g.slug, vs[i])
          });
        }
        if (!g.draft && pub) rows.push({ slug: g.slug, title: g.title, version: pub, stage: "published", status: "Published on the portal", waitsFor: "nobody", holder: "", mine: false, lastStep: null, lastTime: null, daysSinceLastStep: null, link: link2(g.slug, "") });
      });
      await Promise.all(jobs);
      const f = String(a?.filter ?? "all");
      let out = rows.filter((r) => f === "all" || f === "mine" && r.mine || f === "wip" && !["approved", "uploaded", "published"].includes(r.stage) || f === "approved" && r.stage === "approved" || f === "in_aem" && r.stage === "uploaded" || f === "published" && r.stage === "published" || f === "stale" && r.stage !== "published" && r.stage !== "uploaded" && (r.daysSinceLastStep === null || r.daysSinceLastStep >= 5));
      if (a?.assignee) out = out.filter((r) => r.waitsFor === H.ROLE_NAMES[a.assignee]);
      out.sort((x, y) => Number(y.mine) - Number(x.mine) || (Date.parse(y.lastTime ?? "") || 0) - (Date.parse(x.lastTime ?? "") || 0));
      const counts = { mine: rows.filter((r) => r.mine).length, wip: rows.filter((r) => !["approved", "uploaded", "published"].includes(r.stage)).length, approved: rows.filter((r) => r.stage === "approved").length, in_aem: rows.filter((r) => r.stage === "uploaded").length, published: rows.filter((r) => r.stage === "published").length };
      return { you: { role: H.ROLE_NAMES[c.role] ?? c.role, name: c.name }, counts, total: out.length, rows: out.slice(0, Math.max(1, Math.min(Number(a?.limit) || 40, 80))) };
    }
  );
  add("studio_status", "Status of one guideline version: stage, who has it now, the team, all sign-offs, pull request, last check and Jira.", SV, async (a) => {
    const { slug: slug3, v } = pick(a);
    if (!v) return { slug: slug3, title: titleOf(slug3), version: await H.publishedOf(slug3), stage: "published", status: "Published on the portal", link: link2(slug3, "") };
    const st = await stateOf2(slug3, v), stage = H.stageOf(st), role = H.roleOfStage(stage), lc = st.lastCheck;
    const pr = await prOf(ref(slug3, v)).catch(() => void 0);
    return {
      slug: slug3,
      title: titleOf(slug3),
      version: H.toDisplayVersion(v),
      branch: ref(slug3, v),
      stage,
      status: H.STATUS[stage] ?? stage,
      meaning: H.STATUS_HINT[stage] ?? "",
      waitsFor: H.ROLE_NAMES[role] ?? (role || "nobody"),
      holder: await holderName(st, role),
      signoffs: (st.signoffs ?? []).slice(-12).map((s) => ({ role: H.ROLE_NAMES[s.role] ?? s.role, name: s.name, action: s.action, time: s.time })),
      pullRequest: pr ?? st.pr ?? null,
      jira: st.jira ? { key: st.jira, url: `https://jira.tools.sap/browse/${st.jira}` } : null,
      lastCheck: lc ? { by: lc.by, time: lc.time, errors: lc.errors + (lc.ai?.errors ?? 0), hints: lc.hints + (lc.ai?.hints ?? 0), skipped: !!lc.skipped } : null,
      link: link2(slug3, v),
      github: `https://github.com/${REPO}/tree/${encodeURI(ref(slug3, v))}`
    };
  });
  add("studio_team", "Who is who for one guideline version: designer, UX writer and editor (names), the GitHub users that get the emails, and who has it now.", SV, async (a) => {
    const { slug: slug3, v } = pick(a);
    const st = await stateOf2(slug3, v), t = await team(), stage = H.stageOf(st), role = H.roleOfStage(stage);
    const out = { slug: slug3, title: titleOf(slug3), version: v ? H.toDisplayVersion(v) : "published", waitsFor: H.ROLE_NAMES[role] ?? (role || "nobody"), roles: {} };
    for (const r of ["designer", "writer", "editor"]) out.roles[H.ROLE_NAMES[r]] = { name: st?.team?.[r] || t?.names?.[r] || "", githubUsers: t?.[r] ?? [] };
    return out;
  });
  add(
    "studio_history",
    "Who changed what and when in one version: the text history (old and new text per change) and the GitHub commits. 'text' finds the changes of one sentence or section.",
    { ...SV, text: { type: "string", description: "Optional: words of a sentence, a heading or a section name to trace." }, limit: { type: "number" } },
    async (a) => {
      const { slug: slug3, v } = pick(a);
      const r = ref(slug3, v), q = plain3(String(a?.text ?? "")).toLowerCase().replace(/[….]+$/, ""), n = Math.max(1, Math.min(Number(a?.limit) || 15, 40));
      const hist = v ? await readJson(`content/${slug3}/review/history.json`, r, []).catch(() => []) : [];
      const hit = (h3) => !q || [h3.section, h3.label, h3.old, h3.new].some((x) => plain3(x).toLowerCase().includes(q));
      const changes = hist.filter(hit).slice(-n).reverse().map((h3) => ({ time: h3.time, author: h3.author, kind: h3.kind, section: h3.section, field: h3.label, old: cut(h3.old), new: cut(h3.new), acceptedBy: h3.acceptedBy }));
      const commits = await listCommits(r, `content/${slug3}`, n).catch(() => []);
      return { slug: slug3, title: titleOf(slug3), version: v ? H.toDisplayVersion(v) : "published", search: q || null, changes, commits, githubHistory: `https://github.com/${REPO}/commits/${encodeURI(r)}/content/${slug3}` };
    }
  );
  const readModel = async (slug3, v) => (await readJson(`content/${slug3}/guideline.json`, ref(slug3, v), null))?.model ?? null;
  add(
    "studio_diff",
    "What changed in the text between two versions of one guideline (by default: the version against the published one). Gives changed, added and removed fields with old and new text.",
    { slug: SV.slug, from: { type: "string", description: "Older version, or 'published' (default)." }, to: { type: "string", description: "Newer version. Default: the open version." }, section: { type: "string", description: "Optional: only this section." } },
    async (a) => {
      const { slug: slug3, v } = pick({ slug: a?.slug, version: a?.to });
      const from = bv(a?.from ?? "");
      const [mo, mn] = await Promise.all([readModel(slug3, from), readModel(slug3, v)]);
      if (!mn) throw new Error(`No guideline.json for ${slug3} ${v || "published"}.`);
      const O = new Map((mo ? H.fields(mo) : []).map((f) => [f.key, f])), N = H.fields(mn), sec = String(a?.section ?? "").toLowerCase();
      const inSec = (f) => !sec || f.section.toLowerCase().includes(sec);
      const changed2 = N.filter((f) => inSec(f) && O.has(f.key) && plain3(O.get(f.key).text) !== plain3(f.text)).map((f) => ({ section: f.section, field: f.label, old: cut(O.get(f.key).text, 300), new: cut(f.text, 300) }));
      const added = N.filter((f) => inSec(f) && !O.has(f.key)).map((f) => ({ section: f.section, field: f.label, text: cut(f.text) }));
      const nk = new Set(N.map((f) => f.key));
      const removed = [...O.values()].filter((f) => inSec(f) && !nk.has(f.key)).map((f) => ({ section: f.section, field: f.label, text: cut(f.text) }));
      return { slug: slug3, title: titleOf(slug3), from: from ? H.toDisplayVersion(from) : "published", to: v ? H.toDisplayVersion(v) : "published", counts: { changed: changed2.length, added: added.length, removed: removed.length }, changed: changed2.slice(0, 30), added: added.slice(0, 15), removed: removed.slice(0, 15) };
    }
  );
  add("studio_guideline", "The text of one guideline version: the list of sections, the full text of one section, or every place where some words appear ('text', searches all sections).", { ...SV, section: { type: "string", description: "Optional section name. Without it: only the section list." }, text: { type: "string", description: "Optional: words to find in all sections. Returns each field that contains them." } }, async (a) => {
    const { slug: slug3, v } = pick(a);
    const m = await readModel(slug3, v);
    if (!m) throw new Error(`No guideline.json for ${slug3} ${v || "published"}.`);
    const F2 = H.fields(m), sec = String(a?.section ?? "").toLowerCase(), q = plain3(String(a?.text ?? "")).toLowerCase().replace(/[….]+$/, "");
    if (q) {
      const hits = F2.filter((f) => plain3(f.text).toLowerCase().includes(q));
      return { slug: slug3, version: v ? H.toDisplayVersion(v) : "published", text: q, found: hits.length, matches: hits.slice(0, 10).map((f) => ({ section: f.section, field: f.label, text: cut(f.text, 600) })) };
    }
    if (!sec) return { slug: slug3, title: titleOf(slug3), version: v ? H.toDisplayVersion(v) : "published", sections: [...new Set(F2.map((f) => f.section))] };
    return { slug: slug3, version: v ? H.toDisplayVersion(v) : "published", section: a.section, fields: F2.filter((f) => f.section.toLowerCase().includes(sec)).slice(0, 40).map((f) => ({ field: f.label, text: cut(f.text, 1200) })) };
  });
  add("studio_suggestions", "Text suggestions of the UX writer on one version: open, accepted or rejected, with old and proposed text.", { ...SV, state: { type: "string", enum: ["open", "accepted", "rejected", "all"] } }, async (a) => {
    const { slug: slug3, v } = pick(a);
    if (!v) return { slug: slug3, open: 0, suggestions: [] };
    const list = await readJson(`content/${slug3}/review/suggestions.json`, ref(slug3, v), []).catch(() => []);
    const s = String(a?.state ?? "open");
    return {
      slug: slug3,
      title: titleOf(slug3),
      version: H.toDisplayVersion(v),
      counts: { open: list.filter((x) => x.status === "open").length, accepted: list.filter((x) => x.status === "accepted").length, rejected: list.filter((x) => x.status === "rejected").length },
      suggestions: list.filter((x) => s === "all" || x.status === s).slice(-20).map((x) => ({ status: x.status, section: x.section, field: x.label, old: cut(x.old), proposed: cut(x.new), author: x.author, time: x.time, decidedBy: x.by }))
    };
  });
  add("studio_checks", "Errors and hints of one version: the rule check run now on the saved text, the last AI check report, the last check that was run in the editor, and the final check on GitHub.", SV, async (a) => {
    const { slug: slug3, v } = pick(a);
    const r = ref(slug3, v);
    const m = await readModel(slug3, v);
    const f = m ? [...auditModel(m, H.rules()), ...patternFindings(m)] : [];
    const st = await stateOf2(slug3, v);
    const ai = v ? await readJson(`content/${slug3}/review/ai-report.json`, `reports/${r}`, null).catch(() => null) : null;
    const fin = await finalCheck(slug3).catch(() => null);
    return {
      slug: slug3,
      title: titleOf(slug3),
      version: v ? H.toDisplayVersion(v) : "published",
      rules: { errors: f.filter((x) => x.severity === "error").length, hints: f.filter((x) => x.severity === "warning").length, list: f.filter((x) => x.severity !== "info").slice(0, 25).map((x) => ({ severity: x.severity === "error" ? "error" : "hint", where: x.where, problem: cut(x.message, 200), fix: x.suggestion ? cut(x.suggestion, 160) : void 0 })) },
      ai: ai ? { time: ai.time, model: ai.model, errors: ai.errors, hints: ai.hints, list: (ai.findings ?? []).slice(0, 15).map((x) => ({ severity: x.severity, where: x.where, problem: cut(x.problem, 200), fix: cut(x.fix, 160) })) } : null,
      lastCheckInEditor: st.lastCheck ? { by: st.lastCheck.by, time: st.lastCheck.time, errors: st.lastCheck.errors, hints: st.lastCheck.hints, skipped: !!st.lastCheck.skipped } : null,
      finalCheckOnMain: fin && fin.state !== "none" ? fin : null
    };
  });
  add("studio_task_thread", "The GitHub task issue of a version ('<Title> <version> \xB7 tasks'): the assign messages and comments, newest last.", SV, async (a) => {
    const { slug: slug3, v } = pick(a);
    if (!v) return { slug: slug3, issue: null, comments: [] };
    const t = `${titleOf(slug3)} ${H.toDisplayVersion(v)} \xB7 tasks`;
    const is = await findIssue(t).catch(() => void 0);
    return { slug: slug3, version: H.toDisplayVersion(v), issueTitle: t, issue: is ?? null, comments: is ? await issueComments(is.number).catch(() => []) : [] };
  });
  add("studio_open", "Open a guideline version in the Studio editor (only moves the page, changes nothing).", SV, async (a) => {
    const { slug: slug3, v } = pick(a);
    H.open(slug3, v);
    return { opened: link2(slug3, v) };
  });
  void (async () => {
    for (const t of tools) {
      const run = async (x) => {
        try {
          return await t.execute(x ?? {});
        } catch (e) {
          return { error: e.message || String(e) };
        }
      };
      try {
        await ctx.registerTool({ ...t, annotations: { readOnlyHint: true }, execute: run });
      } catch (e) {
        console.warn("Studio tool not registered:", t.name, e);
      }
    }
  })();
}

// studio-v4/presets.ts
var isSub3 = (s) => s.titleLevel === "h3" || s.titleLevel === "h4";
var clone = (x) => JSON.parse(JSON.stringify(x));
var strip = (h3) => String(h3 ?? "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
var deco = (h3) => strip(h3).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
function templateGroup(tpl, title2) {
  const i = tpl.sections.findIndex((s) => !isSub3(s) && s.title === title2);
  if (i < 0) return [];
  let e = i + 1;
  while (e < tpl.sections.length && isSub3(tpl.sections[e])) e++;
  return tpl.sections.slice(i, e);
}
function fresh(group) {
  return clone(group).map((s) => {
    s.id = uid();
    s.blocks.forEach(reId);
    return s;
  });
}
function presetFor(tpl, stepId, variantId) {
  const step = stepById(stepId);
  const v = step?.variants.find((x) => x.id === variantId) ?? step?.variants[0];
  if (!step || !v) return [];
  let group = fresh(templateGroup(tpl, v.tpl));
  if (!group.length) return [];
  if (v.layout && guessLayout(stepId, group) !== v.layout) group = relayout(group, v.layout, step.units?.one ?? "part");
  group[0].title = step.title;
  group[0].step = step.id;
  group[0].variant = v.id;
  return group;
}
var HEAD = /(<h([34])[^>]*>[\s\S]*?<\/h\2>)/i;
function textPieces(b) {
  const html = String(b.html ?? "");
  if (!HEAD.test(html)) return [{ k: "text", html, bid: b.id }];
  const out = [];
  for (const part of html.split(/(<h[34][^>]*>[\s\S]*?<\/h[34]>)/i)) {
    const m = part.match(/^<h([34])[^>]*>([\s\S]*?)<\/h[34]>$/i);
    if (m) out.push({ k: "head", level: m[1] === "3" ? "h3" : "h4", html: m[2].trim() });
    else if (part.trim()) out.push({ k: "text", html: part.trim() });
  }
  return out;
}
function blockPieces(b) {
  switch (b.type) {
    case "text":
      return textPieces(b);
    case "image":
      return [{ k: "image", block: b }];
    case "title":
      return [{ k: "head", level: "h4", html: b.text }];
    case "columns":
      return b.columns.flat().flatMap(blockPieces);
    default:
      return [{ k: "other", block: b }];
  }
}
function readPieces(group) {
  const out = [];
  group.forEach((s, i) => {
    if (i > 0) out.push({ k: "head", level: s.titleLevel === "h4" ? "h4" : "h3", html: s.title, sid: s.id });
    s.blocks.forEach((b) => out.push(...blockPieces(b)));
  });
  return out;
}
function toUnits(pieces) {
  const intro = [], units = [];
  for (const p of pieces) {
    if (p.k === "head") units.push({ head: p, body: [] });
    else if (units.length) units[units.length - 1].body.push(p);
    else intro.push(p);
  }
  if (!units.length && intro.length > 1) {
    const first = intro.findIndex((p) => p.k === "text");
    const keep = first >= 0 ? intro.splice(first, 1) : [];
    units.push({ body: intro.splice(0) });
    intro.push(...keep);
  }
  return { intro, units };
}
function guessLayout(stepId, group) {
  const step = stepById(stepId);
  if (!step?.units) return void 0;
  const subs = group.slice(1);
  const has2 = (bs, t) => bs.some((b) => b.type === t);
  const v = step.variants.find((x) => x.id === group[0]?.variant);
  if (v?.layout) {
    const cols = group.some((s) => has2(s.blocks, "columns"));
    if (v.layout.startsWith("cols") && cols || !v.layout.startsWith("cols") && !cols) return v.layout;
  }
  if (subs.length && subs.some((s) => has2(s.blocks, "columns"))) return "cols-sub";
  if (has2(group[0].blocks, "columns")) return "cols-nosub";
  if (subs.length) return "full-sub";
  return stepId === "anatomy" ? "big" : "full-inline";
}
function builder() {
  const used = /* @__PURE__ */ new Set();
  const id = (want) => want && !used.has(want) ? (used.add(want), want) : (() => {
    const n = uid();
    used.add(n);
    return n;
  })();
  const text = (html, bid) => ({ id: id(bid), type: "text", html });
  const image = (b, cols) => {
    const x = { ...b, id: id(b.id), variant: "large" };
    if (x.placeholder) x.placeholder = cols ? "2-column" : "full-width";
    return x;
  };
  const body = (ps, cols) => {
    const texts = [], images = [], others = [];
    for (const p of ps) {
      if (p.k === "text") texts.push(text(p.html, p.bid));
      else if (p.k === "image") images.push(image(p.block, cols));
      else if (p.k === "head") texts.push(text(`<${p.level}>${p.html}</${p.level}>`));
      else others.push({ ...p.block, id: id(p.block.id) });
    }
    return { texts, images, others };
  };
  const columns = (left, right) => ({ id: id(), type: "columns", columnCount: 2, columns: [left.length ? left : [text("<p></p>")], right.length ? right : [text("<p></p>")]] });
  return { id, text, body, columns };
}
function relayout(group, layout, one = "part", units) {
  const head = group[0];
  const { intro, units: us } = units ?? toUnits(readPieces(group));
  const k = builder();
  k.id(head.id);
  const top = { ...clone({ ...head, blocks: [] }), blocks: [] };
  const subs = [];
  const introB = k.body(intro, false);
  for (const p of intro) {
    if (p.k === "text") top.blocks.push(introB.texts.shift());
    else if (p.k === "image") top.blocks.push(introB.images.shift());
    else if (p.k === "head") top.blocks.push(introB.texts.shift());
    else top.blocks.push(introB.others.shift());
  }
  const cap = one.charAt(0).toUpperCase() + one.slice(1);
  us.forEach((u, i) => {
    const title2 = u.head ? deco(u.head.html) || `${cap} ${i + 1}` : `${cap} ${i + 1}`;
    const cols = layout.startsWith("cols");
    const b = k.body(u.body, cols);
    if (layout === "full-inline" || layout === "big") {
      if (u.head) top.blocks.push(k.text(`<${u.head.level}>${u.head.html}</${u.head.level}>`));
      for (const p of u.body) top.blocks.push(p.k === "text" || p.k === "head" ? b.texts.shift() : p.k === "image" ? b.images.shift() : b.others.shift());
      return;
    }
    if (layout === "cols-nosub") {
      if (u.head) top.blocks.push(k.text(`<${u.head.level}>${u.head.html}</${u.head.level}>`));
      top.blocks.push(k.columns(b.texts, b.images), ...b.others);
      return;
    }
    const sub = { id: k.id(u.head?.sid), title: title2, titleLevel: u.head?.level === "h4" ? "h4" : "h3", blocks: [] };
    if (layout === "full-sub") for (const p of u.body) sub.blocks.push(p.k === "text" || p.k === "head" ? b.texts.shift() : p.k === "image" ? b.images.shift() : b.others.shift());
    else {
      sub.blocks.push(b.images.length ? k.columns(b.texts, b.images) : b.texts.length ? b.texts : [k.text("<p></p>")]);
      sub.blocks = sub.blocks.flat();
      sub.blocks.push(...b.others);
    }
    subs.push(sub);
  });
  if (!top.blocks.length) top.blocks.push(k.text("<p></p>"));
  return [top, ...subs];
}
function addUnit(group, layout, one = "part", kind, tplGroup) {
  if (tplGroup?.length && kind !== "table") {
    const cap2 = one.charAt(0).toUpperCase() + one.slice(1);
    const n2 = unitNames(group, one).length + 1;
    const out2 = clone(group);
    if (layout === "full-sub" || layout === "cols-sub") {
      const src = tplGroup[1];
      if (src) {
        const sub = clone(src);
        sub.id = uid();
        sub.blocks.forEach(reId);
        sub.title = `${cap2} ${n2}`;
        out2.push(sub);
        return out2;
      }
    } else {
      const blocks = tplGroup[0].blocks;
      const isHead = (b) => b.type === "text" && /^\s*<h[34]/i.test(b.html ?? "");
      const i = blocks.findIndex(isHead);
      if (i >= 0) {
        let j = blocks.findIndex((b, k) => k > i && isHead(b));
        if (j < 0) j = blocks.length;
        const unit = clone(blocks.slice(i, j));
        unit.forEach(reId);
        unit[0].html = String(unit[0].html).replace(/(<h[34][^>]*>)[\s\S]*?(<\/h[34]>)/i, `$1${cap2} ${n2}$2`);
        out2[0].blocks.push(...unit);
        return out2;
      }
    }
  }
  const out = clone(group);
  const cap = one.charAt(0).toUpperCase() + one.slice(1);
  const n = unitNames(group, one).length + 1;
  const subs = out.slice(1);
  const level2 = subs[subs.length - 1]?.titleLevel === "h4" ? "h4" : "h3";
  const cols = layout.startsWith("cols");
  const text = () => ({ id: uid(), type: "text", html: "<p></p>" });
  const image = () => ({ id: uid(), type: "image", ref: "", caption: "", alt: "", variant: "large", placeholder: cols ? "2-column" : "full-width" });
  const body = kind === "table" ? [{ id: uid(), type: "table", rows: [["<p>Key combination</p>", "<p>What it does</p>"], ["", ""]] }] : cols ? [{ id: uid(), type: "columns", columnCount: 2, columns: [[text()], [image()]] }] : [text(), image()];
  if (layout === "full-sub" || layout === "cols-sub") {
    const sub = { id: uid(), title: `${cap} ${n}`, titleLevel: level2, blocks: body };
    let at2 = out.length;
    if (kind === "table") {
      for (let i = out.length - 1; i > 0; i--) if (out[i].blocks.some((b) => b.type === "table")) {
        at2 = i + 1;
        break;
      }
    }
    out.splice(at2, 0, sub);
  } else {
    out[0].blocks.push({ id: uid(), type: "text", html: `<h3>${cap} ${n}</h3>` }, ...body);
  }
  return out;
}
function unitsFor(group, layout, firstHead, level2 = "h3") {
  const u = toUnits(readPieces(group));
  if (layout === "full-sub" || layout === "cols-sub") {
    const i = u.intro.findIndex((p, k) => k > 0 && p.k !== "text");
    const j = i >= 0 ? i : u.intro.findIndex((p) => p.k !== "text");
    if (j >= 0) u.units.unshift({ head: { k: "head", level: level2, html: firstHead }, body: u.intro.splice(j) });
  }
  return u;
}
function removeUnit(group, layout, index, one = "part") {
  const u = toUnits(readPieces(group));
  u.units.splice(index, 1);
  return relayout(group, layout, one, u);
}
function unitNames(group, one = "part") {
  const cap = one.charAt(0).toUpperCase() + one.slice(1);
  const tag = (t) => t.replace(/:badge,[^:]*?,\s*([^,:]+):/g, "($1)").trim();
  return toUnits(readPieces(group)).units.map((u, i) => (u.head ? tag(deco(u.head.html)) : "") || `${cap} ${i + 1}`);
}
function contentOf(group) {
  return readPieces(group).map((p) => p.k === "head" ? `H:${deco(p.html)}` : p.k === "text" ? `T:${strip(p.html)}` : p.k === "image" ? `I:${p.block.id}|${p.block.file ?? p.block.figmaName ?? ""}|${strip(p.block.caption)}` : `O:${p.block.type}:${JSON.stringify(p.block.rows ?? p.block.html ?? "")}`).filter((x) => x !== "T:");
}

// studio-v4/autosave.ts
var AUTOSAVE_MIN = 15;
function autoSaveDue(s) {
  if (!s.dirtySince || !s.hasToken || s.busy || !s.canSave) return false;
  return s.now - s.dirtySince >= s.minutes * 6e4;
}
function minutesLeft(dirtySince2, now2, minutes) {
  return Math.max(1, Math.ceil((dirtySince2 + minutes * 6e4 - now2) / 6e4));
}
function unsavedLine(o) {
  if (!o.hasToken) return "Changes are kept in this browser. Paste your GitHub token to save them to GitHub (also automatic).";
  const m = minutesLeft(o.dirtySince, o.now, o.minutes);
  return `Changes not on GitHub yet. Saved by itself in ${m} min, or click Save.`;
}

// studio-v4/idb.ts
var DB = "studio-v3-pending";
var STORE = "img";
function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore(STORE);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
var done = (tx) => new Promise((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
  tx.onabort = () => rej(tx.error);
});
var imgKey = (slug3, version2, path) => `${slug3}|${version2}|${path}`;
async function putImg(key, b64) {
  try {
    const db = await open();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(b64, key);
    await done(tx);
    db.close();
  } catch {
  }
}
async function allImgs(slug3, version2) {
  try {
    const db = await open();
    const prefix = `${slug3}|${version2}|`;
    const out = await new Promise((resolve, reject) => {
      const rows = [];
      const req = db.transaction(STORE).objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve(rows);
        if (String(c.key).startsWith(prefix)) rows.push({ path: String(c.key).slice(prefix.length), b64: String(c.value) });
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return out;
  } catch {
    return [];
  }
}
async function delImgs(slug3, version2) {
  try {
    const db = await open();
    const prefix = `${slug3}|${version2}|`;
    const tx = db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    const req = st.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      if (String(c.key).startsWith(prefix)) c.delete();
      c.continue();
    };
    await done(tx);
    db.close();
  } catch {
  }
}

// studio-v4/access.ts
var ROLES = ["designer", "writer", "editor"];
var RIGHTS = { edit: "Change text and layout", suggest: "Suggest new text", decide: "Accept or reject suggestions", assign: "Assign the task", approve: "Approve", send: "Send to AEM", delete: "Delete a version" };
var DEFAULT_RIGHTS = { designer: ["edit", "decide", "assign"], writer: ["suggest", "assign"], editor: ["edit", "decide", "assign", "approve", "send", "delete"] };
var has = (list, login) => !!login && (list ?? []).some((x) => x.toLowerCase() === login.toLowerCase());
var DEFAULT_LABELS = { designer: "Designer", writer: "UX writer", editor: "Editor" };
var labelOf = (team3, r) => team3.labels?.[r] || DEFAULT_LABELS[r];
function cleanName(team3, label, except) {
  const name = label.trim().replace(/\s+/g, " ");
  if (!/\p{L}/u.test(name)) throw new Error("Type a name for the role.");
  if (name.length > 30) throw new Error("Use a name of 30 letters or less.");
  const others = [...ROLES.filter((r) => r !== except).map((r) => labelOf(team3, r)), ...Object.entries(team3.personas ?? {}).filter(([k]) => k !== except).map(([, p]) => p.label), "Super admin"];
  if (others.some((o) => o.toLowerCase() === name.toLowerCase())) throw new Error(`A role "${name}" exists already.`);
  return name;
}
function saveRole(team3, r, label, rights) {
  const name = cleanName(team3, label, r), labels = { ...team3.labels ?? {} };
  if (name === DEFAULT_LABELS[r]) delete labels[r];
  else labels[r] = name;
  return { ...team3, labels, rights: { ...team3.rights ?? {}, [r]: rights } };
}
var likeFor = (rights) => rights.some((r) => r === "approve" || r === "send" || r === "delete") ? "editor" : rights.includes("edit") || rights.includes("decide") ? "designer" : "writer";
var rightsOf = (team3, r) => team3.rights?.[r] ?? DEFAULT_RIGHTS[r];
var grantsOf = (team3, login) => [
  ...ROLES.filter((r) => has(team3[r], login)).map((r) => ({ like: r, rights: rightsOf(team3, r) })),
  ...Object.values(team3.personas ?? {}).filter((p) => has(p.members, login)).map((p) => ({ like: p.like, rights: p.rights }))
];
var rolesOf = (team3, login, _owner) => ROLES.filter((r) => grantsOf(team3, login).some((g) => g.like === r));
var membersLike = (team3, like) => {
  const all = [...team3[like] ?? [], ...Object.values(team3.personas ?? {}).filter((p) => p.like === like).flatMap((p) => p.members ?? [])];
  return [...new Map(all.map((l) => [l.toLowerCase(), l])).values()];
};
var isAdmin = (team3, login, owner2) => team3.admin?.length ? has(team3.admin, login) : !!login && login.toLowerCase() === owner2.toLowerCase();
var stageRole = (stage) => stage === "writer" ? "writer" : stage === "editor" || stage === "approved" || stage === "uploaded" ? "editor" : "designer";
function can(action, w) {
  const locked2 = w.stage === "approved" || w.stage === "uploaded";
  if (w.viewAs) return false;
  if (action === "admin") return w.admin;
  if (locked2 && action !== "approve" && action !== "send" && action !== "delete") return false;
  if (w.admin) return true;
  const turn = stageRole(w.stage);
  return w.grants.some((g) => g.rights.includes(action) && (action === "edit" || action === "decide" ? g.like === "editor" || g.like === turn : action === "suggest" ? g.like === turn : true));
}
function people(team3) {
  const logins = /* @__PURE__ */ new Map();
  for (const l of [...team3.admin ?? [], ...ROLES.flatMap((r) => membersLike(team3, r))]) if (!logins.has(l.toLowerCase())) logins.set(l.toLowerCase(), l);
  return [...logins.values()].map((login) => ({
    login,
    name: team3.people?.[login.toLowerCase()] ?? "",
    roles: ROLES.filter((r) => has(team3[r], login)),
    admin: has(team3.admin, login),
    extra: Object.entries(team3.personas ?? {}).filter(([, p]) => has(p.members, login)).map(([k]) => k)
  }));
}
var without = (list, login) => (list ?? []).filter((x) => x.toLowerCase() !== login.toLowerCase());
function setRoles(team3, login, roles, name = "", admin, extra) {
  const out = { ...team3, people: { ...team3.people ?? {} } };
  for (const r of ROLES) out[r] = [...without(team3[r], login), ...roles.includes(r) ? [login] : []];
  if (admin !== void 0) out.admin = [...without(team3.admin, login), ...admin ? [login] : []];
  if (name) out.people[login.toLowerCase()] = name;
  if (extra && team3.personas) out.personas = Object.fromEntries(Object.entries(team3.personas).map(([k, p]) => [k, { ...p, members: [...without(p.members, login), ...extra.includes(k) ? [login] : []] }]));
  return out;
}
function removePerson(team3, login, owner2) {
  if (isAdmin(team3, login, owner2) && !without(team3.admin?.length ? team3.admin : [owner2], login).length) throw new Error("This is the last super admin. Add another super admin first.");
  const out = setRoles(team3, login, [], "", false, []);
  delete out.people[login.toLowerCase()];
  return out;
}
var keyOf = (label) => label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
function savePersona(team3, key, label, like, rights) {
  const name = cleanName(team3, label, key);
  let k = key || keyOf(name);
  if (!key) for (let i = 2; team3.personas?.[k] || ROLES.includes(k) || k === "admin"; i++) k = `${keyOf(name)}-${i}`;
  return { ...team3, personas: { ...team3.personas ?? {}, [k]: { label: name, like, rights, members: team3.personas?.[k]?.members ?? [] } } };
}
function removePersona(team3, key) {
  const personas = { ...team3.personas ?? {} };
  delete personas[key];
  return { ...team3, personas };
}

// studio-v4/admin.ts
var STATUS = { draft: "Draft", writer: "With UX writer", designer: "With designer", editor: "In editor review", approved: "Approved", uploaded: "In AEM" };
var h = (tag, cls = "", text = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
var btn = (text, fn, cls = "") => {
  const b = h("button", cls, text);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
};
var link = (text, href, out = true) => {
  const a = h("a", "", text);
  a.href = href;
  if (out) {
    a.target = "_blank";
    a.rel = "noopener";
  }
  return a;
};
var input = (label, placeholder = label) => {
  const i = h("input");
  i.type = "text";
  i.placeholder = placeholder;
  i.setAttribute("aria-label", label);
  return i;
};
var select = (label, opts) => {
  const s = h("select");
  s.setAttribute("aria-label", label);
  for (const [v, t] of opts) s.add(new Option(t, v));
  return s;
};
var field = (label, control) => {
  const l = h("label", "v4-field");
  l.append(h("span", "", label), control);
  return l;
};
var check = (text, on, value, off = false) => {
  const l = h("label", "v4-chk");
  const c = h("input");
  c.type = "checkbox";
  c.defaultChecked = c.checked = on;
  c.value = value;
  c.disabled = off;
  l.append(c, document.createTextNode(text));
  return { l, c };
};
var row = (...n) => {
  const d = h("div", "v4-row");
  d.append(...n);
  return d;
};
var table = (head) => {
  const t = h("table", "v4-table");
  const tr = h("tr");
  for (const x of head) tr.append(h("th", "", x));
  t.append(tr);
  return t;
};
var at = (t) => t ? new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
var verName = (bv) => bv.slice(1).replace("-", ".");
function section(page2, title2, note, fill, open2 = false) {
  const d = h("details", "v4-sec");
  const s = h("summary");
  const t = h("span", "v4-sum");
  t.append(h("strong", "", title2), h("span", "", note));
  s.append(t);
  const body = h("div", "v4-body");
  d.append(s, body);
  page2.append(d);
  let filled = false;
  const go = () => {
    if (d.open && !filled) {
      filled = true;
      fill(body);
    }
  };
  d.addEventListener("toggle", go);
  d.open = open2;
  go();
  return d;
}
async function renderAdmin(box, d) {
  const page2 = h("div", "v4-admin");
  box.append(page2);
  const fail = (e) => d.toast(`${e.message} If GitHub says "not accessible", use a classic token with the repo and workflow boxes.`, "err");
  page2.append(h("p", "v4-note", "There is no admin password. Your GitHub token is your sign-in, and only a super admin sees this page."));
  const save2 = async (change, message) => {
    const t = change(await readJson("content/team.json", MAIN, d.team()));
    forgetSaved(MAIN);
    await commitFiles(MAIN, [{ path: "content/team.json", content: JSON.stringify(t, null, 2) + "\n" }], message);
    d.setTeam(t);
    names();
  };
  const extras = () => Object.entries(d.team().personas ?? {});
  const NAMES = {};
  const names = () => {
    for (const r of ROLES) NAMES[r] = labelOf(d.team(), r);
  };
  names();
  const redraw = [];
  const refresh = () => Promise.all(redraw.map((f) => f()));
  const nameOf = (login) => d.team().people?.[login.toLowerCase()] || login;
  section(page2, "People", "Who is in the team, and their roles", (body) => {
    const host = h("div");
    body.append(host);
    const draw = async () => {
      let inv = [], col = [], known2 = true;
      try {
        [inv, col] = await Promise.all([invitations(), collaborators()]);
      } catch {
        known2 = false;
      }
      const rows = people(d.team());
      for (const l of [...col, ...inv.map((i) => i.login)]) if (l && !rows.some((p) => p.login.toLowerCase() === l.toLowerCase())) rows.push({ login: l, name: "", roles: [], admin: false, extra: [] });
      const t = table(["Person", "Name in Studio", "Roles", "State", ""]);
      for (const p of rows) {
        const tr = h("tr");
        const who2 = h("td");
        who2.append(h("strong", "", `@${p.login}`));
        const name = input(`Name of ${p.login}`, "Name");
        name.value = p.name;
        const roles = h("td");
        const boxes = [...ROLES.map((r) => check(NAMES[r], p.roles.includes(r), r)), ...extras().map(([k, x]) => check(x.label, p.extra.includes(k), `+${k}`)), check("Super admin", p.admin, "admin")];
        roles.append(...boxes.map((b) => b.l));
        const invited = inv.find((i) => i.login.toLowerCase() === p.login.toLowerCase());
        const has2 = col.some((x) => x.toLowerCase() === p.login.toLowerCase());
        const state = h("td");
        state.append(h("span", `v4-state ${invited ? "wait" : has2 ? "ok" : "no"}`, invited ? "Invited" : has2 ? "Active" : known2 ? "No access" : "Unknown"));
        const act = h("td", "v4-act");
        act.append(btn("Save", () => {
          const on = boxes.filter((b) => b.c.checked).map((b) => b.c.value);
          void (async () => {
            const text = (b) => b.l.textContent ?? "";
            const added = boxes.filter((b) => b.c.checked && !b.c.defaultChecked).map(text), removed = boxes.filter((b) => !b.c.checked && b.c.defaultChecked).map(text);
            const renamed = name.value.trim() !== p.name && !!name.value.trim();
            if (!added.length && !removed.length && !renamed) {
              d.toast("Nothing changed.", "ok");
              return;
            }
            const what2 = [added.length ? `Gets: ${added.join(", ")}.` : "", removed.length ? `Loses: ${removed.join(", ")}.` : "", renamed ? `New name: ${name.value.trim()}.` : "", added.includes("Super admin") ? "A super admin can change everything, also your own rights." : ""].filter(Boolean).join(" ");
            if (!await d.confirm(`Change the rights of @${p.login}?`, what2, "Yes, change", added.includes("Super admin") || removed.length ? "dangerfill" : "primary")) return;
            await save2((team3) => {
              const next = setRoles(team3, p.login, on.filter((x) => ROLES.includes(x)), name.value.trim(), on.includes("admin"), on.filter((x) => x.startsWith("+")).map((x) => x.slice(1)));
              if (!next.admin?.length) throw new Error("There must be one super admin.");
              return next;
            }, `Roles of ${p.login}`);
            d.toast("Saved.", "ok");
            await refresh();
          })().catch(fail);
        }, "primary"));
        if (invited) act.append(btn("Cancel invitation", () => {
          void (async () => {
            if (!await d.confirm(`Cancel the invitation of @${p.login}?`, "They cannot join with it any more.", "Cancel invitation")) return;
            try {
              await cancelInvitation(invited.id);
              await save2((team3) => removePerson(team3, p.login, d.owner), `Invitation of ${p.login} cancelled`);
              await refresh();
            } catch (e) {
              fail(e);
            }
          })();
        }));
        else if (p.login.toLowerCase() !== d.owner.toLowerCase()) act.append(btn("Remove", () => {
          void (async () => {
            if (!await d.confirm(`Remove ${p.name || p.login}?`, "The roles and the GitHub access are removed. Give their open tasks to someone else first.", "Remove")) return;
            try {
              await save2((team3) => removePerson(team3, p.login, d.owner), `Remove ${p.login}`);
              if (has2) await removeAccess(p.login);
              d.toast("Removed.", "ok");
              await refresh();
            } catch (e) {
              fail(e);
            }
          })();
        }, "danger"));
        const nameCell = h("td");
        nameCell.append(name);
        tr.append(who2, nameCell, roles, state, act);
        t.append(tr);
      }
      host.replaceChildren(t);
    };
    redraw.push(draw);
    void draw().catch(fail);
  }, true);
  section(page2, "Roles and rights", "What each role may do. Add a new role here", (body) => {
    const host = h("div", "v4-cards");
    body.append(host);
    const draw = () => {
      host.replaceChildren();
      const team3 = d.team();
      const count = (n) => n === 1 ? "1 person" : `${n} people`;
      const card2 = (key, label, like, rights, kind, members) => {
        const c = h("div", "v4-card");
        const name = input("Role name", kind === "new" ? "Type any new name" : "Role name");
        name.value = label;
        const boxes = Object.keys(RIGHTS).map((r) => check(RIGHTS[r], rights.includes(r), r));
        const list = h("div", "v4-rights");
        list.append(...boxes.map((b) => b.l));
        const act = row(btn(kind === "new" ? "Create role" : "Save", () => {
          void (async () => {
            const on = boxes.filter((b) => b.c.checked).map((b) => b.c.value);
            const newName = name.value.trim(), who2 = count(members);
            const change = (x) => kind === "base" ? saveRole(x, key, newName, on) : savePersona(x, key, newName, likeFor(on), on);
            change(d.team());
            const added = on.filter((r) => !rights.includes(r)).map((r) => RIGHTS[r]), removed = rights.filter((r) => !on.includes(r)).map((r) => RIGHTS[r]);
            const renamed = kind !== "new" && newName !== label, moved = kind === "extra" && likeFor(on) !== like;
            if (kind !== "new" && !added.length && !removed.length && !renamed && !moved) {
              d.toast("Nothing changed.", "ok");
              draw();
              return;
            }
            const what2 = kind === "new" ? `Rights: ${on.map((r) => RIGHTS[r]).join(", ") || "none, look only"}. It works at the ${NAMES[likeFor(on)]} step.` : [renamed ? `New name: ${newName}.` : "", added.length ? `Adds: ${added.join(", ")}.` : "", removed.length ? `Removes: ${removed.join(", ")}.` : "", moved ? `It now works at the ${NAMES[likeFor(on)]} step.` : "", `This changes ${who2}.`].filter(Boolean).join(" ");
            if (!await d.confirm(kind === "new" ? `Create the role "${newName}"?` : `Change the role "${label}"?`, what2, kind === "new" ? "Create role" : "Yes, change", removed.length ? "dangerfill" : "primary")) return;
            await save2(change, `Role ${newName}`);
            d.toast("Role saved.", "ok");
            draw();
            await refresh();
          })().catch(fail);
        }, "primary"));
        if (kind === "extra") act.append(btn("Delete role", () => {
          void (async () => {
            if (!await d.confirm(`Delete the role ${label}?`, `Lost by ${count(members)}. Their other roles stay.`, "Delete role")) return;
            try {
              await save2((x) => removePersona(x, key), `Delete role ${label}`);
              draw();
              await refresh();
            } catch (e) {
              fail(e);
            }
          })();
        }, "danger"));
        if (kind === "new") act.append(btn("Cancel", () => c.remove()));
        c.append(field("Name", name), list, act);
        if (kind !== "new") {
          act.append(btn("Cancel", () => draw()));
          const view = row(btn("Edit", () => {
            void d.confirm(`Edit the role "${label}"?`, `You can then change its name and rights. ${count(members)} will be affected. Nothing is saved until you click Save.`, "Edit", "primary").then((ok) => {
              if (ok) {
                lock(false);
                name.focus();
              }
            });
          }));
          const lock = (on) => {
            name.disabled = on;
            for (const b of boxes) b.c.disabled = on;
            c.classList.toggle("locked", on);
            act.hidden = on;
            view.hidden = !on;
          };
          act.after(view);
          c.append(h("p", "v4-note", count(members)));
          lock(true);
        }
        return c;
      };
      for (const r of ROLES) host.append(card2(r, NAMES[r], r, rightsOf(team3, r), "base", (team3[r] ?? []).length));
      for (const [k, p] of extras()) host.append(card2(k, p.label, p.like, p.rights, "extra", (p.members ?? []).length));
      const admin = h("div", "v4-card");
      admin.append(h("strong", "", "Super admin"), h("p", "v4-note", "Every right, plus this page. It cannot be changed, so you cannot lock yourself out."));
      host.append(admin);
      const add = btn("+ New role", () => {
        const c = card2("", "", "writer", [], "new", 0);
        host.insertBefore(c, add);
        c.querySelector("input")?.focus();
      }, "v4-add");
      host.append(add);
    };
    redraw.push(draw);
    draw();
  });
  section(page2, "Invite a person", "They get an email from GitHub", (body) => {
    const steps = h("ol", "v4-steps");
    for (const x of ["Type their GitHub username (not their email). Check that the picture is them.", "Pick the role and click Send invitation. GitHub sends them an email.", "They click Accept, open Studio and paste their own token in Profile. Their role is there."]) steps.append(h("li", "", x));
    const user = input("GitHub username"), name = input("Name shown in Studio");
    const roleOpts = () => [...ROLES.map((r) => [r, NAMES[r]]), ...extras().map(([k, x]) => [`+${k}`, x.label])];
    const role = select("Role", roleOpts());
    redraw.push(() => {
      const v = role.value;
      role.replaceChildren(...roleOpts().map(([val, t]) => new Option(t, val)));
      if (v) role.value = v;
    });
    const found = h("div", "v4-found"), message = h("div");
    let checked = "", timer = 0;
    const send = btn("Send invitation", () => {
      void (async () => {
        try {
          const u = await findUser(checked);
          if (!u) return;
          const already = (await collaborators()).some((x) => x.toLowerCase() === u.login.toLowerCase());
          if (!await d.confirm(`Invite ${u.name || u.login} (@${u.login})?`, already ? "They already have access. Only the role is saved." : `GitHub sends them an email. Role: ${role.selectedOptions[0].textContent}.`, already ? "Save role" : "Send invitation", "primary")) return;
          if (!already) await invite(u.login);
          await save2((t) => {
            const p = people(t).find((x) => x.login.toLowerCase() === u.login.toLowerCase());
            const v = role.value, roles = [.../* @__PURE__ */ new Set([...p?.roles ?? [], ...v.startsWith("+") ? [] : [v]])];
            return setRoles(t, u.login, roles, name.value.trim(), void 0, [.../* @__PURE__ */ new Set([...p?.extra ?? [], ...v.startsWith("+") ? [v.slice(1)] : []])]);
          }, `Invite ${u.login}`);
          d.toast(already ? "The role is saved." : "Invitation sent.", "ok");
          const text = `Hi ${name.value.trim() || u.login}, you are invited to Guideline Studio.
1. Accept: https://github.com/${REPO}/invitations
2. Open: ${location.origin}${location.pathname}
3. Click Profile and paste your GitHub token (classic, boxes repo and workflow).`;
          const ta = h("textarea");
          ta.readOnly = true;
          ta.rows = 4;
          ta.value = text;
          ta.setAttribute("aria-label", "Message for the new person");
          message.replaceChildren(h("p", "v4-note", "You can also send them this message:"), ta, btn("Copy message", () => {
            void navigator.clipboard.writeText(text).then(() => d.toast("Copied.", "ok"));
          }));
          user.value = name.value = checked = "";
          found.replaceChildren();
          send.disabled = true;
          await refresh();
        } catch (e) {
          fail(e);
        }
      })();
    }, "primary");
    send.disabled = true;
    user.addEventListener("input", () => {
      send.disabled = true;
      checked = "";
      found.replaceChildren();
      clearTimeout(timer);
      const login = user.value.trim().replace(/^@/, "");
      if (!login) return;
      if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) {
        found.textContent = "That is not a GitHub username. Studio cannot invite by email.";
        return;
      }
      timer = window.setTimeout(() => {
        void findUser(login).then((u) => {
          if (user.value.trim().replace(/^@/, "") !== login) return;
          if (!u) {
            found.textContent = `No GitHub user "${login}". New to GitHub: they sign up at github.com/signup and send you the username.`;
            return;
          }
          const img = h("img");
          img.src = u.avatar;
          img.alt = "";
          img.width = img.height = 40;
          found.replaceChildren(img, h("span", "", `${u.name || u.login} (@${u.login}). Is this the person?`));
          checked = u.login;
          name.value ||= u.name;
          send.disabled = false;
        }).catch(fail);
      }, 500);
    });
    body.append(steps, row(field("GitHub username", user), field("Name", name), field("Role", role), send), found, message);
  });
  let tasksP = null;
  const loadTasks = () => tasksP ??= (async () => {
    const names2 = (await listBranches(true)).filter((n) => /^v\d+-\d+\/[a-z0-9-]+$/.test(n));
    const issues = await allIssues().catch(() => []);
    return Promise.all(names2.map(async (n) => {
      const [bv, slug3] = n.split("/");
      const [state, history2, doc] = await Promise.all([
        readJson(`content/${slug3}/review/state.json`, n, {}),
        readJson(`content/${slug3}/review/history.json`, n, []),
        readJson(`content/${slug3}/guideline.json`, n, null)
      ]);
      const title2 = doc?.model?.pageTitle || d.guidelines().find((g) => g.slug === slug3)?.title || slug3;
      return { slug: slug3, bv, title: title2, status: state.status ?? "draft", assignee: state.assignee ?? "", signoffs: state.signoffs ?? [], history: history2, issue: issues.find((i) => i.title === `${title2} ${verName(bv)} \xB7 tasks`)?.url };
    }));
  })().catch((e) => {
    tasksP = null;
    throw e;
  });
  const holder = (t) => {
    if (t.status === "approved" || t.status === "uploaded") return "\u2014";
    const r = stageRole(t.status), who2 = t.assignee || membersLike(d.team(), r)[0];
    return `${NAMES[r]}${who2 ? `: ${nameOf(who2)}` : ": nobody"}`;
  };
  const events = (t) => [
    ...t.signoffs.map((s) => ({ time: s.time, who: s.name, what: String(s.action).replace("assign-", "assigned to ").replace("writer", "UX writer") })),
    ...t.history.filter((x) => x.kind !== "assign" || x.label !== "Assigned").map((x) => ({ time: x.time, who: x.author, what: x.kind === "structure" ? String(x.new) : x.kind === "assign" ? String(x.label) : `${x.kind}: ${x.label}${x.section ? ` (${x.section})` : ""}` }))
  ].sort((a, b) => b.time.localeCompare(a.time));
  section(page2, "All tasks", "Every version: status, who has it, last change", (body) => {
    const filter = select("Status", [["", "All statuses"], ...Object.entries(STATUS)]), find = input("Search", "Search by name");
    const host = h("div", "", "Reading all versions\u2026");
    const draw = async () => {
      const tasks = (await loadTasks()).filter((t2) => (!filter.value || t2.status === filter.value) && t2.title.toLowerCase().includes(find.value.toLowerCase()));
      const t = table(["Guideline", "Version", "Status", "With", "Last change", ""]);
      for (const x of tasks) {
        const last = events(x)[0], tr = h("tr");
        const st = h("td");
        st.append(h("span", `v4-state ${x.status === "approved" || x.status === "uploaded" ? "ok" : "wait"}`, STATUS[x.status] ?? x.status));
        const act = h("td", "v4-act");
        act.append(link("Open", `#/${x.bv}/${x.slug}`, false));
        if (x.issue) act.append(link("Task", x.issue));
        const logRow = h("tr");
        logRow.hidden = true;
        const cell2 = h("td");
        cell2.colSpan = 6;
        logRow.append(cell2);
        act.append(btn("Log", () => {
          logRow.hidden = !logRow.hidden;
          if (!logRow.hidden) {
            const ul = h("ul", "v4-log");
            for (const e of events(x)) ul.append(h("li", "", `${at(e.time)} \xB7 ${e.who} \xB7 ${e.what}`));
            cell2.replaceChildren(events(x).length ? ul : h("p", "v4-note", "No activity yet."));
          }
        }, "quiet"));
        tr.append(h("td", "", x.title), h("td", "", verName(x.bv)), st, h("td", "", holder(x)), h("td", "", last ? `${at(last.time)} \xB7 ${last.who}` : "\u2014"), act);
        t.append(tr, logRow);
      }
      host.replaceChildren(tasks.length ? t : h("p", "v4-note", "No task for this filter."));
    };
    filter.addEventListener("change", () => void draw().catch(fail));
    find.addEventListener("input", () => void draw().catch(fail));
    body.append(row(filter, find, btn("Reload", () => {
      tasksP = null;
      host.textContent = "Reading\u2026";
      void draw().catch(fail);
    })), host);
    void draw().catch(fail);
  });
  section(page2, "Activity log", "Who did what, newest first", (body) => {
    const PER_PAGE = 30;
    const host = h("div", "", "Reading\u2026"), pages = h("nav", "v4-pages");
    pages.setAttribute("aria-label", "Pages of the activity log");
    body.append(host, pages);
    void loadTasks().then((tasks) => {
      const all = tasks.flatMap((t) => events(t).map((e) => ({ ...e, task: `${t.title} ${verName(t.bv)}` }))).sort((a, b) => b.time.localeCompare(a.time));
      if (!all.length) {
        host.replaceChildren(h("p", "v4-note", "No activity yet."));
        return;
      }
      const count = Math.ceil(all.length / PER_PAGE);
      const show = (n) => {
        const from = (n - 1) * PER_PAGE, rows = all.slice(from, from + PER_PAGE);
        const t = table(["When", "Who", "Task", "What"]);
        for (const e of rows) {
          const tr = h("tr");
          tr.append(h("td", "", at(e.time)), h("td", "", e.who), h("td", "", e.task), h("td", "", e.what));
          t.append(tr);
        }
        host.replaceChildren(h("p", "v4-note", `${from + 1}-${from + rows.length} of ${all.length}`), t);
        pages.replaceChildren(...count < 2 ? [] : Array.from({ length: count }, (_, i) => {
          const b = btn(String(i + 1), () => {
            show(i + 1);
            pages.scrollIntoView({ block: "nearest" });
          }, i + 1 === n ? "primary" : "");
          if (i + 1 === n) b.setAttribute("aria-current", "page");
          return b;
        }));
      };
      show(1);
    }).catch(fail);
  });
  function progressBar() {
    const wrap = h("div", "v4-progress");
    wrap.hidden = true;
    const bar2 = h("progress");
    bar2.max = 100;
    const text = h("span");
    wrap.append(bar2, text);
    const set = (n, label) => {
      wrap.hidden = false;
      bar2.value = n;
      text.textContent = `${n}% \xB7 ${label}`;
    };
    return { wrap, set };
  }
  async function runJob(workflow, inputs, p, word) {
    const since = Date.now() - 6e4;
    const before2 = new Set((await runsOf(workflow, 5)).map((r) => r.id));
    p.set(0, "Starting");
    if (!await dispatch(workflow, inputs)) {
      p.wrap.hidden = true;
      d.toast("This job is not on main yet. It works after the pull request is merged.", "err");
      return false;
    }
    let run, shown = 5;
    for (let i = 0; i < 100; i++) {
      await new Promise((ok) => setTimeout(ok, 3e3));
      if (!run) {
        run = (await runsOf(workflow, 5)).find((r) => !before2.has(r.id) && Date.parse(r.created) >= since);
        p.set(shown, "Waiting for GitHub");
        continue;
      }
      const s = await runSteps(run.id);
      shown = Math.max(shown, s.percent);
      p.set(shown, s.done ? s.ok ? `${word} finished` : `${word} failed` : s.step || "Working");
      if (s.done) {
        if (!s.ok) {
          p.wrap.append(link("See why", run.url));
        }
        return s.ok;
      }
    }
    p.set(shown, "Still running. Look again later.");
    return false;
  }
  const backups = async () => (await runsOf("backup.yml", 15)).filter((r) => r.conclusion === "success");
  const what = (title2) => title2.replace(/^Backup:?\s*/, "").trim() || "full";
  const tasksOrNone = () => loadTasks().catch(() => []);
  async function choices() {
    const tasks = await tasksOrNone();
    const slugs = new Map([...d.guidelines().map((g) => [g.slug, g.title]), ...tasks.map((t) => [t.slug, t.title])]);
    const releases = [...new Set(tasks.map((t) => t.bv))].sort().reverse();
    return { tasks, slugs: [...slugs], releases };
  }
  const restoreRedraw = [];
  section(page2, "Back up", "Save a copy of everything or a part", (body) => {
    const scope = select("What to back up", [["full", "Everything (full backup)"], ["published", "Published articles only"], ["component", "All versions of one component"], ["release", "One version number, all components"], ["version", "One version of one component"]]);
    const comp = select("Component", []), rel = select("Version number", []), one = select("Component version", []);
    const fields = { component: field("Component", comp), release: field("Version number", rel), version: field("Component version", one) };
    const show = () => {
      for (const [k, f] of Object.entries(fields)) f.hidden = scope.value !== k;
    };
    scope.addEventListener("change", show);
    show();
    void choices().then((c) => {
      comp.replaceChildren(...c.slugs.map(([s, t]) => new Option(t, s)));
      rel.replaceChildren(...c.releases.map((v) => new Option(verName(v), v)));
      one.replaceChildren(...c.tasks.map((t) => new Option(`${t.title} ${verName(t.bv)}`, `${t.bv}/${t.slug}`)));
    }).catch(fail);
    const status = h("div"), bar2 = progressBar();
    const showList = async () => {
      const list = await backups();
      if (!list.length) {
        status.replaceChildren(h("p", "v4-note", "No backup yet."));
        return;
      }
      const t = table(["When", "What is in it", ""]);
      for (const r of list) {
        const tr = h("tr"), act = h("td");
        act.append(link("Download", r.url));
        tr.append(h("td", "", at(r.created)), h("td", "", what(r.title)), act);
        t.append(tr);
      }
      status.replaceChildren(h("p", "v4-note", "Download: open the run, then click studio-backup at the bottom. GitHub keeps it for 90 days."), t);
    };
    const go = btn("Start backup", () => {
      void (async () => {
        const s = scope.value, inputs = { scope: s };
        if (s === "component") inputs.slug = comp.value;
        if (s === "release") inputs.version = rel.value;
        if (s === "version") [inputs.version, inputs.slug] = one.value.split("/");
        if (s === "component" && !inputs.slug || (s === "release" || s === "version") && !inputs.version) {
          d.toast("Pick what to back up.", "err");
          return;
        }
        const label = [scope.selectedOptions[0].textContent, s === "component" ? comp.selectedOptions[0]?.textContent : s === "release" ? rel.selectedOptions[0]?.textContent : s === "version" ? one.selectedOptions[0]?.textContent : ""].filter(Boolean).join(": ");
        if (!await d.confirm("Start this backup?", `${label}. It takes about a minute. Nothing changes.`, "Start backup", "primary")) return;
        go.disabled = true;
        try {
          if (await runJob("backup.yml", inputs, bar2, "Backup")) {
            d.toast("The backup is ready.", "ok");
            await showList();
            await Promise.all(restoreRedraw.map((f) => f()));
          }
        } catch (e) {
          fail(e);
        } finally {
          go.disabled = false;
        }
      })();
    }, "primary");
    body.append(
      row(field("What", scope), fields.component, fields.release, fields.version, go),
      bar2.wrap,
      h("p", "v4-note", "Never in a backup: tokens, keys, unsaved text, live AEM pages. Only the full backup has the tasks."),
      status
    );
    void showList().catch(fail);
  });
  section(page2, "Restore", "Bring work back from a backup. Nothing is written over", (body) => {
    const from = select("Backup", []);
    const mode = select("What to restore", [["new", "One article, as a new version"], ["version", "One deleted version"], ["component", "All deleted versions of one component"], ["release", "All deleted versions of one version number"], ["full", "Everything that is deleted"]]);
    const art = select("Article", []), ver = input("New version number", "for example 1.170");
    const comp = select("Component", []), rel = input("Version number", "for example 1.161");
    const f = { art: field("Article", art), ver: field("New version number", ver), comp: field("Component", comp), rel: field("Version number", rel) };
    const show = () => {
      const m = mode.value;
      f.art.hidden = m !== "new";
      f.ver.hidden = m !== "new";
      f.comp.hidden = m !== "component" && m !== "version";
      f.rel.hidden = m !== "release" && m !== "version";
    };
    mode.addEventListener("change", show);
    show();
    const fill = async () => {
      const list = await backups();
      from.replaceChildren(...list.length ? list.map((r) => new Option(`${at(r.created)} \xB7 ${what(r.title)}`, String(r.id))) : [new Option("No backup yet. Make one first.", "")]);
    };
    restoreRedraw.push(fill);
    void fill().catch(fail);
    void choices().then((c) => {
      art.replaceChildren(...c.slugs.map(([s, t]) => new Option(`${t} (published)`, `main:${s}`)), ...c.tasks.map((t) => new Option(`${t.title} ${verName(t.bv)}`, `${t.bv}/${t.slug}:${t.slug}`)));
      comp.replaceChildren(...c.slugs.map(([s, t]) => new Option(t, s)));
    }).catch(fail);
    const bar2 = progressBar();
    const go = btn("Restore", () => {
      void (async () => {
        const m = mode.value;
        if (!from.value) {
          d.toast("Make a backup first.", "err");
          return;
        }
        const inputs = { run_id: from.value, mode: m === "new" ? "new" : "missing" };
        const num = (x) => x.trim().replace(/^v/i, "");
        const bad = () => d.toast("Type the version as numbers with a dot, for example 1.170.", "err");
        let label = "";
        if (m === "new") {
          const [src, slug3] = art.value.split(":"), v = num(ver.value);
          if (!/^\d+\.\d+$/.test(v)) return bad();
          Object.assign(inputs, { from: src, slug: slug3, to: `v${v.replace(".", "-")}/${slug3}` });
          label = `${art.selectedOptions[0]?.textContent} comes back as version ${v}.`;
        } else {
          inputs.scope = m;
          if (m === "component" || m === "version") inputs.slug = comp.value;
          if (m === "release" || m === "version") {
            const v = num(rel.value);
            if (!/^\d+\.\d+$/.test(v)) return bad();
            inputs.version = `v${v.replace(".", "-")}`;
          }
          label = `${mode.selectedOptions[0].textContent}${inputs.slug ? `: ${comp.selectedOptions[0]?.textContent}` : ""}${inputs.version ? ` ${verName(inputs.version)}` : ""}. Versions that still exist are not touched.`;
        }
        if (!await d.confirm("Restore?", label, "Restore", "primary")) return;
        go.disabled = true;
        try {
          if (await runJob("restore.yml", inputs, bar2, "Restore")) {
            d.toast("Restored.", "ok");
            tasksP = null;
          }
        } catch (e) {
          fail(e);
        } finally {
          go.disabled = false;
        }
      })();
    }, "primary");
    body.append(
      row(field("Backup", from), field("What", mode), f.art, f.ver, f.comp, f.rel, go),
      bar2.wrap,
      h("p", "v4-note", 'A version that is in the published text stays as it is. To get an old published text back, use "One article, as a new version".')
    );
  });
  section(page2, "View as", "See Studio as another role. Look only", (body) => {
    body.append(row(...ROLES.map((r) => btn(`View as ${NAMES[r]}`, () => d.viewAs(r)))));
  });
}

// studio-v4/main.ts
var $ = (s) => document.querySelector(s);
var h2 = (tag, cls = "", text = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
var store = { get: (k) => {
  try {
    return localStorage.getItem(k) ?? "";
  } catch {
    return "";
  }
}, set: (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch {
  }
} };
var now = () => (/* @__PURE__ */ new Date()).toISOString();
var when = (t) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
var uid2 = () => Math.random().toString(36).slice(2, 10);
var branch = MAIN;
var version = "";
var docRef = {};
var dirty = false;
var dirtySince = 0;
var saving = false;
var lastCommitUrl = "";
var finalCheck2 = null;
var finalTimer = 0;
var aiReport = null;
var aiTimer = 0;
var aiState = { phase: "none" };
var lcErr = (lc) => lc.errors + (lc.ai?.errors ?? 0);
var aiKey = (f) => `${f.original}\u2192${f.fix}`;
async function refreshFinalCheck() {
  try {
    finalCheck2 = await finalCheckOf(slug2);
  } catch (e) {
    finalCheck2 = { state: "error", description: e.message };
  }
  renderBar();
  if (tab === "aem") renderSide();
}
function pollFinalCheck(round = 0) {
  clearTimeout(finalTimer);
  finalTimer = window.setTimeout(async () => {
    await refreshFinalCheck();
    if ((!finalCheck2 || finalCheck2.state === "none" || finalCheck2.state === "pending") && round < 30) pollFinalCheck(round + 1);
  }, 8e3);
}
function targetBranch() {
  if (!version) throw new Error("Create a version first: open the version chip and choose New version.");
  return branchName(version, slug2);
}
var toBranchVersion = (d) => "v" + d.trim().replace(/^v/i, "").replace(/\./g, "-");
var toDisplayVersion = (v) => v.replace(/^v/i, "").replace(/-/g, ".");
var isVersion = (d) => /^\d+\.\d+$/.test(d.trim().replace(/^v/i, ""));
var vParts = (v) => toDisplayVersion(v).split(".").map(Number);
var newestFirst = (a, b) => {
  const [a1, a2] = vParts(a), [b1, b2] = vParts(b);
  return b1 - a1 || b2 - a2;
};
var baseRef = MAIN;
var onLanding = false;
var mainIndex = [];
var newDraft = null;
async function versionsOf(s) {
  const names = await listBranches().catch(() => []);
  return names.map((n) => n.match(new RegExp(`^(v\\d[\\w.-]*)/${s}$`))?.[1]).filter((x) => !!x).sort(newestFirst);
}
async function allVersions() {
  const names = await listBranches().catch(() => []);
  return [...new Set(names.map((n) => n.match(/^(v\d[\w.-]*)\/[a-z0-9-]+$/)?.[1]).filter((x) => !!x))].sort(newestFirst);
}
var pubCache = /* @__PURE__ */ new Map();
async function publishedOf(s) {
  if (pubCache.has(s)) return pubCache.get(s);
  const doc = await fetch(`${rawBase(MAIN)}/content/${s}/guideline.json`).then((r) => r.ok ? r.json() : void 0).catch(() => void 0);
  const v = doc ? publishedVersion(doc) : "";
  if (doc) pubCache.set(s, v);
  return v;
}
var pending = /* @__PURE__ */ new Map();
var JIRA_BASE = "https://jira.tools.sap/browse";
var JIRA_KEY = /[A-Za-z][A-Za-z0-9]+-\d+/;
var slug2 = "";
var model;
var baseline = null;
var rules2;
var review = { suggestions: [], history: [], state: {} };
var checkFilter = "";
var F = /* @__PURE__ */ new Map();
var findings = [];
var tab = (store.get("tab") === "jira" ? "" : store.get("tab")) || "checks";
var selKey = "";
var before = "";
var imgBust = Date.now();
function allFindings() {
  const all = [...auditModel(model, rules2), ...patternFindings(model)];
  const building = !!nextStep(model, review.state.skipped ?? []);
  const WIP = /* @__PURE__ */ new Set(["placeholder", "required-section", "empty-section", "image-alt"]);
  const rest = all.filter((f) => f.rule !== "placeholder").map((f) => building && WIP.has(f.rule) && f.severity === "error" ? { ...f, severity: "info" } : f);
  const sample = [...F.values()].filter((x) => isPlaceholderText(x.get())).map((x) => ({ severity: building ? "warning" : "error", agent: "structure", rule: "sample-text", message: "Sample text is still here. Write your own text.", where: x.where }));
  return [...rest, ...sample];
}
function notFinished() {
  const out = [];
  const left = placeholderCount(model.sections);
  if (left) out.push(`${left} sample text${left === 1 ? "" : "s"} or picture${left === 1 ? "" : "s"}`);
  const have = new Set(prog().filter((p) => p.state === "done").map((p) => p.step.title.toLowerCase()));
  const missing = (rules2.requiredSections ?? []).filter((t) => !have.has(t.toLowerCase()) && !model.sections.some((x) => String(x.title).toLowerCase() === t.toLowerCase()));
  if (missing.length) out.push(`missing: ${missing.join(", ")}`);
  return out;
}
function assignIds(m) {
  const walk = (bs, p) => bs.forEach((b, i) => {
    b.id ??= `${p}b${i}`;
    if (b.type === "columns") b.columns.forEach((c, ci) => walk(c, `${b.id}c${ci}`));
  });
  m.sections.forEach((s, i) => {
    s.id ??= `s${i}`;
    walk(s.blocks, s.id);
  });
}
var LABEL = { text: "Text", title: "Column heading", info: "Info box", "message-strip": "Message strip", table: "Table", "when-to-use": "Do / Don't", image: "Image" };
function collect(m) {
  const out = /* @__PURE__ */ new Map();
  let parent = "";
  const add = (key, kind, label, section2, where, get, set) => out.set(key, { key, kind, label, section: section2, where, get, set });
  add("page:title", "plain", "Page title", "Page", "page title", () => m.pageTitle ?? m.component, (v) => {
    m.pageTitle = v;
  });
  for (const s of m.sections) {
    if (!s.noTitle && s.titleLevel !== "h3" && s.titleLevel !== "h4") parent = s.title;
    const path = s.noTitle || parent === s.title ? s.title : `${parent} > ${s.title}`;
    if (!s.noTitle) add(`${s.id}:title`, "plain", "Heading", path, `${path} > heading`, () => s.title, (v) => {
      s.title = v;
    });
    let n = 0;
    const visit = (b, prefix) => {
      const where = `${path} > ${prefix}block ${++n} (${b.type})`;
      const L = LABEL[b.type] ?? b.type;
      switch (b.type) {
        case "text":
        case "info":
        case "message-strip":
          add(`${b.id}:html`, "html", L, path, where, () => b.html, (v) => {
            b.html = v;
          });
          break;
        case "title":
          add(`${b.id}:text`, "plain", "Heading", path, where, () => b.text, (v) => {
            b.text = v;
          });
          break;
        case "image":
          add(`${b.id}:caption`, "plain", "Image caption", path, where, () => b.caption ?? "", (v) => {
            b.caption = v;
          });
          add(`${b.id}:alt`, "plain", "Image alt text", path, where, () => b.alt ?? "", (v) => {
            b.alt = v;
          });
          break;
        case "table":
          b.rows.forEach((r, ri) => r.forEach((_c, ci) => add(`${b.id}:rows.${ri}.${ci}`, "inline", `Table row ${ri + 1}, column ${ci + 1}`, path, where, () => b.rows[ri][ci], (v) => {
            b.rows[ri][ci] = v;
          })));
          break;
        case "when-to-use":
          b.items.forEach((it, i) => add(`${b.id}:items.${i}`, "html", it.doOrDont === "do" ? "Do" : "Don't", path, where, () => it.html, (v) => {
            it.html = v;
          }));
          break;
        case "columns":
          b.columns.forEach((col) => col.forEach((c) => visit(c, "column > ")));
          break;
      }
    };
    s.blocks.forEach((b) => visit(b, ""));
  }
  return out;
}
var esc3 = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
var BLOCK = /* @__PURE__ */ new Set(["p", "div", "ul", "ol", "h2", "h3", "h4", "h5", "h6"]);
function clean(html, inline = false) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const out = (n) => {
    if (n.nodeType === 3) {
      if (/^(ul|ol)$/i.test(n.parentNode?.nodeName ?? "") && !(n.nodeValue ?? "").trim()) return "";
      return esc3((n.nodeValue ?? "").replace(/\u00a0/g, " "));
    }
    if (n.nodeType !== 1) return "";
    const el = n, tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style") return "";
    const inner = [...el.childNodes].map(out).join("");
    switch (tag) {
      case "b":
      case "strong":
        return inner.trim() ? `<strong>${inner}</strong>` : inner;
      case "i":
      case "em":
        return inner.trim() ? `<em>${inner}</em>` : inner;
      case "a": {
        const href = el.getAttribute("href") ?? "";
        return /^(https?:\/\/|mailto:)/i.test(href) && inner.trim() ? `<a href="${esc3(href).replace(/"/g, "&quot;")}">${inner}</a>` : inner;
      }
      case "br":
        return "<br>";
      case "u":
      case "sup":
      case "sub":
        return inner.trim() ? `<${tag}>${inner}</${tag}>` : inner;
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6":
        return inline ? inner : inner.trim() ? `<${tag}>${inner}</${tag}>` : "";
      // an inline heading, for example Component availability
      case "p":
      case "div":
        return inline ? inner : inner.replace(/<br>/g, "").trim() ? `<p>${inner}</p>` : "";
      case "ul":
      case "ol":
        return inline ? inner : `<${tag}>${inner}</${tag}>`;
      case "li":
        return inline ? `${inner} ` : `<li>${inner}</li>`;
      default:
        return inner;
    }
  };
  let r = "", run = "";
  const flush = () => {
    if (run.replace(/<br>/g, "").trim()) r += inline ? run : `<p>${run.trim()}</p>`;
    run = "";
  };
  for (const n of doc.body.childNodes) {
    if (n.nodeType === 1 && BLOCK.has(n.tagName.toLowerCase()) && !inline) {
      flush();
      r += out(n);
    } else run += out(n);
  }
  flush();
  return r.replace(/(<br>)+<\/(p|li)>/g, "</$2>").replace(/<p>\s+/g, "<p>").trim();
}
function toText(v, kind) {
  if (kind === "plain") return v;
  const doc = new DOMParser().parseFromString(`<body>${v}</body>`, "text/html");
  const dropBlanks = (el) => Array.from(el.childNodes).forEach((c) => {
    if (c.nodeType === 3 && !(c.nodeValue ?? "").trim()) c.remove();
  });
  dropBlanks(doc.body);
  doc.body.querySelectorAll("ul, ol").forEach(dropBlanks);
  doc.body.querySelectorAll("li").forEach((li) => {
    li.prepend("\u2022 ");
    li.append("\n");
  });
  doc.body.querySelectorAll("p").forEach((p) => p.append("\n"));
  doc.body.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
  return (doc.body.textContent ?? "").replace(/\n+$/, "");
}
var serialize = (el, kind) => kind === "plain" ? (el.textContent ?? "").replace(/\s+/g, " ").trim() : clean(el.innerHTML, kind === "inline");
function lcs(A, B) {
  const n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i2 = n - 1; i2 >= 0; i2--) for (let j2 = m - 1; j2 >= 0; j2--) L[i2][j2] = A[i2] === B[j2] ? L[i2 + 1][j2 + 1] + 1 : Math.max(L[i2 + 1][j2], L[i2][j2 + 1]);
  const ops = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) {
      ops.push("eq");
      i++;
      j++;
    } else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) {
      ops.push("del");
      i++;
    } else {
      ops.push("ins");
      j++;
    }
  }
  return ops;
}
function diffNode(a, b) {
  const f = document.createDocumentFragment();
  const put = (tag, t) => {
    if (!t) return;
    const last = f.lastChild;
    if (tag && last?.nodeName.toLowerCase() === tag) last.textContent += t;
    else if (!tag && last?.nodeType === 3) last.nodeValue += t;
    else f.append(tag ? h2(tag, "", t) : document.createTextNode(t));
  };
  const change = (o, n) => {
    const d = o.trim(), w = n.trim();
    put("", (d ? o : n).match(/^\s*/)[0]);
    if (d) put("del", d);
    if (d && w) put("", " ");
    if (w) put("ins", w);
    put("", (d ? o : n).match(/\s*$/)[0]);
  };
  const line = (x, y) => {
    const bx = x.match(/^\s*(?:•\s*)?/)[0], by = y.match(/^\s*(?:•\s*)?/)[0];
    if (bx && bx === by) {
      put("", bx);
      x = x.slice(bx.length);
      y = y.slice(by.length);
    }
    const A = x.split(/(\s+)/).filter(Boolean), B = y.split(/(\s+)/).filter(Boolean), ops2 = lcs(A, B);
    const words = (t) => t.filter((w) => w.trim()).length;
    let same = 0, ia = 0;
    for (const op of ops2) {
      if (op === "eq") {
        if (A[ia].trim()) same++;
        ia++;
      } else if (op === "del") ia++;
    }
    if (same * 2 < Math.max(words(A), words(B))) {
      change(x, y);
      return;
    }
    let i2 = 0, j2 = 0, k2 = 0;
    while (k2 < ops2.length) {
      if (ops2[k2] === "eq") {
        put("", A[i2]);
        i2++;
        j2++;
        k2++;
        continue;
      }
      let o = "", n = "";
      while (k2 < ops2.length) {
        if (ops2[k2] === "del") o += A[i2++];
        else if (ops2[k2] === "ins") n += B[j2++];
        else if (!A[i2].trim() && ops2.slice(k2 + 1).some((x2) => x2 !== "eq") && ops2[k2 + 1] !== "eq") {
          o += A[i2];
          n += B[j2];
          i2++;
          j2++;
        } else break;
        k2++;
      }
      change(o, n);
    }
  };
  const LA = a.split("\n"), LB = b.split("\n"), ops = lcs(LA, LB);
  let i = 0, j = 0, k = 0, first = true;
  const nl = () => {
    if (!first) put("", "\n");
    first = false;
  };
  while (k < ops.length) {
    if (ops[k] === "eq") {
      nl();
      put("", LA[i]);
      i++;
      j++;
      k++;
      continue;
    }
    const dl = [], il = [];
    while (k < ops.length && ops[k] !== "eq") {
      if (ops[k] === "del") dl.push(LA[i++]);
      else il.push(LB[j++]);
      k++;
    }
    for (let p = 0; p < Math.max(dl.length, il.length); p++) {
      nl();
      if (p < dl.length && p < il.length) line(dl[p], il[p]);
      else change(dl[p] ?? "", il[p] ?? "");
    }
  }
  return f;
}
var locked = () => review.state.status === "uploaded" || review.state.status === "approved";
var team2 = {};
var viewAs = "";
var owner = () => OWNER;
var amAdmin = () => isAdmin(team2, ghLogin, owner());
var myRoles = () => {
  const mine = rolesOf(team2, ghLogin, owner());
  return amAdmin() ? [...ROLES] : mine;
};
var who = () => ({ grants: grantsOf(team2, ghLogin), admin: amAdmin(), stage: String(review.state.status ?? "draft"), viewAs });
var may = (a) => can(a, who());
var readOnly = () => !model || !version || locked() || !(may("edit") || may("suggest"));
var known = /* @__PURE__ */ new Set();
var baseHead = "";
var loadSeq = 0;
var published = "";
var openSug = (key) => review.suggestions.find((s) => s.key === key && s.status === "open");
var collapsedComments = /* @__PURE__ */ new Set();
function commentsEl(id, replies) {
  const d = h2("details", "v3-comments");
  d.open = !collapsedComments.has(id);
  const sum = h2("summary", "v3-ctitle");
  sum.append(h2("span", "", `${replies.length} ${replies.length === 1 ? "comment" : "comments"}`));
  const ch = h2("span", "v3-cchev");
  ch.innerHTML = svg("chevron", 16);
  sum.append(ch);
  d.append(sum);
  replies.forEach((r, i) => d.append(replyEl(r, id, i)));
  d.addEventListener("toggle", () => {
    if (d.open) collapsedComments.delete(id);
    else collapsedComments.add(id);
  });
  return d;
}
function replyEl(r, sugId = "", index = -1) {
  const w = h2("div", "v3-reply"), head = h2("div", "v3-rh");
  head.append(h2("span", "v3-rn", r.by), h2("span", "v3-rr", ` (${ROLE_NAMES[r.role] ?? r.role}) \xB7 ${when(r.time)}`));
  w.append(head, h2("div", "v3-rtx", r.text));
  if (sugId && index >= 0 && r.by === me() && !locked()) {
    const del = h2("button", "v3-rdel");
    del.type = "button";
    del.title = "Delete this comment";
    del.setAttribute("aria-label", "Delete this comment");
    del.innerHTML = svg("trash", 16);
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      const ask = h2("div", "v3-rconfirm");
      ask.setAttribute("role", "alertdialog");
      const no = h2("button", "small", "No"), yes = h2("button", "small primary", "Yes");
      no.type = yes.type = "button";
      no.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ask.remove();
      });
      yes.addEventListener("click", (ev) => {
        ev.stopPropagation();
        deleteComment(sugId, index, r);
      });
      ask.append(h2("span", "", "Are you sure you want to delete this comment?"), no, yes);
      ask.addEventListener("click", (ev) => ev.stopPropagation());
      w.append(ask);
      no.focus();
    });
    w.append(del);
  }
  return w;
}
function deleteComment(sugId, index, r) {
  const sg = review.suggestions.find((x) => x.id === sugId);
  const c = sg?.replies?.[index];
  if (!sg || !c || c.by !== me() || c.time !== r.time || c.text !== r.text) {
    toast("This comment cannot be deleted.", "err");
    return;
  }
  recordNow(() => {
    sg.replies.splice(index, 1);
    if (!sg.replies.length) delete sg.replies;
  });
  collapsedComments.delete(sugId);
  renderPage();
  renderSide();
  save();
}
function fieldEl(key, tag, ph = "") {
  const f = F.get(key);
  const sug = openSug(key);
  const el = h2(tag);
  el.dataset.key = key;
  el.dataset.tag = tag;
  el.dataset.ph = ph;
  if (sug) {
    el.classList.add("sug");
    const t = h2("div", "txt");
    t.append(diffNode(toText(sug.old, f.kind), toText(sug.new, f.kind)));
    const meta = h2("div", "meta");
    meta.append(h2("span", "", `Suggested by ${sug.author} \xB7 ${when(sug.time)}`));
    const act = (text, a, cls = "small") => {
      const b = h2("button", cls, text);
      b.dataset.act = a;
      b.dataset.id = sug.id;
      return b;
    };
    const role = $("#role").value;
    if (role === "designer") meta.append(act("Accept", "accept", "small primary"), act("Reject", "reject"), act("Reply", "reply"));
    else if (sug.author === me()) meta.append(act("Edit", "edit"), act(sug.reason ? "Change reason" : "Add reason", "reason"), act("Cancel", "cancel"));
    else meta.append(h2("span", "muted", "Waiting for the designer"), act("Reply", "reply"));
    el.append(t);
    if (sug.reason) el.append(h2("div", "v3-why", `Why: ${sug.reason}`));
    if (sug.replies?.length) el.append(commentsEl(sug.id, sug.replies));
    el.append(meta);
    return el;
  }
  if (f.kind === "plain") el.textContent = f.get();
  else el.innerHTML = clean(f.get(), f.kind === "inline");
  if (!readOnly()) {
    el.contentEditable = "true";
    el.spellcheck = true;
  }
  el.classList.toggle("empty", !f.get().trim());
  return el;
}
var recent = /* @__PURE__ */ new Map();
var branchMissing = false;
var imgSrc = (b) => {
  const p = `content/${slug2}/${imageFile(b)}`;
  const have = pending.get(p)?.url ?? recent.get(p);
  if (!have && branchMissing) return `../templates/images/${b.variant === "small" ? "2-column" : "full-width"}.png`;
  return have ?? `${rawBase(branch)}/${p.split("/").map(encodeURIComponent).join("/")}?t=${imgBust}`;
};
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  const holder = () => {
    if (img.dataset.ph || !img.closest(".imgbox")) return;
    img.dataset.ph = "1";
    const small = !!img.closest(".cols");
    img.closest(".imgbox").classList.add("noimg");
    img.src = `../templates/images/${small ? "2-column" : "full-width"}.png`;
  };
  const base = rawBase(branch) + "/";
  if (img.dataset.fresh || !img.src.startsWith(base)) {
    holder();
    return;
  }
  img.dataset.fresh = "1";
  const path = decodeURIComponent(img.src.slice(base.length).split("?")[0]);
  holder();
  void readBinaryFresh(path, branch).then((blob) => {
    if (blob) {
      const u = URL.createObjectURL(blob);
      recent.set(path, u);
      img.closest(".imgbox")?.classList.remove("noimg");
      img.src = u;
    }
  }).catch(() => void 0);
}, true);
var icon = (name, w, hgt, cls = "") => {
  const i = h2("img", cls);
  i.src = `../assets/${name}.svg`;
  i.width = w;
  i.height = hgt;
  i.alt = "";
  return i;
};
var INFO_TITLE = { toptip: "Top Tips", information: "Information", warning: "Warning", guideline: "Guideline", hint: "Hint", changes: "Changes" };
function badgeEl(raw) {
  const m = raw.replace(/<[^>]+>/g, "").replace(/&nbsp;|\u00a0/gi, " ").trim().match(/^:badge,([^:]*):$/);
  if (!m) return null;
  const parts = m[1].split(",").map((x) => x.trim());
  const label = parts[parts.length - 1];
  const kind = /sapui5/i.test(label) ? "blue" : /figma/i.test(label) ? "white" : "grey";
  const t = h2("span", `tag ${kind}`, label);
  t.title = "Library tag (fixed by the template)";
  return t;
}
function blockEl(b) {
  const el = blockInner(b);
  el.dataset.bid = b.id;
  el.classList.add("blk");
  return el;
}
function blockInner(b) {
  switch (b.type) {
    case "title":
      return fieldEl(`${b.id}:text`, `h${Math.min(Math.max(Math.round(b.level) || 4, 2), 6)}`, "Heading");
    // a title inside a column, for example in Related Links
    case "text": {
      const w = h2("div", "txt");
      w.append(fieldEl(`${b.id}:html`, "div", "Write text"));
      return w;
    }
    case "message-strip": {
      const w = h2("div", `ms ${b.style}`);
      w.append(icon("info", 16, 16, "ms-icon"), fieldEl(`${b.id}:html`, "div"), icon("close", 16, 16, "ms-close"));
      return w;
    }
    case "info": {
      const w = h2("div", `guidance ${b.infoClass}`);
      const ib = h2("div", "gd-icon");
      ib.append(icon("lightbulb", 48, 48));
      w.append(ib, h2("div", "gd-title", INFO_TITLE[b.infoClass] ?? b.infoClass), fieldEl(`${b.id}:html`, "div"));
      return w;
    }
    case "when-to-use": {
      const w = h2("div", "dodont");
      b.items.forEach((it, i) => {
        const c = h2("div", `dd ${it.doOrDont}`);
        c.append(h2("div", "dd-title", it.doOrDont === "do" ? "Do" : "Don\u2019t"), fieldEl(`${b.id}:items.${i}`, "div"));
        w.append(c);
      });
      return w;
    }
    case "table": {
      const wrap = h2("div", "tbl");
      const t = h2("table");
      b.rows.forEach((r, ri) => {
        const tr = h2("tr", ri === 0 ? "head" : "");
        r.forEach((c, ci) => {
          const badge = ri > 0 ? badgeEl(c) : null;
          if (badge) {
            const td = h2("td");
            td.append(badge);
            tr.append(td);
          } else tr.append(fieldEl(`${b.id}:rows.${ri}.${ci}`, ri === 0 ? "th" : "td"));
        });
        t.append(tr);
      });
      wrap.append(t);
      return wrap;
    }
    case "columns": {
      const w = h2("div", "cols");
      w.style.gridTemplateColumns = `repeat(${b.columnCount}, minmax(0, 1fr))`;
      b.columns.forEach((col) => {
        const c = h2("div", "col");
        col.forEach((x) => c.append(blockEl(x)));
        w.append(c);
      });
      return w;
    }
    case "image": {
      const fig = h2("figure", `img ${b.variant}`);
      const box = h2("div", "imgbox");
      box.dataset.img = b.id;
      const img = h2("img");
      img.src = imgSrc(b);
      if (branchMissing && img.src.includes("/templates/images/")) box.classList.add("noimg");
      img.alt = b.alt ?? "";
      img.loading = "lazy";
      box.append(img);
      fig.append(box, fieldEl(`${b.id}:caption`, "figcaption", "Add a caption"));
      return fig;
    }
    default:
      return h2("div");
  }
}
var publishedVersion = (doc) => String(doc?.meta?.version ?? "") || versionOf(doc?.model ?? { sections: [] });
var shownVersion = () => version ? toDisplayVersion(version) : publishedVersion(docRef);
var versionOf = (m) => {
  let v = "";
  const walk = (bs) => bs.forEach((b) => {
    if (!v && b.type === "image") v = b.figmaName?.match(/_v(\d+\.\d+)$/)?.[1] ?? "";
    if (b.type === "columns") b.columns.forEach(walk);
  });
  m.sections.forEach((s) => walk(s.blocks));
  return v;
};
function renderPage() {
  const y = window.scrollY;
  const hero = $("#hero");
  hero.replaceChildren();
  const bc = crumbs([{ text: "Home", href: "#/" }, { text: "Components", menu: true }, { text: model.pageTitle ?? model.component, href: version && slug2 ? `#/${slug2}` : void 0 }]);
  const ver = h2("button", "version");
  ver.type = "button";
  ver.title = "Version. Click to switch, or to start a new version.";
  ver.append(h2("span", "", `Version ${shownVersion() || "\u2014"}${version ? "" : " \xB7 Published"}`), icon("arrow-down", 16, 16));
  ver.addEventListener("click", (e) => {
    e.stopPropagation();
    openVersionMenu(ver, "down");
  });
  hero.append(icon("anvil-grid", 555, 172, "anvil"), bc, fieldEl("page:title", "h1"), ver);
  const content = $("#content");
  content.replaceChildren();
  const nav = $("#onpage-list");
  nav.replaceChildren();
  let body = null, first = true;
  content.append(noteEl(), guideEl(), changesBanner());
  if (!model.sections.some((x) => !x.noTitle)) content.append(...model.sections.flatMap((x) => x.blocks.map((b) => blockEl(b))), startCard());
  for (const s of model.sections) {
    if (s.noTitle) {
      s.blocks.forEach((b) => content.append(blockEl(b), insLine({ after: b.id })));
      continue;
    }
    if (s.titleLevel === "h3" || s.titleLevel === "h4") {
      if (!body) {
        const sec2 = h2("section", "sec");
        body = h2("div", "sec-body");
        sec2.append(body);
        content.append(sec2);
      }
      const sub = h2("div", `sub ${s.titleLevel}`);
      sub.dataset.sid = s.id;
      sub.append(fieldEl(`${s.id}:title`, s.titleLevel, "Heading"), insLine({ start: s.id }));
      s.blocks.forEach((b) => sub.append(blockEl(b), insLine({ after: b.id })));
      body.append(sub);
      continue;
    }
    if (!first) content.append(h2("hr", "sep"));
    first = false;
    const sec = h2("section", "sec");
    sec.id = `sec-${s.id}`;
    sec.dataset.sid = s.id;
    sec.append(fieldEl(`${s.id}:title`, "h2", "Heading"));
    body = h2("div", "sec-body");
    sec.append(body);
    {
      const st = stepOfSection(s);
      if (st) sec.append(infoBtn(st.id, "sec-i"));
    }
    body.append(insLine({ start: s.id }));
    s.blocks.forEach((b) => body.append(blockEl(b), insLine({ after: b.id })));
    content.append(sec);
    const a = h2("a", "op-item", s.title);
    a.href = `#sec-${s.id}`;
    a.dataset.sid = s.id;
    a.draggable = !readOnly();
    nav.append(a);
  }
  const lastSec = model.sections.filter((x) => !x.noTitle).pop();
  if (lastSec) content.append(insLine({ afterSection: lastSec.id }, true));
  for (const s of model.sections) {
    const st = stepOfSection(s);
    if (!st?.units || readOnly() || isWriter()) continue;
    const el = content.querySelector(`#sec-${CSS.escape(s.id)}`);
    if (!el) continue;
    const b = btn2("Clone and add", () => addAnother(s.id), "small v3-more editonly");
    b.title = `Adds one more ${st.units.one} at the end of ${st.title}, with a placeholder picture`;
    el.append(b);
  }
  if (lastSec) content.append(nextCard());
  renderMap();
  renderChangesBar();
  window.scrollTo(0, y);
  flag();
  spy();
  markSel();
}
function insLine(t, section2 = false) {
  const d = h2("div", section2 ? "ins sec editonly" : "ins editonly");
  if (readOnly()) {
    d.hidden = true;
    return d;
  }
  const b = h2("button");
  b.type = "button";
  b.title = section2 ? "Add a block or section here" : "Add a block here";
  b.innerHTML = section2 ? `${svg("plus", 16)}<span>Add a block or section</span>` : svg("plus", 14);
  d.dataset.t = JSON.stringify(t);
  d.append(b);
  return d;
}
function spy() {
  const items = [...document.querySelectorAll("#onpage-list .op-item")];
  if (!items.length) return;
  let cur = items[0].dataset.sid;
  for (const it of items) {
    const s = document.getElementById(`sec-${it.dataset.sid}`);
    if (s && s.getBoundingClientRect().top < 140) cur = it.dataset.sid;
  }
  items.forEach((it) => it.classList.toggle("on", it.dataset.sid === cur));
}
window.addEventListener("scroll", spy, { passive: true });
function refreshField(key) {
  const old = document.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (!old) return renderPage();
  old.replaceWith(fieldEl(key, old.dataset.tag, old.dataset.ph));
  flag();
}
var checkShown = () => !!review.state.lastCheck;
function flag() {
  const worst = /* @__PURE__ */ new Map();
  if (checkShown()) {
    for (const f of findings) if (f.severity !== "info") {
      for (const [k, fl] of F) if (fl.where === f.where && worst.get(k) !== "error") worst.set(k, f.severity);
    }
  }
  document.querySelectorAll("#page [data-key]").forEach((el) => {
    el.classList.remove("flag-error", "flag-warning", "sel");
    const w = worst.get(el.dataset.key);
    if (w) el.classList.add(`flag-${w}`);
    if (el.dataset.key === selKey) el.classList.add("sel");
  });
}
function jump(key) {
  const el = document.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (!el) {
    if (key.endsWith(":alt")) {
      const bid = key.slice(0, -4);
      document.querySelector(`[data-bid="${CSS.escape(bid)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
      selectBlock(bid);
    }
    return;
  }
  document.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl"));
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.add("hl");
}
var keysAt = (f) => {
  const exact = [...F.values()].filter((x) => x.where === f.where).map((x) => x.key);
  if (exact.length) return exact;
  const sec = model.sections.find((s) => s.title === f.where);
  return sec && !sec.noTitle ? [`${sec.id}:title`] : [];
};
var me = () => $("#name").value.trim() || "Someone";
var suggesting = () => $("#suggest").checked;
function log(f, old, val, kind, author = me(), acceptedBy) {
  review.history.push({ key: f.key, label: f.label, section: f.section, old, new: val, author, time: now(), kind, ...acceptedBy ? { acceptedBy } : {} });
}
function commit(key, val, kind = "edit") {
  const f = F.get(key);
  if (!f || readOnly()) return;
  const pre = typingOrig.get(key);
  typingOrig.delete(key);
  if (pre !== void 0 && f.get() === val) {
    if (pre !== val) {
      log(f, pre, val, kind);
      lastSnap = snap();
    }
    refreshField(key);
    renderSide();
    renderBar();
    save();
    return;
  }
  const old = f.get();
  if (old === val) return refreshField(key);
  if (suggesting() && kind !== "restore") review.suggestions.push({ id: uid2(), key, label: f.label, section: f.section, old, new: val, author: me(), time: now(), status: "open" });
  else {
    f.set(val);
    log(f, pre ?? old, val, kind);
  }
  changed(key);
}
var UNDO_STEPS = 10;
var undoStack = [];
var redoStack = [];
var lastSnap = "";
var snap = () => JSON.stringify({ model, suggestions: review.suggestions, history: review.history, aiDone: review.state.aiDone ?? [], skipped: review.state.skipped ?? [] });
function restore(s) {
  clearTimeout(typingTimer);
  typingOrig.clear();
  const o = JSON.parse(s);
  model = o.model;
  review.suggestions = o.suggestions;
  review.history = o.history;
  review.state.aiDone = o.aiDone;
  review.state.skipped = o.skipped ?? [];
  lastSnap = s;
  F = collect(model);
  findings = allFindings();
  renderPage();
  renderSide();
  renderBar();
  save();
}
function undo() {
  if (!undoStack.length || readOnly()) return;
  redoStack.push(snap());
  restore(undoStack.pop());
}
function redo() {
  if (!redoStack.length || readOnly()) return;
  undoStack.push(snap());
  restore(redoStack.pop());
}
function recordNow(mutate) {
  undoStack.push(snap());
  if (undoStack.length > UNDO_STEPS) undoStack.shift();
  redoStack = [];
  mutate();
  lastSnap = snap();
}
function changed(key) {
  if (lastSnap) {
    undoStack.push(lastSnap);
    if (undoStack.length > UNDO_STEPS) undoStack.shift();
  }
  redoStack = [];
  lastSnap = snap();
  F = collect(model);
  findings = allFindings();
  if (key) refreshField(key);
  else renderPage();
  renderSide();
  renderBar();
  save();
}
function editSuggestion(id) {
  const s = review.suggestions.find((x) => x.id === id);
  if (!s || s.status !== "open") return;
  const f = F.get(s.key);
  const box = document.querySelector(`[data-key="${s.key}"].sug`);
  if (!box) return;
  const ta = h2("textarea", "sug-edit");
  ta.value = toText(s.new, f?.kind ?? "plain");
  ta.rows = 2;
  ta.setAttribute("aria-label", "Your suggestion");
  const grow = () => {
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight + 2 + "px";
  };
  const done2 = () => refreshField(s.key);
  const save2 = () => {
    const text = ta.value.trim();
    if (!text) return done2();
    if (text !== toText(s.new, f?.kind ?? "plain")) {
      s.new = f?.kind === "plain" ? text : `<p>${esc3(text)}</p>`;
      s.time = now();
      changed(s.key);
    } else done2();
  };
  const meta = h2("div", "meta");
  const ok = h2("button", "small ok", "Save"), no = h2("button", "small", "Cancel");
  ok.addEventListener("click", save2);
  no.addEventListener("click", done2);
  meta.append(ok, no);
  ta.addEventListener("input", grow);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      done2();
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save2();
    }
  });
  box.replaceChildren(ta, meta);
  grow();
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}
function cancelSuggestion(id) {
  const s = review.suggestions.find((x) => x.id === id);
  if (!s || s.status !== "open") return;
  review.suggestions = review.suggestions.filter((x) => x.id !== id);
  changed(s.key);
}
function decide(id, accept) {
  if (!may("decide")) {
    toast("The designer decides on suggestions, on the designer's turn.", "err");
    return;
  }
  const s = review.suggestions.find((x) => x.id === id);
  if (!s || s.status !== "open") return;
  const f = F.get(s.key);
  if (accept && f) {
    const old = f.get();
    f.set(s.new);
    log(f, old, s.new, "suggestion", s.author, me());
  }
  s.status = accept ? "accepted" : "rejected";
  s.by = me();
  s.byTime = now();
  changed(s.key);
}
var draftKey = (s = slug2, v = version) => `draft:${s}:${v || "main"}`;
function save() {
  if (!model || readOnly() && !may("assign")) return;
  dirty = true;
  if (!dirtySince) dirtySince = Date.now();
  store.set(draftKey(), JSON.stringify({ model, review, base: baseHead }));
  store.set(`${draftKey()}:t`, now());
  updateSavedHint();
  renderBar();
}
var autoMin = () => Number(store.get("v3autosaveMin")) || AUTOSAVE_MIN;
function updateSavedHint() {
  if (dirty) $("#saved").textContent = unsavedLine({ hasToken: !!getToken(), dirtySince, now: Date.now(), minutes: autoMin() });
}
function setPending(path, v) {
  pending.set(path, v);
  void putImg(imgKey(slug2, version, path), v.b64);
}
var b64Url = (b64) => URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
function autoTick() {
  if (onLanding || !model || !dirty) return;
  updateSavedHint();
  if (autoSaveDue({ dirtySince, now: Date.now(), minutes: autoMin(), hasToken: !!getToken(), busy: saving, canSave: !!version && !readOnly() })) {
    void commitVersion(`${title()}: auto-saved by ${me()}`).catch(saveFailed);
  }
}
window.setInterval(autoTick, 2e4);
var stamp = () => (/* @__PURE__ */ new Date()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
var toastTimer = 0;
function toast(msg, kind, link2) {
  const t = $("#toast");
  t.className = `toast ${kind}`;
  t.replaceChildren();
  t.append(h2("span", "toast-msg", msg));
  if (link2) {
    const a = h2("a", "", link2.text);
    a.href = link2.href;
    a.target = "_blank";
    a.rel = "noopener";
    t.append(a);
  }
  const close = h2("button", "toast-x", "\u2715");
  close.addEventListener("click", () => t.hidden = true);
  t.append(close);
  t.hidden = false;
  clearTimeout(toastTimer);
  if (kind === "ok") toastTimer = window.setTimeout(() => t.hidden = true, 8e3);
}
var saveChain = Promise.resolve();
function commitVersion(message) {
  const run = saveChain.then(() => doCommit(message));
  saveChain = run.catch(() => void 0);
  return run;
}
async function doCommit(message) {
  const target = targetBranch();
  if (!model || wrongArticle(model, slug2)) throw new Error(`Not saved. The page holds "${model?.component ?? "nothing"}" but the address is "${slug2}". Reload the page.`);
  saving = true;
  toast("Saving to GitHub\u2026", "busy");
  $("#commit").disabled = true;
  $("#commit").textContent = "Saving\u2026";
  docRef.model = model;
  docRef.meta = { ...docRef.meta ?? {}, version: toDisplayVersion(version) };
  const dir = `content/${slug2}`;
  const files = [
    { path: `${dir}/guideline.json`, content: JSON.stringify(docRef, null, 2) + "\n" },
    { path: `${dir}/guideline.md`, content: renderGuidelineMd(model, docRef.meta ?? {}) },
    { path: `${dir}/review/suggestions.json`, content: JSON.stringify(review.suggestions, null, 2) + "\n" },
    { path: `${dir}/review/history.json`, content: JSON.stringify(review.history, null, 2) + "\n" },
    { path: `${dir}/review/state.json`, content: JSON.stringify(review.state, null, 2) + "\n" }
  ];
  for (const [path, p] of pending) files.push({ path, base64: p.b64 });
  if (mainIndex.length && !mainIndex.some((g2) => g2.slug === slug2)) files.push({ path: "content/index.json", content: JSON.stringify([...mainIndex, { slug: slug2, title: title() }], null, 2) + "\n" });
  const r = await commitFiles(target, files, message, baseRef, known);
  if (known.has("-new-")) known = /* @__PURE__ */ new Set();
  known.add(r.sha);
  baseHead = r.sha;
  branch = r.branch;
  baseRef = MAIN;
  for (const [p2, v] of pending) recent.set(p2, v.url);
  pending.clear();
  dirty = false;
  dirtySince = 0;
  saving = false;
  store.set(draftKey(), "");
  store.set(`${draftKey()}:t`, "");
  void delImgs(slug2, version);
  if (newDraft?.slug === slug2) newDraft = null;
  const g = guidelines.find((x) => x.slug === slug2);
  if (g) g.draft = false;
  imgBust = Date.now();
  logAct("saved");
  $("#saved").textContent = `Saved ${stamp()}`;
  const short = r.sha.slice(0, 7);
  lastCommitUrl = `https://github.com/${REPO}/commit/${r.sha}`;
  store.set(`commit:${branch}`, lastCommitUrl);
  if (r.changed === false) toast(`Nothing new to save. GitHub already has this version (${short}).`, "ok", { href: `https://github.com/${REPO}/commit/${r.sha}`, text: "See it on GitHub" });
  else toast(
    `Saved to GitHub at ${stamp()}.`,
    "ok",
    { href: `https://github.com/${REPO}/commit/${r.sha}`, text: "See the change on GitHub" }
  );
  renderBar();
}
function saveFailed(e) {
  if (e instanceof SaveClash) {
    saving = false;
    renderBar();
    void saveClashed();
    return;
  }
  saving = false;
  const msg = `Could not save. ${e.message}`;
  toast(msg, "err");
  $("#saved").textContent = msg;
  renderBar();
}
function fixOf(f) {
  const onText = (kind, v, fn) => {
    if (kind === "plain") return fn(v);
    const doc = new DOMParser().parseFromString(`<body>${v}</body>`, "text/html");
    const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) w.currentNode.nodeValue = fn(w.currentNode.nodeValue ?? "");
    return clean(doc.body.innerHTML, kind === "inline");
  };
  if (f.rule === "terminology") {
    const m = f.message.match(/^Use "(.+?)", not "(.+?)"/);
    if (!m) return null;
    const re = new RegExp(`\\b${m[2].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
    return (v, k) => onText(k, v, (t) => t.replace(re, (x) => /^[A-Z]/.test(x) ? m[1][0].toUpperCase() + m[1].slice(1) : m[1]));
  }
  if (f.rule === "heading-ampersand") return (v, k) => onText(k, v, (t) => t.replace(/\s*&\s*/g, " and "));
  if (f.rule === "heading-punctuation") return (v, k) => onText(k, v, (t) => t.replace(/[.:;,]+$/, ""));
  if (f.rule === "link-protocol") return (v) => v.replace(/href="http:\/\//g, 'href="https://');
  if (f.rule === "space-before-punctuation") return (v, k) => onText(k, v, (t) => t.replace(/\s+([,;.!?])(?=\s|$)/g, "$1"));
  if (f.rule === "missing-space-after-comma") return (v, k) => onText(k, v, (t) => t.replace(/([a-z])([,;])([A-Za-z])/g, "$1$2 $3"));
  if (f.rule === "double-space") return (v, k) => onText(k, v, (t) => t.replace(/([^\s ]) {2,}(?=[^\s])/g, "$1 "));
  if (f.rule === "repeated-word") return (v, k) => onText(k, v, (t) => t.replace(/\b([A-Za-z]{2,})(\s+\1\b)+/gi, "$1"));
  if (f.rule === "missing-comma-after-opener") return (v, k) => onText(k, v, (t) => t.replace(/(^|[.!?]\s+)(However|Therefore|Moreover|Furthermore|For example|For instance|In addition)\s+(?=[a-z])/g, "$1$2, "));
  if (f.rule === "missing-full-stop") return (v, k) => {
    if (k === "plain") return /[.!?:)]$/.test(v.trim()) ? v : `${v.trim()}.`;
    const doc = new DOMParser().parseFromString(`<body>${v}</body>`, "text/html");
    const blocks = [...doc.body.querySelectorAll("p, li")];
    if (!blocks.length) blocks.push(doc.body);
    for (const b of blocks) {
      const text = (b.textContent ?? "").trim();
      if (text.split(/\s+/).length < 4 || /[.!?:)"”’]$/.test(text)) continue;
      const w = doc.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let last = null, n;
      while (n = w.nextNode()) if ((n.nodeValue ?? "").trim()) last = n;
      if (last) last.nodeValue = (last.nodeValue ?? "").replace(/\s+$/, "") + ".";
    }
    return clean(doc.body.innerHTML, k === "inline");
  };
  return null;
}
function applyFix(f) {
  const fx = fixOf(f);
  if (!fx) return;
  for (const k of keysAt(f)) {
    const fl = F.get(k);
    const v = fx(fl.get(), fl.kind);
    if (v !== fl.get()) commit(k, v, "fix");
  }
}
async function saveClashed() {
  const ok = await confirmBox("Someone else saved this version", "Nothing was written. Click Open newest: your text is first kept as a file in your Downloads folder.", "Open newest");
  if (!ok) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ model, review }, null, 2)], { type: "application/json" }));
  a.download = `${slug2}-${version}-my-changes.json`;
  a.click();
  store.set(draftKey(), "");
  dirty = false;
  void load(slug2, version);
}
var errors = () => findings.filter((f) => f.severity === "error").length;
function openCounts() {
  const doneAi = new Set(review.state.aiDone ?? []);
  const aiOpen = aiReport ? aiReport.findings.filter((f) => !doneAi.has(aiKey(f))) : [];
  const aiErr = aiOpen.filter((f) => f.severity === "error").length, aiHint = aiOpen.length - aiErr;
  return { err: errors() + aiErr, warn: findings.filter((f) => f.severity === "warning").length + aiHint, info: findings.filter((f) => f.severity === "info").length };
}
var countTitle = (c) => `${c.err} to fix \xB7 ${c.warn} to look at \xB7 ${c.info} notes (rule check and AI check together)`;
var opens = () => review.suggestions.filter((s) => s.status === "open");
function changesVsBaseline() {
  if (!baseline) return [];
  const B = collect(baseline);
  return [...F.values()].filter((f) => B.has(f.key) && B.get(f.key).get() !== f.get()).map((f) => ({ f, old: B.get(f.key).get() }));
}
function card(top, body, key) {
  const c = h2("div", key ? "card click" : "card");
  const t = h2("div", "top");
  t.append(...top);
  c.append(t);
  if (body) {
    const x = h2("div", "txt");
    x.append(body);
    c.append(x);
  }
  if (key) c.addEventListener("click", (e) => {
    if (!e.target.closest("button")) jump(key);
  });
  return c;
}
var btn2 = (text, fn, cls = "small") => {
  const b = h2("button", cls, text);
  b.addEventListener("click", fn);
  return b;
};
function renderSide() {
  flag();
  const ch = changesVsBaseline();
  const counts = { checks: [checkShown() ? openCounts().err || openCounts().warn : 0, checkShown() && openCounts().err > 0], changes: [review.history.length, false], history: [opens().length, false], jira: [0, false], aem: [0, false], image: [0, false], guide: [0, false] };
  document.querySelectorAll("#tabs button").forEach((b) => {
    const id = b.dataset.tab;
    b.classList.toggle("on", id === tab);
    b.querySelector(".n")?.remove();
    if (counts[id][0]) {
      const nb = h2("span", counts[id][1] ? "n bad" : "n", String(counts[id][0]));
      if (id === "checks") nb.title = countTitle(openCounts());
      b.append(nb);
    }
  });
  const show = { checks: true, history: true, changes: true, guide: tab === "guide", image: tab === "image", aem: tab === "aem" || roleNow() === "editor" && (review.state.status === "approved" || review.state.status === "uploaded"), jira: false };
  document.querySelectorAll("#tabs button").forEach((b) => b.hidden = !show[b.dataset.tab]);
  const db = $("#drawerBtn");
  const dic = h2("span", "dic");
  dic.innerHTML = svg("panelRight", 20);
  db.replaceChildren(dic);
  db.title = "Review panel: checks, suggestions, changes";
  db.setAttribute("aria-label", "Review panel");
  if (checkShown() && openCounts().err) {
    const nb = h2("span", "n bad", String(openCounts().err));
    nb.title = countTitle(openCounts());
    db.append(nb);
  } else if (opens().length) db.append(h2("span", "n", String(opens().length)));
  const p = $("#panel");
  p.replaceChildren();
  if (tab === "checks") {
    {
      const top = review.state.lastCheck, dis = review.state.dismissed;
      p.append(h2("p", "muted", top ? `${top.skipped ? "Check skipped" : "Last check"}: ${top.by} (${top.role}) \xB7 ${when(top.time)}` : dis ? `Check dismissed by ${dis.by} (${dis.role}) \xB7 ${when(dis.time)}` : "Nobody has run the check yet. Click Run check in the bar."));
    }
    const oc = openCounts(), allErr = oc.err, allWarn = oc.warn;
    const s = h2("div", "sum");
    s.append(h2("strong", "", allErr ? `${allErr} to fix` : "No errors"), h2("span", "muted", `${allWarn} to look at \xB7 ${oc.info} notes`));
    if (checkShown()) p.append(s);
    const order = { error: 0, warning: 1, info: 2 };
    const lc = review.state.lastCheck;
    renderAi(p);
    const kinds = [["error", "Fix"], ["warning", "Look"], ["info", "Note"]];
    const pills = h2("div", "fpills");
    for (const [sev, t] of kinds) {
      const n = findings.filter((f) => f.severity === sev).length;
      const b = h2("button", `fpill ${sev}${checkFilter === sev ? " on" : ""}`, `${t} \xB7 ${n}`);
      b.type = "button";
      b.setAttribute("aria-pressed", String(checkFilter === sev));
      b.addEventListener("click", () => {
        checkFilter = checkFilter === sev ? "" : sev;
        renderSide();
      });
      pills.append(b);
    }
    if (!checkShown()) p.append(h2("p", "muted", "The problems are shown after the check ran. Click Run check in the bar."));
    if (checkShown()) p.append(pills);
    for (const f of [...findings].filter((x) => checkShown() && (!checkFilter || x.severity === checkFilter)).sort((a, b) => order[a.severity] - order[b.severity])) {
      const keys = keysAt(f);
      const c = card([h2("span", `sev ${f.severity}`, f.severity === "error" ? "Fix" : f.severity === "warning" ? "Look" : "Note"), f.where], document.createTextNode(f.message + (f.suggestion ? `
\u2192 ${f.suggestion}` : "")), keys[0]);
      if (fixOf(f) && keys.length && !locked()) {
        const r = h2("div", "row");
        r.append(btn2(suggesting() ? "Suggest this fix" : "Fix", () => applyFix(f), "small primary"));
        c.append(r);
      }
      p.append(c);
    }
  }
  if (tab === "changes") {
    const at2 = approvedAt();
    const list = review.history.filter((x) => !selKey || x.key === selKey).slice().reverse();
    const s = h2("div", "sum");
    s.append(h2("strong", "", selKey ? `${F.get(selKey)?.label ?? "Block"} \xB7 ${F.get(selKey)?.section ?? ""}` : `${list.length} change${list.length === 1 ? "" : "s"}`));
    if (selKey) s.append(btn2("Show all", () => {
      selKey = "";
      flag();
      renderSide();
    }));
    else if (at2) s.append(h2("span", "muted", `approved ${when(at2)}`));
    p.append(s);
    if (!list.length) p.append(h2("p", "muted", selKey ? "No changes to this text yet. Click another text, or Show all." : "No changes yet."));
    const W = { edit: "changed by", suggestion: "suggested by", fix: "check fix by", restore: "brought back by", image: "image replaced by", structure: "structure change by", assign: "assigned by" };
    for (const x of list) {
      const f = F.get(x.key);
      const body = x.kind === "assign" ? document.createTextNode(`${x.old} \u2192 ${x.new}`) : x.kind === "image" ? document.createTextNode(x.old ? "A new picture was put in. The old picture is kept." : "A picture was added.") : diffNode(toText(x.old, f?.kind ?? "plain"), toText(x.new, f?.kind ?? "plain"));
      const c = card([h2("strong", "", x.label), `${W[x.kind]} ${x.author}`, x.acceptedBy ? `\xB7 accepted by ${x.acceptedBy}` : "", `\xB7 ${when(x.time)}`, at2 && x.time > at2 ? "\xB7 after approval" : ""], body, x.key);
      if (x.kind === "image" && x.old) {
        const a = h2("a", "", "See the old picture");
        a.href = x.old;
        a.target = "_blank";
        c.append(a);
      } else if (f && x.kind !== "image" && x.kind !== "structure" && f.get() !== x.old && !locked()) {
        const r = h2("div", "row");
        r.append(btn2("Bring this old wording back", () => {
          const cur = f.get();
          f.set(x.old);
          log(f, cur, x.old, "restore");
          changed(f.key);
        }));
        c.append(r);
      }
      p.append(c);
    }
    if (!selKey && ch.length) {
      p.append(h2("h5", "", "Different from the published version"));
      for (const { f, old } of ch) p.append(card([h2("strong", "", f.label), f.section], diffNode(toText(old, f.kind), toText(f.get(), f.kind)), f.key));
    }
  }
  if (tab === "history") {
    const s0 = h2("div", "sum");
    s0.append(h2("strong", "", `${opens().length} open suggestion${opens().length === 1 ? "" : "s"}`), h2("span", "muted", "Wording proposed by the UX writer. The designer accepts or rejects it."));
    p.append(s0);
    for (const sg of opens()) {
      const f = F.get(sg.key);
      const c = card([h2("strong", "", sg.label), sg.section, `\xB7 ${sg.author}`, `\xB7 ${when(sg.time)}`], sugBody(sg, f?.kind ?? "plain"), sg.key);
      const r = h2("div", "row");
      const role = $("#role").value;
      if (role === "designer") r.append(btn2("Accept", () => decide(sg.id, true), "small primary"), btn2("Reject", () => decide(sg.id, false)));
      if (role === "writer" && sg.author === me()) r.append(btn2("Edit", () => editSuggestion(sg.id), "small"), btn2("Cancel", () => cancelSuggestion(sg.id), "small"));
      c.append(r);
      p.append(c);
    }
    if (opens().length > 1 && $("#role").value === "designer") p.append(btn2("Accept all suggestions", () => opens().forEach((x) => decide(x.id, true)), "small primary"));
    const others = review.history.filter((x) => x.author !== me() && x.kind !== "assign" && x.key && !x.key.startsWith("step:")).slice().reverse();
    {
      p.append(h2("h5", "", `Changes by others \xB7 ${others.length}`));
      if (!others.length) p.append(h2("p", "muted", "Nobody else changed this version yet."));
      for (const x of others) {
        const f = F.get(x.key);
        const body = x.kind === "structure" ? document.createTextNode(x.new) : x.kind === "image" ? document.createTextNode("A picture was replaced.") : diffNode(toText(x.old, f?.kind ?? "plain"), toText(x.new, f?.kind ?? "plain"));
        const isNew = !!sinceFor().time && x.time > sinceFor().time;
        const c = card([h2("strong", "", x.author), `\xB7 ${when(x.time)}`, `\xB7 ${x.section}`, x.kind === "structure" ? "" : `\xB7 ${x.label}`, isNew ? h2("span", "v3-tnew", "New") : ""], body, f ? x.key : void 0);
        if (isNew) c.classList.add("v3-isnew");
        p.append(c);
      }
    }
    p.append(h2("h5", "", "Decided"));
    const dec = review.suggestions.filter((x) => x.status !== "open").slice().reverse();
    if (!dec.length) p.append(h2("p", "muted", "No decided suggestions yet."));
    for (const sg of dec) {
      const f = F.get(sg.key);
      p.append(card([h2("strong", "", sg.label), sg.section, `\xB7 ${sg.status} by ${sg.by ?? "?"}`, `\xB7 ${when(sg.byTime ?? sg.time)}`], sugBody(sg, f?.kind ?? "plain"), sg.key));
    }
  }
  if (tab === "guide") renderGuideTab(p);
  if (tab === "aem") renderAem(p);
  if (tab === "image") renderImagePanel(p);
  if (tab === "jira") {
    const inp = h2("input", "jirakey");
    inp.placeholder = "Jira key, for example FIORIDESIGN-17845";
    inp.value = review.state.jira ?? "";
    inp.addEventListener("change", () => {
      const raw = inp.value.trim();
      const m = raw.match(/[A-Za-z][A-Za-z0-9]+-\d+/);
      if (!raw) {
        review.state.jira = void 0;
      } else if (m) {
        review.state.jira = m[0].toUpperCase();
      } else {
        review.state.jira = raw;
      }
      save();
      renderSide();
    });
    const key = review.state.jira?.match(JIRA_KEY)?.[0];
    const jiraWrap = h2("div", "jira-task");
    jiraWrap.append(inp);
    if (key) {
      const a = h2("a", "", `Open ${key} in Jira \u2197`);
      a.href = `${JIRA_BASE}/${key}`;
      a.target = "_blank";
      a.rel = "noopener";
      jiraWrap.append(a);
    }
    p.append(h2("h5", "", "Jira task"), jiraWrap, h2("h5", "", "Status card (one comment, always current)"), h2("pre", "jira", statusCard()));
    p.append(h2("h5", "", "Sign-off lines (one comment per click)"));
    const lines = (review.state.signoffs ?? []).map(signLine);
    p.append(h2("pre", "jira", lines.length ? lines.join("\n") : "No sign-offs yet."));
    p.append(h2("p", "muted", "Preview only. Jira is not connected yet. The GitHub pull request is the record for now."));
  }
}
var aemUrl = () => String(review.state.aemUrl ?? docRef?.meta?.aemUrl ?? store.get("aem:target") ?? "");
function setAemUrl(v) {
  v = v.trim();
  review.state.aemUrl = v || void 0;
  docRef.meta = { ...docRef.meta ?? {}, aemUrl: v || void 0 };
  store.set("aem:target", v);
  save();
  renderSide();
}
async function sendToAem() {
  if (published !== "published") {
    toast(published === "older" ? "A newer version is already published. This one is not sent." : "Approve did not finish. main does not have this text. Click Finish approve first.", "err");
    return;
  }
  const rawMain = `https://raw.githubusercontent.com/${REPO}/${MAIN}/content/${slug2}/guideline.json`;
  try {
    await navigator.clipboard.writeText(rawMain);
  } catch {
  }
  const url = aemUrl();
  if (!/^https:\/\//.test(url)) {
    tab = "aem";
    document.body.classList.add("drawer-open");
    renderSide();
    toast("Add the AEM page link first (AEM tab). It is saved in the article.", "err");
    return;
  }
  window.open(url, "_blank", "noopener");
  toast("The AEM page is open. The article link is copied. In the extension, paste the article link and click Send. The extension sets Uploaded.", "ok");
}
function renderAem(p) {
  const stage = review.state.status ?? "draft";
  const ready = stage === "approved" || stage === "uploaded";
  const link2 = (text, href) => {
    const a = h2("a", "", text);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
  };
  const line = (...n) => {
    const d = h2("div", "aem-line");
    d.append(...n);
    return d;
  };
  p.append(h2("h5", "", "Status"), h2("p", "", ready ? "Approved in GitHub. Ready for AEM." : `Not ready yet. The article is "${STATUS2[stage]}". The editor approves first.`));
  if (ready) {
    const fc = finalCheck2;
    const t = !fc || fc.state === "none" || fc.state === "pending" ? "Final check is running." : fc.state === "success" ? "Final check passed." : fc.state === "failure" ? `Final check did not pass. ${fc.description}` : "Final check: no result.";
    const q = h2("p", "muted", t);
    if (fc?.url && fc.state === "failure") {
      q.append(" ");
      q.append(link2("Report", fc.url));
    }
    p.append(q);
  }
  p.append(h2("h5", "", "Send to AEM (the editor)"));
  const rawMain = `https://raw.githubusercontent.com/${REPO}/${MAIN}/content/${slug2}/guideline.json`;
  const target = aemUrl();
  const copyRow = (label, value, off) => {
    const row2 = h2("div", "aem-copy");
    row2.append(h2("span", "", label));
    const b = btn2("Copy", async () => {
      try {
        await navigator.clipboard.writeText(value);
        toast(`Copied: ${label}`, "ok");
      } catch {
        toast(`Could not copy. Select it: ${value}`, "err");
      }
    }, "small");
    if (off) {
      b.disabled = true;
    }
    row2.append(b);
    return row2;
  };
  const targetIn = h2("input", "jirakey");
  targetIn.placeholder = "AEM page link: paste it once. It is saved in the article.";
  targetIn.value = target;
  targetIn.addEventListener("change", () => setAemUrl(targetIn.value));
  p.append(
    h2("p", "muted", ready ? "Click Send to AEM in the bar. It opens the AEM page and copies the article link. In the extension, paste the article link and click Send. The AEM link comes from the article." : "Save the AEM page link now. After Approve, the editor clicks Send to AEM."),
    copyRow("1. Source: the approved article in GitHub", rawMain, false),
    copyRow("2. Target: the AEM page that will be overwritten", target, !/^https:\/\//.test(target)),
    targetIn
  );
  if ($("#role").value === "editor" && stage === "approved") {
    p.append(
      h2("h5", "", "The extension did not set the status?"),
      h2("p", "muted", "The extension sets Uploaded by itself after a good send, when it has a GitHub token. If it did not, set it here."),
      btn2("Mark uploaded here", async () => {
        if (await gateOk()) void sign("uploaded", "uploaded");
      }, "small")
    );
  }
  p.append(h2("h5", "", "Approved content in GitHub (main)"));
  const rawBase2 = `https://raw.githubusercontent.com/${REPO}/${MAIN}/content/${slug2}`;
  p.append(
    line(link2("Content (guideline.json)", `${rawBase2}/guideline.json`)),
    line(link2("Text (guideline.md)", `${rawBase2}/guideline.md`)),
    line(link2("Images folder", `https://github.com/${REPO}/tree/${MAIN}/content/${slug2}/images`))
  );
}
var title = () => model.pageTitle ?? model.component;
var approvedAt = () => (review.state.signoffs ?? []).filter((s) => s.action === "approved").pop()?.time;
var lastSign = (role) => (review.state.signoffs ?? []).filter((s) => s.role === role).pop();
function statusCard() {
  const st = review.state.status ?? "draft", ed = lastSign("editor");
  const ch = changesVsBaseline();
  const acc = ch.some((c) => /^Accessibility/i.test(c.f.section));
  const img = review.history.some((x) => x.kind === "image");
  const warn = findings.filter((f) => f.severity === "warning").length;
  const after = (...s) => s.includes(st);
  return [
    `[GitHub] ${title()} \xB7 ${review.state.jira || "no Jira key yet"}`,
    `Designer       ${st === "draft" ? "\u270F\uFE0F writing" : st === "designer" ? "\u23F3 deciding on suggestions" : "\u2705 done"}`,
    `Checks         ${openCounts().err ? `\u274C ${openCounts().err} to fix` : `\u2705 0 errors \xB7 ${warn} hints`}`,
    `UX writer      ${st === "writer" ? "\u23F3 checking the text" : st === "draft" ? "\u2014 not asked yet" : "\u2705 done"}`,
    `Accessibility  ${acc ? "\u23F3 needed (section changed)" : "\u2014 not needed (section not changed)"}`,
    `Images         ${img ? "\u23F3 needed (images changed)" : "\u2014 not needed (images not changed)"}`,
    `Editor         ${after("approved", "uploaded") ? `\u2705 ${ed?.name ?? ""} approved` : st === "editor" ? "\u23F3 reviewing the page" : "\u2014 waits for the designer"}`,
    `AEM            ${st === "uploaded" ? "\u{1F680} uploaded" : st === "approved" ? "\u23F3 ready to upload" : "\u2014 not yet"}`
  ].join("\n");
}
function signLine(s) {
  const acc = review.suggestions.filter((x) => x.status === "accepted").length, rej = review.suggestions.filter((x) => x.status === "rejected").length;
  const at2 = when(s.time);
  switch (s.action) {
    case "sent":
    case "to-writer":
      return `[GitHub] \u{1F4E8} Sent to UX writer by ${s.name} \xB7 ${at2}`;
    case "returned":
      return `[GitHub] \u21A9 Returned to designer by ${s.name} \xB7 ${opens().length} open suggestions \xB7 ${at2}`;
    case "to-editor":
      return `[GitHub] \u{1F4E8} Sent to editor by ${s.name} \xB7 ${acc + rej} suggestions decided (${acc} accepted, ${rej} rejected) \xB7 ${at2}`;
    case "back":
      return `[GitHub] \u21A9 Sent back to designer by ${s.name} \xB7 ${at2}`;
    case "approved":
      return `[GitHub] \u2705 Approved by ${s.name}. The article is done in GitHub \xB7 ${at2}`;
    case "uploaded":
      return `[GitHub] \u{1F680} Uploaded to AEM by ${s.name} \xB7 ${at2}`;
    default:
      return `[GitHub] ${s.action} by ${s.name} \xB7 ${at2}`;
  }
}
var STATUS2 = { draft: "Draft", writer: "With UX writer", designer: "With designer", editor: "In editor review", approved: "Approved", uploaded: "In AEM" };
var STATUS_HINT = { draft: "Work in progress. Not sent to anyone yet.", writer: "The UX writer is reviewing the text.", designer: "The designer decides on the suggestions.", editor: "The editor is reviewing the article.", approved: "Approved by the editor. Ready to upload to AEM.", uploaded: "Uploaded to AEM." };
var LEGACY = { review: "writer", changes: "designer", ready: "editor", shipped: "approved" };
async function sign(action, status) {
  if (action === "approved" && !may("approve")) {
    toast("Only the editor can approve.", "err");
    return;
  }
  if (!$("#name").value.trim()) {
    $("#name").focus();
    $("#saved").textContent = "Type your name first";
    return;
  }
  const who2 = me(), prevStatus = review.state.status, n0 = review.state.signoffs?.length ?? 0;
  if (action === "approved") {
    await approve();
    return;
  }
  try {
    (review.state.signoffs ??= []).push({ role: $("#role").value, name: who2, action, time: now() });
    review.state.status = status;
    const said = { "assign-designer": "assigned to designer", "assign-writer": "assigned to UX writer", "assign-editor": "assigned to editor", "assign-back": "taken back", sent: "sent to UX writer", "to-writer": "sent to UX writer", "to-editor": "sent to editor", returned: "returned to designer", back: "sent back to designer", approved: "approved", uploaded: "marked uploaded to AEM" };
    await commitVersion(`${title()}: ${said[action] ?? action} by ${who2}`);
  } catch (e) {
    review.state.signoffs = (review.state.signoffs ?? []).slice(0, n0);
    review.state.status = prevStatus;
    saveFailed(e);
    return;
  }
  logAct(ACT_LABEL[action] ?? action);
  if (status === "approved") {
    finalCheck2 = null;
    pollFinalCheck();
  }
  const handoff = (status === "editor" || status === "approved" || status === "uploaded") && action !== "assign-back";
  if (handoff) {
    tab = status === "approved" ? "aem" : "checks";
    document.body.classList.add("drawer-open");
  } else toast(`${status === "writer" ? "Sent to the UX writer" : "Sent to the designer"}. Saved to GitHub. No Jira comment needed yet.`, "ok");
  renderPage();
  renderSide();
  renderBar();
}
async function approve() {
  if (!may("approve")) {
    toast("Only the editor can approve.", "err");
    return;
  }
  const left = notFinished();
  if (left.length) {
    toast(`Not approved. Finish first: ${left.join("; ")}.`, "err");
    return;
  }
  if (!getToken()) {
    toast("Connect GitHub first.", "err");
    return;
  }
  try {
    if (dirty) await commitVersion(`${title()}: saved before approval by ${me()}`);
    const target = targetBranch();
    if (await dispatch("approve.yml", { slug: slug2, ref: target })) {
      toast("GitHub is checking and publishing. About a minute.", "busy");
      pollApprove(Date.now() - 6e4);
      return;
    }
    toast("Publishing\u2026", "busy");
    await mergeToMain(target, `Publish ${title()} ${toDisplayVersion(version)}`);
    const n0 = review.state.signoffs?.length ?? 0, prev = review.state.status;
    (review.state.signoffs ??= []).push({ role: "editor", name: me(), action: "approved", time: now() });
    review.state.status = "approved";
    try {
      await commitVersion(`${title()}: approved by ${me()}`);
      await mergeToMain(target, `${title()} ${toDisplayVersion(version)}: approved`);
    } catch (e) {
      review.state.signoffs = review.state.signoffs.slice(0, n0);
      review.state.status = prev;
      throw e;
    }
    published = "published";
    logAct(ACT_LABEL.approved ?? "approved");
    finalCheck2 = null;
    pollFinalCheck();
    tab = "aem";
    document.body.classList.add("drawer-open");
    renderPage();
    renderSide();
    renderBar();
    toast("Approved. The article is published on main.", "ok");
  } catch (e) {
    saveFailed(new Error(`Not approved. ${e.message}`));
  }
}
function pollApprove(since, round = 0) {
  setTimeout(async () => {
    const run = (await runsOf("approve.yml", 1))[0];
    if (run && Date.parse(run.created) >= since && run.status === "completed") {
      if (run.conclusion === "success") {
        store.set(draftKey(), "");
        dirty = false;
        await load(slug2, version);
        toast("Approved. The article is published on main.", "ok");
      } else toast("Not approved. GitHub stopped it.", "err", { href: run.url, text: "See why" });
      return;
    }
    if (round < 40) pollApprove(since, round + 1);
    else toast("No answer from GitHub after 4 minutes.", "err");
  }, 6e3);
}
var STAGE_OF_ROLE = { designer: "designer", writer: "writer", editor: "editor" };
var amenu = h2("div", "rolemenu amenu");
amenu.hidden = true;
amenu.setAttribute("role", "menu");
document.body.append(amenu);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    amenu.hidden = true;
    document.querySelectorAll(".v4-pop").forEach((x) => x.hidden = true);
  }
});
document.addEventListener("click", (e) => {
  if (!amenu.hidden && !e.target.closest(".amenu, .assign")) amenu.hidden = true;
});
function openAssignMenu(anchor) {
  if (!amenu.hidden) {
    amenu.hidden = true;
    return;
  }
  const mine = $("#role").value;
  amenu.replaceChildren();
  const next = nextRole();
  for (const r2 of ["designer", "writer", "editor"].filter((x) => x !== mine).sort((a) => a === next ? -1 : 1)) {
    const b = h2("button", "", `${ROLE_NAMES[r2]}${personOf(r2) ? `: ${personOf(r2)}` : ""}${r2 === next ? "  (next)" : ""}`);
    b.setAttribute("role", "menuitem");
    b.addEventListener("click", () => {
      amenu.hidden = true;
      void assignWithBox(r2);
    });
    amenu.append(b);
  }
  amenu.append(h2("hr"));
  const back = h2("button", "", "Back to me");
  back.setAttribute("role", "menuitem");
  back.title = `The task comes back to you (${ROLE_NAMES[mine]})`;
  back.addEventListener("click", () => {
    amenu.hidden = true;
    void assignTo(mine, true);
  });
  amenu.append(back);
  const r = anchor.getBoundingClientRect();
  amenu.style.position = "fixed";
  amenu.style.left = Math.max(8, Math.min(r.left, innerWidth - 200)) + "px";
  amenu.style.bottom = innerHeight - r.top + 6 + "px";
  amenu.style.right = "auto";
  amenu.style.top = "auto";
  amenu.hidden = false;
  amenu.querySelector("button")?.focus();
}
var personOf = (r) => {
  const l = membersLike(team2, r)[0];
  return l ? team2.people?.[l.toLowerCase()] || l : "";
};
function nextRole() {
  const stage = stageRole(String(review.state.status ?? "draft"));
  if (stage === "writer" || stage === "editor") return "designer";
  return (review.state.signoffs ?? []).some((x) => x.action === "assign-writer") ? "editor" : "writer";
}
function assignWithBox(role) {
  return new Promise((done2) => {
    const d = document.createElement("dialog");
    d.className = "gate v4-assign";
    const to = membersLike(team2, role);
    const sel = h2("select");
    for (const l of to) sel.add(new Option(team2.people?.[l.toLowerCase()] || l, l));
    const left = [...notFinished(), ...opens().length ? [`${opens().length} open suggestion${opens().length === 1 ? "" : "s"}`] : []];
    const note = h2("textarea");
    note.rows = 2;
    note.placeholder = "Note for them (optional)";
    note.setAttribute("aria-label", "Note");
    const end = (go) => {
      d.close();
      d.remove();
      if (!go) {
        done2();
        return;
      }
      review.state.assignee = sel.value || void 0;
      review.state.note = note.value.trim() || void 0;
      void assignTo(role, false).then(done2);
    };
    d.append(h2("h3", "", `Give to ${ROLE_NAMES[role]}`));
    d.append(to.length ? sel : h2("p", "v4-warn", noticeText(role, [], ROLE_NAMES[role])));
    if (left.length) d.append(h2("p", "v4-warn", `Not finished: ${left.join("; ")}.`));
    const row2 = h2("div", "row");
    row2.append(btn2("Cancel", () => end(false), "small"), btn2("Assign", () => end(true), "small primary"));
    d.append(note, row2);
    d.addEventListener("cancel", () => end(false));
    document.body.append(d);
    d.showModal();
  });
}
async function autoRole() {
  team2 = await fetch(`${rawBase(MAIN)}/content/team.json?t=${Date.now()}`).then((x) => x.ok ? x.json() : {}).catch(() => ({}));
  applyRole();
}
function renameRoles() {
  for (const r of ROLES) ROLE_NAMES[r] = labelOf(team2, r);
  STATUS2.writer = `With ${ROLE_NAMES.writer}`;
  STATUS2.designer = `With ${ROLE_NAMES.designer}`;
  STATUS2.editor = `In ${ROLE_NAMES.editor} review`;
  document.querySelectorAll("#rolemenu [data-role]").forEach((b) => b.textContent = ROLE_NAMES[b.dataset.role]);
  document.querySelectorAll("#role option").forEach((o) => o.textContent = ROLE_NAMES[o.value]);
}
function applyRole() {
  renameRoles();
  const mine = myRoles();
  const sel = $("#role");
  const picked = store.get("v4role"), turn = model ? stageRole(String(review.state.status ?? "draft")) : void 0;
  const role = viewAs || (mine.includes(picked) ? picked : turn && mine.includes(turn) ? turn : mine[0]) || "designer";
  sel.value = role;
  store.set("role", role);
  $("#name").value = team2.people?.[ghLogin.toLowerCase()] || ghLogin;
  $("#suggest").checked = role === "writer";
  syncRoleChip();
}
async function assignTo(role, back) {
  const to = STAGE_OF_ROLE[role];
  const prev = review.state.status ?? "draft";
  if (prev === to || (LEGACY[prev] ?? prev) === to) {
    toast(`It is already with the ${ROLE_NAMES[role]}.`, "ok");
    return;
  }
  const entry = { key: "", label: "Assigned", section: "", old: STATUS2[prev] ?? prev, new: `${STATUS2[to]} (${ROLE_NAMES[role]})`, author: me(), time: now(), kind: "assign" };
  review.history.push(entry);
  await sign(back ? "assign-back" : `assign-${role}`, to);
  if (review.state.status !== to) {
    review.history = review.history.filter((x) => x !== entry);
    return;
  }
  if (back) {
    toast(`Taken back. The task is with you (${ROLE_NAMES[role]}). Saved to GitHub.`, "ok");
    return;
  }
  const sent = await notifyAssignee(role, STATUS2[prev] ?? prev, STATUS2[to]);
  const warn = role === "editor" ? [opens().length ? `${opens().length} suggestion${opens().length === 1 ? " is" : "s are"} still open.` : "", openCounts().err ? `The check shows ${openCounts().err} error${openCounts().err === 1 ? "" : "s"}.` : ""].filter(Boolean).join(" ") : "";
  toast(`Assigned to the ${ROLE_NAMES[role]}. ${sent}${warn ? " Note: " + warn : ""}`, sent.startsWith("No email") ? "err" : "ok");
}
async function notifyAssignee(role, from, toStatus) {
  const summary = [`Changes: ${review.history.filter((x) => x.kind !== "assign").length}`, `Open suggestions: ${opens().length}`, `Check: ${review.state.lastCheck ? `${openCounts().err} errors` : "not run yet"}`, ...review.state.note ? [`Note: ${review.state.note}`] : []].join(" \xB7 ");
  const all = membersLike(team2, role).filter((x) => /^[A-Za-z0-9-]+$/.test(x));
  const chosen = review.state.assignee && all.some((x) => x.toLowerCase() === review.state.assignee.toLowerCase()) ? review.state.assignee : "";
  const logins = chosen ? [chosen] : all;
  const inputs = { event: "assign", guideline: title(), slug: slug2, version: toDisplayVersion(version), role, from, to: toStatus, by: me(), link: `${location.origin}${location.pathname}#/${version}/${slug2}`, summary };
  try {
    try {
      await dispatchNotify(chosen ? { ...inputs, to_user: chosen } : inputs);
    } catch (e) {
      if (!/to_user|Unexpected inputs/i.test(e.message)) throw e;
      await dispatchNotify(inputs);
    }
    return noticeText(role, logins, ROLE_NAMES[role]);
  } catch (e) {
    return `${await notifyAssigneeComment(role, from, toStatus)} (The bot job did not start: ${e.message}.)`;
  }
}
async function notifyAssigneeComment(role, from, toStatus) {
  try {
    const team3 = await fetch(`${rawBase(MAIN)}/content/team.json?t=${Date.now()}`).then((r) => r.ok ? r.json() : {}).catch(() => ({}));
    const logins = membersLike(team3, role).filter((x) => /^[A-Za-z0-9-]+$/.test(x));
    if (!logins.length) return `No email: add the GitHub name of the ${ROLE_NAMES[role]} to content/team.json.`;
    const tokenUser = await whoami().catch(() => "");
    const others = logins.filter((l) => l.toLowerCase() !== tokenUser.toLowerCase());
    if (!others.length) return `No email: the token belongs to ${tokenUser}, the same person as the ${ROLE_NAMES[role]}. GitHub does not email you about your own action. Assign with another GitHub account's token.`;
    const link2 = `${location.origin}${location.pathname}#/${version}/${slug2}`;
    const issue = await taskIssue(`${title()} ${toDisplayVersion(version)} \xB7 tasks`, `Hand-offs for **${title()}** version ${toDisplayVersion(version)}. Open it in Guideline Studio: ${link2}`);
    const lastEdit2 = [...review.history].reverse().find((x) => x.kind !== "assign");
    const lc = review.state.lastCheck;
    const body = [
      `${logins.map((l) => "@" + l).join(" ")} **${title()} ${toDisplayVersion(version)}** is assigned to you as **${ROLE_NAMES[role]}**.`,
      ``,
      `- **From:** ${me()} (${ROLE_NAMES[$("#role").value] ?? ""})`,
      `- **What:** ${from} \u2192 ${toStatus}`,
      `- **Open it:** ${link2}`,
      ``,
      `**Summary**`,
      `- Changes in this version: ${review.history.filter((x) => x.kind !== "assign").length}${lastEdit2 ? ` (last: ${lastEdit2.label} in ${lastEdit2.section || "the page"}, by ${lastEdit2.author})` : ""}`,
      `- Open suggestions: ${opens().length}`,
      `- Check: ${lc ? `run by ${lc.by} on ${when(lc.time)}, ${lcErr(lc)} errors` : "not run yet"}`
    ].join("\n");
    await commentIssue(issue.number, body);
    return `Notice posted on the task issue for ${others.map((l) => "@" + l).join(", ")}. GitHub emails them.`;
  } catch (e) {
    const m = e.message;
    const hint = /not accessible|403|Resource/i.test(m) ? " Add Issues: Read and write to your GitHub token." : "";
    return `No email: ${m}.${hint}`;
  }
}
function renderBar() {
  if (!model) return;
  syncVerChip();
  const raw = review.state.status ?? "draft", st = LEGACY[raw] ?? raw, role = $("#role").value;
  const pill = $("#status");
  pill.textContent = version ? STATUS2[st] : "";
  pill.className = version ? `pill ${st}` : "pill published";
  pill.hidden = !version;
  pill.title = version ? `Status: ${STATUS_HINT[st] ?? STATUS2[st]}` : "";
  const lc = review.state.lastCheck, mark = $("#checkbadge"), stale = checkIsStale();
  queueMicrotask(() => {
    mark.hidden = !mark.textContent || !version;
  });
  const nice = (x) => new Date(x).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const setMark = (cls, icon2, text, title2) => {
    mark.className = `checkbadge ${cls}`;
    mark.innerHTML = text ? `${svg(icon2, 16)}<span>${esc3(text)}</span>` : "";
    mark.title = title2;
  };
  const n = lc ? openCounts().err : 0;
  if (aiState.phase === "running") setMark("none", "sparkles", "AI check running", "Claude is checking the article. About a minute.");
  else if (!lc && review.state.dismissed) setMark("none", "minus", "Check dismissed", `Dismissed ${when(review.state.dismissed.time)}. Click Run check to check again.`);
  else if (!lc && aiReport) setMark("pass", "sparkles", "AI checked", `The AI check ran ${when(aiReport.time)}: ${aiReport.errors} errors, ${aiReport.hints} hints. Click to see the report.`);
  else if (!lc) setMark("none", "", "", "");
  else if (stale && !lc.skipped) setMark("none", "replace", "Check again", "The text changed after the last check. Click Run check.");
  else if (lc.skipped) setMark("skipped", "userCheck", "Checked by hand", `${lc.by} checked the article by hand (${nice(lc.time)}).`);
  else if (n === 0) setMark("pass", "checkCircle", "Check passed", `Checked by ${lc.by}, ${nice(lc.time)}. Click to see the report.`);
  else setMark("fail", "alert", `${n} error${n === 1 ? "" : "s"}`, `${countTitle(openCounts())}. Click to see them.`);
  const c = $("#commit");
  c.disabled = !dirty;
  c.textContent = dirty ? "Save" : "Saved";
  c.title = branch === MAIN ? "Save: the first save creates this version on GitHub" : `Save to ${branch} on GitHub`;
  $("#undo").disabled = !undoStack.length || locked();
  $("#redo").disabled = !redoStack.length || locked();
  const cl = $("#commitlink");
  if (!cl.querySelector("svg")) {
    cl.innerHTML = svg("history", 20);
    cl.setAttribute("aria-label", "Saved versions (commits) on GitHub");
  }
  cl.href = `https://github.com/${REPO}/commits/${encodeURI(branch)}`;
  cl.title = `Saved versions (commits) on ${branch}`;
  document.querySelector("#assignbtn")?.remove();
  const a = $("#actions");
  a.replaceChildren();
  const add = (text, fn, cls, off = "") => {
    const b = btn2(text, fn, cls);
    if (off) {
      b.disabled = true;
      b.title = off;
    }
    a.append(b);
  };
  const stage = st in LEGACY ? LEGACY[st] : st;
  if (stage === "editor" && may("approve")) add("Approve", async () => {
    if (await gateOk()) void approve();
  }, "ok", opens().length ? "Open suggestions are still waiting" : "");
  if (stage === "approved" && may("approve") && published === "unfinished") {
    pill.textContent = "Approve did not finish";
    add("Finish approve", () => {
      void approve();
    }, "primary");
  }
  if (stage === "approved" && may("send") && published === "published") add("Send to AEM", async () => {
    if (await gateOk()) void sendToAem();
  }, "primary");
  if (published === "older" && stage === "approved") pill.textContent = "A newer version is published";
  {
    let sc = document.querySelector("#sugcount");
    if (!sc) {
      sc = btn2("", () => {
        const f = opens()[0];
        if (!f) return;
        tab = "history";
        document.body.classList.add("drawer-open");
        renderSide();
        jump(f.key);
      }, "v3-sugcount");
      sc.id = "sugcount";
      $("#checkbadge").after(sc);
    }
    const n2 = opens().length;
    sc.hidden = !n2 || !version;
    sc.textContent = `${n2} open suggestion${n2 === 1 ? "" : "s"}`;
    sc.title = "Click to go to the first open suggestion";
  }
  const mineNow = may("edit") || may("suggest");
  document.querySelector("#v4away")?.remove();
  if (viewAs) {
    const b = h2("div", "v4-away");
    b.id = "v4away";
    b.append(h2("span", "", `You see it as ${ROLE_NAMES[viewAs]}. Look only.`), btn2("Stop", () => {
      viewAs = "";
      applyRole();
      renderPage();
      renderBar();
      renderSide();
    }, "small"));
    $("#bar").before(b);
  }
  const hadIt = amAdmin() || (review.state.signoffs ?? []).some((x) => x.role === roleNow());
  if (version && !locked() && !viewAs && !mineNow && may("assign") && hadIt) {
    const b = h2("div", "v4-away");
    b.id = "v4away";
    const holder = stageRole(String(stage));
    b.append(h2("span", "", `It is with the ${ROLE_NAMES[holder]} now. You can read it.`), btn2("Take it back", () => {
      void assignTo(roleNow(), true);
    }, "small"));
    $("#bar").before(b);
  }
  if (version && !locked() && may("assign") && (mineNow || amAdmin())) {
    const asg = btn2("Assign \u25BE", () => openAssignMenu(asg), "assign");
    asg.id = "assignbtn";
    asg.title = "Assign this version to a role, or take it back";
    asg.setAttribute("aria-haspopup", "true");
    $("#status").before(asg);
  }
  if (version && may("delete")) {
    const del = btn2("Delete", () => {
      void deleteVersion();
    }, "delete");
    del.insertAdjacentHTML("afterbegin", svg("trash", 16));
    a.append(del);
  }
  if (stage === "uploaded" && may("approve")) add("Start a new update", () => {
    review.state.status = "draft";
    renderPage();
    renderBar();
    renderSide();
    save();
  }, "");
}
async function deleteVersion() {
  const name = `${title()} ${toDisplayVersion(version)}`, target = targetBranch();
  if (!await confirmBox(`Delete ${name}?`, "A backup starts first. Then this version is removed from GitHub and its task is closed. The published text stays.", "Delete")) return;
  try {
    if (await branchExists(target)) {
      if (!await dispatch("backup.yml")) {
        if (!await confirmBox("No backup is possible yet", "The backup job is not on main. Delete without a backup?", "Delete without backup")) return;
      } else toast("Backing up before the delete. About a minute.", "busy"), await new Promise((ok) => setTimeout(ok, 45e3));
      await deleteBranch(target);
    }
    const issue = await findIssue(`${name} \xB7 tasks`);
    if (issue && issue.state === "open") await closeIssue(issue.number);
    store.set(draftKey(), "");
    dirty = false;
    location.hash = "#/";
    toast(`${name} is deleted.`, "ok");
  } catch (e) {
    toast(`Not deleted. ${e.message}`, "err");
  }
}
var page = $("#page");
page.addEventListener("focusin", (e) => {
  const el = e.target.closest("[data-key][contenteditable=true]");
  if (!el) return;
  before = serialize(el, F.get(el.dataset.key).kind);
  selKey = el.dataset.key;
  typingOrig.delete(selKey);
  flag();
  if (tab === "changes") renderSide();
});
page.addEventListener("focusout", (e) => {
  const el = e.target.closest("[data-key][contenteditable=true]");
  if (!el) return;
  const f = F.get(el.dataset.key);
  const after = serialize(el, f.kind);
  if (after !== before) commit(f.key, after);
  else el.classList.toggle("empty", !after);
});
page.addEventListener("input", (e) => e.target.closest?.("[data-key]")?.classList.remove("empty"));
var typingTimer = 0;
var typingOrig = /* @__PURE__ */ new Map();
function typingStep(el) {
  clearTimeout(typingTimer);
  const f = F.get(el.dataset.key);
  if (!f || readOnly() || suggesting() || !el.isConnected) return;
  const val = serialize(el, f.kind);
  if (val === f.get()) return;
  if (!typingOrig.has(f.key)) typingOrig.set(f.key, f.get());
  undoStack.push(lastSnap || snap());
  if (undoStack.length > UNDO_STEPS) undoStack.shift();
  redoStack = [];
  f.set(val);
  lastSnap = snap();
  renderBar();
  save();
}
page.addEventListener("input", (e) => {
  const el = e.target.closest?.("[data-key][contenteditable=true]");
  if (!el) return;
  clearTimeout(typingTimer);
  typingTimer = window.setTimeout(() => typingStep(el), 1e3);
});
document.addEventListener("keydown", (e) => {
  if (onLanding || !(e.metaKey || e.ctrlKey) || e.altKey) return;
  const k = e.key.toLowerCase(), isUndo = k === "z" && !e.shiftKey, isRedo = k === "z" && e.shiftKey || k === "y" && e.ctrlKey && !e.metaKey;
  if (!isUndo && !isRedo) return;
  const t = e.target;
  if (t.closest?.("input, textarea, select, dialog, .textdlg")) return;
  const ed = t.closest?.("[data-key][contenteditable=true]");
  if (ed && suggesting()) return;
  e.preventDefault();
  if (ed) typingStep(ed);
  if (isUndo) undo();
  else redo();
});
page.addEventListener("keydown", (e) => {
  const el = e.target.closest("[data-key][contenteditable=true]");
  if (!el) return;
  if (e.key === "Escape") {
    el.blur();
  }
  if (e.key === "Enter" && F.get(el.dataset.key).kind !== "html") {
    e.preventDefault();
    el.blur();
  }
});
page.addEventListener("paste", (e) => {
  if (!e.target.closest("[contenteditable=true]")) return;
  e.preventDefault();
  document.execCommand("insertText", false, e.clipboardData?.getData("text/plain") ?? "");
});
page.addEventListener("click", (e) => {
  const t = e.target;
  const act = t.closest("[data-act]");
  if (t.closest(".v3-guide, .v3-start, .v3-next, .v3-banner, .v3-more, .v3-i")) return;
  if (act) {
    if (act.dataset.act === "reply" || act.dataset.act === "reason") return void noteOnSuggestion(act.dataset.id, act.dataset.act);
    if (act.dataset.act === "edit") return editSuggestion(act.dataset.id);
    if (act.dataset.act === "cancel") return cancelSuggestion(act.dataset.id);
    return decide(act.dataset.id, act.dataset.act === "accept");
  }
  const a = t.closest("a");
  if (a && t.closest("[contenteditable=true]")) e.preventDefault();
  const ins = t.closest(".ins");
  if (ins) {
    openPicker(JSON.parse(ins.dataset.t), ins.classList.contains("sec") ? "Next step" : "Elements");
    return;
  }
  const blk = t.closest("#content [data-bid]");
  if (blk) {
    if (blk.dataset.bid !== selBid) selectBlock(blk.dataset.bid);
    return;
  }
  const hd = t.closest('#content [data-key$=":title"]');
  const sec = hd?.closest("[data-sid]");
  if (sec) {
    if (sec.dataset.sid !== selSid) selectSection(sec.dataset.sid);
    return;
  }
  if (t.closest("#content")) clearSel();
});
var pickFor = "";
var findImage = (id) => {
  let hit;
  const walk = (bs) => bs.forEach((b) => {
    if (b.id === id) hit = b;
    if (b.type === "columns") b.columns.forEach(walk);
  });
  model.sections.forEach((s) => walk(s.blocks));
  return hit;
};
async function upload(id, file) {
  const b = findImage(id);
  if (!b || !file) return;
  if (file.type !== "image/png") {
    $("#saved").textContent = "Use a PNG file";
    return;
  }
  const oldFile = imageFile(b);
  const base = file.name.replace(/[\\/]/g, "-").replace(/\.png$/i, "").trim() || "picture";
  const used = new Set(imagesOf(model).filter((x) => x !== b).map((x) => imageFile(x)));
  let fname = `${base}.png`;
  for (let i = 2; used.has(`images/${fname}`); i++) fname = `${base} ${i}.png`;
  b.file = fname;
  const name = fname;
  const path = `content/${slug2}/${imageFile(b)}`;
  const oldPath = `content/${slug2}/${oldFile}`;
  const oldUrl = pending.get(oldPath) ? "" : `${rawBase(branch)}/${oldPath}`;
  if (oldPath !== path) pending.delete(oldPath);
  setPending(path, { b64: toBase64(await file.arrayBuffer()), url: URL.createObjectURL(file) });
  const f = F.get(`${id}:caption`);
  review.history.push({ key: `${id}:caption`, label: "Image", section: f.section, old: oldUrl, new: name, author: me(), time: now(), kind: "image" });
  changed();
}
$("#file").addEventListener("change", (e) => {
  const inp = e.target;
  upload(pickFor, inp.files?.[0]);
  inp.value = "";
});
page.addEventListener("dragover", (e) => {
  const box = e.target.closest(".imgbox");
  if (box) {
    e.preventDefault();
    box.classList.add("drop");
  }
});
page.addEventListener("dragleave", (e) => e.target.closest(".imgbox")?.classList.remove("drop"));
page.addEventListener("drop", (e) => {
  const box = e.target.closest(".imgbox");
  if (!box) return;
  e.preventDefault();
  box.classList.remove("drop");
  if (!locked()) upload(box.dataset.img, e.dataTransfer?.files[0]);
});
$("#tools").addEventListener("mousedown", (e) => {
  const b = e.target.closest("[data-cmd]");
  if (!b) return;
  e.preventDefault();
  const el = document.activeElement?.closest("[data-key][contenteditable=true]");
  if (!el) return;
  const kind = F.get(el.dataset.key).kind;
  if (kind === "plain" || kind === "inline" && b.dataset.cmd.startsWith("insert")) return;
  if (b.dataset.cmd === "link") {
    const url = window.prompt("Link address (https://\u2026). Leave empty to remove the link.");
    if (url === null) return;
    if (!url.trim()) document.execCommand("unlink");
    else if (/^https?:\/\//i.test(url.trim())) document.execCommand("createLink", false, url.trim());
  } else document.execCommand(b.dataset.cmd);
});
$("#checkbadge").addEventListener("click", () => {
  tab = "checks";
  document.body.classList.add("drawer-open");
  renderSide();
});
$("#drawerBtn").addEventListener("click", () => document.body.classList.toggle("drawer-open"));
$("#drawerClose").addEventListener("click", () => document.body.classList.remove("drawer-open"));
document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "p" || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t.closest?.("[contenteditable=true], input, textarea, select, dialog")) return;
  if (onLanding) return;
  e.preventDefault();
  document.body.classList.toggle("drawer-open");
  if (document.body.classList.contains("drawer-open")) renderSide();
  schedulePlace();
});
$("#hints").addEventListener("change", (e) => document.body.classList.toggle("no-hints", !e.target.checked));
$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab]");
  if (!b) return;
  tab = b.dataset.tab;
  store.set("tab", tab);
  renderSide();
});
var TOOL_ICON = { bold: "bold", italic: "italic", underline: "underline", superscript: "superscript", subscript: "subscript", insertUnorderedList: "bullets", insertOrderedList: "numbers", link: "link" };
document.querySelectorAll("#tools [data-cmd]").forEach((b) => {
  const i = TOOL_ICON[b.dataset.cmd];
  if (i) {
    b.innerHTML = svg(i, 20);
    b.setAttribute("aria-label", b.title);
  }
});
$("#undo").innerHTML = svg("undo", 20);
$("#redo").innerHTML = svg("redo", 20);
var selBid = "";
var selSid = "";
var KIND_LABEL = { title: "Title", text: "Text", image: "Image", table: "Table", "message-strip": "Message Strip", info: "Info box", columns: "Columns", "when-to-use": "Do / Don't" };
var chip = h2("div", "blkchip");
chip.hidden = true;
var grip = h2("span", "grip");
grip.innerHTML = svg("grip", 14);
grip.draggable = true;
grip.title = "Drag to move";
var chipBtn = h2("button", "chipbtn");
chipBtn.type = "button";
chipBtn.title = "Actions";
chip.append(grip, chipBtn);
var bar = h2("div", "blkbar");
bar.hidden = true;
bar.setAttribute("role", "toolbar");
bar.setAttribute("aria-label", "Block actions");
var bmenu = h2("div", "rolemenu vermenu blkmenu");
bmenu.hidden = true;
bmenu.setAttribute("role", "menu");
var dropline = h2("div", "dropline");
dropline.hidden = true;
document.body.append(chip, bar, bmenu, dropline);
var selEl = () => {
  const c = $("#content");
  if (!c) return null;
  return selBid ? c.querySelector(`[data-bid="${CSS.escape(selBid)}"]`) : selSid ? c.querySelector(`[data-sid="${CSS.escape(selSid)}"]`) : null;
};
var selBox = () => selEl();
var selFrame = h2("div", "v3-selframe");
selFrame.hidden = true;
document.body.append(selFrame);
function selRect() {
  const el = selBox();
  if (!el) return null;
  if (!selSid) return el.getBoundingClientRect();
  const si = sectionIndex(model, selSid);
  const [a, e] = si >= 0 ? groupRange(model, si) : [0, 0];
  const els = model.sections.slice(a, e).map((x) => document.querySelector(`#content [data-sid="${CSS.escape(x.id)}"]`)).filter((x) => !!x);
  if (!els.length) return el.getBoundingClientRect();
  const rs = els.map((x) => x.getBoundingClientRect());
  const l = Math.min(...rs.map((x) => x.left)), t = Math.min(...rs.map((x) => x.top)), r = Math.max(...rs.map((x) => x.right)), b = Math.max(...rs.map((x) => x.bottom));
  return new DOMRect(l, t, r - l, b - t);
}
var secOf = (bid) => {
  const hit = findBlock(model, bid);
  return hit ? model.sections[hit.si] : null;
};
var secName = (s) => s ? s.noTitle ? "Top of the page" : s.title : "";
function h2Of(sid) {
  let i = sectionIndex(model, sid);
  const secs = model.sections;
  while (i > 0 && (secs[i].titleLevel === "h3" || secs[i].titleLevel === "h4")) i--;
  return secs[i];
}
function clearGuide(again = 2) {
  const gl = document.getElementById("guide");
  if (!gl || gl.hidden) return;
  const r = selRect();
  if (!r) return;
  const need = Math.round(gl.getBoundingClientRect().bottom) + 24 - (r.top - 10);
  if (need > 0) window.scrollBy({ top: -need, behavior: "auto" });
  if (again > 0) requestAnimationFrame(() => clearGuide(again - 1));
}
function selectBlock(bid) {
  selBid = bid;
  selSid = "";
  showSel();
  clearGuide();
  place();
}
function selectSection(sid) {
  selSid = sid;
  selBid = "";
  showSel();
  clearGuide();
  place();
}
function clearSel() {
  selBid = selSid = "";
  showSel();
  if (selKey) {
    selKey = "";
    flag();
    if (tab === "changes") renderSide();
  }
  const ae = document.activeElement;
  if (ae?.closest?.("#content [contenteditable=true]")) ae.blur();
}
function markSel() {
  document.querySelectorAll("#content .selected").forEach((x) => x.classList.remove("selected"));
  const el = selBox();
  document.body.classList.toggle("editing", !!el);
  if (!el) {
    if (selBid || selSid) {
      selBid = selSid = "";
    }
    chip.hidden = bar.hidden = true;
    selFrame.hidden = true;
    return;
  }
  el.classList.add("selected");
  place();
  followSel();
}
function showSel() {
  {
    const g = document.getElementById("guide");
    if (g) fillGuide(g);
  }
  bmenu.hidden = true;
  if (onLanding || !model) {
    chip.hidden = bar.hidden = true;
    return;
  }
  const el = selEl();
  if (!el) {
    selBid = selSid = "";
    markSel();
    if (tab === "image") renderSide();
    return;
  }
  let label = "Section";
  if (selBid) {
    const hit = findBlock(model, selBid);
    label = hit ? KIND_LABEL[hit.block.type] ?? hit.block.type : "Block";
  } else {
    const s = model.sections[sectionIndex(model, selSid)];
    label = s && (s.titleLevel === "h3" || s.titleLevel === "h4") ? "Sub-section" : "Block";
  }
  chipBtn.innerHTML = `<span>${label}</span>${svg("chevron", 14)}`;
  const fresh2 = bar.hidden;
  buildBar();
  if (fresh2) {
    markSel();
    place();
    appear();
  } else {
    glide();
    markSel();
  }
  const img = selBid && findBlock(model, selBid)?.block.type === "image";
  if (img) {
    tab = "image";
    document.body.classList.add("drawer-open");
    renderSide();
  } else if (tab === "image") renderSide();
}
var placing = 0;
function place() {
  const r = selRect();
  if (!r) {
    chip.hidden = bar.hidden = true;
    selFrame.hidden = true;
    return;
  }
  const vh = window.innerHeight - 64;
  const gl = document.getElementById("guide");
  const floor = gl && !gl.hidden ? Math.round(gl.getBoundingClientRect().bottom) + 6 : 0;
  if (selSid) {
    const pad = 10;
    const gb = floor ? floor - 6 : 0;
    const padTop = Math.max(2, Math.min(pad, r.top - gb - 2));
    const top0 = r.top - padTop, bottom = r.bottom + pad;
    const top2 = Math.max(top0, floor ? gb + 2 : 0);
    const cut3 = top0 < (floor ? gb + 2 : 0);
    selFrame.hidden = readOnly() || bottom - top2 < 24;
    selFrame.classList.toggle("cut", cut3);
    selFrame.style.cssText = `left:${Math.round(r.left - pad)}px;top:${Math.round(top2)}px;width:${Math.round(r.width + pad * 2)}px;height:${Math.round(Math.max(0, bottom - top2))}px`;
  } else selFrame.hidden = true;
  const off = r.bottom < 20 || r.top > vh || readOnly();
  chip.hidden = bar.hidden = off;
  if (off) return;
  chip.style.transform = `translate3d(${Math.round(Math.max(4, r.left))}px, ${Math.round(Math.max(4, floor, r.top - 30))}px, 0)`;
  const bh = bar.offsetHeight || 260, bw = bar.offsetWidth || 44;
  const edge = document.body.classList.contains("drawer-open") ? window.innerWidth - 410 : window.innerWidth - 8;
  const op = document.querySelector(".onpage");
  const opr = op && op.offsetParent ? op.getBoundingClientRect() : null;
  const gapMid = opr && opr.left > r.right + bw + 24 ? (r.right + opr.left) / 2 - bw / 2 : r.right + 24;
  const bx = Math.min(r.right + 28, edge - bw);
  const top = Math.min(Math.max(r.top, 12), Math.max(r.top, r.bottom - bh));
  bar.style.transform = `translate3d(${Math.round(bx)}px, ${Math.round(Math.min(top, vh - bh))}px, 0)`;
}
var glideTimer = 0;
function appear() {
  for (const x of [chip, bar]) {
    x.classList.remove("appear");
    void x.offsetWidth;
    x.classList.add("appear");
  }
}
function glide() {
  chip.classList.add("glide");
  bar.classList.add("glide");
  clearTimeout(glideTimer);
  glideTimer = window.setTimeout(() => {
    chip.classList.remove("glide");
    bar.classList.remove("glide");
  }, 220);
}
var schedulePlace = () => {
  if (!placing) placing = requestAnimationFrame(() => {
    placing = 0;
    place();
  });
};
var following = false;
function followSel() {
  if (following) return;
  following = true;
  const tick = () => {
    if (!(selBid || selSid) || onLanding) {
      following = false;
      return;
    }
    place();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
window.addEventListener("scroll", schedulePlace, { passive: true });
window.addEventListener("resize", schedulePlace);
function barBtn(glyph, title2, fn, cls = "") {
  const b = h2("button", cls);
  b.type = "button";
  b.title = title2;
  b.setAttribute("aria-label", title2);
  b.innerHTML = svg(glyph, 20);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    fn();
  });
  return b;
}
function buildBar() {
  bar.replaceChildren();
  if (selBid) {
    const hit = findBlock(model, selBid);
    if (!hit) return;
    const t = hit.block.type;
    bar.append(
      barBtn("add", "Add below", () => openPicker({ after: selBid }, "Elements")),
      h2("hr"),
      barBtn("duplicate", "Duplicate (\u2318D)", () => dupBlock(selBid)),
      barBtn("copy", "Copy (\u2318C)", () => copyBlock(selBid)),
      barBtn("up", "Move up (\u2325\u2191)", () => moveBlk(selBid, "up")),
      barBtn("down", "Move down (\u2325\u2193)", () => moveBlk(selBid, "down"))
    );
    if (t === "image") bar.append(barBtn("image", "Image", () => {
      tab = "image";
      document.body.classList.add("drawer-open");
      renderSide();
    }));
    else if (["text", "title", "info", "message-strip"].includes(t)) bar.append(barBtn("edit", "Edit in the Text dialog (double-click)", () => openTextDialog(blockKey(hit.block))));
    bar.append(barBtn("trash", "Delete (\u21E7\u232B)", () => delBlock(selBid), "danger"));
  } else if (selSid) {
    bar.append(
      barBtn("add", "Add a block at the start of this section", () => openPicker({ start: selSid }, "Elements")),
      barBtn("addSection", "Add a section below", () => openPicker({ afterSection: selSid }, "Next step")),
      h2("hr"),
      barBtn("duplicate", "Duplicate section", () => dupSection(selSid)),
      barBtn("up", "Move section up", () => moveSec(selSid, "up")),
      barBtn("down", "Move section down", () => moveSec(selSid, "down")),
      barBtn("trash", "Delete section", () => delSection(selSid), "danger")
    );
  }
}
var blockKey = (b) => b.type === "title" ? `${b.id}:text` : `${b.id}:html`;
function guard() {
  if (isWriter()) {
    toast(`As ${ROLE_NAMES.writer} you suggest new text. The ${ROLE_NAMES.designer} adds, removes and replaces sections.`, "err");
    return false;
  }
  if (locked()) {
    toast("This version is approved and locked. Start a new update to change its structure.", "err");
    return false;
  }
  if (!may("edit")) {
    toast("You cannot change this page now. It is not your turn, or you have no role.", "err");
    return false;
  }
  return true;
}
function structChange(what, section2, key, mutate) {
  if (!guard()) return false;
  if (mutate() === false) return false;
  review.history.push({ key, label: "Structure", section: section2, old: "", new: what, author: me(), time: now(), kind: "structure" });
  changed();
  return true;
}
function confirmBox(title2, msg, ok = "Delete", cls = "dangerfill") {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "gate confirm";
    const row2 = h2("div", "row");
    const end = (v) => {
      d.close();
      d.remove();
      resolve(v);
    };
    const no = btn2("Cancel", () => end(false), "small"), yes = btn2(ok, () => end(true), `small ${cls}`);
    row2.append(no, yes);
    d.append(h2("h3", "", title2), h2("p", "", msg), row2);
    d.addEventListener("cancel", () => end(false));
    document.body.append(d);
    d.showModal();
    no.focus();
  });
}
function hasContent(b) {
  if (b.type === "image") return true;
  if (b.type === "columns") return b.columns.flat().some(hasContent);
  const raw = b.type === "title" ? b.text : b.type === "table" ? b.rows.flat().join(" ") : b.type === "when-to-use" ? b.items.map((i) => i.html).join(" ") : b.html ?? "";
  return !!String(raw ?? "").replace(/<[^>]+>/g, "").trim();
}
function imageNameFor(b) {
  let n = 0;
  for (const s of model.sections) {
    const walk = (bs) => bs.forEach((x) => {
      if (x.type === "image") n++;
      if (x.type === "columns") x.columns.forEach(walk);
    });
    walk(s.blocks);
  }
  return `${String(n + 1).padStart(2, "0")}_${title()}_New image ${b.id}_v${shownVersion() || "1.000"}`;
}
async function copyImageFile(from, to) {
  const p = `content/${slug2}/${imageFile(to)}`;
  const have = pending.get(from.path);
  const buf = have ? null : await readBinary(from.path, from.ref).catch(() => void 0);
  if (!have && !buf) return;
  setPending(p, have ? { ...have } : { b64: toBase64(buf), url: URL.createObjectURL(new Blob([buf], { type: "image/png" })) });
  renderPage();
}
function renameImages(b, fromSlug, fromRef) {
  const walk = (x) => {
    if (x.type === "image") {
      const src = { path: `content/${fromSlug}/${imageFile(x)}`, ref: fromRef };
      x.figmaName = imageNameFor(x);
      void copyImageFile(src, x);
    }
    if (x.type === "columns") x.columns.flat().forEach(walk);
  };
  walk(b);
}
function dupBlock(bid) {
  const hit = findBlock(model, bid);
  if (!hit) return;
  if (isMarker(hit.block)) {
    toast("This marker belongs to the Related Links layout. It is not copied.", "err");
    return;
  }
  const copy = cloneBlock(hit.block);
  if (structChange(`duplicated a ${KIND_LABEL[hit.block.type] ?? "block"}`, secName(model.sections[hit.si]), `${copy.id}:block`, () => {
    hit.list.splice(hit.index + 1, 0, copy);
    renameImages(copy, slug2, branch);
  })) selectBlock(copy.id);
}
var CLIP = "blockclip";
function copyBlock(bid) {
  const hit = findBlock(model, bid);
  if (!hit) return;
  store.set(CLIP, JSON.stringify({ slug: slug2, ref: branch, block: hit.block }));
  toast(`${KIND_LABEL[hit.block.type] ?? "Block"} copied. Use Paste (\u2318V or the picker) to put it in.`, "ok");
}
var clip = () => {
  try {
    return JSON.parse(store.get(CLIP) || "null");
  } catch {
    return null;
  }
};
function pasteBlock(t) {
  const c = clip();
  if (!c) {
    toast("Nothing copied yet. Select a block and use Copy.", "err");
    return;
  }
  const b = cloneBlock(c.block);
  renameImages(b, c.slug, c.ref);
  const where = t.after ? secOf(t.after) : model.sections[sectionIndex(model, t.start ?? t.afterSection)];
  if (structChange(`pasted a ${KIND_LABEL[b.type] ?? "block"}`, secName(where), `${b.id}:block`, () => putBlock(b, t))) selectBlock(b.id);
}
function putBlock(b, t) {
  if (t.after) return insertAfter(model, t.after, b);
  if (t.start) return insertAtStart(model, t.start, b);
  const si = sectionIndex(model, t.afterSection);
  if (si < 0) return false;
  model.sections[si].blocks.push(b);
  return true;
}
async function delBlock(bid) {
  const hit = findBlock(model, bid);
  if (!hit || !guard()) return;
  if (isMarker(hit.block)) {
    toast("This marker belongs to the Related Links layout. It cannot be deleted.", "err");
    return;
  }
  const name = KIND_LABEL[hit.block.type] ?? "block";
  if (!await confirmBox(`Delete this ${name.toLowerCase()}?`, hasContent(hit.block) ? `The ${name.toLowerCase()} and its content are removed from the page. You can bring it back with Undo.` : `The empty ${name.toLowerCase()} is removed from the page. You can bring it back with Undo.`)) return;
  const ids = idsIn(hit.block);
  const next = hit.list[hit.index + 1]?.id ?? hit.list[hit.index - 1]?.id ?? "";
  structChange(`deleted a ${name}`, secName(model.sections[hit.si]), `${bid}:block`, () => {
    removeBlock(model, bid);
    const gone = review.suggestions.filter((s) => s.status === "open" && ids.some((id) => s.key.startsWith(`${id}:`)));
    gone.forEach((s) => {
      s.status = "rejected";
      s.by = me();
      s.byTime = now();
    });
  });
  if (next) selectBlock(next);
  else clearSel();
}
function moveBlk(bid, dir) {
  const hit = findBlock(model, bid);
  if (!hit) return;
  if (isMarker(hit.block)) {
    toast("This marker belongs to the Related Links layout. It stays in place.", "err");
    return;
  }
  const words = { up: "up", down: "down", top: "to the top", bottom: "to the bottom" }[dir];
  if (!structChange(`moved a ${KIND_LABEL[hit.block.type] ?? "block"} ${words}`, secName(model.sections[hit.si]), `${bid}:block`, () => moveBlock(model, bid, dir))) {
    toast("It cannot move further.", "err");
    return;
  }
  selectBlock(bid);
}
async function delSection(sid) {
  const si = sectionIndex(model, sid);
  if (si < 0 || !guard()) return;
  const s = model.sections[si];
  const required = (rules2?.requiredSections ?? []).some((r) => r.toLowerCase() === String(s.title).toLowerCase());
  if (!await confirmBox(`Delete the section \u201C${s.title}\u201D?`, `${s.titleLevel === "h2" || !s.titleLevel ? "The section, its sub-sections and all their content are removed from the page." : "The sub-section and its content are removed from the page."}${required ? " This is a required section, so the check will show an error." : ""} You can bring it back with Undo.`)) return;
  structChange(`deleted the section "${s.title}"`, s.title, `${sid}:section`, () => {
    const [a, e] = groupRange(model, si);
    const gone = model.sections.splice(a, e - a);
    const ids = gone.flatMap((g) => [g.id, ...g.blocks.flatMap(idsIn)]);
    review.suggestions.filter((x) => x.status === "open" && ids.some((id) => x.key.startsWith(`${id}:`))).forEach((x) => {
      x.status = "rejected";
      x.by = me();
      x.byTime = now();
    });
  });
  clearSel();
}
function dupSection(sid) {
  const s = model.sections[sectionIndex(model, sid)];
  if (!s) return;
  let copy = null;
  if (structChange(`duplicated the section "${s.title}"`, s.title, `${sid}:section`, () => {
    copy = duplicateSection(model, sid);
    if (!copy) return false;
    copy.blocks.forEach((b) => renameImages(b, slug2, branch));
  })) selectSection(copy.id);
}
function moveSec(sid, dir) {
  const s = model.sections[sectionIndex(model, sid)];
  if (!s) return;
  if (!structChange(`moved the section "${s.title}" ${dir}`, s.title, `${sid}:section`, () => moveSection(model, sid, dir))) {
    toast("It cannot move further.", "err");
    return;
  }
  selectSection(sid);
}
function openBlockMenu() {
  if (!bmenu.hidden) {
    bmenu.hidden = true;
    return;
  }
  const r = chip.getBoundingClientRect();
  bmenu.style.left = `${r.left}px`;
  bmenu.style.top = `${r.bottom + 4}px`;
  bmenu.style.bottom = "auto";
  bmenu.replaceChildren();
  const item = (icon2, text, keys, fn, cls = "") => {
    const b = h2("button", cls);
    b.type = "button";
    const ic = h2("span", "mi");
    ic.innerHTML = svg(icon2, 18);
    b.append(ic, h2("span", "mt", text), h2("kbd", "", keys));
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      bmenu.hidden = true;
      fn();
    });
    bmenu.append(b);
  };
  if (selBid) {
    const bid = selBid, b = findBlock(model, bid)?.block;
    item("add", "Add below\u2026", "", () => openPicker({ after: bid }, "Elements"));
    if (b && blockOptions(b, bid).length) item("replace", "Replace with\u2026", "", () => openBlockReplaceBox(bid));
    if (b && ["text", "title", "info", "message-strip"].includes(b.type)) item("edit", "Edit text", "2\xD7 click", () => openTextDialog(blockKey(b)));
    if (b?.type === "image") item("image", "Image", "", () => {
      tab = "image";
      document.body.classList.add("drawer-open");
      renderSide();
    });
    bmenu.append(h2("hr"));
    item("duplicate", "Duplicate", "\u2318D", () => dupBlock(bid));
    item("copy", "Copy", "\u2318C", () => copyBlock(bid));
    if (clip()) item("paste", "Paste below", "\u2318V", () => pasteBlock({ after: bid }));
    item("trash", "Delete", "\u21E7\u232B", () => void delBlock(bid), "danger");
    bmenu.append(h2("hr"));
    item("up", "Move up", "\u2325\u2191", () => moveBlk(bid, "up"));
    item("down", "Move down", "\u2325\u2193", () => moveBlk(bid, "down"));
    item("top", "Move to top", "\u21E7\u2325\u2191", () => moveBlk(bid, "top"));
    item("bottom", "Move to bottom", "\u21E7\u2325\u2193", () => moveBlk(bid, "bottom"));
  } else if (selSid) {
    const sid = selSid;
    const h22 = h2IdOf({ sid });
    const g0 = groupOf(h22);
    const st = stepOfSection(g0[0]);
    item("add", "Add\u2026", "", () => openPicker({ afterSection: g0[g0.length - 1]?.id ?? sid }, "Elements"));
    if (st?.units && guessLayout(st.id, g0)) item("addSection", "Clone and add", "", () => addAnother(h22));
    item("trash", "Remove section", "", () => openRemoveBox(h22));
    if (st && st.variants.filter((v) => v.layout).length > 1) item("replace", "Replace layout\u2026", "", () => openReplaceBox(h22));
    if (st) item("info", "What this section needs", "", () => openInfo(st.id, chip));
    bmenu.append(h2("hr"));
    item("rename", "Rename", "", () => {
      const el = $("#content").querySelector(`[data-key="${CSS.escape(`${sid}:title`)}"]`);
      el?.focus();
    });
    item("edit", "Edit heading", "2\xD7 click", () => openTextDialog(`${sid}:title`));
    item("duplicate", "Duplicate section", "", () => dupSection(sid));
    item("trash", "Delete section", "", () => void delSection(sid), "danger");
    bmenu.append(h2("hr"));
    item("up", "Move section up", "\u2325\u2191", () => moveSec(sid, "up"));
    item("down", "Move section down", "\u2325\u2193", () => moveSec(sid, "down"));
  }
  if (isWriter()) {
    bmenu.querySelectorAll("button").forEach((b) => {
      if (!/Edit text|Edit heading|What this section needs/.test(b.textContent ?? "")) b.remove();
    });
    bmenu.querySelectorAll("hr").forEach((x) => x.remove());
  }
  bmenu.hidden = false;
  const room = window.innerHeight - 64 - r.bottom;
  if (bmenu.offsetHeight > room && r.top > room) {
    bmenu.style.top = "auto";
    bmenu.style.bottom = `${window.innerHeight - r.top + 4}px`;
  }
}
chipBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  openBlockMenu();
});
document.addEventListener("click", (e) => {
  const t = e.target;
  if (!t.closest(".blkmenu")) bmenu.hidden = true;
  if ((selBid || selSid) && t.isConnected && !t.closest("#content, .blkbar, .blkchip, .blkmenu, dialog, #bar, #side, .rolemenu, .toast, .v3-pop, .v3-chgbar, .v3-tour, .onpage")) clearSel();
});
var picker = document.createElement("dialog");
picker.className = "picker";
document.body.append(picker);
function openPicker(t, group = "Next step", focus = "") {
  if (!guard()) return;
  let g = group === "Next step" || group === "Sections" || group === "Elements" ? group : "Elements", q = "", stepFocus = focus;
  if (g === "Next step" && !focus && !nextStep(model, skippedList()) && (t.after || t.start)) g = "Elements";
  const search = h2("input");
  search.type = "search";
  search.placeholder = "Search sections and elements";
  search.id = "pick-search";
  search.setAttribute("aria-label", "Search sections and elements");
  const tabs = h2("div", "ptabs"), list = h2("div", "plist");
  const ELEMENTS = COMPONENTS.filter((c) => c.kind && c.kind !== "section-h2");
  const pickVariant = (st) => {
    const nxId = nextStep(model, skippedList())?.id;
    const isNext = st.id === nxId;
    const one = st.variants.length === 1;
    const add = h2("div", "v3-psec v3-phead");
    const hint = one ? "Add it to your page. You can change it later. Your text and pictures stay." : "Pick a layout. You can change it later. Your text and pictures stay.";
    add.append(h2("h3", "v3-ph3", st.title), h2("p", "v3-pwhat", st.what), h2("p", "v3-pwhat v3-phint2", hint));
    for (const v of st.variants) {
      const c = h2("button", `v3-vcard${isNext ? " next" : ""}`);
      c.type = "button";
      const t2 = h2("span", "v3-vt");
      if (one) t2.append(h2("strong", "", v.desc));
      else t2.append(h2("strong", "", v.name), h2("span", "phint", v.desc));
      c.append(t2);
      c.setAttribute("aria-label", `Add ${one ? st.title : v.name}`);
      c.addEventListener("click", () => {
        picker.close();
        void insertStep(st.id, v.id);
      });
      add.append(c);
    }
    if (st.optional) {
      const row2 = h2("div", "row");
      row2.append(btn2("Skip this step", () => {
        picker.close();
        skipStep(st.id);
      }, "small"));
      add.append(row2);
    }
    list.append(add);
  };
  const draw = () => {
    tabs.replaceChildren();
    const pr = prog();
    const nx = pr.find((p) => p.state === "next");
    const counts = { "Next step": nx ? nx.step.variants.length : 0, Sections: TOTAL, Elements: ELEMENTS.length };
    for (const name of ["Next step", "Sections", "Elements"]) {
      const b = h2("button", name === g ? "on" : "");
      b.type = "button";
      b.append(h2("span", "", name === "Sections" ? "Blocks" : name), h2("span", "cnt", String(counts[name])));
      b.addEventListener("click", () => {
        g = name;
        stepFocus = "";
        draw();
      });
      tabs.append(b);
    }
    list.replaceChildren();
    const match = (x) => !q || x.toLowerCase().includes(q);
    if (g === "Next step" || stepFocus) {
      const st = stepFocus ? stepById(stepFocus) : nx?.step;
      if (st) pickVariant(st);
      else {
        list.append(h2("h3", "v3-ph3", `All ${TOTAL} steps are on the page`), h2("p", "muted", "Use Elements to add a part inside a section, or Sections to add a skipped step."));
      }
      if (stepFocus && g !== "Next step") {
        const back = btn2("\u2190 All sections", () => {
          stepFocus = "";
          draw();
        }, "small");
        list.prepend(back);
      }
    } else if (g === "Sections") {
      list.append(h2("p", "muted v3-pwhat", "A guideline has these 12 sections, in this order. You add them one after the other."));
      for (const p of pr) {
        if (!match(p.step.title)) continue;
        const b = h2("button", `pitem v3-srow ${p.state}`);
        b.type = "button";
        const prev = STEPS[stepIndex(p.step.id) - 1];
        const tag = p.state === "done" ? "Added" : p.state === "next" ? "Next" : p.state === "skipped" ? "Skipped" : `Comes after ${prev?.title}`;
        const t1 = h2("span", "v3-st");
        t1.append(h2("strong", "", `${p.n}. ${p.step.title}${p.step.optional ? " (optional)" : ""}`), h2("span", "phint", p.step.what));
        b.append(t1, h2("span", `v3-tag ${p.state}`, tag));
        if (p.state === "later") {
          b.disabled = true;
          b.title = `Add ${prev?.title} first. Then ${p.step.title} is next.`;
        }
        b.addEventListener("click", () => {
          if (p.state === "done") {
            picker.close();
            if (p.sid) {
              document.getElementById(`sec-${p.sid}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
              selectSection(p.sid);
            }
            return;
          }
          stepFocus = p.step.id;
          draw();
        });
        list.append(b);
      }
    } else {
      const c0 = clip();
      if (c0 && match("paste")) {
        const p = h2("button", "pitem");
        p.type = "button";
        p.append(h2("strong", "", `Paste copied ${KIND_LABEL[c0.block.type] ?? "block"}`), h2("span", "phint", "From your last Copy"));
        p.addEventListener("click", () => {
          picker.close();
          pasteBlock(elTarget());
        });
        list.append(p);
      }
      list.append(h2("p", "muted v3-pwhat", "Parts you can add inside a section, where you clicked +."));
      for (const c of ELEMENTS.filter((x) => match(x.name))) {
        const b = h2("button", "pitem");
        b.type = "button";
        b.append(h2("strong", "", c.name), h2("span", "phint", c.hint ?? ""));
        b.addEventListener("click", () => {
          picker.close();
          addKind(c.kind, c.name, elTarget());
        });
        list.append(b);
      }
    }
    if (!list.children.length) list.append(h2("p", "muted", "Nothing with this name."));
  };
  const elTarget = () => {
    if (t.after || t.start || t.afterSection) return t;
    const last = model.sections.filter((x) => !x.noTitle).pop();
    return last ? { afterSection: last.id } : t;
  };
  search.addEventListener("input", () => {
    q = search.value.trim().toLowerCase();
    if (q && g === "Next step") g = "Sections";
    stepFocus = "";
    draw();
  });
  const head = h2("div", "phead");
  head.append(search, btn2("\u2715", () => picker.close(), "small"));
  const body = h2("div", "pbody");
  body.append(tabs, list);
  picker.replaceChildren(head, body);
  draw();
  picker.showModal();
  search.focus();
}
picker.addEventListener("click", (e) => {
  if (e.target === picker) picker.close();
});
function addKind(kind, name, t) {
  const anchorSid = t.after ? secOf(t.after)?.id : t.start ?? t.afterSection;
  if (kind === "section-h2" || kind === "section-h3") {
    if (kind === "section-h3" && /^related links/i.test(h2Of(anchorSid)?.title ?? "")) {
      toast("Related Links has a fixed layout without sub-sections. Add links inside its columns.", "err");
      return;
    }
    const s = newSection(kind === "section-h2" ? "h2" : "h3", kind === "section-h2" ? "New section" : "New sub-section");
    if (structChange(`added ${name}`, s.title, `${s.id}:section`, () => insertSectionAfter(model, anchorSid, s))) {
      selectSection(s.id);
      $("#content").querySelector(`[data-key="${CSS.escape(`${s.id}:title`)}"]`)?.focus();
    }
    return;
  }
  const b = newBlock(kind);
  const walk = (x) => {
    if (x.type === "image") x.figmaName = imageNameFor(x);
    if (x.type === "columns") x.columns.flat().forEach(walk);
  };
  walk(b);
  if (!structChange(`added ${name}`, secName(model.sections[sectionIndex(model, anchorSid)]), `${b.id}:block`, () => putBlock(b, t))) return;
  selectBlock(b.id);
  if (b.type !== "image") $("#content").querySelector(`[data-bid="${CSS.escape(b.id)}"] [data-key]`)?.focus();
}
var drag = null;
var dropTo = null;
function endDrag() {
  drag = null;
  dropTo = null;
  dropline.hidden = true;
  document.body.classList.remove("dragging");
}
grip.addEventListener("dragstart", (e) => {
  if (!guard()) {
    e.preventDefault();
    return;
  }
  drag = selBid ? { bid: selBid } : { sid: selSid };
  bmenu.hidden = true;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", "guideline-move");
  document.body.classList.add("dragging");
});
grip.addEventListener("dragend", endDrag);
function showLine(r, y) {
  dropline.hidden = false;
  dropline.style.left = `${r.left}px`;
  dropline.style.width = `${r.width}px`;
  dropline.style.top = `${y - 2}px`;
}
function nextGroupSid(sid) {
  const si = sectionIndex(model, sid);
  const [, e] = groupRange(model, si);
  return model.sections[e]?.id ?? null;
}
var contentEl = $("#content");
contentEl.addEventListener("dragover", (e) => {
  if (!drag) return;
  e.preventDefault();
  e.stopPropagation();
  const t = e.target;
  const dragged = selEl();
  if (drag.bid) {
    const tb = t.closest("[data-bid]");
    if (tb && dragged && (tb === dragged || dragged.contains(tb))) {
      dropTo = null;
      dropline.hidden = true;
      e.dataTransfer.dropEffect = "none";
      return;
    }
    if (tb) {
      const r = tb.getBoundingClientRect(), before2 = e.clientY < r.top + r.height / 2;
      dropTo = before2 ? { beforeId: tb.dataset.bid } : { afterId: tb.dataset.bid };
      showLine(r, before2 ? r.top : r.bottom);
      return;
    }
    const ts = t.closest("[data-sid]");
    if (ts) {
      const r = ts.getBoundingClientRect();
      dropTo = { sectionEnd: ts.dataset.sid };
      showLine(r, r.bottom);
      return;
    }
  } else if (drag.sid) {
    const ts = t.closest("section.sec[data-sid], .sub[data-sid]");
    if (ts && ts.dataset.sid !== drag.sid) {
      const r = ts.getBoundingClientRect(), before2 = e.clientY < r.top + r.height / 2;
      dropTo = { beforeSid: before2 ? ts.dataset.sid : nextGroupSid(ts.dataset.sid) };
      showLine(r, before2 ? r.top : r.bottom);
      return;
    }
  }
  dropTo = null;
  dropline.hidden = true;
});
contentEl.addEventListener("drop", (e) => {
  if (!drag) return;
  e.preventDefault();
  e.stopPropagation();
  const d = drag, to = dropTo;
  endDrag();
  if (!to) return;
  if (d.bid) {
    const hit = findBlock(model, d.bid);
    if (!hit) return;
    if (isMarker(hit.block)) {
      toast("This marker belongs to the Related Links layout. It stays in place.", "err");
      return;
    }
    if (structChange(`moved a ${KIND_LABEL[hit.block.type] ?? "block"}`, secName(model.sections[hit.si]), `${d.bid}:block`, () => moveBlockTo(model, d.bid, to))) selectBlock(d.bid);
  } else if (d.sid && to.beforeSid !== void 0) {
    const s = model.sections[sectionIndex(model, d.sid)];
    if (structChange(`moved the section "${s?.title}"`, s?.title ?? "", `${d.sid}:section`, () => moveSectionTo(model, d.sid, to.beforeSid ?? null))) selectSection(d.sid);
  }
});
var navList = $("#onpage-list");
navList.addEventListener("click", (e) => {
  const a = e.target.closest("a.op-item");
  if (!a) return;
  e.preventDefault();
  document.getElementById(`sec-${a.dataset.sid}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
});
navList.addEventListener("dragstart", (e) => {
  const a = e.target.closest(".op-item");
  if (!a || !guard()) {
    e.preventDefault();
    return;
  }
  drag = { sid: a.dataset.sid };
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", "guideline-move");
});
navList.addEventListener("dragover", (e) => {
  if (!drag?.sid) return;
  e.preventDefault();
  const a = e.target.closest(".op-item");
  if (!a || a.dataset.sid === drag.sid) {
    dropTo = null;
    dropline.hidden = true;
    return;
  }
  const r = a.getBoundingClientRect(), before2 = e.clientY < r.top + r.height / 2;
  dropTo = { beforeSid: before2 ? a.dataset.sid : nextGroupSid(a.dataset.sid) };
  showLine(r, before2 ? r.top : r.bottom);
});
navList.addEventListener("drop", (e) => {
  if (!drag?.sid) return;
  e.preventDefault();
  const d = drag, to = dropTo;
  endDrag();
  if (!to || to.beforeSid === void 0) return;
  const s = model.sections[sectionIndex(model, d.sid)];
  structChange(`moved the section "${s?.title}"`, s?.title ?? "", `${d.sid}:section`, () => moveSectionTo(model, d.sid, to.beforeSid ?? null));
});
navList.addEventListener("dragend", endDrag);
document.addEventListener("keydown", (e) => {
  if (!selBid && !selSid) return;
  const typing = !!e.target.closest?.("[contenteditable=true], input, textarea, select, dialog");
  if (e.key === "Escape" && !typing) {
    clearSel();
    return;
  }
  if (typing || onLanding) return;
  const cmd = e.metaKey || e.ctrlKey;
  if (selBid) {
    if (cmd && e.key.toLowerCase() === "d") {
      e.preventDefault();
      dupBlock(selBid);
    } else if (cmd && e.key.toLowerCase() === "c" && !String(getSelection() ?? "")) {
      e.preventDefault();
      copyBlock(selBid);
    } else if (cmd && e.key.toLowerCase() === "v") {
      e.preventDefault();
      pasteBlock({ after: selBid });
    } else if (e.shiftKey && (e.key === "Backspace" || e.key === "Delete")) {
      e.preventDefault();
      void delBlock(selBid);
    } else if (e.altKey && e.key === "ArrowUp") {
      e.preventDefault();
      moveBlk(selBid, e.shiftKey ? "top" : "up");
    } else if (e.altKey && e.key === "ArrowDown") {
      e.preventDefault();
      moveBlk(selBid, e.shiftKey ? "bottom" : "down");
    } else if (e.key === "Enter") {
      const el = selEl()?.querySelector("[data-key][contenteditable=true]") ?? (selEl()?.matches("[data-key]") ? selEl() : null);
      if (el) {
        e.preventDefault();
        el.focus();
      }
    }
  } else if (selSid) {
    if (cmd && e.key.toLowerCase() === "v") {
      e.preventDefault();
      pasteBlock({ afterSection: selSid });
    } else if (e.altKey && e.key === "ArrowUp") {
      e.preventDefault();
      moveSec(selSid, "up");
    } else if (e.altKey && e.key === "ArrowDown") {
      e.preventDefault();
      moveSec(selSid, "down");
    }
  }
});
var tdlg = document.createElement("dialog");
tdlg.className = "textdlg";
document.body.append(tdlg);
var SPECIAL = ["\u2013", "\u2014", "\u201C", "\u201D", "\u2018", "\u2019", "\u2026", "\xD7", "\u2192", "\u2190", "\u2191", "\u2193", "\u2022", "\xA9", "\xAE", "\u2122", "\xB0", "\xB1", "\u2264", "\u2265", "\u20AC", "\xA7"];
var FORMATS = [["p", "Paragraph"], ["h2", "H2 | Small heading"], ["h3", "H3 | XS heading"], ["h4", "H4 | XXS heading"], ["h5", "H5 | XXXS heading"], ["h6", "H6 | XXXXS heading"]];
function openTextDialog(key) {
  const f = F.get(key);
  if (!f) return;
  if (locked()) {
    guard();
    return;
  }
  if (openSug(key)) {
    toast("This text has an open suggestion. Accept or reject it first.", "err");
    return;
  }
  const km = key.match(/^(.+):(title|text)$/);
  const sec = km && km[2] === "title" ? model.sections.find((s) => s.id === km[1] && !s.noTitle) : null;
  const tblk = km && km[2] === "text" ? findBlock(model, km[1])?.block : null;
  const isTitle = tblk?.type === "title";
  const level0 = sec ? sec.titleLevel ?? "h2" : isTitle ? `h${tblk.level}` : key === "page:title" ? "h1" : "";
  let level2 = level0;
  const area = h2("div", "tarea");
  area.contentEditable = "true";
  area.spellcheck = true;
  const styleArea = () => {
    area.className = level2 ? `tarea as-${level2}` : "tarea";
  };
  if (f.kind === "plain") area.textContent = f.get();
  else area.innerHTML = clean(f.get(), f.kind === "inline") || "<p><br></p>";
  styleArea();
  let range = null;
  const keep = () => {
    const s = getSelection();
    if (s && s.rangeCount && area.contains(s.anchorNode)) range = s.getRangeAt(0).cloneRange();
  };
  ["keyup", "mouseup", "input"].forEach((ev) => area.addEventListener(ev, keep));
  const back = () => {
    area.focus();
    if (range) {
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(range);
    }
  };
  const run = (cmd, val) => {
    back();
    document.execCommand(cmd, false, val);
    keep();
  };
  const tools = h2("div", "ttools");
  const tb = (icon2, title2, fn) => {
    const b = h2("button");
    b.type = "button";
    b.title = title2;
    b.setAttribute("aria-label", title2);
    b.innerHTML = svg(icon2, 18);
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", fn);
    tools.append(b);
    return b;
  };
  const sep = () => tools.append(h2("span", "tsep"));
  if ((sec || isTitle) && key !== "page:title") {
    const lv = h2("select");
    lv.id = "tfmt";
    lv.setAttribute("aria-label", "Heading level");
    const opts = sec ? [["h2", "H2 | Section"], ["h3", "H3 | Sub-section"], ["h4", "H4 | Sub-section, small"]] : FORMATS.slice(1);
    opts.forEach(([v, t2]) => lv.add(new Option(t2, v)));
    lv.value = level2;
    lv.addEventListener("change", () => {
      level2 = lv.value;
      styleArea();
      area.focus();
    });
    tools.append(lv);
  } else if (f.kind === "html") {
    const fmt = h2("select");
    fmt.id = "tfmt";
    fmt.setAttribute("aria-label", "Paragraph style");
    FORMATS.forEach(([v, t2]) => fmt.add(new Option(t2, v)));
    fmt.addEventListener("change", () => {
      run("formatBlock", `<${fmt.value}>`);
    });
    tools.append(fmt);
  }
  if (f.kind !== "plain") {
    if (f.kind === "html") {
      tb("bullets", "Bulleted list", () => run("insertUnorderedList"));
      tb("numbers", "Numbered list", () => run("insertOrderedList"));
      sep();
      tb("indent", "Indent", () => run("indent"));
      tb("outdent", "Outdent", () => run("outdent"));
      sep();
    }
    tb("bold", "Bold", () => run("bold"));
    tb("italic", "Italic", () => run("italic"));
    tb("underline", "Underline", () => run("underline"));
    sep();
    tb("superscript", "Superscript", () => run("superscript"));
    tb("subscript", "Subscript", () => run("subscript"));
    sep();
    tb("link", "Add or change a link", () => {
      back();
      const url = window.prompt("Link address (https://\u2026). Leave empty to remove the link.");
      if (url === null) return;
      if (!url.trim()) run("unlink");
      else if (/^(https?:\/\/|mailto:)/i.test(url.trim())) run("createLink", url.trim());
      else toast("Links start with https:// or mailto:", "err");
    });
  }
  const chars = h2("div", "tchars");
  chars.hidden = true;
  SPECIAL.forEach((c) => {
    const b = h2("button", "", c);
    b.type = "button";
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => {
      chars.hidden = true;
      run("insertText", c);
    });
    chars.append(b);
  });
  if (f.kind !== "plain") {
    const owrap = h2("span", "twrap");
    const omega = tb("omega", "Special character", () => {
      chars.hidden = !chars.hidden;
    });
    owrap.append(omega, chars);
    tools.append(owrap);
  }
  if (f.kind !== "plain") tb("clear", "Clear format", () => {
    run("removeFormat");
    run("formatBlock", "<p>");
  });
  const head = h2("div", "thead");
  const ttl = h2("h3", "", sec ? "Section heading" : isTitle ? "Title" : key === "page:title" ? "Page title" : f.label);
  head.append(ttl);
  if (suggesting()) head.append(h2("span", "tmode", "Suggest mode"));
  const done2 = () => {
    const val = f.kind === "plain" ? (area.textContent ?? "").replace(/\s+/g, " ").trim() : clean(area.innerHTML, f.kind === "inline");
    tdlg.close();
    if (level2 !== level0 && (sec || isTitle)) structChange(`changed a heading to ${level2.toUpperCase()}`, sec ? sec.title : secName(secOf(tblk.id)), sec ? `${sec.id}:section` : `${tblk.id}:block`, () => {
      if (sec) sec.titleLevel = level2;
      else tblk.level = Number(level2.slice(1));
    });
    commit(key, val);
  };
  head.append(h2("span", "grow"), btn2("Cancel", () => tdlg.close(), "tbtn"), btn2("Done", done2, "tbtn primary"));
  if (f.kind === "plain") area.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      done2();
    }
  });
  tdlg.replaceChildren(head, ...tools.children.length ? [tools] : [], area);
  tdlg.showModal();
  area.focus();
}
page.addEventListener("dblclick", (e) => {
  const el = e.target.closest("#content [data-key], #hero h1[data-key]");
  if (!el || el.classList.contains("sug")) return;
  e.preventDefault();
  document.activeElement?.blur?.();
  openTextDialog(el.dataset.key);
});
function renderImagePanel(p) {
  const hit = selBid ? findBlock(model, selBid) : null;
  const b = hit?.block;
  if (!b || b.type !== "image") {
    p.append(h2("p", "muted", "Click a picture on the page to see its settings and alt text here."));
    return;
  }
  const ro = readOnly();
  const prev = h2("img", "iprev");
  prev.src = imgSrc(b);
  prev.alt = b.alt ?? "";
  p.append(prev, h2("p", "muted ifile", imageFile(b).split("/").pop()));
  const altL = h2("label", "ilabel", "Alt text *");
  altL.setAttribute("for", "img-alt");
  const alt = h2("textarea");
  alt.id = "img-alt";
  alt.rows = 4;
  alt.value = b.alt ?? "";
  alt.disabled = ro || !!openSug(`${b.id}:alt`);
  alt.placeholder = "Say what the picture shows, in one or two sentences.";
  const cnt = h2("span", "icount");
  const count = () => {
    const n = alt.value.trim().length;
    cnt.textContent = `${n} character${n === 1 ? "" : "s"}`;
    cnt.classList.toggle("bad", n === 0);
  };
  alt.addEventListener("input", count);
  count();
  alt.addEventListener("change", () => commit(`${b.id}:alt`, alt.value.replace(/\s+/g, " ").trim()));
  const capL = h2("label", "ilabel", "Caption");
  capL.setAttribute("for", "img-cap");
  const cap = h2("input");
  cap.id = "img-cap";
  cap.type = "text";
  cap.value = b.caption ?? "";
  cap.disabled = ro || !!openSug(`${b.id}:caption`);
  cap.addEventListener("change", () => commit(`${b.id}:caption`, cap.value.replace(/\s+/g, " ").trim()));
  const size = h2("div", "isize");
  ["large", "small"].forEach((v) => {
    const l = h2("label");
    const r = h2("input");
    r.type = "radio";
    r.name = "img-size";
    r.id = `img-size-${v}`;
    r.checked = b.variant === v;
    r.disabled = ro;
    r.addEventListener("change", () => {
      structChange(`made an image ${v === "large" ? "wide" : "small"}`, secName(model.sections[hit.si]), `${b.id}:block`, () => {
        b.variant = v;
      });
    });
    l.append(r, document.createTextNode(v === "large" ? " Wide" : " Small"));
    size.append(l);
  });
  const acts = h2("div", "iacts");
  const rep = h2("button", "small");
  rep.type = "button";
  rep.innerHTML = `${svg("replace", 16)}<span>Replace image</span>`;
  rep.disabled = ro;
  rep.addEventListener("click", () => {
    if (!guard()) return;
    pickFor = b.id;
    $("#file").click();
  });
  const open2 = h2("a", "iopen");
  open2.href = imgSrc(b);
  open2.target = "_blank";
  open2.rel = "noopener";
  open2.innerHTML = `<span>Open in Tab</span>${svg("external", 14)}`;
  acts.append(rep, open2);
  if (!alt.value.trim()) p.append(h2("p", "ialert", "This picture has no alt text yet. Write it in the box below."));
  const folder = h2("a", "ifolder");
  folder.href = `https://github.com/${REPO}/tree/${encodeURI(branch)}/content/${slug2}/images`;
  folder.target = "_blank";
  folder.rel = "noopener";
  folder.innerHTML = `<span>Image asset</span>${svg("external", 14)}`;
  folder.title = `content/${slug2}/images on ${branch}`;
  const where = h2("p", "iwhere");
  where.append(folder, h2("span", "muted", ` \xB7 ${branch === MAIN ? "published" : toDisplayVersion(version)} \xB7 content/${slug2}/images`));
  p.append(altL, alt, cnt, capL, cap, acts, where);
}
var DEFAULT_NAMES = { designer: "Veni", writer: "Alex", editor: "Krisi" };
var namesByRole = () => {
  try {
    return { ...DEFAULT_NAMES, ...JSON.parse(store.get("names") || "{}") };
  } catch {
    return { ...DEFAULT_NAMES };
  }
};
var shownName = (role) => namesByRole()[role] ?? "";
$("#name").addEventListener("change", () => {
  const r = $("#role").value;
  const all = namesByRole();
  all[r] = $("#name").value.trim();
  store.set("names", JSON.stringify(all));
});
$("#role").addEventListener("change", () => {
  const r = $("#role").value;
  store.set("role", r);
  $("#name").value = shownName(r);
  $("#suggest").checked = r === "writer";
  if (onLanding) {
    showLanding();
    return;
  }
  if (!model) return;
  renderPage();
  renderBar();
  renderSide();
});
$("#suggest").addEventListener("change", () => {
  if (isWriter()) $("#suggest").checked = true;
  renderSide();
});
var ROLE_NAMES = { designer: "Designer", writer: "UX writer", editor: "Editor" };
function syncRoleChip() {
  const r = $("#role").value;
  const chip2 = $("#rolechip");
  const mine = myRoles();
  chip2.textContent = viewAs ? `View as ${ROLE_NAMES[r]} \u25BE` : !mine.length ? "Read only" : mine.length > 1 ? `${ROLE_NAMES[r] ?? r} \u25BE` : ROLE_NAMES[r] ?? r;
  chip2.disabled = !viewAs && mine.length < 2;
  document.querySelectorAll("#rolemenu [data-role]").forEach((b) => b.hidden = !viewAs && !mine.includes(b.dataset.role));
  chip2.className = `rolechip ${r}`;
  for (const x of ["designer", "writer", "editor"]) document.body.classList.toggle(`role-${x}`, x === r);
  document.querySelectorAll("#rolemenu [data-role]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.role === r)));
}
function closeRoleMenu() {
  $("#rolemenu").hidden = true;
  $("#rolechip").setAttribute("aria-expanded", "false");
}
$("#rolechip").addEventListener("click", (e) => {
  e.stopPropagation();
  const m = $("#rolemenu");
  m.hidden = !m.hidden;
  $("#rolechip").setAttribute("aria-expanded", String(!m.hidden));
});
$("#rolemenu").addEventListener("click", (e) => {
  const b = e.target.closest("[data-role]");
  if (!b) return;
  store.set("v4role", b.dataset.role);
  if (viewAs) viewAs = b.dataset.role;
  const sel = $("#role");
  if (sel.value !== b.dataset.role) {
    sel.value = b.dataset.role;
    sel.dispatchEvent(new Event("change"));
  }
  syncRoleChip();
  closeRoleMenu();
});
document.addEventListener("click", () => closeRoleMenu());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeRoleMenu();
});
$("#role").addEventListener("change", syncRoleChip);
function syncVerChip() {
  const chip2 = $("#verchip");
  if (!chip2) return;
  if (onLanding || !model) {
    chip2.hidden = true;
    return;
  }
  chip2.hidden = false;
  const v = shownVersion();
  chip2.innerHTML = `<span class="vt">${esc3(title())}</span><span class="vv">${esc3(v || "\u2014")}</span>${version ? "" : '<span class="vs">Published</span>'}${svg("chevron", 14)}`;
  chip2.className = `verchip ${version ? "upd" : "pub"}`;
  chip2.title = version ? `Update ${v} on branch ${branchName(version, slug2)}. Click to switch version.` : `Published version ${v || "\u2014"} (main). Click to switch version or start a new one.`;
}
function closeVersionMenu() {
  const m = $("#vermenu");
  if (m) m.hidden = true;
}
async function openVersionMenu(anchor, dir) {
  const m = $("#vermenu");
  m.classList.remove("gmenu");
  if (!m.hidden) {
    closeVersionMenu();
    return;
  }
  closeRoleMenu();
  const r = anchor.getBoundingClientRect();
  m.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 260))}px`;
  m.style.top = dir === "down" ? `${r.bottom + 6}px` : "auto";
  m.style.bottom = dir === "up" ? `${window.innerHeight - r.top + 6}px` : "auto";
  m.replaceChildren(h2("div", "mhead muted", "Loading versions\u2026"));
  m.hidden = false;
  const [pub, list] = await Promise.all([publishedOf(slug2), versionsOf(slug2)]);
  const item = (text, hash, on) => {
    const b = h2("button", "", text);
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(on));
    b.addEventListener("click", () => {
      closeVersionMenu();
      location.hash = hash;
    });
    return b;
  };
  m.replaceChildren();
  const rows = [];
  if (pub) rows.push({ v: toBranchVersion(pub), label: "published", hash: `#/${slug2}`, on: !version });
  for (const v of list) rows.push({ v, label: "update", hash: `#/${v}/${slug2}`, on: v === version });
  if (version && !list.includes(version)) rows.push({ v: version, label: "not saved yet", hash: `#/${version}/${slug2}`, on: true });
  rows.sort((x, y) => newestFirst(x.v, y.v));
  rows.forEach((row2, i) => m.append(item(`${toDisplayVersion(row2.v)} \xB7 ${row2.label}${i === 0 ? " \xB7 latest" : ""}`, row2.hash, row2.on)));
}
$("#verchip").addEventListener("click", (e) => {
  e.stopPropagation();
  openVersionMenu($("#verchip"), "up");
});
$("#vermenu").addEventListener("click", (e) => e.stopPropagation());
$("#runcheck").innerHTML = `${svg("sparkles", 18)}<span>Run check</span>`;
$("#homebtn").innerHTML = svg("home", 20);
$("#homebtn").setAttribute("aria-label", "Start screen");
$("#homebtn").addEventListener("click", () => {
  location.hash = "#/";
});
document.addEventListener("click", () => closeVersionMenu());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeVersionMenu();
});
window.addEventListener("resize", () => closeVersionMenu());
$("#guideline").addEventListener("change", () => {
  location.hash = `#/${$("#guideline").value}`;
});
window.addEventListener("hashchange", route);
$("#version").addEventListener("change", () => {
  const v = $("#version").value.trim().toLowerCase();
  if (!v) {
    version = "";
    return;
  }
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(v)) {
    toast("Use a version like v1-158", "err");
    return;
  }
  location.hash = `#/${v}/${slug2}`;
});
var slugOf = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
function route() {
  const parts = decodeURIComponent(location.hash.replace(/^#\/?/, "")).split("/").filter(Boolean);
  let s = slugOf(parts[parts.length - 1] ?? "");
  const v = parts.length > 1 ? parts[0].toLowerCase() : "";
  if (!s) {
    showLanding();
    return;
  }
  if (!v && s === "admin") {
    showAdmin();
    return;
  }
  if (v && !guidelines.some((g) => g.slug === s) && store.get(draftKey(s, v))) guidelines.push({ slug: s, title: prettyName(s), draft: true });
  if (guidelines.length && !guidelines.some((g) => g.slug === s)) {
    const near = guidelines.filter((g) => g.slug.startsWith(s) || slugOf(g.title).startsWith(s));
    if (near.length !== 1) {
      showUnknown(s, v);
      return;
    }
    s = near[0].slug;
  }
  const canon = `#/${v ? `${v}/` : ""}${s}`;
  if (location.hash !== canon) history.replaceState(null, "", canon);
  load(s, v).catch((e) => toast(`Could not open ${s}: ${e.message}`, "err"));
}
function showAdmin() {
  noArticle();
  onLanding = false;
  plainHeader("Studio Admin", [{ text: "Home", href: "#/" }, { text: "Studio Admin" }]);
  $("#saved").textContent = "";
  {
    const info = h2("p", "hero-info"), help = h2("a", "", "Help and manual");
    help.href = "./help.html#admin";
    help.target = "_blank";
    help.rel = "noopener";
    help.insertAdjacentHTML("beforeend", svg("arrowUpRight", 14));
    info.append(document.createTextNode("Manage people, roles and tasks. Back up and restore the work. Only the super admin sees this page."), h2("br"), help);
    $("#hero").append(info);
  }
  const box = $("#content");
  box.replaceChildren();
  if (!amAdmin() || viewAs) {
    box.append(h2("p", "", "Only the super admin can open this page. Connect GitHub with the admin account."));
    return;
  }
  void renderAdmin(box, {
    owner: owner(),
    me: ghLogin,
    team: () => team2,
    setTeam: (t) => {
      team2 = t;
      applyRole();
    },
    toast,
    confirm: confirmBox,
    guidelines: () => guidelines.filter((g) => !g.draft),
    viewAs: (role) => {
      viewAs = role;
      applyRole();
      location.hash = "#/";
      toast(role ? `You now see Studio as ${ROLE_NAMES[role]}. Nothing can be changed.` : "Back to your own view.", "ok");
    }
  });
}
var guidelines = [];
var prettyName = (s) => s.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
async function addBranchGuidelines() {
  const names = await listBranches().catch(() => []);
  for (const n of names) {
    const s = n.match(/^v\d[\w.-]*\/([a-z0-9-]+)$/)?.[1];
    if (s && !guidelines.some((g) => g.slug === s)) guidelines.push({ slug: s, title: prettyName(s), draft: true });
  }
}
var ghLogin = store.get("ghlogin");
var histKey = () => "hist:" + (ghLogin || "guest");
var readHist = () => {
  try {
    return JSON.parse(store.get(histKey()) || "[]");
  } catch {
    return [];
  }
};
var ACT_LABEL = { sent: "sent to UX writer", "to-writer": "sent to UX writer", "to-editor": "sent to editor", returned: "returned to designer", back: "sent back to designer", approved: "approved", uploaded: "marked uploaded to AEM" };
function logAct(action) {
  if (!slug2 || !model) return;
  const list = readHist(), role = $("#role").value;
  const a = { slug: slug2, title: title(), version, action, role, time: now() };
  const last = list[0];
  if (last && last.slug === a.slug && last.version === a.version && last.action === a.action && Date.parse(a.time) - Date.parse(last.time) < 3e5) list[0] = a;
  else list.unshift(a);
  store.set(histKey(), JSON.stringify(list.slice(0, 60)));
}
function localDrafts() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? "";
      const m = k.match(/^draft:([^:]+):([^:]+)$/);
      if (!m || m[2] === "main") continue;
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      try {
        const d = JSON.parse(raw);
        if (!d?.model?.sections) continue;
        out.push({ slug: m[1], version: m[2], title: d.model.pageTitle ?? prettyName(m[1]), done: doneCount(d.model, d.review?.state?.skipped ?? []), time: localStorage.getItem(`${k}:t`) ?? "" });
      } catch {
      }
    }
  } catch {
  }
  return out.sort((a, b) => b.time.localeCompare(a.time));
}
function addLocalDrafts() {
  for (const d of localDrafts()) if (!guidelines.some((g) => g.slug === d.slug)) guidelines.push({ slug: d.slug, title: d.title, draft: true });
}
async function progressLine(slugX, v) {
  const d = localDrafts().find((x) => x.slug === slugX && x.version === v);
  if (d) return `${d.done} of ${TOTAL} steps \xB7 changes kept in this browser, not on GitHub yet${d.time ? ` (${ago(d.time)})` : ""}`;
  if (!v) return "";
  try {
    const r = await fetch(`${rawBase(branchName(v, slugX))}/content/${slugX}/guideline.json`);
    if (!r.ok) return "";
    const doc = await r.json();
    const st = await stateOf(slugX, v);
    return `${doneCount(doc.model, st.skipped ?? [])} of ${TOTAL} steps \xB7 saved on GitHub`;
  } catch {
    return "";
  }
}
var actHref = (a) => a.version ? "#/" + a.version + "/" + a.slug : "#/" + a.slug;
var actName = (a) => a.title + " \xB7 " + (a.version ? toDisplayVersion(a.version) + " update" : "published");
function ago(t) {
  const m = Math.round((Date.now() - Date.parse(t)) / 6e4);
  if (m < 1) return "just now";
  if (m < 60) return m + " min ago";
  const hr = Math.round(m / 60);
  if (hr < 24) return hr + " h ago";
  const d = Math.round(hr / 24);
  return d < 8 ? d + " day" + (d === 1 ? "" : "s") + " ago" : when(t);
}
function openGuidelinesMenu(anchor) {
  const m = $("#vermenu");
  if (!m.hidden) {
    closeVersionMenu();
    return;
  }
  closeRoleMenu();
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 260)) + "px";
  m.style.top = r.bottom + 6 + "px";
  m.style.bottom = "auto";
  m.replaceChildren();
  m.classList.add("gmenu");
  for (const g of [...guidelines].sort((x, y) => x.title.localeCompare(y.title))) {
    const b = h2("button", "", g.title + (g.draft ? " (new)" : ""));
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(!onLanding && g.slug === slug2));
    b.addEventListener("click", () => {
      closeVersionMenu();
      location.hash = "#/" + g.slug;
    });
    m.append(b);
  }
  m.append(h2("hr"));
  const home = h2("button", "homeitem");
  home.innerHTML = `${svg("home", 18)}<span>Home</span>`;
  home.title = "Start screen";
  home.addEventListener("click", () => {
    closeVersionMenu();
    location.hash = "#/";
  });
  m.append(home);
  m.hidden = false;
}
var labelled = (text, control) => {
  const l = h2("label");
  l.append(h2("span", "", text), control);
  return l;
};
async function suggestVersion(s) {
  const [pub, mine, all] = await Promise.all([s ? publishedOf(s) : Promise.resolve(""), s ? versionsOf(s) : Promise.resolve([]), allVersions()]);
  const pb = pub ? toBranchVersion(pub) : "";
  const ok = (v) => !mine.includes(v) && v !== pb && (!pb || newestFirst(v, pb) < 0);
  const hit = all.find(ok);
  if (hit) return toDisplayVersion(hit);
  if (pub && isVersion(pub)) {
    const [a, b] = vParts(toBranchVersion(pub));
    return `${a}.${b + 1}`;
  }
  return all[0] ? toDisplayVersion(all[0]) : "";
}
var readTeam = () => {
  try {
    return { designer: "", writer: "", editor: "", ...JSON.parse(store.get("team") || "{}") };
  } catch {
    return { designer: "", writer: "", editor: "" };
  }
};
async function startVersion(team3, text) {
  store.set("team", JSON.stringify(team3));
  review.state.team = team3;
  review.state.status ??= "draft";
  const nm = $("#name");
  if (!nm.value.trim() && team3.designer) {
    nm.value = team3.designer;
    store.set("name", team3.designer);
  }
  if (!getToken()) {
    save();
    toast(`${text} is ready in this browser. Paste your GitHub token (bottom right) and click Save to create it on GitHub.`, "ok");
    renderBar();
    return;
  }
  try {
    await commitVersion(`${title()}: ${text} by ${me()}`);
  } catch (e) {
    saveFailed(e);
  }
}
var stateCache = /* @__PURE__ */ new Map();
function stateOf(s, bv) {
  const k = s + "|" + bv;
  let p = stateCache.get(k);
  if (!p) {
    p = fetch(`${rawBase(branchName(bv, s))}/content/${s}/review/state.json`).then((r) => r.ok ? r.json() : {}).catch(() => ({}));
    stateCache.set(k, p);
  }
  return p;
}
var stageOf = (st) => {
  const raw = st.status ?? "draft";
  return LEGACY[raw] ?? raw;
};
var roleOfStage = (st) => st === "writer" ? "writer" : st === "editor" || st === "approved" ? "editor" : st === "uploaded" ? "" : "designer";
async function pool(items, n, fn) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => {
    while (q.length) await fn(q.shift()).catch(() => void 0);
  }));
}
var tile = (id, ico, head, text) => {
  const b = h2("button", "ws-tile");
  b.type = "button";
  b.dataset.panel = id;
  b.setAttribute("aria-expanded", "false");
  b.innerHTML = `<span class="ws-ico">${svg(ico, 26)}</span><span class="ws-t"><b>${head}</b><span>${text}</span></span>`;
  return b;
};
function showLanding() {
  onLanding = true;
  document.body.classList.add("landing");
  document.body.classList.remove("drawer-open");
  selBid = selSid = "";
  chip.hidden = bar.hidden = bmenu.hidden = true;
  selFrame.hidden = true;
  document.body.classList.remove("editing");
  closeVersionMenu();
  syncVerChip();
  $("#saved").textContent = "";
  const hero = $("#hero");
  hero.replaceChildren();
  hero.append(icon("anvil-grid", 555, 172, "anvil"), crumbs([{ text: "Home" }]), h2("h1", "", "Guideline Studio"));
  const info = h2("p", "hero-info");
  const hl = h2("a");
  hl.href = "./help.html";
  hl.target = "_blank";
  hl.rel = "noopener";
  hl.title = "Roles, token, work flow, statuses, questions and answers (opens in a new tab)";
  hl.append(document.createTextNode("Help and manual"));
  hl.insertAdjacentHTML("beforeend", svg("arrowUpRight", 14));
  info.append(hl);
  if (amAdmin() && !viewAs) {
    const ad = h2("a", "", "Admin: people and backup");
    ad.href = "#/admin";
    info.append(ad);
  }
  if (viewAs) {
    info.append(btn2(`Stop viewing as ${ROLE_NAMES[viewAs]}`, () => {
      viewAs = "";
      applyRole();
      showLanding();
    }, "small"));
  } else if (!myRoles().length) info.append(h2("span", "", ghLogin ? "You have no role yet. Ask the admin." : "Read only. Connect GitHub at the top right."));
  hero.append(info);
  $("#onpage-list").replaceChildren();
  const box = $("#content");
  box.replaceChildren();
  const ws = h2("div", "ws");
  box.append(ws);
  const first = guidelines.find((g) => g.slug === store.get("slug"))?.slug ?? guidelines[0]?.slug ?? "";
  const cont = h2("section", "ws-cont");
  cont.hidden = true;
  ws.append(cont);
  const showCont = (a) => {
    cont.replaceChildren();
    const t = h2("div", "ws-cont-t");
    t.append(h2("span", "ws-kicker", "Continue where you stopped"), h2("b", "", a.title), h2("span", "muted", a.line));
    const go = h2("a", "ws-go", "Continue");
    go.href = a.href;
    cont.append(t, go);
    cont.hidden = false;
  };
  void (async () => {
    await listBranches().catch(() => []);
    const list = readHist();
    let keep = list.slice();
    for (const a of myRoles().length ? list : []) {
      if (a.version) {
        const st = stageOf(await stateOf(a.slug, a.version).catch(() => ({})));
        if (st === "approved" || st === "uploaded" || !myRoles().includes(stageRole(st))) continue;
      }
      const exists = !guidelines.some((g) => g.slug === a.slug) ? false : a.version ? (await versionsOf(a.slug)).includes(a.version) || !!store.get(draftKey(a.slug, a.version)) : true;
      if (!exists) {
        keep = keep.filter((x) => x !== a);
        continue;
      }
      if (cont.dataset.mine !== "1") {
        showCont({ title: actName(a), line: `${a.action} \xB7 ${ago(a.time)}`, href: actHref(a) });
        void progressLine(a.slug, a.version).then((txt) => {
          const m = cont.querySelector(".ws-cont-t .muted");
          if (m && txt) m.textContent = `${txt} \xB7 ${a.action} ${ago(a.time)}`;
        });
      }
      break;
    }
    if (keep.length !== list.length) store.set(histKey(), JSON.stringify(keep));
  })();
  const feed = h2("div", "v3-feed");
  ws.append(feed);
  {
    const ds = localDrafts();
    if (ds.length) {
      const box2 = h2("section", "v3-box v3-unf");
      box2.append(h2("h2", "ws-h", "Unfinished work"));
      const ul2 = h2("ul", "v3-tlist");
      for (const d of ds.slice(0, 6)) {
        const li = h2("li", "v3-ti");
        const a = h2("a", "");
        a.href = `#/${d.version}/${d.slug}`;
        const main = h2("span", "v3-tmain");
        main.append(h2("span", "v3-tname", `${d.title} ${toDisplayVersion(d.version)}`), (() => {
          const c = h2("span", "v3-tc");
          c.append(h2("span", "v3-tg", `${d.done} of ${TOTAL} steps`));
          if (d.time) c.append(h2("span", "v3-tg", ago(d.time)));
          return c;
        })());
        a.append(main, h2("span", "v3-topen", "Continue"));
        li.append(a);
        ul2.append(li);
      }
      box2.append(ul2);
      feed.append(box2);
    }
  }
  const role0 = roleNow(), isEd = role0 === "editor";
  const sinceBox = h2("section", "v3-box"), editsBox = h2("section", "v3-box");
  feed.append(sinceBox);
  sinceBox.append(h2("h2", "ws-h", isEd ? "Since your last visit" : "Your tasks"), h2("p", "muted", "Reading the versions\u2026"));
  sinceBox.hidden = isEd;
  editsBox.append(h2("h2", "ws-h", "Suggestions and edits"), h2("p", "muted", "Reading the versions\u2026"));
  feedItems = [];
  homeVersions = [];
  homeTasks = [];
  if (isEd && may("approve")) {
    ws.append(h2("h2", "ws-h", "What do you want to do?"));
    const tiles = h2("div", "ws-tiles v3-two"), panels = h2("div", "ws-panels");
    const tV = tile("version", "edit", "New version of a guideline", "The guideline exists. Start its next version and pick the designer.");
    const tN = tile("new", "newfile", "New guideline", "The guideline does not exist yet. It starts empty, with a guide.");
    tiles.append(tV, tN);
    ws.append(tiles, panels);
    const pv = h2("section", "ws-panel");
    pv.dataset.panel = "version";
    pv.hidden = true;
    const pn = h2("section", "ws-panel");
    pn.dataset.panel = "new";
    pn.hidden = true;
    panels.append(pv, pn);
    const open2 = (id) => {
      tiles.querySelectorAll(".ws-tile").forEach((t) => {
        const on = t.dataset.panel === id;
        t.classList.toggle("on", on);
        t.setAttribute("aria-expanded", String(on));
      });
      panels.querySelectorAll(".ws-panel").forEach((p) => p.hidden = p.dataset.panel !== id);
    };
    tiles.addEventListener("click", (e) => {
      const t = e.target.closest(".ws-tile");
      if (!t) return;
      const id = t.classList.contains("on") ? "" : t.dataset.panel;
      open2(id);
      if (id === "version") newVersionWizard(pv);
      if (id === "new") newGuidelineWizard(pn);
    });
  }
  if (isEd) ws.append(h2("h2", "ws-h", "Guidelines"));
  const bar2 = h2("div", "ws-filter"), fchips = h2("div", "ws-chips");
  const FIL = [["mine", "My tasks"], ["wip", "In progress"], ["st:approved", "Approved"], ["st:uploaded", "In AEM"], ["pub", "Published"], ["all", "All"]];
  const STAGES = ROLES.map((r) => [r, ROLE_NAMES[r]]);
  const CHIPST = [["approved", "Approved"], ["uploaded", "In AEM"]];
  let filter = isEd ? "all" : "mine", touched = !isEd, q = "";
  const fb = /* @__PURE__ */ new Map();
  for (const [k, t] of FIL) {
    const c = h2("button", "ws-chip", t);
    c.type = "button";
    c.addEventListener("click", () => {
      filter = filter === k && k !== "all" ? "all" : k;
      touched = true;
      apply();
    });
    fb.set(k, c);
    fchips.append(c);
  }
  const search = h2("input");
  search.type = "search";
  search.id = "l-search";
  search.placeholder = "Search guidelines";
  search.setAttribute("aria-label", "Search guidelines");
  search.addEventListener("input", () => {
    q = search.value.trim().toLowerCase();
    apply();
  });
  const sel = h2("select", "ws-status");
  sel.setAttribute("aria-label", "Filter by who has it");
  sel.add(new Option("Assigned to", "all"));
  for (const [k, t] of STAGES) sel.add(new Option(t, "st:" + k));
  sel.addEventListener("change", () => {
    filter = sel.value;
    touched = true;
    apply();
  });
  const left = h2("div", "ws-fleft");
  left.append(fchips, sel);
  bar2.append(left, search);
  if (isEd) ws.append(bar2);
  const ul = h2("ul", "ws-list");
  if (isEd) ws.append(ul);
  const role = () => $("#role").value;
  const items = /* @__PURE__ */ new Map();
  for (const g of [...guidelines].sort((x, y) => x.title.localeCompare(y.title))) {
    const li = h2("li", "ws-g");
    li.dataset.name = (g.title + " " + g.slug).toLowerCase();
    li.dataset.loaded = "";
    const head = h2("div", "ws-gh"), a = h2("a", "name");
    a.href = "#/" + g.slug;
    a.innerHTML = `${esc3(g.title)}${svg("arrowUpRight", 16)}`;
    a.title = "Open the published guideline";
    head.append(a, h2("span", "muted ws-slug", g.slug));
    const rows = h2("ul", "ws-v");
    rows.append(h2("li", "ws-load muted", "Loading versions\u2026"));
    li.append(head, rows);
    ul.append(li);
    items.set(g.slug, li);
  }
  const addRow = (li, o) => {
    const r = h2("li", "ws-vrow");
    r.dataset.kind = o.kind;
    r.dataset.mine = o.mine ? "1" : "";
    r.dataset.stage = o.stage;
    const done2 = o.stage === "approved" || o.stage === "uploaded";
    const stat = h2("span", "ws-stat " + (done2 ? "done" : o.stage === "published" ? "pub" : "now"), o.stage === "uploaded" ? "In AEM" : o.stage === "published" ? "On the portal" : STATUS2[o.stage] ?? o.stage);
    const ver = h2("a", "ws-ver", o.label);
    ver.href = o.href;
    ver.title = o.mine ? "Continue" : "Open";
    r.append(ver, stat, h2("span", "ws-who muted", o.who));
    li.querySelector(".ws-v").append(r);
  };
  const apply = () => {
    fb.forEach((c, k) => c.classList.toggle("on", k === filter));
    let n = { mine: 0, wip: 0, pub: 0 };
    const sc = {};
    ul.querySelectorAll(":scope > li").forEach((li) => {
      const hit = !q || (li.dataset.name ?? "").includes(q);
      let shown = 0;
      li.querySelectorAll(".ws-vrow").forEach((r) => {
        const k0 = r.dataset.kind, mine = !!r.dataset.mine;
        const finished = r.dataset.stage === "approved" || r.dataset.stage === "uploaded";
        const k = k0 === "wip" && finished ? "done" : k0;
        if (hit) {
          const sg = r.dataset.stage === "draft" ? "designer" : r.dataset.stage;
          sc[sg] = (sc[sg] ?? 0) + 1;
          if (mine) n.mine++;
          if (k === "wip") n.wip++;
          if (k === "pub") n.pub++;
        }
        const stg = r.dataset.stage === "draft" ? "designer" : r.dataset.stage;
        const on = filter === "all" || filter === "mine" && mine || filter === "wip" && k === "wip" || filter === "pub" && k === "pub" || filter === "st:" + stg;
        r.hidden = !on;
        if (on) shown++;
      });
      const vis = [...li.querySelectorAll(".ws-vrow")].filter((r) => !r.hidden);
      li.querySelectorAll(".ws-vrow").forEach((r) => r.classList.remove("last"));
      vis[vis.length - 1]?.classList.add("last");
      li.hidden = !hit || !!li.dataset.loaded && !shown;
      const load2 = li.querySelector(".ws-load");
      if (load2) load2.hidden = filter !== "all" && !!li.dataset.loaded;
    });
    fb.get("mine").textContent = `My tasks \xB7 ${n.mine}`;
    fb.get("wip").textContent = `In progress \xB7 ${n.wip}`;
    fb.get("pub").textContent = `Published \xB7 ${n.pub}`;
    fb.get("all").textContent = "All";
    for (const [k, t] of CHIPST) {
      const c = fb.get("st:" + k);
      c.textContent = `${t} \xB7 ${sc[k] ?? 0}`;
      c.classList.toggle("on", filter === "st:" + k);
    }
    STAGES.forEach(([k, t], i) => {
      sel.options[i + 1].text = `${t} \xB7 ${sc[k] ?? 0}`;
    });
    const inSel = STAGES.some(([k]) => filter === "st:" + k);
    sel.value = inSel ? filter : "all";
    sel.classList.toggle("on", inSel);
  };
  apply();
  void (async () => {
    await listBranches().catch(() => []);
    await pool(guidelines, 6, async (g) => {
      const li = items.get(g.slug);
      const [pub, vs] = await Promise.all([publishedOf(g.slug), versionsOf(g.slug)]);
      const sts = await Promise.all(vs.map((v) => stateOf(g.slug, v)));
      await feedCollect(g, vs, sts);
      li.querySelector(".ws-v").replaceChildren();
      vs.forEach((v, i) => {
        const st = stageOf(sts[i]), r = roleOfStage(st), mine = !!r && r === role() && myRoles().length > 0;
        addRow(li, { kind: "wip", label: `${toDisplayVersion(v)} update`, href: `#/${v}/${g.slug}`, stage: st, who: ((l) => l ? `${st === "approved" || st === "uploaded" ? "by" : "sent by"} ${l.name}` : "")((sts[i].signoffs ?? []).slice(-1)[0]), mine });
        if (mine && cont.dataset.mine !== "1") {
          cont.dataset.mine = "1";
          showCont({ title: `${g.title} \xB7 ${toDisplayVersion(v)} update`, line: `Waits for you as ${ROLE_NAMES[role()] ?? role()} \xB7 ${STATUS2[st] ?? st}`, href: `#/${v}/${g.slug}` });
        }
      });
      if (!g.draft && pub) addRow(li, { kind: "pub", label: `Published ${pub}`, href: `#/${g.slug}`, stage: "published", who: "", mine: false });
      if (!li.querySelector(".ws-vrow")) li.querySelector(".ws-v").append(h2("li", "ws-load muted", "No version yet"));
      li.dataset.loaded = "1";
      apply();
    });
    if (!touched && fb.get("mine").textContent !== "My tasks \xB7 0") filter = "mine";
    apply();
    const offline = await listBranches().then(() => false).catch(() => true);
    if (offline) sinceBox.hidden = false;
    if (offline) sinceBox.replaceChildren(h2("h2", "ws-h", isEd ? "Since your last visit" : "Your tasks"), h2("p", "muted", "GitHub did not answer (too many calls without a token). Paste your GitHub token at the bottom right, then open the start screen again."));
    else if (isEd) renderSinceTasks(sinceBox);
    else renderTaskPreview(sinceBox);
    if (!isEd && !ul.querySelector('.ws-vrow[data-mine="1"]')) {
      const e = h2("li", "v3-empty");
      e.append(h2("strong", "", "No task for you now."), h2("span", "muted", " The editor gives you the next task. You get an email when it comes."));
      ul.append(e);
    }
  })();
}
async function createGuideline(o) {
  const d = o.version.replace(/^v/i, "");
  if (!isVersion(d)) throw new Error("Type the version as numbers with a dot, for example 1.158.");
  const images = /* @__PURE__ */ new Map();
  let model2;
  let meta = {};
  if (o.mode === "import") {
    const json = o.files.find((f) => /\.json$/i.test(f.name)), md = o.files.find((f) => /\.md$/i.test(f.name));
    if (!json && !md) throw new Error("Add a guideline.json or a guideline.md file to import.");
    if (json) {
      let obj;
      try {
        obj = JSON.parse(await json.text());
      } catch {
        throw new Error(`${json.name} is not valid JSON.`);
      }
      const m = obj?.model ?? obj;
      if (!Array.isArray(m?.sections)) throw new Error(`${json.name} has no "sections" list. Use the guideline.json from the Figma export.`);
      model2 = m;
      meta = obj?.model ? { ...obj.meta ?? {} } : {};
    } else {
      try {
        const p = parseGuidelineMd(await md.text());
        model2 = p.model;
        meta = { ...p.meta };
      } catch (e) {
        throw new Error(`${md.name}: ${e.message}`);
      }
    }
    try {
      model2 = normalizeToReference(model2);
    } catch {
    }
  } else if (o.mode === "guided") {
    model2 = { component: "", source: "figma", sections: [] };
    meta = { guided: true };
  } else if (o.mode === "copy") {
    if (!o.copySlug) throw new Error("Pick the guideline to copy.");
    const ref = o.copyVersion ? branchName(o.copyVersion, o.copySlug) : MAIN;
    const src = await readJson(`content/${o.copySlug}/guideline.json`, ref, void 0);
    if (!src?.model) throw new Error(`Could not read the guideline to copy (${o.copySlug}).`);
    model2 = JSON.parse(JSON.stringify(src.model));
    toast("Copying the images\u2026", "busy");
    for (const b of imagesOf(model2)) {
      const buf = await readBinary(`content/${o.copySlug}/${imageFile(b)}`, ref);
      if (buf) images.set(imageFile(b), buf);
    }
  } else {
    const tpl = await fetch(`../templates/guideline-template.json?v=${Date.now()}`).then((r) => r.ok ? r.json() : null).catch(() => null);
    if (tpl?.model?.sections) {
      model2 = JSON.parse(JSON.stringify(tpl.model));
      toast("Copying the template pictures\u2026", "busy");
      const ph = /* @__PURE__ */ new Map();
      for (const b of imagesOf(model2)) {
        const key = b.placeholder;
        delete b.placeholder;
        if (!key) continue;
        if (!ph.has(key)) ph.set(key, await fetch(`../templates/images/${key}.png`).then((r) => r.ok ? r.arrayBuffer() : null).catch(() => null));
        const buf = ph.get(key);
        if (buf) images.set(imageFile(b), buf);
      }
    } else {
      model2 = { component: "", source: "figma", sections: rules2.requiredSections.map((t) => ({ title: t, titleLevel: "h2", blocks: [{ type: "text", html: "<p></p>" }] })) };
      try {
        model2 = normalizeToReference(model2);
      } catch {
      }
    }
  }
  const name = o.name || model2.pageTitle || "";
  if (!name) throw new Error("Type the name of the guideline.");
  const s = slugOf(o.slug || name);
  if (!s) throw new Error("Type a short name with letters or numbers.");
  if (guidelines.some((g) => g.slug === s)) throw new Error(`A guideline "${s}" exists already. To make the next version of it, use "Update a guideline". For a separate new guideline, type another name and address.`);
  model2.component = s;
  model2.pageTitle = name;
  const notes = [];
  if (o.mode === "import") {
    const wanted = new Map(imagesOf(model2).map((b) => [imageFile(b).slice("images/".length, -4), imageFile(b)]));
    for (const f of o.files.filter((x) => /\.png$/i.test(x.name))) {
      const key = slugOf(f.name.replace(/\.png$/i, "")), path = wanted.get(key);
      if (path) images.set(path, await f.arrayBuffer());
      else notes.push(`${f.name} matches no image in the article`);
    }
    const missing = [...wanted.values()].filter((p) => !images.has(p)).length;
    if (missing) notes.push(`${missing} image${missing === 1 ? "" : "s"} still missing: add them in the page`);
  }
  const bv = toBranchVersion(d);
  newDraft = { slug: s, version: bv, doc: { meta: { ...meta, version: d }, model: model2 }, images };
  guidelines.push({ slug: s, title: name, draft: true });
  history.replaceState(null, "", `#/${bv}/${s}`);
  await load(s, bv, true);
  save();
  toast(`New guideline "${name}" ${d} is ready in this browser. Click Save to create it on GitHub.${notes.length ? ` ${notes.join(". ")}.` : ""}`, notes.length ? "err" : "ok");
}
function crumbs(parts) {
  const bc = h2("div", "breadcrumb");
  parts.forEach((p, i) => {
    if (i) bc.append(h2("span", "", "/"));
    if (p.menu) {
      const b = h2("button", "", p.text + " \u25BE");
      b.type = "button";
      b.title = "All guidelines: click one to open it";
      b.setAttribute("aria-haspopup", "true");
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        openGuidelinesMenu(b);
      });
      bc.append(b);
    } else if (p.href) {
      const a = h2("a", "", p.text);
      a.href = p.href;
      bc.append(a);
    } else bc.append(h2("span", "", p.text));
  });
  return bc;
}
function plainHeader(text = "Guideline Studio", parts = [{ text: "Home", href: "#/" }, { text: "Components", menu: true }]) {
  const hero = $("#hero");
  hero.replaceChildren();
  const bc = crumbs(parts);
  hero.append(icon("anvil-grid", 555, 172, "anvil"), bc, h2("h1", "", text));
  $("#onpage-list").replaceChildren();
}
function noArticle() {
  model = void 0;
  version = "";
  slug2 = "";
  dirty = false;
  document.body.classList.add("landing");
  document.body.classList.remove("drawer-open", "editing");
  document.querySelector("#assignbtn")?.remove();
  chip.hidden = bar.hidden = bmenu.hidden = true;
  selFrame.hidden = true;
}
function showUnknown(name, v) {
  noArticle();
  plainHeader();
  $("#saved").textContent = "";
  const box = $("#content");
  box.replaceChildren();
  const card2 = h2("div", "missing");
  card2.append(h2("h2", "", `No guideline named "${name}"`), h2("p", "", "Pick one of these:"));
  for (const g of guidelines) {
    const a = h2("a", "", g.title);
    a.href = `#/${v ? `${v}/` : ""}${g.slug}`;
    card2.append(a);
  }
  box.append(card2);
}
function showMissing(s, v, pub) {
  noArticle();
  plainHeader("Guideline Studio", [{ text: "Home", href: "#/" }, { text: "Components", menu: true }, { text: guidelines.find((g) => g.slug === s)?.title ?? prettyName(s), href: "#/" + s }]);
  $("#saved").textContent = "";
  const box = $("#content");
  box.replaceChildren();
  const card2 = h2("div", "missing");
  const dv = toDisplayVersion(v), dp = toDisplayVersion(pub) || "\u2014";
  card2.append(
    h2("h2", "", `Version ${dv} is not started yet`),
    h2("p", "", `This guideline has no update for ${dv}. The published version is ${dp}. Starting ${dv} copies the published version. Nothing changes on GitHub until you click Save.`)
  );
  const start = btn2(`Start ${dv} from ${dp}`, () => {
    load(s, v, true).catch((e) => toast(`Could not start ${dv}: ${e.message}`, "err"));
  }, "primary");
  const latest = h2("a", "", `Show the published version (${dp})`);
  latest.href = `#/${s}`;
  const home = h2("a", "", "Go to the start screen");
  home.href = "#/";
  card2.append(start, latest, home);
  box.append(card2);
}
var fixesMade = () => review.history.filter((x) => x.kind === "fix").length;
var lastEdit = () => review.history.reduce((m, x) => x.time > m ? x.time : m, "");
var checkIsStale = () => !!review.state.lastCheck && lastEdit() > review.state.lastCheck.time;
function skipCheck(reason = "") {
  review.state.dismissed = void 0;
  review.state.lastCheck = { by: me(), role: $("#role").value, time: now(), errors: errors(), hints: findings.filter((f) => f.severity === "warning").length, fixes: fixesMade(), copilot: `skipped, checked by a person${reason ? `: ${reason}` : ""}`, skipped: true };
  renderBar();
  renderSide();
  save();
}
function gateReason() {
  const lc = review.state.lastCheck, fc = finalCheck2;
  if (fc?.state === "success" || lc && !checkIsStale() && (lc.skipped || lcErr(lc) === 0)) return "";
  if (!lc && review.state.dismissed) return "";
  if (!lc && fc?.state === "failure") return `The automatic final check found errors: ${fc.description}`;
  if (!lc) return "Nobody has run the check on this version.";
  if (checkIsStale()) return `The text changed after the last check (${lc.by}, ${when(lc.time)}).`;
  return `The last check found ${lcErr(lc)} error${lcErr(lc) === 1 ? "" : "s"} (${lc.by}, ${when(lc.time)}).`;
}
function askCheck(reason) {
  return new Promise((resolve) => {
    const d = $("#gate");
    d.replaceChildren();
    let done2 = false;
    const end = (ok) => {
      if (done2) return;
      done2 = true;
      if (d.open) d.close();
      resolve(ok);
    };
    d.onclose = () => end(false);
    d.append(h2("h3", "", "Before this goes to AEM"), h2("p", "", reason), h2("p", "muted", "You decide: run the check now, or skip it if you checked the article yourself. Skipping is written in the record with your name."));
    const row2 = h2("div", "row");
    row2.append(
      btn2("Run check now", () => {
        end(false);
        runCheck().catch((e) => toast(`Check failed: ${e.message}`, "err"));
      }, "small primary"),
      btn2("Skip: I checked it myself", () => {
        end(false);
        void askText("Why is the check skipped?", "One short reason").then((why) => {
          if (why) {
            skipCheck(why);
            toast("Skipped. Click the button again to continue.", "ok");
          }
        });
      }, "small"),
      btn2("Cancel", () => end(false), "small")
    );
    d.append(row2);
    d.showModal();
  });
}
async function gateOk() {
  const why = gateReason();
  return why ? askCheck(why) : true;
}
function replaceOnce(v, kind, original, fix) {
  if (kind === "plain") return v.includes(original) ? v.replace(original, fix) : null;
  const doc = new DOMParser().parseFromString(`<body>${v}</body>`, "text/html");
  const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let n;
  while (n = w.nextNode()) {
    const s = n.nodeValue ?? "";
    if (s.includes(original)) {
      n.nodeValue = s.replace(original, fix);
      return clean(doc.body.innerHTML, kind === "inline");
    }
  }
  return null;
}
function aiKeyOf(f) {
  const hits = [...F.values()].filter((fl) => toText(fl.get(), fl.kind).includes(f.original));
  const tail = f.where.split(">").pop()?.trim().toLowerCase() ?? "";
  return (hits.length === 1 ? hits[0] : hits.find((fl) => tail && fl.section.toLowerCase().includes(tail)) ?? hits[0])?.key;
}
function applyAiFix(f) {
  const hits = [...F.values()].filter((fl) => toText(fl.get(), fl.kind).includes(f.original));
  const tail = f.where.split(">").pop()?.trim().toLowerCase() ?? "";
  const pick = hits.length === 1 ? hits[0] : hits.find((fl) => tail && fl.section.toLowerCase().includes(tail)) ?? hits[0];
  const nv = pick ? replaceOnce(pick.get(), pick.kind, f.original, f.fix) : null;
  if (!pick || nv === null) {
    toast("This fix cannot be applied by itself (the text is split by bold or a link). Change it by hand.", "err");
    return;
  }
  (review.state.aiDone ??= []).push(aiKey(f));
  commit(pick.key, nv, "fix");
  jump(pick.key);
}
function applyAllAi() {
  const done2 = new Set(review.state.aiDone ?? []);
  const todo = (aiReport?.findings ?? []).filter((f) => !done2.has(aiKey(f)) && !aiWritable(f));
  let applied = 0, skipped = 0;
  for (const f of todo) {
    const before2 = review.state.aiDone?.length ?? 0;
    applyAiFix(f);
    if ((review.state.aiDone?.length ?? 0) > before2) applied++;
    else skipped++;
  }
  toast(`Applied ${applied} fix${applied === 1 ? "" : "es"}${skipped ? `. ${skipped} could not be applied by itself: change those by hand.` : "."}`, skipped ? "err" : "ok");
  renderSide();
}
function dismissAllAi() {
  recordNow(() => {
    if (aiReport) review.state.aiDone = aiReport.findings.map(aiKey);
  });
  review.state.lastCheck = void 0;
  review.state.dismissed = { by: me(), role: $("#role").value, time: now() };
  renderBar();
  renderSide();
  save();
  toast(`Check dismissed by ${me()}.`, "ok");
}
function dismissAiCheck() {
  if (!aiReport) return;
  recordNow(() => {
    review.state.aiDone = aiReport.findings.map(aiKey);
  });
  save();
  renderSide();
  toast("AI check dismissed. The rule check is unchanged.", "ok");
}
function dismissAi(f) {
  recordNow(() => {
    (review.state.aiDone ??= []).push(aiKey(f));
  });
  save();
  renderSide();
}
function renderAi(p) {
  const box = h2("div", "ai-box");
  const done2 = new Set(review.state.aiDone ?? []);
  if (aiState.phase === "running") box.append(h2("p", "", "\u23F3 AI check (Claude) is running. About a minute."));
  if (aiState.phase === "failed") {
    box.append(h2("p", "", `\u26A0 AI check: ${aiState.msg}`));
    if (aiState.url) {
      const a = h2("a", "", "Open the job on GitHub \u2197");
      a.href = aiState.url;
      a.target = "_blank";
      a.rel = "noopener";
      box.append(a);
    }
  }
  const open2 = aiReport ? aiReport.findings.filter((f) => !done2.has(aiKey(f))) : [];
  if (aiReport) box.append(h2("p", "ai-line", `AI check (${aiReport.model}) \xB7 ${when(aiReport.time)} \xB7 ${aiReport.errors} errors, ${aiReport.hints} hints \xB7 ${open2.length} still open`));
  const running = aiState.phase === "running";
  const go = btn2(aiReport ? "Run AI check again" : "Run AI check", () => {
    void startAiCheck2();
  }, aiReport ? "small" : "small primary");
  go.id = "runai";
  go.disabled = running;
  go.title = "Claude reads the saved version and suggests fixes. Optional. It takes about a minute.";
  if (!aiReport && aiState.phase === "none") box.append(h2("p", "muted", "AI check (optional): not run. It starts only when you click the button."));
  const off = review.state.dismissed && !review.state.lastCheck;
  const ign = btn2(off ? "Checks are ignored" : "Ignore all checks", () => {
    void askText("Why are the checks ignored?", "One short reason").then((why) => {
      if (why) {
        review.history.push({ key: "", label: "Checks ignored", section: "", old: "", new: why, author: me(), time: now(), kind: "assign" });
        dismissAllAi();
      }
    });
  }, "small");
  ign.id = "ignoreall";
  ign.disabled = !!off;
  ign.title = off ? "All checks are ignored. Click Run check in the bar to check again." : "Ignores every check and every finding, with one click. You can run the check again at any time.";
  const brow = h2("div", "row");
  brow.append(go, ign);
  box.append(brow);
  p.append(box);
  if (aiReport) {
    const all = h2("div", "row ai-all");
    all.append(
      btn2(open2.filter((f) => !aiWritable(f)).length ? `Apply ${open2.filter((f) => !aiWritable(f)).length} exact fixes` : "No exact fixes", () => applyAllAi(), "small primary"),
      btn2("Dismiss AI check", () => dismissAiCheck(), "small")
    );
    if (!open2.some((f) => !aiWritable(f))) all.firstChild.disabled = true;
    p.append(all);
  }
  for (const f of open2) {
    const c = card([h2("span", `sev ${f.severity === "error" ? "error" : "warning"}`, f.severity === "error" ? "AI error" : "AI hint"), f.where], document.createTextNode(`${f.problem}
Now: ${f.original}
Fix: ${f.fix}`), aiKeyOf(f));
    const r = h2("div", "row");
    const key = aiKeyOf(f);
    if (aiWritable(f)) r.append(btn2("Write it yourself", () => {
      if (key) jump(key);
    }, "small primary"));
    else r.append(btn2("Apply fix", () => applyAiFix(f), "small primary"));
    r.append(btn2("Dismiss", () => dismissAi(f), "small"));
    c.append(r);
    p.append(c);
  }
}
async function startAiCheck2() {
  if (!getToken() || !version || branch === MAIN) {
    aiState = { phase: "failed", msg: !getToken() ? "Paste your GitHub token first." : "Save the version first. The AI reads the saved version on GitHub." };
    renderSide();
    toast(`The AI check did not start. ${aiState.msg}`, "err");
    return;
  }
  try {
    if (dirty) await commitVersion(`${title()}: saved before the AI check by ${me()}`);
    const since = Date.now() - 6e4;
    await startAiCheck(slug2, targetBranch());
    aiState = { phase: "running" };
    renderSide();
    toast("The AI check is running. The report arrives in about a minute.", "busy");
    pollAi(since);
  } catch (e) {
    const m = e.message, hint = /not accessible|forbidden|Not Found|403|404/i.test(m) ? " Add Actions: read and write to your GitHub token." : "";
    aiState = { phase: "failed", msg: m + hint };
    renderSide();
    toast(`The AI check did not start. ${m}${hint}`, "err");
  }
}
function pollAi(since, round = 0) {
  clearTimeout(aiTimer);
  aiTimer = window.setTimeout(async () => {
    try {
      const run = await aiRunFor(targetBranch());
      if (run && Date.parse(run.created) >= since && run.status === "completed") {
        if (run.conclusion === "success") {
          aiReport = await readJson(`content/${slug2}/review/ai-report.json`, `reports/${targetBranch()}`, null);
          aiState = { phase: "done" };
          const lc = review.state.lastCheck;
          if (lc && aiReport) lc.ai = { errors: aiReport.errors, hints: aiReport.hints, model: aiReport.model, time: aiReport.time };
          renderBar();
          renderSide();
          save();
          toast(`AI check done: ${aiReport?.errors ?? 0} errors, ${aiReport?.hints ?? 0} hints.`, aiReport?.errors ? "err" : "ok");
        } else {
          aiState = { phase: "failed", msg: "The AI job failed. Most likely the secret ANTHROPIC_API_KEY is missing, or the key has no credit.", url: run.url };
          renderSide();
          toast("AI check failed. The Checks tab has the link to the job.", "err");
        }
        return;
      }
    } catch {
    }
    if (round < 40) pollAi(since, round + 1);
    else {
      aiState = { phase: "failed", msg: "No answer after 4 minutes." };
      renderSide();
    }
  }, 6e3);
}
async function runCheck() {
  findings = allFindings();
  const errs = errors(), hints = findings.filter((f) => f.severity === "warning").length;
  let copilot = "not asked (no pull request yet)";
  const n = review.state.pr?.number ?? (version && getToken() ? (await findPR(targetBranch()).catch(() => void 0))?.number : void 0);
  if (n && getToken()) copilot = await requestCopilot(n).catch(() => false) ? "review requested on the pull request" : "not available for this GitHub account";
  review.state.lastCheck = { by: me(), role: $("#role").value, time: now(), errors: errs, hints, fixes: fixesMade(), copilot };
  if (aiReport) {
    const done2 = new Set(review.state.aiDone ?? []);
    const open2 = aiReport.findings.filter((f) => !done2.has(aiKey(f)));
    const e = open2.filter((f) => f.severity === "error").length;
    review.state.lastCheck.ai = { errors: e, hints: open2.length - e, model: aiReport.model, time: aiReport.time };
  }
  review.state.dismissed = void 0;
  tab = "checks";
  document.body.classList.add("drawer-open");
  renderSide();
  renderBar();
  save();
  toast(`The check finished: ${errs} error${errs === 1 ? "" : "s"} and ${hints} hint${hints === 1 ? "" : "s"} to look at.${copilot.startsWith("review requested") ? " Copilot review requested on the pull request." : ""}`, errs ? "err" : "ok");
}
async function load(s, v = "", allowStart = false, from = "") {
  if (model && !onLanding && slug2) store.set(seenKey(), now());
  if (onLanding) markHomeSeen();
  const seq = ++loadSeq;
  onLanding = false;
  document.body.classList.remove("landing");
  closeVersionMenu();
  selBid = selSid = "";
  const exists = v ? newDraft?.slug === s && newDraft.version === v ? false : await branchExists(branchName(v, s)) : false;
  const fresh2 = !!v && !exists;
  const draftNew = fresh2 && newDraft?.slug === s && newDraft.version === v ? newDraft : null;
  const src = exists ? branchName(v, s) : from || MAIN;
  const head = exists ? await headOf(src) ?? "" : "";
  forgetSaved(branchName(v, s));
  const mainDoc = draftNew && !guidelines.some((g) => g.slug === s && !g.draft) ? null : await readJson(`content/${s}/guideline.json`, MAIN, void 0);
  let doc = draftNew ? draftNew.doc : src === MAIN ? mainDoc : await readJson(`content/${s}/guideline.json`, src, void 0);
  const local = store.get(draftKey(s, v));
  if (!doc && fresh2 && local) {
    try {
      doc = { meta: { version: toDisplayVersion(v) }, model: JSON.parse(local).model };
    } catch {
    }
  }
  if (seq !== loadSeq) return;
  if (!doc) {
    showUnknown(s, v);
    return;
  }
  const pubD = mainDoc ? publishedVersion(mainDoc) : "", pub = pubD ? toBranchVersion(pubD) : "";
  if (fresh2 && !draftNew && !allowStart && !local && v !== pub) {
    showMissing(s, v, pub);
    return;
  }
  const loaded = fresh2 ? { suggestions: [], history: [], state: {} } : {
    suggestions: await readJson(`content/${s}/review/suggestions.json`, src, []),
    history: await readJson(`content/${s}/review/history.json`, src, []),
    state: await readJson(`content/${s}/review/state.json`, src, {})
  };
  const report = exists ? await readJson(`content/${s}/review/ai-report.json`, `reports/${src}`, null) : null;
  if (seq !== loadSeq) return;
  slug2 = s;
  store.set("slug", s);
  selKey = "";
  pending.clear();
  version = v;
  branchMissing = fresh2;
  branch = src;
  baseRef = fresh2 ? src : MAIN;
  lastCommitUrl = exists ? store.get(`commit:${branch}`) : "";
  known = new Set(head ? [head] : fresh2 ? ["-new-"] : []);
  baseHead = head;
  published = loaded.state.status === "approved" || loaded.state.status === "uploaded" ? publishState(doc.model, publishedVersion(doc), mainDoc?.model, pubD) : "";
  $("#guideline").value = s;
  $("#version").value = v;
  if (draftNew) for (const [p, buf] of draftNew.images) setPending(`content/${s}/${p}`, { b64: toBase64(buf), url: URL.createObjectURL(new Blob([buf], { type: "image/png" })) });
  docRef = doc;
  model = doc.model;
  baseline = mainDoc?.model ?? null;
  review = loaded;
  aiReport = report;
  aiState = { phase: "none" };
  {
    const old = review.state.status;
    if (old && LEGACY[old]) review.state.status = LEGACY[old];
  }
  const fromLink = new URLSearchParams(location.search).get("jira")?.match(JIRA_KEY)?.[0];
  if (fromLink && review.state.jira !== fromLink.toUpperCase()) {
    review.state.jira = fromLink.toUpperCase();
    save();
  }
  const draft = store.get(draftKey(s, v));
  let note = fresh2 ? `New ${draftNew || !mainDoc ? "guideline" : "version"} ${toDisplayVersion(v)}: not saved yet. Click Save.` : !v ? "Published version. To change it, start a new version." : `Version ${toDisplayVersion(v)}`;
  if (draft) {
    try {
      const d = JSON.parse(draft);
      const old = d.base && head && d.base !== head;
      const use = !old || await confirmBox("Someone saved after your unsaved changes", "Use your changes (they replace the newer text when you save), or open the newest version. Your changes are kept in this browser either way.", "Use my changes");
      if (seq !== loadSeq) return;
      if (use && !wrongArticle(d.model, s)) {
        model = d.model;
        review = d.review;
        dirty = true;
        note = "Your last unsaved work from this browser is back";
      } else {
        store.set(`${draftKey(s, v)}:old`, draft);
        store.set(draftKey(s, v), "");
      }
    } catch {
    }
    for (const r of await allImgs(s, v)) if (!pending.has(r.path)) pending.set(r.path, { b64: r.b64, url: b64Url(r.b64) });
  } else dirty = fresh2;
  dirtySince = dirty ? Date.parse(store.get(`${draftKey(s, v)}:t`)) || Date.now() : 0;
  assignIds(model);
  if (baseline) assignIds(baseline);
  applyRole();
  F = collect(model);
  findings = allFindings();
  undoStack = [];
  redoStack = [];
  lastSnap = snap();
  finalCheck2 = null;
  renderPage();
  renderSide();
  renderBar();
  $("#saved").textContent = note;
  logAct(fresh2 ? "started" : "opened");
  changesOn = false;
  chgIdx = 0;
  {
    const j = store.get("v3jump");
    if (j) {
      store.set("v3jump", "");
      setTimeout(() => {
        const el = chgEl(j);
        if (el) {
          el.scrollIntoView({ block: "center", behavior: "smooth" });
          el.classList.add("hl");
        }
      }, 600);
    }
  }
  setTimeout(() => startTour(), 800);
  sinceOverride = store.get("v3since");
  store.set("v3since", "");
  {
    const t = store.get("v3tab");
    if (t) {
      store.set("v3tab", "");
      tab = t;
      document.body.classList.add("drawer-open");
    }
    if (t && othersChanges().length) {
      changesOn = true;
      renderPage();
      setTimeout(() => goChange(othersChanges().length - 1), 400);
    } else if (t) renderPage();
    if (t) renderSide();
  }
  if (review.state.status === "approved" || review.state.status === "uploaded") refreshFinalCheck();
}
function popup(id, label, host, cls) {
  const b = btn2(label, () => {
    const open2 = pop2.hidden;
    document.querySelectorAll(".v4-pop").forEach((x) => x.hidden = true);
    pop2.hidden = !open2;
  }, `v4-popbtn ${cls}`);
  b.id = `${id}btn`;
  b.setAttribute("aria-haspopup", "true");
  const pop2 = h2("div", `v4-pop ${cls}`);
  pop2.id = id;
  pop2.hidden = true;
  document.addEventListener("click", (e) => {
    const t = e.target;
    if (t.isConnected && !t.closest(`#${id}, #${id}btn, #rolemenu`)) pop2.hidden = true;
  });
  host.append(b);
  document.body.append(pop2);
  return pop2;
}
var prof = popup("profile", "Profile", document.body, "v4-prof");
prof.append(
  h2("label", "muted", "Name"),
  $("#name"),
  h2("label", "muted", "Role"),
  $(".rolewrap"),
  h2("label", "muted", "GitHub token"),
  $("#token"),
  h2("p", "muted", "If the repository is not yours, use a classic token with the repo and workflow boxes.")
);
(async () => {
  rules2 = await rules();
  const list = await listGuidelines();
  mainIndex = list;
  guidelines = list.map((g) => ({ ...g }));
  const tokenBox = $("#token");
  tokenBox.placeholder = getToken() ? "Token saved in this browser" : "Paste GitHub token";
  const showToken = (msg, ok) => {
    $("#saved").textContent = msg;
    $("#saved").style.color = ok ? "#256f3a" : "#aa0808";
  };
  const checkToken = async () => {
    if (!getToken()) {
      tokenBox.placeholder = "Paste GitHub token";
      ghLogin = "";
      store.set("ghlogin", "");
      return;
    }
    tokenBox.placeholder = "Token saved \u2713";
    renderBar();
    try {
      const login = await whoami();
      const was = ghLogin;
      ghLogin = login;
      store.set("ghlogin", login);
      applyRole();
      if (was !== login) {
        if (onLanding) showLanding();
        else if (model) {
          renderPage();
          renderBar();
          renderSide();
        }
      }
      showToken(`Connected to GitHub as ${login}.`, true);
    } catch (e) {
      tokenBox.placeholder = "Token not accepted";
      showToken(e.message, false);
    }
  };
  tokenBox.addEventListener("change", () => {
    const v = tokenBox.value.trim();
    if (!v) return;
    setToken(v);
    tokenBox.value = "";
    checkToken();
  });
  checkToken();
  $("#undo").addEventListener("click", undo);
  $("#redo").addEventListener("click", redo);
  $("#runcheck").addEventListener("click", () => {
    runCheck().catch((e) => toast(`Check failed: ${e.message}`, "err"));
  });
  $("#commit").addEventListener("click", async () => {
    if (!getToken()) {
      toast("Connect GitHub first: click your profile at the top right.", "err");
      return;
    }
    try {
      await commitVersion(`${title()}: saved by ${me()}`);
    } catch (e) {
      saveFailed(e);
    }
  });
  const sel = $("#guideline");
  list.forEach((g) => sel.add(new Option(g.title, g.slug)));
  await autoRole();
  await addBranchGuidelines();
  addLocalDrafts();
  route();
  document.body.classList.add("loaded");
  registerStudioTools({
    guidelines: () => guidelines,
    versionsOf,
    publishedOf,
    stageOf,
    roleOfStage: (st) => roleOfStage(st),
    STATUS: STATUS2,
    STATUS_HINT,
    ROLE_NAMES,
    rules: () => rules2,
    toDisplayVersion,
    toBranchVersion,
    current: () => ({ onLanding, slug: onLanding ? "" : slug2, title: !onLanding && model ? title() : "", version: onLanding ? "" : version, role: $("#role").value, login: ghLogin, name: me() }),
    fields: (m) => {
      assignIds(m);
      return [...collect(m).values()].map((f) => ({ key: f.key, label: f.label, section: f.section, text: f.get() }));
    },
    open: (s, v) => {
      location.hash = v ? `#/${v}/${s}` : `#/${s}`;
    }
  });
})();
var roleNow = () => $("#role").value;
function isWriter() {
  return roleNow() === "writer";
}
var tplModel = null;
var tplReady = fetch(`../templates/guideline-template.json?v=${Date.now()}`).then((r) => r.ok ? r.json() : null).then((d) => tplModel = d?.model ?? null).catch(() => null);
var skippedList = () => review.state.skipped ?? [];
var prog = () => progress(model, skippedList());
var TOTAL = STEPS.length;
function groupOf(sid) {
  const si = sectionIndex(model, sid);
  if (si < 0) return [];
  const [a, e] = groupRange(model, si);
  return model.sections.slice(a, e);
}
function h2IdOf(o) {
  let si = o.bid ? findBlock(model, o.bid)?.si ?? -1 : sectionIndex(model, o.sid ?? "");
  while (si > 0 && ["h3", "h4"].includes(model.sections[si].titleLevel)) si--;
  return si >= 0 ? model.sections[si].id : "";
}
var stepAtSel = () => {
  const sid = selSid || selBid ? h2IdOf({ sid: selSid, bid: selBid }) : "";
  return sid ? stepOfSection(model.sections[sectionIndex(model, sid)]) : void 0;
};
var phCache = /* @__PURE__ */ new Map();
function prepImages(sections) {
  const out = [];
  const walk = (b) => {
    if (b.type === "image" && b.placeholder) {
      out.push({ b, key: b.placeholder });
      delete b.placeholder;
      b.figmaName = imageNameFor(b);
    }
    if (b.type === "columns") b.columns.flat().forEach(walk);
  };
  sections.forEach((s) => s.blocks.forEach(walk));
  return out;
}
async function loadImages(list) {
  for (const { b, key } of list) {
    let p = phCache.get(key);
    if (!p) {
      p = fetch(`../templates/images/${key}.png`).then((r) => r.ok ? r.arrayBuffer() : null).catch(() => null);
      phCache.set(key, p);
    }
    const buf = await p;
    if (buf) setPending(`content/${slug2}/${imageFile(b)}`, { b64: toBase64(buf), url: URL.createObjectURL(new Blob([buf], { type: "image/png" })) });
  }
  if (list.length) renderPage();
}
async function insertStep(stepId, variantId) {
  if (!guard()) return;
  if (!tplModel) {
    toast("The template is loading\u2026", "busy");
    await tplReady;
    if (!tplModel) {
      toast("Could not read the template (docs/templates/guideline-template.json).", "err");
      return;
    }
  }
  const st = stepById(stepId);
  const v = variantId ?? st.variants[0].id;
  if (prog().find((p) => p.step.id === stepId)?.state === "done") {
    toast(`${st.title} is on the page already.`, "err");
    return;
  }
  const group = presetFor(tplModel, stepId, v);
  if (!group.length) return;
  const imgs = prepImages(group);
  const at2 = insertIndexFor(model, stepId);
  if (!structChange(`added the section "${st.title}"`, st.title, `${group[0].id}:section`, () => {
    model.sections.splice(at2, 0, ...group);
    review.state.skipped = skippedList().filter((x) => x !== stepId);
  })) return;
  void loadImages(imgs);
  selectSection(group[0].id);
  requestAnimationFrame(() => document.getElementById(`sec-${group[0].id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  const nx = nextStep(model, skippedList());
  toast(`${st.title} is added. Write over the sample text and replace the pictures.${nx ? ` Next step: ${nx.title}.` : " All steps are in."}`, "ok");
}
function skipStep(stepId) {
  const st = stepById(stepId);
  if (!st || !guard()) return;
  if (!st.optional) {
    toast(`${st.title} is required. It cannot be skipped.`, "err");
    return;
  }
  structChange(`skipped the step "${st.title}"`, st.title, `step:${stepId}`, () => {
    review.state.skipped = [.../* @__PURE__ */ new Set([...skippedList(), stepId])];
  });
  const nx = nextStep(model, skippedList());
  toast(`${st.title} is skipped. You can add it later from the + list.${nx ? ` Next step: ${nx.title}.` : ""}`, "ok");
}
function replaceGroup(h22, next, what) {
  const s = model.sections[sectionIndex(model, h22)];
  if (!s) return false;
  return structChange(what, s.title, `${h22}:section`, () => {
    const si = sectionIndex(model, h22);
    const [a, e] = groupRange(model, si);
    model.sections.splice(a, e - a, ...next);
  });
}
function addAnother(h22) {
  if (!guard()) return;
  const g = groupOf(h22);
  const st = stepOfSection(g[0]);
  if (!st?.units) return;
  const layout = guessLayout(st.id, g);
  if (!layout) return;
  const vid = g[0].variant ?? st.variants.find((v) => v.layout === layout)?.id ?? st.variants[0].id;
  const tplGroup = tplModel ? presetFor(tplModel, st.id, vid) : void 0;
  const next = addUnit(g, layout, st.units.one, st.units.add, tplGroup);
  const imgs = prepImages(next);
  if (!replaceGroup(h22, next, `added another ${st.units.one} to "${g[0].title}"`)) return;
  void loadImages(imgs);
  toast(`One more ${st.units.one} is added at the end of ${g[0].title}. Undo removes it.`, "ok");
}
function replaceVariant(h22, variantId) {
  if (!guard()) return;
  const g = groupOf(h22);
  const st = stepOfSection(g[0]);
  const v = st?.variants.find((x) => x.id === variantId);
  if (!st || !v?.layout) return;
  const before2 = contentOf(g);
  const level2 = st.id === "a11y" ? "h4" : "h3";
  const next = relayout(g, v.layout, st.units?.one ?? "part", unitsFor(g, v.layout, st.id === "a11y" ? "General" : `${(st.units?.one ?? "part").replace(/^./, (c) => c.toUpperCase())} 1`, level2));
  next[0].variant = v.id;
  next[0].step = st.id;
  const after = contentOf(next);
  const lost = before2.filter((x) => !after.includes(x));
  if (lost.length) {
    toast(`Not replaced: ${lost.length} part${lost.length === 1 ? "" : "s"} would not fit. Nothing was changed.`, "err");
    return;
  }
  const phKey = v.layout.startsWith("cols") ? "2-column" : "full-width";
  const filesOf = (secs) => {
    const o = [];
    const walk = (b) => {
      if (b.type === "image") o.push(b);
      if (b.type === "columns") b.columns.flat().forEach(walk);
    };
    secs.forEach((x) => x.blocks.forEach(walk));
    return o;
  };
  const oldFiles = new Set(filesOf(g).map((b) => `content/${slug2}/${imageFile(b)}`));
  for (const b of filesOf(next)) if (!b.file && !b.ref) b.placeholder = phKey;
  const imgs = prepImages(next);
  if (!replaceGroup(h22, next, `replaced the layout of "${g[0].title}" with ${v.name}`)) return;
  const nowFiles = new Set(filesOf(next).map((b) => `content/${slug2}/${imageFile(b)}`));
  for (const f of oldFiles) if (!nowFiles.has(f)) pending.delete(f);
  void loadImages(imgs);
  selectSection(h22);
  toast(`${g[0].title} now uses \u201C${v.name}\u201D. Your text and pictures are kept. Undo brings back the old layout.`, "ok");
}
function removeUnitAt(h22, index) {
  if (!guard()) return;
  const g = groupOf(h22);
  const st = stepOfSection(g[0]);
  if (!st?.units) return;
  const layout = guessLayout(st.id, g);
  if (!layout) return;
  const name = unitNames(g, st.units.one)[index];
  replaceGroup(h22, removeUnit(g, layout, index, st.units.one), `removed "${name}" from "${g[0].title}"`);
  toast(`\u201C${name}\u201D is removed. Undo brings it back.`, "ok");
}
var BLOCK_TO_NAME = { "image-large": "Image \u2013 wide", "image-small": "Image \u2013 small", text: "Text", "ms-information": "Message Strip \u2013 information", "ms-warning": "Message Strip \u2013 warning", "info-toptip": "Info \u2013 Top tips", "columns-2": "Columns \u2013 2", "columns-3": "Columns \u2013 3" };
function blockOptions(b, bid = "") {
  if (b.type === "image") return bid && stepOfSection(model.sections[sectionIndex(model, h2IdOf({ bid }))])?.id === "intro" ? [] : [b.variant === "small" ? "image-large" : "image-small"];
  if (b.type === "text") return ["ms-information", "ms-warning", "info-toptip"];
  if (b.type === "message-strip") return ["text", b.style === "warning" ? "ms-information" : "ms-warning", "info-toptip"];
  if (b.type === "info") return ["text", "ms-information", "ms-warning"];
  if (b.type === "columns") return [b.columnCount === 3 ? "columns-2" : "columns-3"];
  return [];
}
function replaceBlock(bid, to) {
  const hit = findBlock(model, bid);
  if (!hit) return;
  const b = hit.block;
  structChange(`replaced a ${KIND_LABEL[b.type] ?? "block"} with ${BLOCK_TO_NAME[to]}`, secName(model.sections[hit.si]), `${bid}:block`, () => {
    const html = b.html ?? "<p></p>";
    if (to === "image-large" || to === "image-small") {
      b.variant = to === "image-large" ? "large" : "small";
      return;
    }
    if (to === "columns-2" || to === "columns-3") {
      const n = to === "columns-2" ? 2 : 3;
      if (n < b.columnCount) {
        const extra = b.columns.splice(n).flat();
        b.columns[n - 1].push(...extra);
      } else while (b.columns.length < n) b.columns.push([{ id: uid(), type: "text", html: "<p></p>" }]);
      b.columnCount = n;
      return;
    }
    for (const k of ["style", "infoClass", "html"]) delete b[k];
    if (to === "text") {
      b.type = "text";
      b.html = html;
    } else if (to === "info-toptip") {
      b.type = "info";
      b.infoClass = "toptip";
      b.html = html;
    } else {
      b.type = "message-strip";
      b.style = to === "ms-warning" ? "warning" : "information";
      b.html = html;
    }
  });
  selectBlock(bid);
  toast(`Replaced with ${BLOCK_TO_NAME[to]}. The content is kept.`, "ok");
}
function choiceBox(title2, intro, items, foot = "") {
  const d = document.createElement("dialog");
  d.className = "gate v3-choice";
  const end = () => {
    d.close();
    d.remove();
  };
  const list = h2("div", "v3-clist");
  for (const it of items) {
    const b = h2("button", `v3-citem${it.on ? " on" : ""}${it.danger ? " danger" : ""}`);
    b.type = "button";
    b.disabled = !!it.on;
    const t = h2("span", "v3-ct");
    t.append(h2("strong", "", it.name));
    if (it.desc) t.append(h2("span", "muted", it.desc));
    b.append(t);
    if (it.tag || it.on) b.append(h2("span", "v3-tag", it.on ? "Now" : it.tag));
    b.addEventListener("click", () => {
      end();
      it.act();
    });
    list.append(b);
  }
  const row2 = h2("div", "row");
  row2.append(btn2("Close", end, "small"));
  d.append(h2("h3", "", title2), h2("p", "muted", intro), list);
  if (foot) d.append(h2("p", "v3-foot", foot));
  d.append(row2);
  d.addEventListener("cancel", end);
  d.addEventListener("click", (e) => {
    if (e.target === d) end();
  });
  document.body.append(d);
  d.showModal();
}
function openReplaceBox(h22) {
  const g = groupOf(h22);
  const st = stepOfSection(g[0]);
  if (!st) return;
  const cur = guessLayout(st.id, g);
  const curId = g[0].variant ?? st.variants.find((v) => v.layout === cur)?.id;
  choiceBox(
    `Replace the layout of ${g[0].title}`,
    "Pick another layout. Your text and pictures stay. Nothing is typed again.",
    st.variants.filter((v) => v.layout).map((v) => ({ name: v.name, desc: v.desc, on: v.id === curId, act: () => replaceVariant(h22, v.id) })),
    "Undo (\u2318Z) brings back the old layout."
  );
}
function openBlockReplaceBox(bid) {
  const b = findBlock(model, bid)?.block;
  if (!b) return;
  choiceBox(
    `Replace this ${(KIND_LABEL[b.type] ?? "block").toLowerCase()}`,
    "The text or the picture stays. Only the kind of block changes.",
    blockOptions(b, bid).map((to) => ({ name: BLOCK_TO_NAME[to], act: () => replaceBlock(bid, to) }))
  );
}
var plain4 = (x) => String(x ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
var cut2 = (x, n = 48) => x.length > n ? x.slice(0, n - 1) + "\u2026" : x;
function blockName(b) {
  if (b.type === "info") return `${INFO_TITLE[b.infoClass] ?? "Info"} box`;
  if (b.type === "image") return `Image${b.caption ? `: ${cut2(plain4(b.caption), 36)}` : ""}`;
  if (b.type === "when-to-use") return "Do and Don't lists";
  if (b.type === "table") return `Table: ${cut2(plain4(b.rows[0]?.join(" \xB7 ") ?? ""), 36)}`;
  if (b.type === "columns") return `${b.columnCount} columns`;
  const t = plain4(b.html ?? b.text ?? "");
  return `${KIND_LABEL[b.type] ?? "Block"}${t ? `: ${cut2(t, 40)}` : " (empty)"}`;
}
function openRemoveBox(h22) {
  const g = groupOf(h22);
  const st = stepOfSection(g[0]);
  if (!g.length) return;
  const items = [];
  if (st?.units && guessLayout(st.id, g)) {
    unitNames(g, st.units.one).forEach((n, i) => items.push({ name: n, desc: `This ${st.units.one}: heading, text and picture`, act: () => removeUnitAt(h22, i), danger: true }));
  } else {
    g.forEach((s, i) => {
      if (i > 0) items.push({ name: `Sub-section: ${plain4(s.title)}`, desc: "The sub-section and all its content", danger: true, act: () => {
        if (!guard()) return;
        structChange(`removed the sub-section "${s.title}"`, g[0].title, `${s.id}:section`, () => {
          removeSection(model, s.id);
        });
        toast(`\u201C${plain4(s.title)}\u201D is removed. Undo brings it back.`, "ok");
      } });
      for (const b of s.blocks) if (!isMarker(b)) items.push({ name: blockName(b), desc: i > 0 ? `In ${plain4(s.title)}` : "", danger: true, act: () => {
        if (!guard()) return;
        structChange(`removed ${blockName(b)}`, g[0].title, `${b.id}:block`, () => {
          removeBlock(model, b.id);
        });
        toast(`${blockName(b)} is removed. Undo brings it back.`, "ok");
      } });
    });
  }
  choiceBox(`Remove a part of ${g[0].title}`, "Click the part you do not need. Undo (\u2318Z) brings it back.", items);
}
function guideEl() {
  const g = h2("div", "v3-guide editonly");
  g.id = "guide";
  if (!model || readOnly()) {
    g.hidden = true;
    return g;
  }
  fillGuide(g);
  return g;
}
function stepBar(currentId = "") {
  const bar2 = h2("div", "v3-steps");
  bar2.setAttribute("aria-hidden", "true");
  for (const p of prog()) {
    const d = h2("span", `v3-seg${p.state === "done" ? p.left ? " started" : " done" : p.state === "skipped" ? " done" : ""}${p.step.id === currentId ? " now" : ""}`);
    d.title = `${p.n}. ${p.step.title}${p.state === "done" && p.left ? `: ${p.left} sample left` : ""}`;
    bar2.append(d);
  }
  return bar2;
}
var noteKey = () => `v3note:${ghLogin || "guest"}:${slug2}:${version}`;
function noteEl() {
  const n = h2("div", "v3-tnote");
  const text = review.state.note;
  if (!model || !text || store.get(noteKey()) === text) {
    n.hidden = true;
    return n;
  }
  const x = h2("button", "v3-nx");
  x.type = "button";
  x.title = "Remove this message";
  x.setAttribute("aria-label", "Remove this message");
  x.innerHTML = svg("close", 16);
  x.addEventListener("click", () => {
    store.set(noteKey(), text);
    n.hidden = true;
  });
  const t = h2("p", "");
  t.append(document.createTextNode(text));
  n.append(t, x);
  return n;
}
function fillGuide(g) {
  if (!model) return;
  g.replaceChildren();
  const pr = prog();
  const done2 = pr.filter((p) => p.state === "done" && !p.left || p.state === "skipped").length;
  const nx = pr.find((p) => p.state === "next");
  const left = h2("div", "v3-gl"), right = h2("div", "v3-gr");
  const at2 = isWriter() ? void 0 : stepAtSel();
  const cur = at2 ?? nx?.step;
  const head = h2("div", "v3-gh");
  head.append(h2("span", "v3-count", `${done2} of ${TOTAL} steps`), stepBar(cur?.id));
  left.append(head);
  const line = h2("p", "v3-line");
  if (isWriter()) {
    line.append(h2("strong", "", `${ROLE_NAMES.writer}. `), document.createTextNode("Click a text and type your new wording. It becomes a suggestion. The designer accepts or rejects it."));
    left.append(line);
    g.append(left);
    return;
  }
  if (at2) {
    line.append(h2("strong", "", `${at2.title}. `), document.createTextNode(at2.what));
    left.append(line);
    if (at2.variants.some((v) => v.layout) && at2.variants.length > 1) right.append(btn2("Replace layout", () => openReplaceBox(h2IdOf({ sid: selSid, bid: selBid })), "small"));
    if (nx) right.append(btn2(`Next: Add ${nx.step.title}`, () => openStep(nx.step.id), "small primary"));
    right.append(infoBtn(at2.id));
  } else if (nx) {
    line.append(h2("strong", "", `${nx.step.title}. `), document.createTextNode(nx.step.what));
    left.append(line);
    if (nx.step.optional) right.append(btn2("Skip", () => skipStep(nx.step.id), "small"));
    right.append(btn2(`Add ${nx.step.title}`, () => openStep(nx.step.id), "small primary"), infoBtn(nx.step.id));
  } else {
    line.append(h2("strong", "", "All steps are done. "), document.createTextNode(`Next: run the check, then use Assign to give the guideline to the ${ROLE_NAMES.writer}.`));
    left.append(line);
    right.append(btn2("Run check", () => $("#runcheck").click(), "small primary"));
  }
  g.append(left, right);
}
function openStep(stepId) {
  const st = stepById(stepId);
  if (st.variants.length === 1) void insertStep(stepId);
  else openPicker({ afterSection: "" }, "Next step", stepId);
}
function startCard() {
  const c = h2("section", "v3-start editonly");
  if (isWriter()) {
    c.append(h2("h2", "", "Nothing to read yet"), h2("p", "", "The designer has not added sections yet. The editor or the designer will send it to you when it is ready."));
    return c;
  }
  c.append(h2("span", "v3-kicker", "Start here"), h2("h2", "", "Make your guideline in 12 steps"));
  const ol = h2("ol", "v3-olist");
  ol.append(h2("li", "", "Check the name of the component at the top of the page. Click it to change it."), h2("li", "", "Add the first section: Intro. It comes with sample text and a picture."), h2("li", "", "Write over the sample text. Replace the pictures."), h2("li", "", "The line at the top always tells you the next step. Click Guide at any time to see the full structure."));
  const row2 = h2("div", "row");
  row2.append(btn2("Add Intro", () => openStep("intro"), "primary"), btn2("See the 12 steps", () => openHelp(), "small"));
  c.append(ol, row2);
  return c;
}
function nextCard() {
  const c = h2("section", "v3-next editonly");
  if (readOnly()) {
    c.hidden = true;
    return c;
  }
  const pr = prog();
  const nx = pr.find((p) => p.state === "next");
  const sk = pr.filter((p) => p.state === "skipped");
  if (isWriter()) {
    const w = h2("section", "v3-next");
    w.append(
      h2("span", "v3-kicker", "End of the guideline"),
      h2("h3", "", "You see all the parts that are ready"),
      h2("p", "", nx ? `As ${ROLE_NAMES.writer} you change the wording only. The ${ROLE_NAMES.designer} adds the next part: ${nx.step.title}.` : `As ${ROLE_NAMES.writer} you change the wording only. All parts are added.`)
    );
    const row2 = h2("div", "row");
    row2.append(btn2("Switch to Designer to add parts", () => {
      const r = $("#role");
      r.value = "designer";
      r.dispatchEvent(new Event("change", { bubbles: true }));
    }, "small"));
    w.append(row2);
    return w;
  }
  if (nx) {
    c.append(h2("span", "v3-kicker", "What's next"), h2("h3", "", `Step ${nx.n} of ${TOTAL}: ${nx.step.title}`), h2("p", "", nx.step.what));
    const ul = h2("ul", "v3-needs");
    nx.step.needs.slice(0, 3).forEach((x) => ul.append(h2("li", "", x)));
    c.append(ul);
    const row2 = h2("div", "row");
    row2.append(btn2(`Add ${nx.step.title}`, () => openStep(nx.step.id), "primary"));
    if (nx.step.optional) row2.append(btn2("Skip this step", () => skipStep(nx.step.id), "small"));
    c.append(row2);
    c.append(infoBtn(nx.step.id, "card-i"));
  } else {
    c.append(h2("span", "v3-kicker", "What's next"), h2("h3", "", `All ${TOTAL} steps are done`), h2("p", "", "Run the check. Fix what it finds. Then use Assign at the bottom to give it to the next person."));
    const row2 = h2("div", "row");
    row2.append(btn2("Run check", () => $("#runcheck").click(), "primary"));
    c.append(row2);
  }
  if (sk.length) {
    const p = h2("p", "v3-skipped muted");
    p.append(document.createTextNode("Skipped: "));
    sk.forEach((x, i) => {
      const a = btn2(x.step.title, () => openStep(x.step.id), "linklike");
      a.title = `Add ${x.step.title} now`;
      p.append(a);
      if (i < sk.length - 1) p.append(document.createTextNode(", "));
    });
    p.append(document.createTextNode(". Click one to add it."));
    c.append(p);
  }
  return c;
}
function renderMap() {
  const nav = $("#onpage-list");
  nav.replaceChildren();
  const pr = prog();
  const todo = readOnly() ? [] : pr.filter((p) => p.state !== "done");
  let ti = 0;
  const counts = changeCounts();
  const emit = (upto) => {
    while (ti < todo.length && stepIndex(todo[ti].step.id) < upto) nav.append(todoItem(todo[ti++]));
  };
  for (const s of model.sections) {
    if (s.noTitle || s.titleLevel === "h3" || s.titleLevel === "h4") continue;
    const st = stepOfSection(s);
    if (st) emit(stepIndex(st.id));
    const a = h2("a", "op-item", s.title);
    a.href = `#sec-${s.id}`;
    a.dataset.sid = s.id;
    a.draggable = !readOnly();
    const n = counts.get(s.id);
    if (n && changesOn) {
      const d = h2("span", "op-dot", String(n));
      d.title = `${n} change${n === 1 ? "" : "s"} in this section`;
      a.append(d);
    }
    nav.append(a);
  }
  emit(999);
}
function todoItem(p) {
  const b = h2("button", `op-todo ${p.state}`);
  b.type = "button";
  b.append(h2("span", "", p.step.title), h2("span", "op-st", p.state === "next" ? "Next" : p.state === "skipped" ? "Skipped" : ""));
  const prev = STEPS[stepIndex(p.step.id) - 1];
  b.title = p.state === "next" ? `Next step: add ${p.step.title}` : p.state === "skipped" ? `Skipped. Click to add ${p.step.title}.` : `Comes after ${prev?.title ?? "the step before"}`;
  b.disabled = p.state === "later" || isWriter();
  b.addEventListener("click", () => openStep(p.step.id));
  return b;
}
function infoBtn(stepId, cls = "") {
  const st = stepById(stepId);
  const b = h2("button", `v3-i ${cls}`);
  b.type = "button";
  b.dataset.info = stepId;
  b.innerHTML = svg("info", 16);
  b.setAttribute("aria-label", `What ${st.title} needs`);
  b.title = `What ${st.title} needs`;
  return b;
}
var pop = h2("div", "v3-pop");
pop.hidden = true;
pop.setAttribute("role", "dialog");
document.body.append(pop);
function openInfo(stepId, anchor) {
  const st = stepById(stepId);
  if (!st) return;
  pop.replaceChildren();
  const x = btn2("\u2715", () => pop.hidden = true, "small v3-x");
  x.setAttribute("aria-label", "Close");
  pop.append(x, h2("h3", "", st.title), h2("p", "", st.what), h2("h4", "", "What to add"));
  const ul = h2("ul", "");
  st.needs.forEach((n) => ul.append(h2("li", "", n)));
  pop.append(ul);
  pop.append(h2("p", "v3-ex", `Example: ${st.example}`), h2("p", "muted", `Tip: ${st.tip}`));
  const more = btn2("Open the full guide", () => {
    pop.hidden = true;
    openHelp();
  }, "linklike");
  pop.append(more);
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = Math.min(360, innerWidth - 24);
  pop.style.width = `${w}px`;
  pop.style.left = `${Math.max(12, Math.min(r.left, innerWidth - w - 12))}px`;
  const below = r.bottom + 8 + pop.offsetHeight < innerHeight;
  pop.style.top = below ? `${r.bottom + 8}px` : `${Math.max(12, r.top - pop.offsetHeight - 8)}px`;
  x.focus();
}
document.addEventListener("click", (e) => {
  const t = e.target;
  const i = t.closest("[data-info]");
  if (i) {
    e.preventDefault();
    e.stopPropagation();
    if (!pop.hidden && pop.dataset.for === i.dataset.info) {
      pop.hidden = true;
      return;
    }
    pop.dataset.for = i.dataset.info;
    openInfo(i.dataset.info, i);
    return;
  }
  if (!pop.hidden && !t.closest(".v3-pop")) pop.hidden = true;
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") pop.hidden = true;
});
function openHelp() {
  tab = "guide";
  document.body.classList.add("drawer-open");
  renderSide();
}
function renderGuideTab(p) {
  if (onLanding || !model) {
    p.append(h2("p", "muted", "Open a guideline to see its steps."));
    return;
  }
  const pr = prog();
  const done2 = pr.filter((x) => x.state === "done" || x.state === "skipped").length;
  p.append(h2("h3", "v3-h", "Your guideline"), h2("p", "muted", `${done2} of ${TOTAL} steps done. A guideline has these sections, in this order.`));
  const ol = h2("ol", "v3-check");
  for (const x of pr) {
    const li = h2("li", x.state);
    const b = h2("button", "v3-crow");
    b.type = "button";
    const ic = h2("span", "v3-ci");
    ic.innerHTML = x.state === "skipped" ? svg("skip", 14) : String(x.n);
    b.append(ic, h2("span", "v3-cn", x.step.title), h2("span", "v3-cs", x.state === "done" ? "Added" : x.state === "next" ? "Next" : x.state === "skipped" ? "Skipped" : x.step.optional ? "Optional" : ""));
    b.title = x.step.what;
    b.addEventListener("click", () => {
      if (x.sid) {
        document.getElementById(`sec-${x.sid}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
        selectSection(x.sid);
      } else if (x.state !== "later" && !isWriter()) openStep(x.step.id);
      else openInfo(x.step.id, b);
    });
    li.append(b, infoBtn(x.step.id));
    ol.append(li);
  }
  p.append(ol);
  const at2 = stepAtSel() ?? pr.find((x) => x.state === "next")?.step;
  if (at2) {
    p.append(h2("h3", "v3-h", `${stepAtSel() ? "This section" : "Next step"}: ${at2.title}`), h2("p", "", at2.what));
    const ul = h2("ul", "v3-needs");
    at2.needs.forEach((n) => ul.append(h2("li", "", n)));
    p.append(ul, h2("p", "v3-ex", `Example: ${at2.example}`), h2("p", "muted", `Tip: ${at2.tip}`));
  }
  p.append(h2("h3", "v3-h", "How to change a section"));
  const how = h2("ul", "v3-needs");
  how.append(h2("li", "", "Click a section heading. A menu opens at its top left: Add, Clone and add, Remove section, Replace layout."), h2("li", "", "Double-click a text to edit it with bullets, bold and links."), h2("li", "", "Replace layout keeps your text and pictures. Undo (\u2318Z) brings back anything."));
  p.append(how);
  p.append(h2("h3", "v3-h", "How the work goes"));
  const flow = h2("ol", "v3-needs");
  flow.append(h2("li", "", "Editor: creates the task and picks the designer."), h2("li", "", "Designer: adds the sections, writes, then sends to the UX writer."), h2("li", "", "UX writer: suggests better wording, then sends back to the designer or on to the editor."), h2("li", "", "Designer: accepts or rejects each suggestion."), h2("li", "", "Editor: approves and sends the guideline to AEM."));
  p.append(flow);
  const links = h2("div", "row");
  const a = h2("a", "", "Open the full manual");
  a.href = "./help.html";
  a.target = "_blank";
  a.rel = "noopener";
  links.append(a, btn2("Show the tour again", () => {
    document.body.classList.remove("drawer-open");
    startTour(true);
  }, "small"));
  p.append(links);
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t.closest?.("[contenteditable=true], input, textarea, select, dialog")) return;
  if (onLanding) return;
  e.preventDefault();
  openHelp();
});
var TOUR = [
  { sel: "#guide", title: "This line tells you the next step", text: "It shows how many steps are done and what to add next. Click the blue button to add the next section." },
  { sel: "#onpage-list", title: "The map of your guideline", text: "All 12 sections in their order. Grey ones come later. Click a section to go to it." },
  { sel: "#content .sec h2, .v3-start .primary", title: "Click a section to change it", text: "A menu opens: add parts, add another type or state, remove a part, or replace the layout. Your text is kept." },
  { sel: ".v3-help", title: "Help at any moment", text: "Click Guide (or press ?) to see the full structure and what each section needs." }
];
function startTour(force = false) {
  if (!force && store.get("v3tour") === "done") return;
  if (onLanding || !model || readOnly() || isWriter()) return;
  let i = 0;
  const box = h2("div", "v3-tour");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Tour");
  const end = () => {
    box.remove();
    document.querySelectorAll(".tour-on").forEach((x) => x.classList.remove("tour-on"));
    store.set("v3tour", "done");
  };
  const show = () => {
    document.querySelectorAll(".tour-on").forEach((x) => x.classList.remove("tour-on"));
    const s = TOUR[i];
    const target = document.querySelector(s.sel);
    box.replaceChildren(h2("span", "v3-kicker", `${i + 1} of ${TOUR.length}`), h2("h3", "", s.title), h2("p", "", s.text));
    const row2 = h2("div", "row");
    row2.append(btn2("Skip tour", end, "small"), btn2(i < TOUR.length - 1 ? "Next" : "Done", () => {
      if (++i >= TOUR.length) end();
      else show();
    }, "small primary"));
    box.append(row2);
    if (target) {
      target.classList.add("tour-on");
      target.scrollIntoView({ block: "nearest" });
    }
    const r = target?.getBoundingClientRect();
    const w = 320;
    box.style.left = `${r ? Math.max(12, Math.min(r.left, innerWidth - w - 12)) : (innerWidth - w) / 2}px`;
    box.style.top = `${r ? r.bottom + 12 + 180 < innerHeight ? r.bottom + 12 : Math.max(12, r.top - 200) : innerHeight / 3}px`;
  };
  document.body.append(box);
  show();
}
var changesOn = false;
var chgIdx = 0;
var bannerHidden = "";
var sinceOverride = "";
var seenKey = () => `v3seenv:${ghLogin || "guest"}:${slug2}:${version}`;
function sinceFor() {
  if (sinceOverride) return { time: sinceOverride, why: `since your last visit on ${when(sinceOverride)}` };
  const mine = (review.state.signoffs ?? []).filter((x) => x.role === roleNow()).pop();
  if (mine) return { time: mine.time, why: `since you sent it on ${when(mine.time)}` };
  const seen = store.get(seenKey());
  if (seen) return { time: seen, why: `since your last visit on ${when(seen)}` };
  return { time: "", why: "" };
}
var VERB = { edit: "changed", suggestion: "suggested", fix: "fixed", restore: "brought back", image: "replaced a picture in", structure: "changed the structure of" };
function othersChanges() {
  const { time } = sinceFor();
  if (!time) return [];
  const mine = me();
  const hs = review.history.filter((x) => x.time > time && x.author !== mine && x.kind !== "assign" && x.key && !x.key.startsWith("step:")).map((x) => ({ key: x.key, who: x.author, time: x.time, what: x.kind === "structure" ? x.new : VERB[x.kind] ?? "changed", label: x.label, section: x.section, old: x.old, new: x.new, sug: false }));
  const ss = review.suggestions.filter((x) => x.time > time && x.author !== mine).map((x) => ({ key: x.key, who: x.author, time: x.time, what: x.status === "open" ? "suggested new text for" : `suggested new text (${x.status} by the designer) for`, label: x.label, section: x.section, old: x.old, new: x.new, sug: true }));
  if (roleNow() === "editor") return ss.sort((a, b) => a.time.localeCompare(b.time));
  return [...hs, ...ss].sort((a, b) => a.time.localeCompare(b.time));
}
function chgEl(key) {
  const id = key.split(":")[0];
  return document.querySelector(`#content [data-key="${CSS.escape(key)}"]`) ?? (key.endsWith(":section") ? document.querySelector(`#content [data-key="${CSS.escape(`${id}:title`)}"]`) : null) ?? document.querySelector(`#content [data-bid="${CSS.escape(id)}"]`) ?? (key.endsWith(":alt") ? document.querySelector(`#content [data-bid="${CSS.escape(id)}"]`) : null);
}
function changeCounts() {
  const m = /* @__PURE__ */ new Map();
  if (!model) return m;
  for (const c of othersChanges()) {
    const id = c.key.split(":")[0];
    const h22 = sectionIndex(model, id) >= 0 ? h2IdOf({ sid: id }) : findBlock(model, id) ? h2IdOf({ bid: id }) : "";
    if (h22) m.set(h22, (m.get(h22) ?? 0) + 1);
  }
  return m;
}
function changesBanner() {
  const b = h2("div", "v3-banner");
  b.hidden = true;
  if (!model || !version) return b;
  const list = othersChanges();
  if (!list.length || bannerHidden === `${slug2}:${version}`) return b;
  const { why } = sinceFor();
  const people2 = [...new Set(list.map((x) => x.who))];
  const nEdit = list.filter((x) => !x.sug).length, nSug = list.filter((x) => x.sug).length;
  const parts = [nEdit ? `${nEdit} change${nEdit === 1 ? "" : "s"}` : "", nSug ? `${nSug} suggestion${nSug === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  const t = h2("p", "");
  t.append(h2("strong", "", people2.join(", ")), document.createTextNode(` made ${parts} ${why}.`));
  const row2 = h2("div", "row");
  row2.append(btn2(changesOn ? "Hide the marks" : "Show where", () => {
    changesOn = !changesOn;
    chgIdx = 0;
    renderPage();
    if (changesOn) goChange(0);
  }, "small primary"), btn2("Close", () => {
    bannerHidden = `${slug2}:${version}`;
    changesOn = false;
    renderPage();
  }, "small"));
  b.append(h2("span", "v3-ico", ""), t, row2);
  b.querySelector(".v3-ico").innerHTML = svg("eye", 20);
  b.hidden = false;
  return b;
}
var chgBar = h2("div", "v3-chgbar");
chgBar.hidden = true;
chgBar.setAttribute("role", "status");
document.body.append(chgBar);
function renderChangesBar() {
  document.querySelectorAll(".v3-chg").forEach((x) => {
    x.classList.remove("v3-chg", "v3-chg-now");
    x.removeAttribute("data-who");
  });
  const list = changesOn ? othersChanges() : [];
  chgBar.hidden = !list.length || onLanding;
  if (!list.length) return;
  for (const c2 of list) {
    const el = chgEl(c2.key);
    if (el) {
      el.classList.add("v3-chg");
      el.dataset.who = `${c2.who} \xB7 ${when(c2.time)}`;
    }
  }
  chgIdx = Math.min(chgIdx, list.length - 1);
  const c = list[chgIdx];
  chgBar.replaceChildren();
  const txt = h2("div", "v3-ct");
  txt.append(h2("strong", "", `Change ${chgIdx + 1} of ${list.length}`), h2("span", "", ` \xB7 ${c.who} ${c.what}${c.label === "Structure" ? "" : ` ${c.label.toLowerCase()}`} \xB7 ${c.section} \xB7 ${when(c.time)}`));
  if (!c.key.endsWith(":section") && !c.key.endsWith(":block") && (c.old || c.new)) {
    const d = h2("div", "v3-cd");
    const f = F.get(c.key);
    d.append(diffNode(toText(c.old, f?.kind ?? "plain"), toText(c.new, f?.kind ?? "plain")));
    txt.append(d);
  }
  const prev = btn2("Previous", () => goChange(chgIdx - 1), "small"), next = btn2("Next", () => goChange(chgIdx + 1), "small primary");
  prev.disabled = chgIdx === 0;
  next.disabled = chgIdx === list.length - 1;
  const hide = btn2("", () => {
    changesOn = false;
    renderPage();
  }, "small v3-x");
  hide.innerHTML = svg("close", 18);
  hide.title = "Hide the changes";
  hide.setAttribute("aria-label", "Hide the changes");
  chgBar.append(txt, prev, next, hide);
}
function goChange(i) {
  const list = othersChanges();
  if (!list.length) return;
  chgIdx = Math.max(0, Math.min(i, list.length - 1));
  renderChangesBar();
  const el = chgEl(list[chgIdx].key);
  document.querySelectorAll(".v3-chg-now").forEach((x) => x.classList.remove("v3-chg-now"));
  if (el) {
    el.classList.add("v3-chg-now");
    el.scrollIntoView({ block: "center", behavior: "smooth" });
  } else toast("This change is in a part that was removed later.", "err");
}
function sugBody(sg, kind) {
  const f = document.createDocumentFragment();
  f.append(diffNode(toText(sg.old, kind), toText(sg.new, kind)));
  if (sg.reason) f.append(h2("div", "v3-why", `Why: ${sg.reason}`));
  if (sg.replies?.length) f.append(commentsEl(sg.id, sg.replies));
  return f;
}
function askText(title2, label, value = "") {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "gate v3-ask";
    const ta = h2("textarea");
    ta.rows = 3;
    ta.value = value;
    ta.setAttribute("aria-label", label);
    const end = (v) => {
      d.close();
      d.remove();
      resolve(v);
    };
    const row2 = h2("div", "row");
    row2.append(btn2("Cancel", () => end(null), "small"), btn2("Save", () => end(ta.value.trim()), "small primary"));
    d.append(h2("h3", "", title2), h2("label", "muted", label), ta, row2);
    d.addEventListener("cancel", () => end(null));
    document.body.append(d);
    d.showModal();
    ta.focus();
  });
}
async function noteOnSuggestion(id, what) {
  const sg = review.suggestions.find((x) => x.id === id);
  if (!sg) return;
  const v = await askText(what === "reply" ? "Reply to the suggestion" : "Why this change?", what === "reply" ? "Your reply. The UX writer and the editor see it." : "A short reason, for example: Shorter. Style guide. Clearer verb.", what === "reason" ? sg.reason ?? "" : "");
  if (v === null || what === "reply" && !v) return;
  recordNow(() => {
    if (what === "reason") sg.reason = v || void 0;
    else (sg.replies ??= []).push({ by: me(), role: roleNow(), time: now(), text: v });
  });
  renderPage();
  renderSide();
  save();
}
var SIGN_SAID = { "assign-designer": "sent to the designer", "assign-writer": "moved to With UX writer", "assign-editor": "moved to In editor review", "assign-back": "taken back", sent: "sent to UX writer", "to-writer": "sent to UX writer", "to-editor": "sent to editor", returned: "returned to designer", back: "sent back to designer", approved: "approved", uploaded: "uploaded to AEM" };
var feedItems = [];
var homeVersions = [];
var homeTasks = [];
var homeSeenKey = () => `v3seen:${ghLogin || "guest"}`;
function readHomeSeen() {
  try {
    return JSON.parse(store.get(homeSeenKey()) || "null");
  } catch {
    return null;
  }
}
function markHomeSeen() {
  if (homeVersions.length) store.set(homeSeenKey(), JSON.stringify({ time: now(), versions: homeVersions }));
}
var reviewCache = /* @__PURE__ */ new Map();
function reviewOf(s, bv) {
  const k = `${s}|${bv}`;
  let p = reviewCache.get(k);
  if (!p) {
    const base = `${rawBase(branchName(bv, s))}/content/${s}/review`;
    const get = (f) => fetch(`${base}/${f}`).then((r) => r.ok ? r.json() : []).catch(() => []);
    p = Promise.all([get("history.json"), get("suggestions.json")]).then(([history2, suggestions]) => ({ history: history2, suggestions }));
    reviewCache.set(k, p);
  }
  return p;
}
async function feedCollect(g, vs, sts) {
  const myName = me(), role = roleNow();
  await Promise.all(vs.map(async (v, i) => {
    const st = sts[i];
    const stage = stageOf(st);
    const id = `${g.slug}/${v}`;
    homeVersions.push(id);
    const rv = await reviewOf(g.slug, v);
    const mine = role === "editor" || roleOfStage(stage) === role || rv.history.some((x) => x.author === myName) || (st.signoffs ?? []).some((x) => x.name === myName);
    const dv = toDisplayVersion(v);
    const base = { slug: g.slug, title: g.title, v, mine };
    if (myRoles().length && (role === "editor" || roleOfStage(stage) === role)) {
      const others = rv.history.filter((x) => x.author !== myName && x.kind !== "assign" && x.key && !x.key.startsWith("step:"));
      const sg = rv.suggestions.filter((x) => x.author !== myName);
      homeTasks.push({ slug: g.slug, title: g.title, v, stage, edits: others.length, sugs: sg.length, open: rv.suggestions.filter((x) => x.status === "open").length, times: [...others, ...sg].map((x) => x.time) });
    }
    const first = (st.signoffs ?? [])[0]?.time ?? rv.history[0]?.time ?? "";
    feedItems.push({ ...base, who: (st.signoffs ?? [])[0]?.name ?? "", time: first, text: `${g.title} ${dv} is new \xB7 ${STATUS2[stage] ?? stage}`, where: "", key: "", kind: "new" });
    for (const sg of st.signoffs ?? []) feedItems.push({ ...base, who: sg.name, time: sg.time, text: `${g.title} ${dv}: ${SIGN_SAID[sg.action] ?? sg.action}`, where: "", key: "", kind: "move" });
    for (const x of rv.history) if (x.kind !== "assign" && x.key && !x.key.startsWith("step:")) feedItems.push({ ...base, who: x.author, time: x.time, text: x.kind === "structure" ? x.new : x.kind === "image" ? "replaced a picture" : `${VERB[x.kind] ?? "changed"} ${x.label.toLowerCase()}${x.old || x.new ? `: ${snippet(x.old, x.new)}` : ""}`, where: `${g.title} ${dv} \xB7 ${x.section}`, key: x.key, kind: "edit" });
    for (const x of rv.suggestions) feedItems.push({ ...base, who: x.author, time: x.time, text: `suggested for ${x.label.toLowerCase()}: ${snippet(x.old, x.new)}${x.status !== "open" ? ` (${x.status}${x.by ? ` by ${x.by}` : ""})` : ""}`, where: `${g.title} ${dv} \xB7 ${x.section}`, key: x.key, kind: "sug" });
  }));
}
function snippet(oldH, newH) {
  const a = plain4(oldH), b = plain4(newH);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let e = 0;
  while (e < a.length - p && e < b.length - p && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const from = Math.max(0, a.lastIndexOf(" ", Math.max(0, p - 12)) + 1);
  const part = (t) => {
    const end = t.length - e;
    const to = Math.min(t.length, (t.indexOf(" ", end + 8) + 1 || t.length + 1) - 1);
    const x = t.slice(from, Math.max(to, end));
    return `${from > 0 ? "\u2026" : ""}${cut2(x, 60)}${to < t.length ? "\u2026" : ""}`;
  };
  if (!a) return `added \u201C${cut2(b, 60)}\u201D`;
  if (!b) return `removed \u201C${cut2(a, 60)}\u201D`;
  return `\u201C${part(a)}\u201D \u2192 \u201C${part(b)}\u201D`;
}
function openFromHome(since) {
  store.set("v3tab", "history");
  store.set("v3since", since);
}
function taskRow(t, since, onlyNew) {
  const li = h2("li", "v3-ti");
  const a = h2("a", "");
  a.href = `#/${t.v}/${t.slug}`;
  a.addEventListener("click", () => openFromHome(since));
  const n = since ? t.times.filter((x) => x > since).length : 0;
  const parts = onlyNew ? [n ? `${n} new change${n === 1 ? "" : "s"} or suggestion${n === 1 ? "" : "s"}` : "new version"] : [`${t.edits} change${t.edits === 1 ? "" : "s"}`, `${t.sugs} suggestion${t.sugs === 1 ? "" : "s"}${t.open ? ` (${t.open} open)` : ""}`];
  const main = h2("span", "v3-tmain");
  const nameCol = h2("span", "v3-tcol");
  nameCol.append(h2("span", "v3-tname", `${t.title} ${toDisplayVersion(t.v)}`));
  if (onlyNew) nameCol.append(h2("span", "muted v3-tstat", STATUS2[t.stage] ?? t.stage));
  main.append(nameCol);
  const tc = h2("span", "v3-tc");
  parts.forEach((x) => tc.append(h2("span", "v3-tg", x)));
  if (n && !onlyNew) tc.append(h2("span", "v3-tnew", `${n} new`));
  main.append(tc);
  a.append(main, h2("span", "v3-topen", "Open"));
  li.append(a);
  return li;
}
function renderSinceTasks(box) {
  const seen = readHomeSeen();
  box.replaceChildren(h2("h2", "ws-h", "Since your last visit"));
  const list = seen ? homeTasks.filter((t) => t.times.some((x) => x > seen.time) || !seen.versions.includes(`${t.slug}/${t.v}`)) : [];
  box.hidden = !seen || !list.length;
  if (!seen || !list.length) return;
  const ul = h2("ul", "v3-tlist");
  for (const t of list.sort((a, b) => a.title.localeCompare(b.title))) ul.append(taskRow(t, seen.time, true));
  box.append(ul);
}
function renderTaskPreview(box) {
  const seen = readHomeSeen();
  box.replaceChildren(h2("h2", "ws-h", "Your tasks"));
  if (!homeTasks.length) {
    box.append(h2("p", "muted", "No task for you now. The editor gives you the next task."));
    return;
  }
  const ul = h2("ul", "v3-tlist");
  for (const t of homeTasks.sort((a, b) => a.title.localeCompare(b.title))) ul.append(taskRow(t, seen?.time ?? "", false));
  box.append(ul);
}
function wizard(host, steps, finishLabel, finish) {
  let i = 0;
  const bar3 = h2("ol", "v3-wbar"), body = h2("div", "v3-wbody"), hint = h2("p", "v3-whint muted"), foot = h2("div", "v3-wfoot");
  host.replaceChildren(bar3, body, hint, foot);
  const back = btn2("Back", () => {
    if (i > 0) {
      i--;
      draw();
    }
  }, "small"), next = btn2("Next", async () => {
    if (steps[i].ok() !== true) return;
    if (i < steps.length - 1) {
      i++;
      draw();
      return;
    }
    next.disabled = true;
    next.textContent = "Working\u2026";
    try {
      await finish();
    } catch (e) {
      toast(e.message, "err");
      next.disabled = false;
      next.textContent = finishLabel();
    }
  }, "go");
  foot.append(back, next);
  const update = () => {
    const r = steps[i].ok();
    next.disabled = r !== true;
    hint.textContent = r === true ? "" : r;
    if (i === steps.length - 1) next.textContent = finishLabel();
  };
  const draw = () => {
    bar3.replaceChildren(...steps.map((s, k) => {
      const li = h2("li", k < i ? "done" : k === i ? "now" : "");
      li.append(h2("span", "v3-wn", String(k + 1)), h2("span", "", s.label));
      return li;
    }));
    body.replaceChildren(h2("h3", "v3-wq", steps[i].label));
    steps[i].build(body, update);
    back.hidden = i === 0;
    next.textContent = i === steps.length - 1 ? finishLabel() : "Next";
    update();
    body.querySelector("input, select, textarea, button")?.focus();
  };
  draw();
}
function ownerStep(o, what) {
  return {
    label: "Owner",
    build(body, update) {
      body.append(h2("p", "muted", `Who works on ${what}? The designer gets the task and an email.`));
      const sel = h2("select");
      sel.id = "w-owner";
      const other = h2("input");
      other.type = "text";
      other.placeholder = "Name of the designer";
      other.hidden = true;
      sel.replaceChildren(...(team2.designer ?? []).map((l) => new Option(team2.people?.[l.toLowerCase()] || l, team2.people?.[l.toLowerCase()] || l)), new Option("Someone else\u2026", ""));
      if (!o.owner) o.owner = sel.value;
      else if (![...sel.options].some((x) => x.value === o.owner)) {
        sel.value = "";
        other.hidden = false;
        other.value = o.owner;
      }
      if (!sel.value) other.hidden = false;
      setTimeout(update, 0);
      sel.addEventListener("change", () => {
        other.hidden = !!sel.value;
        o.owner = sel.value || other.value.trim();
        update();
      });
      other.addEventListener("input", () => {
        o.owner = other.value.trim();
        update();
      });
      const note = h2("textarea");
      note.rows = 3;
      note.id = "w-note";
      note.placeholder = "What is new, for example: add the new size S, fix the Do and Don't lists.";
      note.value = o.note;
      note.addEventListener("input", () => {
        o.note = note.value.trim();
      });
      body.append(labelled(ROLE_NAMES.designer, sel), other, labelled("What is new (the designer sees it)", note));
    },
    ok: () => o.owner ? true : "Pick the designer."
  };
}
async function assignNew(owner2, note, text) {
  review.state.note = note || void 0;
  review.state.assignee = (team2.designer ?? []).find((l) => (team2.people?.[l.toLowerCase()] || l) === owner2) || void 0;
  renderPage();
  await startVersion({ ...readTeam(), designer: owner2 }, text);
  if (getToken()) await assignTo("designer", false);
  else toast(`${text}. It is kept in this browser. Paste your GitHub token and click Save, then use Assign.`, "ok");
}
function newVersionWizard(host) {
  const o = { slug: "", from: "", v: "", owner: "", note: "", versions: [], pub: "" };
  const known2 = () => o.versions.includes(toBranchVersion(o.v));
  wizard(host, [
    {
      label: "Guideline",
      build(body, update) {
        body.append(h2("p", "muted", "Which guideline gets a new version?"));
        const q = h2("input");
        q.type = "search";
        q.placeholder = "Search guidelines";
        q.id = "w-g-search";
        const list = h2("div", "v3-wlist");
        const draw = () => {
          list.replaceChildren();
          for (const g of guidelines.filter((x) => !x.draft && (!q.value || x.title.toLowerCase().includes(q.value.toLowerCase()))).sort((a, b) => a.title.localeCompare(b.title))) {
            const l = h2("label", `v3-wopt${o.slug === g.slug ? " on" : ""}`);
            const r = h2("input");
            r.type = "radio";
            r.name = "w-g";
            r.checked = o.slug === g.slug;
            r.addEventListener("change", () => {
              o.slug = g.slug;
              o.from = "";
              o.v = "";
              draw();
              update();
              void Promise.all([versionsOf(g.slug), publishedOf(g.slug)]).then(([vs, pub]) => {
                o.versions = vs;
                o.pub = pub;
              });
            });
            l.append(r, h2("span", "", g.title));
            list.append(l);
          }
          if (!list.children.length) list.append(h2("p", "muted", "No guideline with this name. For a new one, use New guideline."));
        };
        q.addEventListener("input", draw);
        body.append(q, list);
        draw();
      },
      ok: () => o.slug ? true : "Pick a guideline."
    },
    {
      label: "Start from",
      build(body, update) {
        body.append(h2("p", "muted", "The new version starts as a copy of this one. The published version is the usual choice."));
        const list = h2("div", "v3-wlist");
        body.append(list);
        const draw = async () => {
          const [vs, pub] = await Promise.all([versionsOf(o.slug), publishedOf(o.slug)]);
          o.versions = vs;
          o.pub = pub;
          list.replaceChildren();
          const opt = (val, text, sub) => {
            const l = h2("label", `v3-wopt${o.from === val ? " on" : ""}`);
            const r = h2("input");
            r.type = "radio";
            r.name = "w-from";
            r.checked = o.from === val;
            r.addEventListener("change", () => {
              o.from = val;
              void draw();
              update();
            });
            const t = h2("span", "");
            t.append(h2("strong", "", text), h2("span", "muted", sub));
            l.append(r, t);
            list.append(l);
          };
          opt("", `Published ${pub || ""}`.trim(), " \xB7 on the portal now (recommended)");
          for (const v of [...vs].sort(newestFirst)) opt(v, `${toDisplayVersion(v)} update`, " \xB7 work in progress");
        };
        void draw();
      },
      ok: () => true
    },
    {
      label: "New version",
      build(body, update) {
        body.append(h2("p", "muted", "Type the number of the new version, or pick one from the list."));
        const inp = h2("input");
        inp.type = "text";
        inp.id = "w-version";
        inp.placeholder = "for example 1.163";
        inp.value = o.v;
        if (!o.v) {
          const all = [...o.versions, ...o.pub ? [toBranchVersion(o.pub)] : []].sort(newestFirst);
          if (all[0]) {
            const [x, y] = vParts(all[0]);
            o.v = `${x}.${y + 1}`;
            inp.value = o.v;
          } else void suggestVersion(o.slug).then((v) => {
            if (!o.v) {
              o.v = v;
              inp.value = v;
              update();
            }
          });
        }
        inp.addEventListener("input", () => {
          o.v = inp.value.trim().replace(/^v/i, "");
          update();
        });
        const chips = h2("div", "v3-chips");
        if (o.versions.length) {
          chips.append(h2("span", "muted", "Versions that exist: "));
          for (const v of [...o.versions].sort(newestFirst)) chips.append(btn2(toDisplayVersion(v), () => {
            o.v = toDisplayVersion(v);
            inp.value = o.v;
            update();
          }, "small chip"));
        }
        body.append(labelled("Version", inp), chips);
      },
      ok: () => !isVersion(o.v) ? "Type the version as numbers with a dot, for example 1.163." : o.pub && toBranchVersion(o.pub) === toBranchVersion(o.v) ? `${o.v} is the published version. Use the next number.` : true
    },
    ownerStep(o, "this version")
  ], () => known2() ? `Open ${o.v}` : "Create and assign", async () => {
    const bv = toBranchVersion(o.v);
    if (known2()) {
      toast(`Version ${o.v} exists already. It is opened.`, "ok");
      location.hash = `#/${bv}/${o.slug}`;
      return;
    }
    history.replaceState(null, "", `#/${bv}/${o.slug}`);
    await load(o.slug, bv, true, o.from ? branchName(o.from, o.slug) : MAIN);
    await assignNew(o.owner, o.note, `Started ${o.v}`);
  });
}
async function nextRelease() {
  const v = await suggestVersion("");
  if (v) return v;
  const pubs = (await Promise.all(guidelines.filter((g) => !g.draft).map((g) => publishedOf(g.slug)))).filter((x) => isVersion(x)).map(toBranchVersion).sort(newestFirst);
  if (!pubs[0]) return "";
  const [a, b] = vParts(pubs[0]);
  return `${a}.${b + 1}`;
}
function newGuidelineWizard(host) {
  const o = { name: "", v: "", owner: "", note: "" };
  wizard(host, [
    {
      label: "Name",
      build(body, update) {
        body.append(h2("p", "muted", "The name of the component, as on the portal."));
        const inp = h2("input");
        inp.type = "text";
        inp.id = "w-name";
        inp.placeholder = "for example Rating Indicator";
        inp.value = o.name;
        const addr = h2("p", "muted v3-addr");
        const show = () => {
          addr.textContent = o.name ? `Address: ${slugOf(o.name)}` : "";
        };
        inp.addEventListener("input", () => {
          o.name = inp.value.trim();
          show();
          update();
        });
        show();
        body.append(labelled("Name", inp), addr);
      },
      ok: () => !o.name ? "Type the name." : !/[a-z]/i.test(o.name) ? "Use a name with letters." : !slugOf(o.name) ? "Use letters or numbers." : guidelines.some((g) => g.slug === slugOf(o.name)) ? `\u201C${o.name}\u201D exists already. Use New version of a guideline.` : true
    },
    {
      label: "Version",
      build(body, update) {
        body.append(h2("p", "muted", "The release the guideline is for."));
        const inp = h2("input");
        inp.type = "text";
        inp.id = "w-gversion";
        inp.placeholder = "for example 1.163";
        inp.value = o.v;
        if (!o.v) void nextRelease().then((v) => {
          if (!o.v && v) {
            o.v = v;
            inp.value = v;
            update();
          }
        });
        inp.addEventListener("input", () => {
          o.v = inp.value.trim().replace(/^v/i, "");
          update();
        });
        body.append(labelled("Version", inp), h2("p", "muted v3-addr", "The next release number is filled in. Change it if needed."));
      },
      ok: () => isVersion(o.v) ? true : "Type the version as numbers with a dot, for example 1.163."
    },
    ownerStep(o, "the new guideline")
  ], () => "Create and assign", async () => {
    await createGuideline({ name: o.name, slug: "", version: o.v, mode: "guided", copySlug: "", copyVersion: "", files: [] });
    await assignNew(o.owner, o.note, `Created ${o.v}`);
  });
}
