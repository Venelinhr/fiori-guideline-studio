// V4 admin page (#/admin), for the super admin only: people and roles, invitations, the super backup and restore.
// Invitations are GitHub's own, by username. Roles are saved in content/team.json on main.
import * as gh from "./gh";
import { ROLES, people, setRoles, removePerson, type Team, type Role, type Person } from "./access";

export interface AdminDeps {
  owner: string; me: string; team: () => Team; setTeam: (t: Team) => void;
  toast: (msg: string, kind: "busy" | "ok" | "err") => void;
  confirm: (title: string, msg: string, ok?: string) => Promise<boolean>;
  guidelines: () => { slug: string; title: string }[];
  versionsOf: (slug: string) => Promise<string[]>;
  viewAs: (role: Role | "") => void;
}
const NAMES: Record<Role, string> = { designer: "Designer", writer: "UX writer", editor: "Editor" };
const h = (tag: string, cls = "", text = ""): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const btn = (text: string, fn: () => void, cls = "small") => { const b = h("button", cls, text) as HTMLButtonElement; b.type = "button"; b.addEventListener("click", fn); return b; };
const link = (text: string, href: string) => { const a = h("a", "", text) as HTMLAnchorElement; a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };

export async function renderAdmin(box: HTMLElement, d: AdminDeps): Promise<void> {
  const page = h("div", "v4-admin"); box.append(page);
  const fail = (e: unknown) => d.toast(`${(e as Error).message} If GitHub says "not accessible", use a classic token with the repo and workflow boxes.`, "err");

  // Read the file fresh (not the raw cache), change it, save it on main.
  const save = async (change: (t: Team) => Team, message: string): Promise<void> => {
    const t = change(await gh.readJson<Team>("content/team.json", gh.MAIN, d.team()));
    gh.forgetSaved(gh.MAIN);
    await gh.commitFiles(gh.MAIN, [{ path: "content/team.json", content: JSON.stringify(t, null, 2) + "\n" }], message);
    d.setTeam(t);
  };

  // ---------- people ----------
  const list = h("table", "v4-people");
  const draw = async () => {
    let inv: { id: number; login: string }[] = [], col: string[] = [], known = true;
    try { [inv, col] = await Promise.all([gh.invitations(), gh.collaborators()]); } catch { known = false; }
    const team = d.team();
    const rows: Person[] = people(team);
    // People with GitHub access (or an invitation) but no role are shown too.
    for (const l of [...col, ...inv.map((i) => i.login)]) if (l && !rows.some((p) => p.login.toLowerCase() === l.toLowerCase())) rows.push({ login: l, name: "", roles: [], admin: false });
    list.replaceChildren();
    const head = h("tr"); for (const x of ["Person", "Roles", "State", ""]) head.append(h("th", "", x)); list.append(head);
    for (const p of rows) {
      const tr = h("tr");
      const who = h("td"); who.append(h("strong", "", p.name || p.login), h("span", "muted", ` @${p.login}`));
      const roles = h("td");
      const boxes = [...ROLES, "admin" as const].map((r) => {
        const l = h("label", "v4-chk"); const c = h("input") as HTMLInputElement; c.type = "checkbox"; c.checked = r === "admin" ? p.admin : p.roles.includes(r); c.value = r;
        l.append(c, document.createTextNode(r === "admin" ? "Super admin" : NAMES[r])); roles.append(l); return c;
      });
      const invited = inv.find((i) => i.login.toLowerCase() === p.login.toLowerCase());
      const has = col.some((x) => x.toLowerCase() === p.login.toLowerCase());
      const state = h("td", "", invited ? "Invited" : has ? "Active" : known ? "No access" : "Unknown");
      const act = h("td", "v4-act");
      act.append(btn("Save roles", () => {
        const on = boxes.filter((c) => c.checked).map((c) => c.value);
        void save((t) => {
          const next = setRoles(t, p.login, on.filter((x) => x !== "admin") as Role[], p.name, on.includes("admin"));
          if (!next.admin?.length) throw new Error("There must be one super admin.");
          return next;
        }, `Roles of ${p.login}`).then(() => { d.toast("Roles saved.", "ok"); return draw(); }).catch(fail);
      }));
      if (invited) act.append(btn("Cancel invitation", () => { void gh.cancelInvitation(invited.id).then(() => save((t) => removePerson(t, p.login, d.owner), `Invitation of ${p.login} cancelled`)).then(draw).catch(fail); }));
      else if (p.login.toLowerCase() !== d.owner.toLowerCase()) act.append(btn("Remove", () => {
        void (async () => {
          if (!(await d.confirm(`Remove ${p.name || p.login}?`, "The role and the GitHub access are removed. Give their open tasks to someone else first.", "Remove"))) return;
          try { await save((t) => removePerson(t, p.login, d.owner), `Remove ${p.login}`); if (has) await gh.removeAccess(p.login); d.toast("Removed.", "ok"); await draw(); }
          catch (e) { fail(e); }
        })();
      }, "small dangerfill"));
      tr.append(who, roles, state, act); list.append(tr);
    }
  };

  // ---------- invite ----------
  const user = h("input") as HTMLInputElement; user.type = "text"; user.placeholder = "GitHub username"; user.setAttribute("aria-label", "GitHub username");
  const name = h("input") as HTMLInputElement; name.type = "text"; name.placeholder = "Name shown in Studio"; name.setAttribute("aria-label", "Name");
  const found = h("div", "v4-found");
  const role = h("select") as HTMLSelectElement; role.setAttribute("aria-label", "Role"); for (const r of ROLES) role.add(new Option(NAMES[r], r));
  let checked = "";
  const send = btn("Send invitation", () => {
    void (async () => {
      try {
        const u = await gh.findUser(checked); if (!u) return;
        const already = (await gh.collaborators()).some((x) => x.toLowerCase() === u.login.toLowerCase());
        if (!already) await gh.invite(u.login);
        await save((t) => setRoles(t, u.login, [...new Set([...(people(t).find((p) => p.login.toLowerCase() === u.login.toLowerCase())?.roles ?? []), role.value as Role])], name.value.trim()), `Invite ${u.login} as ${role.value}`);
        d.toast(already ? `${u.login} already has access. The role is saved.` : `GitHub sends ${u.login} an email. They click Accept, then connect in Studio.`, "ok");
        user.value = name.value = checked = ""; found.replaceChildren(); (send as HTMLButtonElement).disabled = true; await draw();
      } catch (e) { fail(e); }
    })();
  }, "small primary") as HTMLButtonElement;
  send.disabled = true;
  user.addEventListener("input", () => { send.disabled = true; checked = ""; found.replaceChildren(); });
  user.addEventListener("change", () => {
    const login = user.value.trim().replace(/^@/, ""); if (!login) return;
    if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) { found.textContent = "That is not a GitHub username. Studio cannot invite by email."; return; }
    void gh.findUser(login).then((u) => {
      if (!u) { found.textContent = `No GitHub user "${login}". Ask them to sign up at github.com/signup and send you the username.`; return; }
      const img = h("img") as HTMLImageElement; img.src = u.avatar; img.alt = ""; img.width = img.height = 40;
      found.replaceChildren(img, h("span", "", `${u.name || u.login} (@${u.login}). Is this the person?`)); checked = u.login; name.value ||= u.name; send.disabled = false;
    }).catch(fail);
  });
  const form = h("div", "v4-invite"); form.append(user, name, role, send);

  // ---------- view as ----------
  const view = h("div", "v4-invite");
  for (const r of ROLES) view.append(btn(`View as ${NAMES[r]}`, () => d.viewAs(r)));

  // ---------- backup ----------
  const status = h("p", "muted", "Reading the last backup…");
  const showBackup = async () => {
    const runs = await gh.runsOf("backup.yml", 10);
    const good = runs.find((r) => r.conclusion === "success"), last = runs[0];
    status.replaceChildren();
    if (last && last.status !== "completed") { status.append("A backup is running. ", link("See it", last.url)); window.setTimeout(() => { if (status.isConnected) void showBackup(); }, 8000); return; }
    if (last && last.conclusion !== "success") status.append("The last backup failed. ", link("See why", last.url), " ");
    if (good) status.append(`Last good backup: ${new Date(good.created).toLocaleString()}. `, link("Download", good.url));
    else status.append("No backup yet.");
    restoreRun.replaceChildren(...runs.filter((r) => r.conclusion === "success").map((r) => new Option(new Date(r.created).toLocaleString(), String(r.id))));
  };
  const backup = btn("Back up everything", () => {
    void (async () => {
      try {
        if (!(await gh.dispatch("backup.yml"))) { d.toast("The backup job is not on main yet. It works after the V4 pull request is merged.", "err"); return; }
        d.toast("Backup started. About a minute.", "busy"); status.textContent = "A backup is starting…"; window.setTimeout(() => void showBackup().catch(fail), 6000);
      } catch (e) { fail(e); }
    })();
  }, "v4-big primary");

  // ---------- restore one article ----------
  const restoreRun = h("select") as HTMLSelectElement; restoreRun.setAttribute("aria-label", "Backup");
  const what = h("select") as HTMLSelectElement; what.setAttribute("aria-label", "Article version");
  const as = h("input") as HTMLInputElement; as.type = "text"; as.placeholder = "New version, for example 1.170"; as.setAttribute("aria-label", "New version number");
  void (async () => { for (const g of d.guidelines()) { what.add(new Option(`${g.title} (published)`, `main:${g.slug}`)); for (const v of await d.versionsOf(g.slug)) what.add(new Option(`${g.title} ${v.slice(1).replace("-", ".")}`, `${v}/${g.slug}:${g.slug}`)); } })();
  const restore = btn("Restore as a new version", () => {
    const [from, slug] = what.value.split(":"), v = as.value.trim().replace(/^v/i, "");
    if (!restoreRun.value || !/^\d+\.\d+$/.test(v)) { d.toast("Pick a backup and type a new version number, for example 1.170.", "err"); return; }
    void gh.dispatch("restore.yml", { run_id: restoreRun.value, from, slug, to: `v${v.replace(".", "-")}/${slug}` })
      .then((ok) => d.toast(ok ? "Restore started. The new version shows in about a minute." : "The restore job is not on main yet.", ok ? "ok" : "err")).catch(fail);
  });
  const rform = h("div", "v4-invite"); rform.append(restoreRun, what, as, restore);

  page.append(h("h2", "", "People"), list, h("h2", "", "Invite"), form, found,
    h("h2", "", "View as"), h("p", "muted", "See Studio as another role. Look only."), view,
    h("h2", "", "Backup"), h("p", "muted", "All articles, versions, pictures, history, tasks, people and rules in one file. Not in it: tokens, keys, unsaved text, live AEM pages."), backup, status,
    h("h2", "", "Restore one article"), h("p", "muted", "It comes back as a new version. Nothing is written over."), rform);
  await Promise.all([draw().catch(fail), showBackup().catch(fail)]);
}
