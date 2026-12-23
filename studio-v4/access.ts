// V4: who is who, and who may do what. Pure functions (no page, no GitHub), used by the editor, the admin page and approve.mjs.
// The people file is content/team.json on main. The old form (designer, writer, editor lists) still works for v1 to v3
// and notify.yml. V4 adds "admin" (super admins) and "people" (GitHub login -> shown name).
export type Role = "designer" | "writer" | "editor";
export const ROLES: Role[] = ["designer", "writer", "editor"];
export interface Team {
  designer?: string[]; writer?: string[]; editor?: string[]; admin?: string[];
  people?: Record<string, string>; names?: Record<string, string>; _comment?: string;
}
export type Action = "edit" | "suggest" | "decide" | "assign" | "approve" | "send" | "delete" | "admin";

const has = (list: string[] | undefined, login: string) => !!login && (list ?? []).some((x) => x.toLowerCase() === login.toLowerCase());
export const rolesOf = (team: Team, login: string, _owner: string): Role[] => ROLES.filter((r) => has(team[r], login));
/** Super admin: listed under "admin". With no list, the owner of the repository. */
export const isAdmin = (team: Team, login: string, owner: string): boolean =>
  team.admin?.length ? has(team.admin, login) : !!login && login.toLowerCase() === owner.toLowerCase();

/** The role whose turn it is. */
export const stageRole = (stage: string): Role => (stage === "writer" ? "writer" : stage === "editor" || stage === "approved" || stage === "uploaded" ? "editor" : "designer");

export interface Who { roles: Role[]; admin: boolean; stage: string; viewAs?: Role | "" }
export function can(action: Action, w: Who): boolean {
  const locked = w.stage === "approved" || w.stage === "uploaded";
  if (w.viewAs) return false; // "View as" is look only
  if (action === "admin") return w.admin;
  const is = (r: Role) => w.admin || w.roles.includes(r);
  const turn = w.roles.includes(stageRole(w.stage)) || w.admin;
  switch (action) {
    case "edit": return !locked && (is("editor") || (turn && is("designer") && stageRole(w.stage) === "designer"));
    case "suggest": return !locked && turn && is("writer");
    case "decide": return !locked && (is("editor") || (is("designer") && stageRole(w.stage) === "designer"));
    case "assign": return !locked && (w.admin || w.roles.length > 0);
    case "approve": case "send": case "delete": return is("editor");
  }
}

export interface Person { login: string; name: string; roles: Role[]; admin: boolean }
export function people(team: Team): Person[] {
  const logins = new Map<string, string>();
  for (const l of [...(team.admin ?? []), ...ROLES.flatMap((r) => team[r] ?? [])]) if (!logins.has(l.toLowerCase())) logins.set(l.toLowerCase(), l);
  return [...logins.values()].map((login) => ({
    login, name: team.people?.[login.toLowerCase()] ?? "", roles: ROLES.filter((r) => has(team[r], login)), admin: has(team.admin, login),
  }));
}
const without = (list: string[] | undefined, login: string) => (list ?? []).filter((x) => x.toLowerCase() !== login.toLowerCase());
export function setRoles(team: Team, login: string, roles: Role[], name = "", admin?: boolean): Team {
  const out: Team = { ...team, people: { ...(team.people ?? {}) } };
  for (const r of ROLES) out[r] = [...without(team[r], login), ...(roles.includes(r) ? [login] : [])];
  if (admin !== undefined) out.admin = [...without(team.admin, login), ...(admin ? [login] : [])];
  if (name) out.people![login.toLowerCase()] = name;
  return out;
}
export function removePerson(team: Team, login: string, owner: string): Team {
  if (isAdmin(team, login, owner) && !without(team.admin?.length ? team.admin : [owner], login).length) throw new Error("This is the last super admin. Add another super admin first.");
  const out = setRoles(team, login, [], "", false);
  delete out.people![login.toLowerCase()];
  return out;
}
