// V4 rules: roles, permissions, safe save, publish state, AI findings. Run:
// /Users/C5408360/Downloads/figma-aem-github/node_modules/.bin/tsx studio-v4/test/rules.test.ts
import assert from "node:assert/strict";
import { rolesOf, isAdmin, can, stageRole, setRoles, removePerson, people, type Team } from "../access";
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
t("who may do what", () => {
  const des = { roles: ["designer" as const], admin: false };
  assert.ok(can("edit", { ...des, stage: "designer" }));
  assert.ok(!can("edit", { ...des, stage: "writer" }), "not their turn");
  assert.ok(can("suggest", { roles: ["writer"], admin: false, stage: "writer" }));
  assert.ok(!can("edit", { roles: ["writer"], admin: false, stage: "writer" }));
  assert.ok(!can("approve", { ...des, stage: "editor" }));
  assert.ok(can("approve", { roles: ["editor"], admin: false, stage: "editor" }));
  assert.ok(can("edit", { roles: [], admin: true, stage: "writer" }), "super admin");
  assert.ok(!can("edit", { roles: [], admin: true, stage: "designer", viewAs: "designer" }), "view as is look only");
  assert.ok(!can("edit", { roles: ["editor"], admin: false, stage: "approved" }), "locked");
  assert.ok(!can("assign", { roles: [], admin: false, stage: "designer" }));
  assert.ok(!can("admin", { ...des, stage: "draft" }));
  assert.equal(stageRole("draft"), "designer");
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
console.log(`${n} checks passed`);
