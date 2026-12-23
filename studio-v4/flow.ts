// v3: the fixed order of a guideline. One step = one H2 section of the approved template.
// Pure data and pure functions (no page, no GitHub). The guide, the "+" list, the help and the tests read from here,
// so the help text and the order are written only once.
import type { GuidelineModel } from "../src/model";

export interface Variant {
  id: string;
  name: string;
  desc: string;
  /** Title of the H2 section in docs/templates/guideline-template.json that this variant copies. */
  tpl: string;
  /** How the section is built from its units when it is replaced or changed (see presets.ts). Empty = fixed layout. */
  layout?: "big" | "full-inline" | "full-sub" | "cols-sub" | "cols-nosub";
}
export interface Step {
  id: string;
  title: string;
  optional: boolean;
  /** One line: what the section is for. */
  what: string;
  /** What to write and add. 3 to 5 short points. */
  needs: string[];
  example: string;
  tip: string;
  variants: Variant[];
  /** The section has repeating units (one type, one state, one sub-section with an image). */
  units?: { one: string; add?: "table" };
  /** Matches the H2 title of guidelines made before v3 (they have no step id). */
  match: RegExp;
}

export const STEPS: Step[] = [
  {
    id: "intro", title: "Intro", optional: false, match: /^intro/i,
    what: "Say what the component is and show it.",
    needs: ["1 or 2 sentences: what the component is and what it does.", "1 wide image of the component.", "A caption under the image.", "Component availability: fill in the technical names and links in the 2 tables (internal and external)."],
    example: "The expandable text shows a short part of a long text. Users can show the full text when they need it.",
    tip: "Keep it short. The details come in the next sections.",
    variants: [{ id: "intro", name: "Intro", desc: "Text, a wide image, and the Component availability tables", tpl: "Intro" }],
  },
  {
    id: "when", title: "When to Use", optional: false, match: /^when to use/i,
    what: "Tell when to use the component and when not to.",
    needs: ["3 to 5 Do bullets.", "3 to 5 Don't bullets.", "Top Tips: up to 5 short tips. Remove the box if you have none."],
    example: "Do: Use the expandable text to show a long description in a list.",
    tip: "Start each bullet with a verb. Remove Top Tips from the section menu if you do not need them.",
    variants: [{ id: "when", name: "When to Use", desc: "Do and Don't lists, and a Top Tips box", tpl: "When to Use" }],
  },
  {
    id: "anatomy", title: "Anatomy", optional: false, match: /^anatomy/i, units: { one: "part" },
    what: "Show the parts of the component, with letters or numbers on the image.",
    needs: ["1 sentence that introduces the parts.", "A numbered list: one line for each part.", "1 image with the same numbers.", "Small component: put the list and the image side by side."],
    example: "1. Text: The visible part of the text.  2. Link: Shows or hides the rest of the text.",
    tip: "Pick Big component for a wide image. Pick Small component when the image is small. You can switch later without losing your text.",
    variants: [
      { id: "big", name: "Big component", desc: "Intro, numbered list, one wide image", tpl: "Anatomy / Big Components", layout: "big" },
      { id: "small-sub", name: "Small component, with sub-sections", desc: "Each sub-section: list and small image side by side", tpl: "Anatomy / Small Components (With Subsections)", layout: "cols-sub" },
      { id: "small", name: "Small component", desc: "Intro, then list and small image side by side", tpl: "Anatomy / Small Components (No Subsections)", layout: "cols-nosub" },
    ],
  },
  {
    id: "types", title: "Types", optional: false, match: /^types/i, units: { one: "type" },
    what: "Show the kinds of the component (for example sizes or styles).",
    needs: ["1 sentence that introduces the types.", "For each type: a heading, 1 or 2 sentences, an image with a caption.", "Add a library tag (SAPUI5 Only, Web Components Only) to a type heading if needed."],
    example: "Type 1: Standard. Use the standard type in most cases.",
    tip: "Big images: one under the other. Small images: text and image side by side. You can switch later without losing your text.",
    variants: [
      { id: "big", name: "Big images", desc: "Each type: heading, text, wide image", tpl: "Types (Without Subdivisions)", layout: "full-inline" },
      { id: "small", name: "Small images", desc: "Each type: heading, then text and small image side by side", tpl: "Types (Without Subdivisions)", layout: "cols-sub" },
      { id: "sub", name: "With subdivisions", desc: "Groups of types (content, size), some with a table", tpl: "Types (With Subdivisions)", layout: "full-inline" },
    ],
  },
  {
    id: "states", title: "States", optional: false, match: /^states/i, units: { one: "state" },
    what: "Show the states the component supports.",
    needs: ["1 sentence that introduces the states.", "For each state group (component, interaction, value, focus, selection): a lettered list and an image.", "Remove the state groups the component does not have."],
    example: "A. Enabled: The user can use the component.  B. Disabled: The user cannot use it.",
    tip: "Use the same letters in the list and on the image.",
    variants: [
      { id: "cols", name: "2 columns", desc: "Each state: list and small image side by side", tpl: "States (2-column layout)", layout: "cols-sub" },
      { id: "full", name: "Full width", desc: "Each state: list, then a wide image", tpl: "States (Full Width)", layout: "full-sub" },
    ],
  },
  {
    id: "behavior", title: "Behavior and Interaction", optional: false, match: /^behavio(u)?r/i,
    what: "Explain how the component reacts when the user works with it.",
    needs: ["1 sentence that introduces the behavior.", "One sub-section for each behavior, with text and an image.", "Use Do and Don't examples where they help."],
    example: "Expanding the text: The user clicks More. The full text shows.",
    tip: "The template shows 4 ways to write a sub-section. Keep the ones you need and remove the others.",
    variants: [{ id: "behavior", name: "Behavior and Interaction", desc: "Sub-sections: full width, 2 columns, text only, Do and Don't", tpl: "Behavior and Interaction" }],
  },
  {
    id: "responsive", title: "Responsiveness", optional: false, match: /^responsive/i, units: { one: "sub-section" },
    what: "Show how the component changes on small and large screens.",
    needs: ["1 sentence that introduces the topic.", "One sub-section for each screen size or change, with text and an image."],
    example: "Size S: The text wraps after 2 lines.",
    tip: "Show the same content on each screen size, so the change is easy to see.",
    variants: [{ id: "responsive", name: "Responsiveness", desc: "Sub-sections with text and a wide image", tpl: "Responsiveness", layout: "full-sub" }],
  },
  {
    id: "a11y", title: "Accessibility", optional: false, match: /^accessibility/i, units: { one: "keyboard table", add: "table" },
    what: "Tell how keyboard and screen reader users use the component.",
    needs: ["Keep the standard first paragraph.", "A keyboard table: key combination and what it does.", "Many keys: one table per group.", "Keep the Screen reader support links."],
    example: "Tab: Moves the focus to the next element.",
    tip: "Write keys in Title Case with a space around \"+\", for example Ctrl + C.",
    variants: [
      { id: "one", name: "One table", desc: "One keyboard table", tpl: "Accessibility (one table)", layout: "full-inline" },
      { id: "many", name: "Many tables", desc: "One keyboard table for each group", tpl: "Accessibility (multiple subsections/tables)", layout: "full-sub" },
    ],
  },
  {
    id: "content", title: "Content", optional: false, match: /^content/i,
    what: "Tell how to write the text inside the component.",
    needs: ["Text: how to write labels and messages.", "Truncation: what happens when the text is too long.", "Localization: left-to-right and right-to-left images."],
    example: "Use sentence case for the label.",
    tip: "Remove a topic from the section menu if the component has no text of that kind.",
    variants: [{ id: "content", name: "Content", desc: "Text, Truncation, Localization with 2 images", tpl: "Content" }],
  },
  {
    id: "specific", title: "Component-Specific Section", optional: true, match: /^component-specific|^features/i,
    what: "Add a topic that does not fit in the standard sections.",
    needs: ["Rename the heading to your topic.", "Text, and images if needed."],
    example: "Heading: Overflow.",
    tip: "Skip this step if all your content fits in the other sections.",
    variants: [{ id: "specific", name: "Component-specific topic", desc: "A free section with your own heading", tpl: "Component-Specific Section (Optional)" }],
  },
  {
    id: "framework", title: "Framework Comparison", optional: true, match: /^framework/i,
    what: "List what is different between SAPUI5 and SAP Web Components.",
    needs: ["1 sentence that introduces the table.", "A table: feature, SAPUI5, SAP Web Components."],
    example: "Feature: Wrapping. SAPUI5: Available. SAP Web Components: Not available.",
    tip: "Skip this step when both frameworks work the same way.",
    variants: [{ id: "framework", name: "Framework Comparison", desc: "Intro and a comparison table", tpl: "Framework Comparison" }],
  },
  {
    id: "links", title: "Related Links", optional: false, match: /^related links/i,
    what: "Link to related guidelines, implementation and design files.",
    needs: ["Guidelines: links to related components.", "Implementation: SAPUI5 and SAP Web Components links.", "Specifications and SAP Web UI Kit: the Figma links.", "Fill both the internal and the external layout."],
    example: "Guidelines: Text, Link, Label.",
    tip: "This is the last section. After it, run the check and assign to the UX writer.",
    variants: [{ id: "links", name: "Related Links", desc: "3 columns of links, internal and external", tpl: "Related Links" }],
  },
];

export const stepById = (id: string) => STEPS.find((s) => s.id === id);
export const stepIndex = (id: string) => STEPS.findIndex((s) => s.id === id);

const isTop = (s: any) => !s.noTitle && s.titleLevel !== "h3" && s.titleLevel !== "h4";
/** The step of an H2 section: the saved step id (v3), else the heading text (guidelines made before v3). */
export function stepOfSection(s: any): Step | undefined {
  if (!s || !isTop(s)) return undefined;
  if (s.step) return stepById(s.step);
  const t = String(s.title ?? "").replace(/<[^>]+>/g, "").trim();
  return STEPS.find((x) => x.match.test(t));
}

export type StepState = "done" | "next" | "later" | "skipped";
/** left = sample texts and pictures still in the step (V4: a step is finished only at 0). */
export interface StepProgress { step: Step; state: StepState; sid?: string; n: number; left?: number }

/** Every step with its state. "next" is the first step that is not on the page and not skipped. */
export function progress(m: GuidelineModel, skipped: string[] = []): StepProgress[] {
  const on = new Map<string, string>();
  for (const s of m.sections as any[]) { const st = stepOfSection(s); if (st && !on.has(st.id)) on.set(st.id, s.id); }
  let nextSet = false;
  const all = m.sections as any[];
  const leftOf = (sid: string) => { const at = all.findIndex((s) => s.id === sid); let end = at + 1; while (end < all.length && !isTop(all[end])) end++; return placeholderCount(all.slice(at, end)); };
  return STEPS.map((step, i) => {
    if (on.has(step.id)) return { step, state: "done" as StepState, sid: on.get(step.id), n: i + 1, left: leftOf(on.get(step.id)!) };
    if (skipped.includes(step.id) && step.optional) return { step, state: "skipped" as StepState, n: i + 1 };
    if (!nextSet) { nextSet = true; return { step, state: "next" as StepState, n: i + 1 }; }
    return { step, state: "later" as StepState, n: i + 1 };
  });
}
export const nextStep = (m: GuidelineModel, skipped: string[] = []) => progress(m, skipped).find((p) => p.state === "next")?.step ?? null;
export const doneCount = (m: GuidelineModel, skipped: string[] = []) => progress(m, skipped).filter((p) => (p.state === "done" && !p.left) || p.state === "skipped").length;

/** Where a step goes in the sections list: after the last section of an earlier step, else before the first later step. */
export function insertIndexFor(m: GuidelineModel, stepId: string): number {
  const want = stepIndex(stepId); const secs = m.sections as any[];
  let at = -1, inEarlier = false;
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (isTop(s)) {
      const st = stepOfSection(s); const k = st ? stepIndex(st.id) : -1;
      if (st && k > want) return at >= 0 ? at : i;
      // A section of an earlier step, or an own section after it: the new step goes after it.
      inEarlier = st ? k < want : inEarlier;
    }
    if (inEarlier) at = i + 1; // sub-sections stay with their H2
  }
  if (at >= 0) return at;
  // No earlier step on the page: after the parts without a heading at the top.
  let i = 0; while (i < secs.length && secs[i].noTitle) i++;
  return i;
}

/** Template texts that are still in a part of the page (the user has not written over them). */
const PLACEHOLDER = /lorem ipsum|placeholder|your (introduction|image|anatomy|type|component)|&lt;component|<component|do bullet|don.?t bullet|top tip \d|subheading \d|&lt;link to|&lt;key combination|&lt;sapui5 component|&lt;web component|&lt;your component|description of the (feature|behavior|recommended)|introductory paragraph|type \d\b|element:\s*<\/strong>\s*lorem/i;
export function placeholderCount(sections: any[]): number {
  let n = 0;
  const txt = (v: unknown) => { if (typeof v === "string" && PLACEHOLDER.test(v)) n++; };
  const walk = (b: any) => {
    if (b.type === "text" || b.type === "info" || b.type === "message-strip") txt(b.html);
    if (b.type === "title") txt(b.text);
    if (b.type === "image") { txt(b.caption); if (b.placeholder || (!b.file && !b.ref)) n++; }
    if (b.type === "table") b.rows.flat().forEach(txt);
    if (b.type === "when-to-use") b.items.forEach((i: any) => txt(i.html));
    if (b.type === "columns") b.columns.flat().forEach(walk);
  };
  for (const s of sections) { txt(s.title); (s.blocks ?? []).forEach(walk); }
  return n;
}
export const isPlaceholderText = (v: string) => PLACEHOLDER.test(v);
