// V4: who is who, and who may do what. Pure functions (no page, no GitHub), used by the editor, the admin page and approve.mjs.
// The people file is content/team.json on main. The old form (designer, writer, editor lists) still works for v1 to v3
// and notify.yml. V4 adds "admin" (super admins) and "people" (GitHub login -> shown name).
export type Role = "designer" | "writer" | "editor";
export const ROLES: Role[] = ["designer", "writer", "editor"];
export interface Team {
  designer?: string[]; writer?: string[]; editor?: string[]; admin?: string[];
  people?: Record<string, string>; names?: Record<string, string>; _comment?: string;
  /** Changed rights of the three built-in roles. */
  rights?: Partial<Record<Role, Right[]>>;
  /** New names of the three built-in roles. */
  labels?: Partial<Record<Role, string>>;
  /** Extra roles the admin made: a name, the role it works like (screen and turn), its rights and its people. */
  personas?: Record<string, Persona>;
}
export type Right = "edit" | "suggest" | "decide" | "assign" | "approve" | "send" | "delete";
export const RIGHTS: Record<Right, string> = { edit: "Change text and layout", suggest: "Suggest new text", decide: "Accept or reject suggestions", assign: "Assign the task", approve: "Approve", send: "Send to AEM", delete: "Delete a version" };
export const DEFAULT_RIGHTS: Record<Role, Right[]> = { designer: ["edit", "decide", "assign"], writer: ["suggest", "assign"], editor: ["edit", "decide", "assign", "approve", "send", "delete"] };
export interface Persona { label: string; like: Role; rights: Right[]; members?: string[] }
/** One role a person has: who it works like, and what it allows. */
export interface Grant { like: Role; rights: Right[] }
export type Action = "edit" | "suggest" | "decide" | "assign" | "approve" | "send" | "delete" | "admin";

const has = (list: string[] | undefined, login: string) => !!login && (list ?? []).some((x) => x.toLowerCase() === login.toLowerCase());
export const DEFAULT_LABELS: Record<Role, string> = { designer: "Designer", writer: "UX writer", editor: "Editor" };
export const labelOf = (team: Team, r: Role): string => team.labels?.[r] || DEFAULT_LABELS[r];
/** A role name must be its own: not the name of another role. `except` is the role being renamed. */
function cleanName(team: Team, label: string, except: string): string {
  const name = label.trim().replace(/\s+/g, " ");
  if (!/\p{L}/u.test(name)) throw new Error("Type a name for the role.");
  if (name.length > 30) throw new Error("Use a name of 30 letters or less.");
  const others = [...ROLES.filter((r) => r !== except).map((r) => labelOf(team, r)), ...Object.entries(team.personas ?? {}).filter(([k]) => k !== except).map(([, p]) => p.label), "Super admin"];
  if (others.some((o) => o.toLowerCase() === name.toLowerCase())) throw new Error(`A role "${name}" exists already.`);
  return name;
}
/** Changes the shown name and the rights of a built-in role. Its people and its place in the flow stay. */
export function saveRole(team: Team, r: Role, label: string, rights: Right[]): Team {
  const name = cleanName(team, label, r), labels = { ...(team.labels ?? {}) };
  if (name === DEFAULT_LABELS[r]) delete labels[r]; else labels[r] = name;
  return { ...team, labels, rights: { ...(team.rights ?? {}), [r]: rights } };
}
/** The step where a new role takes its turn. It follows from the rights, so the admin only types a name and ticks. */
export const likeFor = (rights: Right[]): Role =>
  rights.some((r) => r === "approve" || r === "send" || r === "delete") ? "editor" : rights.includes("edit") || rights.includes("decide") ? "designer" : "writer";
export const rightsOf = (team: Team, r: Role): Right[] => team.rights?.[r] ?? DEFAULT_RIGHTS[r];
export const grantsOf = (team: Team, login: string): Grant[] => [
  ...ROLES.filter((r) => has(team[r], login)).map((r) => ({ like: r, rights: rightsOf(team, r) })),
  ...Object.values(team.personas ?? {}).filter((p) => has(p.members, login)).map((p) => ({ like: p.like, rights: p.rights })),
];
export const rolesOf = (team: Team, login: string, _owner: string): Role[] => ROLES.filter((r) => grantsOf(team, login).some((g) => g.like === r));
/** Everybody who works as this role: the built-in list and the extra roles like it. */
export const membersLike = (team: Team, like: Role): string[] => {
  const all = [...(team[like] ?? []), ...Object.values(team.personas ?? {}).filter((p) => p.like === like).flatMap((p) => p.members ?? [])];
  return [...new Map(all.map((l) => [l.toLowerCase(), l])).values()];
};
/** Super admin: listed under "admin". With no list, the owner of the repository. */
export const isAdmin = (team: Team, login: string, owner: string): boolean =>
  team.admin?.length ? has(team.admin, login) : !!login && login.toLowerCase() === owner.toLowerCase();

/** The role whose turn it is. */
export const stageRole = (stage: string): Role => (stage === "writer" ? "writer" : stage === "editor" || stage === "approved" || stage === "uploaded" ? "editor" : "designer");

export interface Who { grants: Grant[]; admin: boolean; stage: string; viewAs?: Role | "" }
export function can(action: Action, w: Who): boolean {
  const locked = w.stage === "approved" || w.stage === "uploaded";
  if (w.viewAs) return false; // "View as" is look only
  if (action === "admin") return w.admin;
  if (locked && action !== "approve" && action !== "send" && action !== "delete") return false;
  if (w.admin) return true;
  const turn = stageRole(w.stage);
  // Changing the text is for your turn. An editor-like role may do it at any time.
  return w.grants.some((g) => g.rights.includes(action) && (
    action === "edit" || action === "decide" ? g.like === "editor" || g.like === turn
      : action === "suggest" ? g.like === turn : true));
}

export interface Person { login: string; name: string; roles: Role[]; admin: boolean; extra: string[] }
export function people(team: Team): Person[] {
  const logins = new Map<string, string>();
  for (const l of [...(team.admin ?? []), ...ROLES.flatMap((r) => membersLike(team, r))]) if (!logins.has(l.toLowerCase())) logins.set(l.toLowerCase(), l);
  return [...logins.values()].map((login) => ({
    login, name: team.people?.[login.toLowerCase()] ?? "", roles: ROLES.filter((r) => has(team[r], login)), admin: has(team.admin, login), extra: Object.entries(team.personas ?? {}).filter(([, p]) => has(p.members, login)).map(([k]) => k),
  }));
}
const without = (list: string[] | undefined, login: string) => (list ?? []).filter((x) => x.toLowerCase() !== login.toLowerCase());
export function setRoles(team: Team, login: string, roles: Role[], name = "", admin?: boolean, extra?: string[]): Team {
  const out: Team = { ...team, people: { ...(team.people ?? {}) } };
  for (const r of ROLES) out[r] = [...without(team[r], login), ...(roles.includes(r) ? [login] : [])];
  if (admin !== undefined) out.admin = [...without(team.admin, login), ...(admin ? [login] : [])];
  if (name) out.people![login.toLowerCase()] = name;
  if (extra && team.personas) out.personas = Object.fromEntries(Object.entries(team.personas).map(([k, p]) => [k, { ...p, members: [...without(p.members, login), ...(extra.includes(k) ? [login] : [])] }]));
  return out;
}
export function removePerson(team: Team, login: string, owner: string): Team {
  if (isAdmin(team, login, owner) && !without(team.admin?.length ? team.admin : [owner], login).length) throw new Error("This is the last super admin. Add another super admin first.");
  const out = setRoles(team, login, [], "", false, []);
  delete out.people![login.toLowerCase()];
  return out;
}

const keyOf = (label: string) => label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
/** Adds or changes a role the admin made. Its people stay. The key never changes, so a rename keeps everything. */
export function savePersona(team: Team, key: string, label: string, like: Role, rights: Right[]): Team {
  const name = cleanName(team, label, key);
  let k = key || keyOf(name);
  // An old role may still hold this key after a rename.
  if (!key) for (let i = 2; team.personas?.[k] || (ROLES as string[]).includes(k) || k === "admin"; i++) k = `${keyOf(name)}-${i}`;
  return { ...team, personas: { ...(team.personas ?? {}), [k]: { label: name, like, rights, members: team.personas?.[k]?.members ?? [] } } };
}
export function removePersona(team: Team, key: string): Team {
  const personas = { ...(team.personas ?? {}) }; delete personas[key];
  return { ...team, personas };
}
