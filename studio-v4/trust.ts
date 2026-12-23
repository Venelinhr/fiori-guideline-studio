// V4: the small decisions that keep the data safe. Pure functions, tested in test/rules.test.ts.
import { isPlaceholderText } from "./flow";

/** True when the article in memory belongs to another guideline than the folder it would be saved in. */
export const wrongArticle = (model: { component?: string }, slug: string): boolean =>
  !!model.component && model.component.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") !== slug;

/** Someone else saved after this browser opened the version: the branch head is one we do not know. */
export const saveClash = (head: string, known: Set<string>): boolean => known.size > 0 && !known.has(head);

const newer = (a: string, b: string) => { const [a1, a2] = a.split(".").map(Number), [b1, b2] = b.split(".").map(Number); return a1 > b1 || (a1 === b1 && a2 > b2); };
/** "Approved" is real only when main holds the same article. "older": main already has a newer version. */
export function publishState(mine: unknown, myVersion: string, main: unknown, mainVersion: string): "published" | "unfinished" | "older" {
  if (mainVersion && myVersion && newer(mainVersion, myVersion)) return "older";
  return mainVersion === myVersion && JSON.stringify(mine) === JSON.stringify(main) ? "published" : "unfinished";
}

/** A finding a person must write themselves: "Apply fix" must not put it into the article. */
export const aiWritable = (f: { original: string; fix: string; type?: string }): boolean =>
  f.type === "write" || isPlaceholderText(f.original) || /^(describe|write|add|replace|move|put|insert|remove|explain|list)\b/i.test(f.fix.trim());

export const noticeText = (role: string, logins: string[], label = ""): string => {
  const name = label || (role === "writer" ? "UX writer" : role === "editor" ? "Editor" : "Designer");
  return logins.length ? `${logins.map((l) => "@" + l).join(", ")} gets an email in about a minute.`
    : `No email: the ${name} has no GitHub name. Ask the admin to add one.`;
};
