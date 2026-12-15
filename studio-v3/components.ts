// The component picker, with the components that AEM allows in a design-system section
// (component-filters.json "design-system-portal_section", read on 30 Nov 2026), grouped like the AEM Universal Editor.
// "kind" set = the GitHub→AEM sender can write it today. No kind = shown, but greyed ("Not in the AEM sender yet").
import type { AddKind } from "./blocks";

export interface Comp { name: string; group: "Default Content" | "Blocks"; kind?: AddKind; hint?: string }

// Supported first (the defaults for guideline articles, with their common variants), then the other AEM components.
export const COMPONENTS: Comp[] = [
  { name: "Section heading (H2)", group: "Default Content", kind: "section-h2", hint: "AEM Section: a new section with its own entry in On this page" },
  { name: "Sub-heading (H3)", group: "Default Content", kind: "section-h3", hint: "A sub-section inside the current section" },
  { name: "Title (H4)", group: "Default Content", kind: "title", hint: "AEM Title: a small heading inside a section or a column" },
  { name: "Image – wide", group: "Default Content", kind: "image-large", hint: "AEM Image: full width, with caption and alt text" },
  { name: "Image – small", group: "Default Content", kind: "image-small", hint: "AEM Image: smaller, with caption and alt text" },
  { name: "Text", group: "Blocks", kind: "text", hint: "Paragraphs, headings, lists and links" },
  { name: "Table", group: "Blocks", kind: "table", hint: "Header row and rows" },
  { name: "Message Strip – information", group: "Blocks", kind: "ms-information" },
  { name: "Message Strip – warning", group: "Blocks", kind: "ms-warning" },
  { name: "Info – Top tips", group: "Blocks", kind: "info-toptip", hint: "AEM Info box" },
  { name: "Columns – 2", group: "Blocks", kind: "columns-2" },
  { name: "Columns – 3", group: "Blocks", kind: "columns-3" },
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
  { name: "Tiles", group: "Blocks" },
];
