// v3 checks for the step order and the ready blocks. Run:
// /Users/C5408360/Downloads/figma-aem-github/node_modules/.bin/tsx studio-v3/test/flow-presets.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STEPS, progress, nextStep, insertIndexFor, stepOfSection, placeholderCount } from "../flow";
import { presetFor, relayout, contentOf, addUnit, removeUnit, unitNames, guessLayout, templateGroup } from "../presets";

const tpl = JSON.parse(readFileSync(new URL("../../docs/templates/guideline-template.json", import.meta.url), "utf8")).model;
let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

t("12 steps, every variant has its template part", () => {
  assert.equal(STEPS.length, 12);
  for (const s of STEPS) for (const v of s.variants) assert.ok(templateGroup(tpl, v.tpl).length > 0, `${s.id}/${v.id} -> ${v.tpl}`);
});
t("optional steps are only Component-Specific and Framework Comparison", () => {
  assert.deepEqual(STEPS.filter((s) => s.optional).map((s) => s.id), ["specific", "framework"]);
});
t("blank page: next is Intro, all others later", () => {
  const p = progress({ component: "", source: "figma", sections: [] } as any);
  assert.equal(p[0].state, "next"); assert.ok(p.slice(1).every((x) => x.state === "later"));
});
t("presets: new ids, short title, step id; adding in order walks all 12 steps", () => {
  const m: any = { component: "x", source: "figma", sections: [] };
  const ids = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const st = nextStep(m)!; assert.equal(st.id, STEPS[i].id);
    const g = presetFor(tpl, st.id, st.variants[0].id);
    assert.equal(g[0].title, st.title); assert.equal(g[0].step, st.id);
    for (const s of g) { assert.ok(!ids.has(s.id)); ids.add(s.id); }
    m.sections.splice(insertIndexFor(m, st.id), 0, ...g);
  }
  assert.equal(nextStep(m), null);
  assert.deepEqual(m.sections.filter((s: any) => stepOfSection(s)).map((s: any) => s.step), STEPS.map((s) => s.id));
});
t("skipped optional step: not next; added later it goes to its own place", () => {
  const m: any = { component: "x", source: "figma", sections: [] };
  const add = (id: string) => m.sections.splice(insertIndexFor(m, id), 0, ...presetFor(tpl, id, STEPS.find((s) => s.id === id)!.variants[0].id));
  for (const id of ["intro", "when", "anatomy", "types", "states", "behavior", "responsive", "a11y", "content"]) add(id);
  assert.equal(nextStep(m, ["specific"])!.id, "framework");
  assert.equal(nextStep({ component: "x", source: "figma", sections: [] } as any, ["intro"])!.id, "intro"); // a required step cannot be skipped
  add("framework"); add("links"); add("specific");
  const order = m.sections.map((s: any) => s.step).filter(Boolean);
  assert.deepEqual(order, STEPS.map((s) => s.id));
});
t("old guidelines without step ids are matched by the heading", () => {
  assert.equal(stepOfSection({ title: "Behavior and Interaction", titleLevel: "h2" })?.id, "behavior");
  assert.equal(stepOfSection({ title: "Accessibility", titleLevel: "h2" })?.id, "a11y");
  assert.equal(stepOfSection({ title: "Sub", titleLevel: "h3" }), undefined);
});
t("Types small images is built: sub-sections with columns, image on the right", () => {
  const g = presetFor(tpl, "types", "small");
  assert.equal(guessLayout("types", g), "cols-sub");
  assert.ok(g.slice(1).every((s: any) => s.blocks[0].type === "columns" && s.blocks[0].columns[1].some((b: any) => b.type === "image")));
});
const same = (a: string[], b: string[]) => assert.deepEqual([...a].sort(), [...b].sort());
// Nothing lost: every piece of before is in after (a new layout may add a generated heading such as "Part 1").
const kept = (after: string[], before: string[]) => { for (const x of before) assert.ok(after.includes(x), `lost: ${x.slice(0, 80)}`); };
t("replace Types big -> small -> big keeps every heading, text and picture", () => {
  const big = presetFor(tpl, "types", "big");
  const before = contentOf(big);
  const small = relayout(big, "cols-sub", "type"); same(contentOf(small), before);
  const back = relayout(small, "full-inline", "type"); same(contentOf(back), before);
  assert.equal(back[0].id, big[0].id);
});
t("replace Anatomy big -> small with sub-sections -> small keeps list and image", () => {
  const big = presetFor(tpl, "anatomy", "big");
  const before = contentOf(big);
  kept(contentOf(relayout(big, "cols-sub", "part")), before);
  kept(contentOf(relayout(relayout(big, "cols-sub", "part"), "cols-nosub", "part")), before);
  kept(contentOf(relayout(relayout(big, "cols-sub", "part"), "big", "part")), before);
});
t("replace States 2 columns -> full width keeps the 5 states and their pictures", () => {
  const c = presetFor(tpl, "states", "cols"); const before = contentOf(c);
  const f = relayout(c, "full-sub", "state"); same(contentOf(f), before);
  assert.equal(f.length, 6); assert.ok(f.slice(1).every((s: any) => s.titleLevel === "h3"));
});
t("kept ids: text and image blocks keep their id after replace (suggestions stay)", () => {
  const big = presetFor(tpl, "types", "big");
  const ids = big[0].blocks.filter((b: any) => b.type === "image" || (b.type === "text" && !/<h[34]/.test(b.html))).map((b: any) => b.id);
  const small = relayout(big, "cols-sub", "type");
  const all = new Set<string>(); const walk = (b: any) => { all.add(b.id); if (b.type === "columns") b.columns.flat().forEach(walk); };
  small.forEach((s: any) => s.blocks.forEach(walk));
  for (const id of ids) assert.ok(all.has(id), id);
});
t("add another type and remove one", () => {
  const big = presetFor(tpl, "types", "big");
  assert.deepEqual(unitNames(big, "type").length, 3);
  const more = addUnit(big, "full-inline", "type"); assert.equal(unitNames(more, "type").length, 4);
  const less = removeUnit(more, "full-inline", 0, "type"); assert.equal(unitNames(less, "type").length, 3);
  assert.ok(!unitNames(less, "type")[0].startsWith("Type 1"));
});
t("placeholder count: template part has some, written text has none", () => {
  assert.ok(placeholderCount(presetFor(tpl, "intro", "intro")) > 0);
  assert.equal(placeholderCount([{ title: "Intro", blocks: [{ type: "text", html: "<p>The button starts an action.</p>" }] }]), 0);
});
console.log(`\n${n} checks passed`);
import { unitsFor } from "../presets";
t("Accessibility one table -> many tables keeps the table and texts", () => {
  const one = presetFor(tpl, "a11y", "one"); const before = contentOf(one);
  const many = relayout(one, "full-sub", "keyboard table", unitsFor(one, "full-sub", "General", "h4"));
  kept(contentOf(many), before);
  assert.ok(many.slice(1).some((s: any) => s.blocks.some((b: any) => b.type === "table")));
  const back = relayout(many, "full-inline", "keyboard table"); kept(contentOf(back), before);
});
t("add another keyboard table adds a table", () => {
  const many = presetFor(tpl, "a11y", "many");
  const more = addUnit(many, "full-sub", "keyboard table", "table");
  assert.equal(more.length, many.length + 1); assert.equal(more[more.length - 1].blocks[0].type, "table");
});
console.log(`${n} checks passed in all`);
t("add another part with the template: sample text and a placeholder picture, not an empty text", () => {
  const small = presetFor(tpl, "anatomy", "small-sub");
  const tplG = presetFor(tpl, "anatomy", "small-sub");
  const more = addUnit(small, "cols-sub", "part", undefined, tplG);
  assert.equal(more.length, small.length + 1);
  const added = more[more.length - 1]; const col = added.blocks[0];
  assert.equal(col.type, "columns");
  assert.ok(/Lorem/i.test(JSON.stringify(col.columns[0])), "sample text");
  assert.ok(col.columns[1].some((b: any) => b.type === "image" && b.placeholder), "placeholder picture");
  const types = presetFor(tpl, "types", "big"); const more2 = addUnit(types, "full-inline", "type", undefined, presetFor(tpl, "types", "big"));
  assert.equal(unitNames(more2, "type").length, unitNames(types, "type").length + 1);
  assert.ok(/Lorem|placeholder/i.test(JSON.stringify(more2[0].blocks.slice(-3))));
});
import { autoSaveDue, minutesLeft, unsavedLine } from "../autosave";
t("auto-save: due after 15 minutes of unsaved changes, only with a token and when a save is possible", () => {
  const base = { dirtySince: 1000, minutes: 15, hasToken: true, busy: false, canSave: true };
  assert.equal(autoSaveDue({ ...base, now: 1000 + 14 * 60000 }), false);
  assert.equal(autoSaveDue({ ...base, now: 1000 + 15 * 60000 }), true);
  assert.equal(autoSaveDue({ ...base, now: 1000 + 20 * 60000, hasToken: false }), false);
  assert.equal(autoSaveDue({ ...base, now: 1000 + 20 * 60000, busy: true }), false);
  assert.equal(autoSaveDue({ ...base, now: 1000 + 20 * 60000, canSave: false }), false);
  assert.equal(autoSaveDue({ ...base, dirtySince: 0, now: 99999999 }), false);
  assert.equal(minutesLeft(0, 5 * 60000, 15), 10); assert.equal(minutesLeft(0, 15 * 60000 - 1, 15), 1);
  assert.match(unsavedLine({ hasToken: true, dirtySince: 0, now: 5 * 60000, minutes: 15 }), /in 10 min/);
  assert.match(unsavedLine({ hasToken: false, dirtySince: 0, now: 0, minutes: 15 }), /token/);
});
