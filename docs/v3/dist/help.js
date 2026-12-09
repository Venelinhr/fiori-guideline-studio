// studio-v3/flow.ts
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

// studio-v3/help.ts
var h = (tag, cls = "", text = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
function sketch(v) {
  const w = h("div", "wf");
  w.setAttribute("aria-hidden", "true");
  const lines = (n) => {
    const d = h("div", "ln");
    for (let i = 0; i < n; i++) d.append(h("i"));
    return d;
  };
  const img = (cls = "") => h("div", `im ${cls}`);
  const head = () => h("div", "hd");
  const L = v.layout;
  if (L === "cols-sub") {
    for (let i = 0; i < 2; i++) {
      const c = h("div", "cols");
      c.append(lines(3), img("sm"));
      w.append(head(), c);
    }
  } else if (L === "cols-nosub") {
    const c = h("div", "cols");
    c.append(lines(4), img("sm"));
    w.append(lines(2), c);
  } else if (L === "full-sub") {
    w.append(lines(1));
    for (let i = 0; i < 2; i++) w.append(head(), lines(2), img());
  } else if (L === "big") w.append(lines(2), lines(3), img());
  else if (L === "full-inline") {
    w.append(lines(1));
    for (let i = 0; i < 2; i++) w.append(head(), lines(2), img());
  } else if (/table/i.test(v.desc)) {
    w.append(lines(2), h("div", "tb"), lines(1));
  } else if (/Do and Don/i.test(v.desc)) {
    const c = h("div", "cols");
    c.append(lines(3), lines(3));
    w.append(c, h("div", "tip"));
  } else if (/columns of links/i.test(v.desc)) {
    const c = h("div", "cols c3");
    c.append(lines(3), lines(3), lines(3));
    w.append(c);
  } else w.append(lines(2), img(), lines(2));
  return w;
}
var list = document.getElementById("steps");
STEPS.forEach((s, i) => {
  const sec = h("section", "step");
  sec.id = `step-${s.id}`;
  const t = h("h3", "", `${i + 1}. ${s.title}`);
  if (s.optional) t.append(h("span", "opt", "You can skip it"));
  sec.append(t, h("p", "what", s.what));
  const ul = h("ul", "");
  s.needs.forEach((n) => ul.append(h("li", "", n)));
  sec.append(ul);
  sec.append(h("p", "ex", `Example: ${s.example}`), h("p", "tip", `Tip: ${s.tip}`));
  const vs = h("div", "variants");
  for (const v of s.variants) {
    const c = h("figure", "var");
    c.append(sketch(v));
    const cap = h("figcaption", "");
    cap.append(h("b", "", s.variants.length > 1 ? v.name : "Layout"), h("span", "", v.desc));
    c.append(cap);
    vs.append(c);
  }
  sec.append(vs);
  list.append(sec);
  const a = h("a", "", `${i + 1}. ${s.title}`);
  a.href = `#step-${s.id}`;
  document.getElementById("stepnav").append(a);
});
