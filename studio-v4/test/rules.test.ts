// V4 rules: roles, permissions, safe save, publish state, AI findings. Run:
// /Users/C5408360/Downloads/figma-aem-github/node_modules/.bin/tsx studio-v4/test/rules.test.ts
import assert from "node:assert/strict";
import { rolesOf, isAdmin, can, stageRole, setRoles, removePerson, people, grantsOf, savePersona, removePersona, saveRole, labelOf, likeFor, membersLike, DEFAULT_RIGHTS, type Team, type Role } from "../access";
import { wrongArticle, saveClash, publishState, aiWritable, noticeText } from "../trust";

let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const team: Team = { designer: ["ann", "Venelinhr"], writer: ["bob"], editor: [], admin: ["venelinhr"] };

t("roles come from the login, case does not matter", () => {
  assert.deepEqual(rolesOf(team, "VENELINHR", "x"), ["designer"]);
  assert.deepEqual(rolesOf(team, "nobody", "x"), []);
  assert.deepEqual(rolesOf(team, "", "x"), []);
});
t("super admin: listed, or the owner when no admin list exists", () => {
  assert.ok(isAdmin(team, "venelinhr", "x"));
  assert.ok(!isAdmin(team, "ann", "ann"));
  assert.ok(isAdmin({ designer: [] }, "Own", "own"));
  assert.ok(!isAdmin({ designer: [] }, "", ""));
});
const g = (r: Role) => [{ like: r, rights: DEFAULT_RIGHTS[r] }];
t("who may do what", () => {
  const des = { grants: g("designer"), admin: false };
  assert.ok(can("edit", { ...des, stage: "designer" }));
  assert.ok(!can("edit", { ...des, stage: "writer" }), "not their turn");
  assert.ok(can("suggest", { grants: g("writer"), admin: false, stage: "writer" }));
  assert.ok(!can("edit", { grants: g("writer"), admin: false, stage: "writer" }));
  assert.ok(!can("approve", { ...des, stage: "editor" }));
  assert.ok(can("approve", { grants: g("editor"), admin: false, stage: "editor" }));
  assert.ok(can("edit", { grants: [], admin: true, stage: "writer" }), "super admin");
  assert.ok(!can("edit", { grants: [], admin: true, stage: "designer", viewAs: "designer" }), "view as is look only");
  assert.ok(!can("edit", { grants: g("editor"), admin: false, stage: "approved" }), "locked");
  assert.ok(!can("assign", { grants: [], admin: false, stage: "designer" }));
  assert.ok(!can("admin", { ...des, stage: "draft" }));
  assert.equal(stageRole("draft"), "designer");
});
t("a new role has only the rights the admin gave", () => {
  let x = savePersona(team, "", "Reviewer", "writer", ["suggest"]);
  x = setRoles(x, "cara", [], "Cara", undefined, ["reviewer"]);
  const w = { grants: grantsOf(x, "cara"), admin: false, stage: "writer" };
  assert.ok(can("suggest", w)); assert.ok(!can("assign", w)); assert.ok(!can("edit", w));
  assert.deepEqual(rolesOf(x, "cara", "o"), ["writer"]);
  assert.ok(membersLike(x, "writer").includes("cara"));
  assert.deepEqual(people(x).find((p) => p.login === "cara")!.extra, ["reviewer"]);
  assert.ok(can("assign", { ...w, grants: grantsOf(savePersona(x, "reviewer", "Reviewer", "writer", ["suggest", "assign"]), "cara") }), "rights changed, people stay");
  assert.equal(grantsOf(removePersona(x, "reviewer"), "cara").length, 0);
  assert.throws(() => savePersona(x, "", "Reviewer", "writer", []), /exists/);
});
t("rights of a built-in role can be changed", () => {
  const x: Team = { ...team, rights: { writer: ["suggest"] } };
  assert.ok(!can("assign", { grants: grantsOf(x, "bob"), admin: false, stage: "writer" }));
});
t("one person, two roles", () => {
  const two = setRoles(team, "ann", ["designer", "writer"], "Ann");
  assert.deepEqual(rolesOf(two, "ann", "x"), ["designer", "writer"]);
  assert.equal(two.people!.ann, "Ann");
  assert.ok(people(two).some((p) => p.login === "bob"));
});
t("the last super admin stays", () => {
  assert.throws(() => removePerson(team, "Venelinhr", "x"), /last super admin/);
  assert.deepEqual(rolesOf(removePerson(team, "bob", "x"), "bob", "x"), []);
});
t("an article is never saved into another article", () => {
  assert.ok(wrongArticle({ component: "raiting-indicator" }, "expandable-text"));
  assert.ok(!wrongArticle({ component: "expandable-text" }, "expandable-text"));
  assert.ok(!wrongArticle({ component: "" }, "x"));
});
t("save clash: only a head this browser does not know", () => {
  assert.ok(!saveClash("a", new Set(["a"])));
  assert.ok(saveClash("b", new Set(["a"])));
  assert.ok(!saveClash("b", new Set()), "new branch: nothing opened yet");
});
t("approved is real only when main has the same article", () => {
  const m = { sections: [1] };
  assert.equal(publishState(m, "1.156", m, "1.156"), "published");
  assert.equal(publishState(m, "1.156", { sections: [] }, "1.154"), "unfinished");
  assert.equal(publishState(m, "1.156", { sections: [2] }, "1.156"), "unfinished");
  assert.equal(publishState(m, "1.156", { sections: [2] }, "1.160"), "older");
});
t("an AI instruction is not text for the article", () => {
  assert.ok(aiWritable({ original: "Your introduction text.", fix: "Describe the rating indicator in one sentence." }));
  assert.ok(aiWritable({ original: "Do bullet", fix: "Use it to rate.", type: "write" }));
  assert.ok(!aiWritable({ original: "labels its core element", fix: "labels its core elements" }));
});
t("notice text says the truth when nobody gets an email", () => {
  assert.match(noticeText("writer", []), /No email/);
  assert.match(noticeText("writer", ["bob"]), /@bob/);
});
t("every role can be renamed, names stay unique", () => {
  const x = saveRole(team, "writer", "Content writer", ["suggest"]);
  assert.equal(labelOf(x, "writer"), "Content writer");
  assert.deepEqual(rolesOf(x, "bob", "o"), ["writer"], "people stay");
  assert.throws(() => saveRole(x, "editor", "content writer", []), /exists/);
  assert.throws(() => savePersona(x, "", "Content writer", "editor", []), /exists/);
  assert.equal(labelOf(saveRole(x, "writer", "UX writer", []), "writer"), "UX writer");
  let y = savePersona(x, "", "Translator", "writer", ["suggest"]);
  y = savePersona(y, "translator", "Localizer", "writer", ["suggest"]);
  assert.equal(y.personas!.translator.label, "Localizer");
  y = savePersona(y, "", "Translator", "writer", []);
  assert.equal(y.personas!["translator-2"].label, "Translator", "old key is not written over");
});
t("the step of a new role follows its rights", () => {
  assert.equal(likeFor(["suggest", "assign"]), "writer");
  assert.equal(likeFor(["edit"]), "designer");
  assert.equal(likeFor(["edit", "approve"]), "editor");
  assert.equal(likeFor([]), "writer");
});
console.log(`${n} checks passed`);
