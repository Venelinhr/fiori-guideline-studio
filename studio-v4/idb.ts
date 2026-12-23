// v3: pictures that are not saved to GitHub yet are kept in this browser (IndexedDB), so a restart does not lose them.
const DB = "studio-v3-pending", STORE = "img";
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
}
const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
export const imgKey = (slug: string, version: string, path: string) => `${slug}|${version}|${path}`;
export async function putImg(key: string, b64: string): Promise<void> {
  try { const db = await open(); const tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(b64, key); await done(tx); db.close(); } catch { /* private window: the picture stays only in memory */ }
}
/** All kept pictures of one version: { path, b64 }. */
export async function allImgs(slug: string, version: string): Promise<{ path: string; b64: string }[]> {
  try {
    const db = await open(); const prefix = `${slug}|${version}|`;
    const out = await new Promise<{ path: string; b64: string }[]>((resolve, reject) => {
      const rows: { path: string; b64: string }[] = []; const req = db.transaction(STORE).objectStore(STORE).openCursor();
      req.onsuccess = () => { const c = req.result; if (!c) return resolve(rows); if (String(c.key).startsWith(prefix)) rows.push({ path: String(c.key).slice(prefix.length), b64: String(c.value) }); c.continue(); };
      req.onerror = () => reject(req.error);
    });
    db.close(); return out;
  } catch { return []; }
}
export async function delImgs(slug: string, version: string): Promise<void> {
  try {
    const db = await open(); const prefix = `${slug}|${version}|`; const tx = db.transaction(STORE, "readwrite"); const st = tx.objectStore(STORE);
    const req = st.openCursor(); req.onsuccess = () => { const c = req.result; if (!c) return; if (String(c.key).startsWith(prefix)) c.delete(); c.continue(); };
    await done(tx); db.close();
  } catch { /* nothing to delete */ }
}
