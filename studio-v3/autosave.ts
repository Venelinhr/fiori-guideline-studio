// v3: auto-save. Nothing a person does is lost: changes are kept in this browser at once (draft + pictures),
// and saved to GitHub by the Save button, or by itself after 15 minutes of unsaved changes.
export const AUTOSAVE_MIN = 15;

export interface AutoState { dirtySince: number; now: number; minutes: number; hasToken: boolean; busy: boolean; canSave: boolean }
/** True when the unsaved changes are old enough, and a save is possible (token, a version, not locked, not saving now). */
export function autoSaveDue(s: AutoState): boolean {
  if (!s.dirtySince || !s.hasToken || s.busy || !s.canSave) return false;
  return s.now - s.dirtySince >= s.minutes * 60000;
}
/** Whole minutes left until the auto-save (at least 1 while waiting). */
export function minutesLeft(dirtySince: number, now: number, minutes: number): number {
  return Math.max(1, Math.ceil((dirtySince + minutes * 60000 - now) / 60000));
}
/** The line in the bar while changes are not on GitHub yet. */
export function unsavedLine(o: { hasToken: boolean; dirtySince: number; now: number; minutes: number }): string {
  if (!o.hasToken) return "Changes are kept in this browser. Paste your GitHub token to save them to GitHub (also automatic).";
  const m = minutesLeft(o.dirtySince, o.now, o.minutes);
  return `Changes not on GitHub yet. Saved by itself in ${m} min, or click Save.`;
}
