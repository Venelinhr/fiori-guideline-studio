// V4 admin page (#/admin), for the super admin only. Sections that open and close:
// people, roles and rights, invite, all tasks, activity, backup, restore, view as.
// Invitations are GitHub's own, by username. People and roles are saved in content/team.json on main.
import * as gh from "./gh";
import { ROLES, RIGHTS, people, rightsOf, setRoles, removePerson, savePersona, removePersona, saveRole, labelOf, likeFor, stageRole, membersLike, type Team, type Role, type Right, type Person } from "./access";

export interface AdminDeps {
  owner: string; me: string; team: () => Team; setTeam: (t: Team) => void;
  toast: (msg: string, kind: "busy" | "ok" | "err") => void;
  confirm: (title: string, msg: string, ok?: string, cls?: string) => Promise<boolean>;
  guidelines: () => { slug: string; title: string }[];
  viewAs: (role: Role | "") => void;
}
const STATUS: Record<string, string> = { draft: "Draft", writer: "With UX writer", designer: "With designer", editor: "In editor review", approved: "Approved", uploaded: "In AEM" };
const h = (tag: string, cls = "", text = ""): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const btn = (text: string, fn: () => void, cls = "") => { const b = h("button", cls, text) as HTMLButtonElement; b.type = "button"; b.addEventListener("click", fn); return b; };
const link = (text: string, href: string, out = true) => { const a = h("a", "", text) as HTMLAnchorElement; a.href = href; if (out) { a.target = "_blank"; a.rel = "noopener"; } return a; };
const input = (label: string, placeholder = label) => { const i = h("input") as HTMLInputElement; i.type = "text"; i.placeholder = placeholder; i.setAttribute("aria-label", label); return i; };
const select = (label: string, opts: [string, string][]) => { const s = h("select") as HTMLSelectElement; s.setAttribute("aria-label", label); for (const [v, t] of opts) s.add(new Option(t, v)); return s; };
const field = (label: string, control: HTMLElement) => { const l = h("label", "v4-field"); l.append(h("span", "", label), control); return l; };
const check = (text: string, on: boolean, value: string, off = false) => { const l = h("label", "v4-chk"); const c = h("input") as HTMLInputElement; c.type = "checkbox"; c.defaultChecked = c.checked = on; c.value = value; c.disabled = off; l.append(c, document.createTextNode(text)); return { l, c }; };
const row = (...n: (Node | string)[]) => { const d = h("div", "v4-row"); d.append(...n); return d; };
const table = (head: string[]) => { const t = h("table", "v4-table"); const tr = h("tr"); for (const x of head) tr.append(h("th", "", x)); t.append(tr); return t; };
const at = (t: string) => (t ? new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const verName = (bv: string) => bv.slice(1).replace("-", ".");

/** One section that opens and closes. `fill` runs the first time it opens. */
function section(page: HTMLElement, title: string, note: string, fill: (body: HTMLElement) => void, open = false): HTMLDetailsElement {
  const d = h("details", "v4-sec") as HTMLDetailsElement;
  const s = h("summary"); const t = h("span", "v4-sum"); t.append(h("strong", "", title), h("span", "", note)); s.append(t);
  const body = h("div", "v4-body"); d.append(s, body); page.append(d);
  let filled = false;
  const go = () => { if (d.open && !filled) { filled = true; fill(body); } };
  d.addEventListener("toggle", go); d.open = open; go();
  return d;
}

interface Task { slug: string; bv: string; title: string; status: string; assignee: string; signoffs: any[]; history: any[]; issue?: string }

export async function renderAdmin(box: HTMLElement, d: AdminDeps): Promise<void> {
  const page = h("div", "v4-admin"); box.append(page);
  const fail = (e: unknown) => d.toast(`${(e as Error).message} If GitHub says "not accessible", use a classic token with the repo and workflow boxes.`, "err");
  page.append(h("p", "v4-note", "There is no admin password. Your GitHub token is your sign-in, and only a super admin sees this page."));

  // Read the file fresh (not the raw cache), change it, save it on main.
  const save = async (change: (t: Team) => Team, message: string): Promise<void> => {
    const t = change(await gh.readJson<Team>("content/team.json", gh.MAIN, d.team()));
    gh.forgetSaved(gh.MAIN);
    await gh.commitFiles(gh.MAIN, [{ path: "content/team.json", content: JSON.stringify(t, null, 2) + "\n" }], message);
    d.setTeam(t); names();
  };
  const extras = () => Object.entries(d.team().personas ?? {});
  const NAMES = {} as Record<Role, string>;
  const names = () => { for (const r of ROLES) NAMES[r] = labelOf(d.team(), r); };
  names();
  const redraw: (() => unknown)[] = [];
  const refresh = () => Promise.all(redraw.map((f) => f()));
  const nameOf = (login: string) => d.team().people?.[login.toLowerCase()] || login;

  // ---------- people ----------
  section(page, "People", "Who is in the team, and their roles", (body) => {
    const host = h("div"); body.append(host);
    const draw = async () => {
      let inv: { id: number; login: string }[] = [], col: string[] = [], known = true;
      try { [inv, col] = await Promise.all([gh.invitations(), gh.collaborators()]); } catch { known = false; }
      const rows: Person[] = people(d.team());
      // People with GitHub access (or an invitation) but no role are shown too.
      for (const l of [...col, ...inv.map((i) => i.login)]) if (l && !rows.some((p) => p.login.toLowerCase() === l.toLowerCase())) rows.push({ login: l, name: "", roles: [], admin: false, extra: [] });
      const t = table(["Person", "Name in Studio", "Roles", "State", ""]);
      for (const p of rows) {
        const tr = h("tr");
        const who = h("td"); who.append(h("strong", "", `@${p.login}`));
        const name = input(`Name of ${p.login}`, "Name"); name.value = p.name;
        const roles = h("td");
        const boxes = [...ROLES.map((r) => check(NAMES[r], p.roles.includes(r), r)), ...extras().map(([k, x]) => check(x.label, p.extra.includes(k), `+${k}`)), check("Super admin", p.admin, "admin")];
        roles.append(...boxes.map((b) => b.l));
        const invited = inv.find((i) => i.login.toLowerCase() === p.login.toLowerCase());
        const has = col.some((x) => x.toLowerCase() === p.login.toLowerCase());
        const state = h("td"); state.append(h("span", `v4-state ${invited ? "wait" : has ? "ok" : "no"}`, invited ? "Invited" : has ? "Active" : known ? "No access" : "Unknown"));
        const act = h("td", "v4-act");
        act.append(btn("Save", () => {
          const on = boxes.filter((b) => b.c.checked).map((b) => b.c.value);
          void (async () => {
          const text = (b: { l: HTMLElement }) => b.l.textContent ?? "";
          const added = boxes.filter((b) => b.c.checked && !b.c.defaultChecked).map(text), removed = boxes.filter((b) => !b.c.checked && b.c.defaultChecked).map(text);
          const renamed = name.value.trim() !== p.name && !!name.value.trim();
          if (!added.length && !removed.length && !renamed) { d.toast("Nothing changed.", "ok"); return; }
          const what = [added.length ? `Gets: ${added.join(", ")}.` : "", removed.length ? `Loses: ${removed.join(", ")}.` : "", renamed ? `New name: ${name.value.trim()}.` : "", added.includes("Super admin") ? "A super admin can change everything, also your own rights." : ""].filter(Boolean).join(" ");
          if (!(await d.confirm(`Change the rights of @${p.login}?`, what, "Yes, change", added.includes("Super admin") || removed.length ? "dangerfill" : "primary"))) return;
          await save((team) => {
            const next = setRoles(team, p.login, on.filter((x) => (ROLES as string[]).includes(x)) as Role[], name.value.trim(), on.includes("admin"), on.filter((x) => x.startsWith("+")).map((x) => x.slice(1)));
            if (!next.admin?.length) throw new Error("There must be one super admin.");
            return next;
          }, `Roles of ${p.login}`); d.toast("Saved.", "ok"); await refresh();
          })().catch(fail);
        }, "primary"));
        if (invited) act.append(btn("Cancel invitation", () => { void (async () => {
          if (!(await d.confirm(`Cancel the invitation of @${p.login}?`, "They cannot join with it any more.", "Cancel invitation"))) return;
          try { await gh.cancelInvitation(invited.id); await save((team) => removePerson(team, p.login, d.owner), `Invitation of ${p.login} cancelled`); await refresh(); } catch (e) { fail(e); }
        })(); }));
        else if (p.login.toLowerCase() !== d.owner.toLowerCase()) act.append(btn("Remove", () => { void (async () => {
          if (!(await d.confirm(`Remove ${p.name || p.login}?`, "The roles and the GitHub access are removed. Give their open tasks to someone else first.", "Remove"))) return;
          try { await save((team) => removePerson(team, p.login, d.owner), `Remove ${p.login}`); if (has) await gh.removeAccess(p.login); d.toast("Removed.", "ok"); await refresh(); }
          catch (e) { fail(e); }
        })(); }, "danger"));
        const nameCell = h("td"); nameCell.append(name);
        tr.append(who, nameCell, roles, state, act); t.append(tr);
      }
      host.replaceChildren(t);
    };
    redraw.push(draw); void draw().catch(fail);
  }, true);

  // ---------- roles and rights ----------
  section(page, "Roles and rights", "What each role may do. Add a new role here", (body) => {
    const host = h("div", "v4-cards"); body.append(host);
    const draw = () => {
      host.replaceChildren();
      const team = d.team();
      const count = (n: number) => (n === 1 ? "1 person" : `${n} people`);
      const card = (key: string, label: string, like: Role, rights: Right[], kind: "base" | "extra" | "new", members: number) => {
        const c = h("div", "v4-card");
        const name = input("Role name", kind === "new" ? "Type any new name" : "Role name"); name.value = label;
        const boxes = (Object.keys(RIGHTS) as Right[]).map((r) => check(RIGHTS[r], rights.includes(r), r));
        const list = h("div", "v4-rights"); list.append(...boxes.map((b) => b.l));
        const act = row(btn(kind === "new" ? "Create role" : "Save", () => { void (async () => {
          const on = boxes.filter((b) => b.c.checked).map((b) => b.c.value as Right);
          const newName = name.value.trim(), who = count(members);
          const change = (x: Team) => (kind === "base" ? saveRole(x, key as Role, newName, on) : savePersona(x, key, newName, likeFor(on), on));
          change(d.team()); // a wrong name stops here, before the question
          const added = on.filter((r) => !rights.includes(r)).map((r) => RIGHTS[r]), removed = rights.filter((r) => !on.includes(r)).map((r) => RIGHTS[r]);
          const renamed = kind !== "new" && newName !== label, moved = kind === "extra" && likeFor(on) !== like;
          if (kind !== "new" && !added.length && !removed.length && !renamed && !moved) { d.toast("Nothing changed.", "ok"); draw(); return; }
          const what = kind === "new"
            ? `Rights: ${on.map((r) => RIGHTS[r]).join(", ") || "none, look only"}. It works at the ${NAMES[likeFor(on)]} step.`
            : [renamed ? `New name: ${newName}.` : "", added.length ? `Adds: ${added.join(", ")}.` : "", removed.length ? `Removes: ${removed.join(", ")}.` : "", moved ? `It now works at the ${NAMES[likeFor(on)]} step.` : "", `This changes ${who}.`].filter(Boolean).join(" ");
          if (!(await d.confirm(kind === "new" ? `Create the role "${newName}"?` : `Change the role "${label}"?`, what, kind === "new" ? "Create role" : "Yes, change", removed.length ? "dangerfill" : "primary"))) return;
          await save(change, `Role ${newName}`); d.toast("Role saved.", "ok"); draw(); await refresh();
        })().catch(fail); }, "primary"));
        if (kind === "extra") act.append(btn("Delete role", () => { void (async () => {
          if (!(await d.confirm(`Delete the role ${label}?`, `Lost by ${count(members)}. Their other roles stay.`, "Delete role"))) return;
          try { await save((x) => removePersona(x, key), `Delete role ${label}`); draw(); await refresh(); } catch (e) { fail(e); }
        })(); }, "danger"));
        if (kind === "new") act.append(btn("Cancel", () => c.remove()));
        c.append(field("Name", name), list, act);
        if (kind !== "new") {
          // Locked until Edit: nothing changes by a stray click. Save asks first, Cancel puts back what was there.
          act.append(btn("Cancel", () => draw()));
          const view = row(btn("Edit", () => { void d.confirm(`Edit the role "${label}"?`, `You can then change its name and rights. ${count(members)} will be affected. Nothing is saved until you click Save.`, "Edit", "primary").then((ok) => { if (ok) { lock(false); name.focus(); } }); }));
          const lock = (on: boolean) => { name.disabled = on; for (const b of boxes) b.c.disabled = on; c.classList.toggle("locked", on); act.hidden = on; view.hidden = !on; };
          act.after(view); c.append(h("p", "v4-note", count(members))); lock(true);
        }
        return c;
      };
      for (const r of ROLES) host.append(card(r, NAMES[r], r, rightsOf(team, r), "base", (team[r] ?? []).length));
      for (const [k, p] of extras()) host.append(card(k, p.label, p.like, p.rights, "extra", (p.members ?? []).length));
      const admin = h("div", "v4-card"); admin.append(h("strong", "", "Super admin"), h("p", "v4-note", "Every right, plus this page. It cannot be changed, so you cannot lock yourself out.")); host.append(admin);
      const add = btn("+ New role", () => { const c = card("", "", "writer", [], "new", 0); host.insertBefore(c, add); c.querySelector("input")?.focus(); }, "v4-add");
      host.append(add);
    };
    redraw.push(draw); draw();
  });

  // ---------- invite ----------
  section(page, "Invite a person", "They get an email from GitHub", (body) => {
    const steps = h("ol", "v4-steps");
    for (const x of ["Type their GitHub username (not their email). Check that the picture is them.", "Pick the role and click Send invitation. GitHub sends them an email.", "They click Accept, open Studio and paste their own token in Profile. Their role is there."]) steps.append(h("li", "", x));
    const user = input("GitHub username"), name = input("Name shown in Studio");
    const roleOpts = (): [string, string][] => [...ROLES.map((r) => [r, NAMES[r]] as [string, string]), ...extras().map(([k, x]) => [`+${k}`, x.label] as [string, string])];
    const role = select("Role", roleOpts());
    redraw.push(() => { const v = role.value; role.replaceChildren(...roleOpts().map(([val, t]) => new Option(t, val))); if (v) role.value = v; });
    const found = h("div", "v4-found"), message = h("div");
    let checked = "", timer = 0;
    const send = btn("Send invitation", () => { void (async () => {
      try {
        const u = await gh.findUser(checked); if (!u) return;
        const already = (await gh.collaborators()).some((x) => x.toLowerCase() === u.login.toLowerCase());
        if (!(await d.confirm(`Invite ${u.name || u.login} (@${u.login})?`, already ? "They already have access. Only the role is saved." : `GitHub sends them an email. Role: ${role.selectedOptions[0].textContent}.`, already ? "Save role" : "Send invitation", "primary"))) return;
        if (!already) await gh.invite(u.login);
        await save((t) => {
          const p = people(t).find((x) => x.login.toLowerCase() === u.login.toLowerCase());
          const v = role.value, roles = [...new Set([...(p?.roles ?? []), ...(v.startsWith("+") ? [] : [v as Role])])];
          return setRoles(t, u.login, roles, name.value.trim(), undefined, [...new Set([...(p?.extra ?? []), ...(v.startsWith("+") ? [v.slice(1)] : [])])]);
        }, `Invite ${u.login}`);
        d.toast(already ? "The role is saved." : "Invitation sent.", "ok");
        const text = `Hi ${name.value.trim() || u.login}, you are invited to Guideline Studio.\n1. Accept: https://github.com/${gh.REPO}/invitations\n2. Open: ${location.origin}${location.pathname}\n3. Click Profile and paste your GitHub token (classic, boxes repo and workflow).`;
        const ta = h("textarea") as HTMLTextAreaElement; ta.readOnly = true; ta.rows = 4; ta.value = text; ta.setAttribute("aria-label", "Message for the new person");
        message.replaceChildren(h("p", "v4-note", "You can also send them this message:"), ta, btn("Copy message", () => { void navigator.clipboard.writeText(text).then(() => d.toast("Copied.", "ok")); }));
        user.value = name.value = checked = ""; found.replaceChildren(); send.disabled = true; await refresh();
      } catch (e) { fail(e); }
    })(); }, "primary") as HTMLButtonElement;
    send.disabled = true;
    user.addEventListener("input", () => {
      send.disabled = true; checked = ""; found.replaceChildren(); clearTimeout(timer);
      const login = user.value.trim().replace(/^@/, ""); if (!login) return;
      if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) { found.textContent = "That is not a GitHub username. Studio cannot invite by email."; return; }
      timer = window.setTimeout(() => { void gh.findUser(login).then((u) => {
        if (user.value.trim().replace(/^@/, "") !== login) return;
        if (!u) { found.textContent = `No GitHub user "${login}". New to GitHub: they sign up at github.com/signup and send you the username.`; return; }
        const img = h("img") as HTMLImageElement; img.src = u.avatar; img.alt = ""; img.width = img.height = 40;
        found.replaceChildren(img, h("span", "", `${u.name || u.login} (@${u.login}). Is this the person?`)); checked = u.login; name.value ||= u.name; send.disabled = false;
      }).catch(fail); }, 500);
    });
    body.append(steps, row(field("GitHub username", user), field("Name", name), field("Role", role), send), found, message);
  });

  // ---------- tasks and activity ----------
  let tasksP: Promise<Task[]> | null = null;
  const loadTasks = () => (tasksP ??= (async () => {
    const names = (await gh.listBranches(true)).filter((n) => /^v\d+-\d+\/[a-z0-9-]+$/.test(n));
    const issues = await gh.allIssues().catch(() => [] as { title: string; url: string }[]);
    return Promise.all(names.map(async (n): Promise<Task> => {
      const [bv, slug] = n.split("/");
      const [state, history, doc] = await Promise.all([
        gh.readJson<any>(`content/${slug}/review/state.json`, n, {}), gh.readJson<any[]>(`content/${slug}/review/history.json`, n, []), gh.readJson<any>(`content/${slug}/guideline.json`, n, null),
      ]);
      const title = doc?.model?.pageTitle || d.guidelines().find((g) => g.slug === slug)?.title || slug;
      return { slug, bv, title, status: state.status ?? "draft", assignee: state.assignee ?? "", signoffs: state.signoffs ?? [], history, issue: issues.find((i) => i.title === `${title} ${verName(bv)} · tasks`)?.url };
    }));
  })().catch((e) => { tasksP = null; throw e; }));
  const holder = (t: Task) => {
    if (t.status === "approved" || t.status === "uploaded") return "—";
    const r = stageRole(t.status), who = t.assignee || membersLike(d.team(), r)[0];
    return `${NAMES[r]}${who ? `: ${nameOf(who)}` : ": nobody"}`;
  };
  const events = (t: Task) => [
    ...t.signoffs.map((s) => ({ time: s.time as string, who: s.name as string, what: String(s.action).replace("assign-", "assigned to ").replace("writer", "UX writer") })),
    ...t.history.filter((x) => x.kind !== "assign" || x.label !== "Assigned").map((x) => ({ time: x.time as string, who: x.author as string, what: x.kind === "structure" ? String(x.new) : x.kind === "assign" ? String(x.label) : `${x.kind}: ${x.label}${x.section ? ` (${x.section})` : ""}` })),
  ].sort((a, b) => b.time.localeCompare(a.time));

  section(page, "All tasks", "Every version: status, who has it, last change", (body) => {
    const filter = select("Status", [["", "All statuses"], ...Object.entries(STATUS)]), find = input("Search", "Search by name");
    const host = h("div", "", "Reading all versions…");
    const draw = async () => {
      const tasks = (await loadTasks()).filter((t) => (!filter.value || t.status === filter.value) && t.title.toLowerCase().includes(find.value.toLowerCase()));
      const t = table(["Guideline", "Version", "Status", "With", "Last change", ""]);
      for (const x of tasks) {
        const last = events(x)[0], tr = h("tr");
        const st = h("td"); st.append(h("span", `v4-state ${x.status === "approved" || x.status === "uploaded" ? "ok" : "wait"}`, STATUS[x.status] ?? x.status));
        const act = h("td", "v4-act"); act.append(link("Open", `#/${x.bv}/${x.slug}`, false)); if (x.issue) act.append(link("Task", x.issue));
        const logRow = h("tr"); logRow.hidden = true; const cell = h("td") as HTMLTableCellElement; cell.colSpan = 6; logRow.append(cell);
        act.append(btn("Log", () => {
          logRow.hidden = !logRow.hidden;
          if (!logRow.hidden) { const ul = h("ul", "v4-log"); for (const e of events(x)) ul.append(h("li", "", `${at(e.time)} · ${e.who} · ${e.what}`)); cell.replaceChildren(events(x).length ? ul : h("p", "v4-note", "No activity yet.")); }
        }, "quiet"));
        tr.append(h("td", "", x.title), h("td", "", verName(x.bv)), st, h("td", "", holder(x)), h("td", "", last ? `${at(last.time)} · ${last.who}` : "—"), act); t.append(tr, logRow);
      }
      host.replaceChildren(tasks.length ? t : h("p", "v4-note", "No task for this filter."));
    };
    filter.addEventListener("change", () => void draw().catch(fail)); find.addEventListener("input", () => void draw().catch(fail));
    body.append(row(filter, find, btn("Reload", () => { tasksP = null; host.textContent = "Reading…"; void draw().catch(fail); })), host);
    void draw().catch(fail);
  });

  section(page, "Activity log", "Who did what, newest first", (body) => {
    const PER_PAGE = 30;
    const host = h("div", "", "Reading…"), pages = h("nav", "v4-pages"); pages.setAttribute("aria-label", "Pages of the activity log"); body.append(host, pages);
    void loadTasks().then((tasks) => {
      const all = tasks.flatMap((t) => events(t).map((e) => ({ ...e, task: `${t.title} ${verName(t.bv)}` }))).sort((a, b) => b.time.localeCompare(a.time));
      if (!all.length) { host.replaceChildren(h("p", "v4-note", "No activity yet.")); return; }
      const count = Math.ceil(all.length / PER_PAGE);
      const show = (n: number) => {
        const from = (n - 1) * PER_PAGE, rows = all.slice(from, from + PER_PAGE);
        const t = table(["When", "Who", "Task", "What"]);
        for (const e of rows) { const tr = h("tr"); tr.append(h("td", "", at(e.time)), h("td", "", e.who), h("td", "", e.task), h("td", "", e.what)); t.append(tr); }
        host.replaceChildren(h("p", "v4-note", `${from + 1}-${from + rows.length} of ${all.length}`), t);
        pages.replaceChildren(...(count < 2 ? [] : Array.from({ length: count }, (_, i) => {
          const b = btn(String(i + 1), () => { show(i + 1); pages.scrollIntoView({ block: "nearest" }); }, i + 1 === n ? "primary" : "");
          if (i + 1 === n) b.setAttribute("aria-current", "page");
          return b;
        })));
      };
      show(1);
    }).catch(fail);
  });

  // ---------- jobs with a progress bar ----------
  function progressBar() {
    const wrap = h("div", "v4-progress"); wrap.hidden = true;
    const bar = h("progress") as HTMLProgressElement; bar.max = 100; const text = h("span"); wrap.append(bar, text);
    const set = (n: number, label: string) => { wrap.hidden = false; bar.value = n; text.textContent = `${n}% · ${label}`; };
    return { wrap, set };
  }
  /** Starts a GitHub job and follows its steps to 100%. True when it ended well. */
  async function runJob(workflow: string, inputs: Record<string, string>, p: ReturnType<typeof progressBar>, word: string): Promise<boolean> {
    const since = Date.now() - 60000;
    const before = new Set((await gh.runsOf(workflow, 5)).map((r) => r.id));
    p.set(0, "Starting");
    if (!(await gh.dispatch(workflow, inputs))) { p.wrap.hidden = true; d.toast("This job is not on main yet. It works after the pull request is merged.", "err"); return false; }
    let run: { id: number; url: string } | undefined, shown = 5;
    for (let i = 0; i < 100; i++) {
      await new Promise((ok) => setTimeout(ok, 3000));
      if (!run) { run = (await gh.runsOf(workflow, 5)).find((r) => !before.has(r.id) && Date.parse(r.created) >= since); p.set(shown, "Waiting for GitHub"); continue; }
      const s = await gh.runSteps(run.id);
      shown = Math.max(shown, s.percent); p.set(shown, s.done ? (s.ok ? `${word} finished` : `${word} failed`) : s.step || "Working");
      if (s.done) { if (!s.ok) { p.wrap.append(link("See why", run.url)); } return s.ok; }
    }
    p.set(shown, "Still running. Look again later."); return false;
  }

  // ---------- backup ----------
  const backups = async () => (await gh.runsOf("backup.yml", 15)).filter((r) => r.conclusion === "success");
  const what = (title: string) => (title.replace(/^Backup:?\s*/, "").trim() || "full");
  const tasksOrNone = () => loadTasks().catch(() => [] as Task[]);
  /** Lists for the pickers: guidelines that have versions, release numbers, and versions per guideline. */
  async function choices() {
    const tasks = await tasksOrNone();
    const slugs = new Map<string, string>([...d.guidelines().map((g) => [g.slug, g.title] as [string, string]), ...tasks.map((t) => [t.slug, t.title] as [string, string])]);
    const releases = [...new Set(tasks.map((t) => t.bv))].sort().reverse();
    return { tasks, slugs: [...slugs], releases };
  }
  const restoreRedraw: (() => unknown)[] = [];

  section(page, "Back up", "Save a copy of everything or a part", (body) => {
    const scope = select("What to back up", [["full", "Everything (full backup)"], ["published", "Published articles only"], ["component", "All versions of one component"], ["release", "One version number, all components"], ["version", "One version of one component"]]);
    const comp = select("Component", []), rel = select("Version number", []), one = select("Component version", []);
    const fields = { component: field("Component", comp), release: field("Version number", rel), version: field("Component version", one) };
    const show = () => { for (const [k, f] of Object.entries(fields)) f.hidden = scope.value !== k; };
    scope.addEventListener("change", show); show();
    void choices().then((c) => {
      comp.replaceChildren(...c.slugs.map(([s, t]) => new Option(t, s)));
      rel.replaceChildren(...c.releases.map((v) => new Option(verName(v), v)));
      one.replaceChildren(...c.tasks.map((t) => new Option(`${t.title} ${verName(t.bv)}`, `${t.bv}/${t.slug}`)));
    }).catch(fail);
    const status = h("div"), bar = progressBar();
    const showList = async () => {
      const list = await backups();
      if (!list.length) { status.replaceChildren(h("p", "v4-note", "No backup yet.")); return; }
      const t = table(["When", "What is in it", ""]);
      for (const r of list) { const tr = h("tr"), act = h("td"); act.append(link("Download", r.url)); tr.append(h("td", "", at(r.created)), h("td", "", what(r.title)), act); t.append(tr); }
      status.replaceChildren(h("p", "v4-note", "Download: open the run, then click studio-backup at the bottom. GitHub keeps it for 90 days."), t);
    };
    const go = btn("Start backup", () => { void (async () => {
      const s = scope.value, inputs: Record<string, string> = { scope: s };
      if (s === "component") inputs.slug = comp.value;
      if (s === "release") inputs.version = rel.value;
      if (s === "version") [inputs.version, inputs.slug] = one.value.split("/");
      if ((s === "component" && !inputs.slug) || ((s === "release" || s === "version") && !inputs.version)) { d.toast("Pick what to back up.", "err"); return; }
      const label = [scope.selectedOptions[0].textContent, s === "component" ? comp.selectedOptions[0]?.textContent : s === "release" ? rel.selectedOptions[0]?.textContent : s === "version" ? one.selectedOptions[0]?.textContent : ""].filter(Boolean).join(": ");
      if (!(await d.confirm("Start this backup?", `${label}. It takes about a minute. Nothing changes.`, "Start backup", "primary"))) return;
      go.disabled = true;
      try { if (await runJob("backup.yml", inputs, bar, "Backup")) { d.toast("The backup is ready.", "ok"); await showList(); await Promise.all(restoreRedraw.map((f) => f())); } }
      catch (e) { fail(e); } finally { go.disabled = false; }
    })(); }, "primary") as HTMLButtonElement;
    body.append(row(field("What", scope), fields.component, fields.release, fields.version, go), bar.wrap,
      h("p", "v4-note", "Never in a backup: tokens, keys, unsaved text, live AEM pages. Only the full backup has the tasks."), status);
    void showList().catch(fail);
  });

  // ---------- restore ----------
  section(page, "Restore", "Bring work back from a backup. Nothing is written over", (body) => {
    const from = select("Backup", []);
    const mode = select("What to restore", [["new", "One article, as a new version"], ["version", "One deleted version"], ["component", "All deleted versions of one component"], ["release", "All deleted versions of one version number"], ["full", "Everything that is deleted"]]);
    const art = select("Article", []), ver = input("New version number", "for example 1.170");
    const comp = select("Component", []), rel = input("Version number", "for example 1.161");
    const f = { art: field("Article", art), ver: field("New version number", ver), comp: field("Component", comp), rel: field("Version number", rel) };
    const show = () => { const m = mode.value; f.art.hidden = m !== "new"; f.ver.hidden = m !== "new"; f.comp.hidden = m !== "component" && m !== "version"; f.rel.hidden = m !== "release" && m !== "version"; };
    mode.addEventListener("change", show); show();
    const fill = async () => {
      const list = await backups();
      from.replaceChildren(...(list.length ? list.map((r) => new Option(`${at(r.created)} · ${what(r.title)}`, String(r.id))) : [new Option("No backup yet. Make one first.", "")]));
    };
    restoreRedraw.push(fill); void fill().catch(fail);
    void choices().then((c) => {
      art.replaceChildren(...c.slugs.map(([s, t]) => new Option(`${t} (published)`, `main:${s}`)), ...c.tasks.map((t) => new Option(`${t.title} ${verName(t.bv)}`, `${t.bv}/${t.slug}:${t.slug}`)));
      comp.replaceChildren(...c.slugs.map(([s, t]) => new Option(t, s)));
    }).catch(fail);
    const bar = progressBar();
    const go = btn("Restore", () => { void (async () => {
      const m = mode.value; if (!from.value) { d.toast("Make a backup first.", "err"); return; }
      const inputs: Record<string, string> = { run_id: from.value, mode: m === "new" ? "new" : "missing" };
      const num = (x: string) => x.trim().replace(/^v/i, "");
      const bad = () => d.toast("Type the version as numbers with a dot, for example 1.170.", "err");
      let label = "";
      if (m === "new") {
        const [src, slug] = art.value.split(":"), v = num(ver.value); if (!/^\d+\.\d+$/.test(v)) return bad();
        Object.assign(inputs, { from: src, slug, to: `v${v.replace(".", "-")}/${slug}` }); label = `${art.selectedOptions[0]?.textContent} comes back as version ${v}.`;
      } else {
        inputs.scope = m;
        if (m === "component" || m === "version") inputs.slug = comp.value;
        if (m === "release" || m === "version") { const v = num(rel.value); if (!/^\d+\.\d+$/.test(v)) return bad(); inputs.version = `v${v.replace(".", "-")}`; }
        label = `${mode.selectedOptions[0].textContent}${inputs.slug ? `: ${comp.selectedOptions[0]?.textContent}` : ""}${inputs.version ? ` ${verName(inputs.version)}` : ""}. Versions that still exist are not touched.`;
      }
      if (!(await d.confirm("Restore?", label, "Restore", "primary"))) return;
      go.disabled = true;
      try { if (await runJob("restore.yml", inputs, bar, "Restore")) { d.toast("Restored.", "ok"); tasksP = null; } } catch (e) { fail(e); } finally { go.disabled = false; }
    })(); }, "primary") as HTMLButtonElement;
    body.append(row(field("Backup", from), field("What", mode), f.art, f.ver, f.comp, f.rel, go), bar.wrap,
      h("p", "v4-note", "A version that is in the published text stays as it is. To get an old published text back, use \"One article, as a new version\"."));
  });

  // ---------- view as ----------
  section(page, "View as", "See Studio as another role. Look only", (body) => {
    body.append(row(...ROLES.map((r) => btn(`View as ${NAMES[r]}`, () => d.viewAs(r)))));
  });
}
