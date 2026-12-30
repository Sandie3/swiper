// The user's lists. Memory is the source for reads; IndexedDB is written behind it.
import { toFilm } from './tmdb.js';

export const SCHEMA = 1;            // IndexedDB version and export-file version
export const LISTS = ['later', 'watched', 'skipped'];
const DB = 'movieswipe';
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

/** Whitelists fields, so nothing unexpected gets into storage or an export. */
export function toEntry(raw) {
  const film = toFilm(raw);
  if (!film || !LISTS.includes(raw.list)) return null;
  const time = v => (Number.isFinite(v) && v > 0 ? Math.min(v, Date.now()) : Date.now());
  return {
    ...film, list: raw.list, loved: raw.list === 'watched' && raw.loved === true,
    addedAt: time(raw.addedAt), fetchedAt: time(raw.fetchedAt),
  };
}

export class Store extends EventTarget {
  films = new Map();
  #db = null;
  #channel = null;

  async open() {
    if (globalThis.indexedDB) {
      const req = indexedDB.open(DB, SCHEMA);
      req.onupgradeneeded = e => {
        // Add a step per schema version here: if (e.oldVersion < 2) { … }
        if (e.oldVersion < 1) req.result.createObjectStore('films', { keyPath: 'id' });
      };
      this.#db = await done(req);
      this.#db.onversionchange = () => this.#db.close();
      await this.#load();
    }
    if (globalThis.BroadcastChannel && globalThis.window) {   // keep two open tabs in step
      this.#channel = new BroadcastChannel(DB);
      this.#channel.onmessage = async () => { await this.#load(); this.#changed(); };
    }
  }
  async #load() {
    const rows = await done(this.#db.transaction('films').objectStore('films').getAll());
    this.films = new Map(rows.map(r => [r.id, r]));
  }
  #changed() { this.dispatchEvent(new Event('change')); }

  /** Applies puts and removals together, so an import is all or nothing on disk. */
  async #write(puts, removes = []) {
    for (const f of puts) this.films.set(f.id, f);
    for (const id of removes) this.films.delete(id);
    this.#changed();
    if (!this.#db) return;
    try {
      const tx = this.#db.transaction('films', 'readwrite');
      const os = tx.objectStore('films');
      for (const f of puts) os.put(f);
      for (const id of removes) os.delete(id);
      await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = tx.onerror = () => no(tx.error); });
      this.#channel?.postMessage('changed');
    } catch { this.dispatchEvent(new Event('savefailed')); }
  }

  get(id) { return this.films.get(id); }
  has(id) { return this.films.has(id); }
  all(list) {
    return [...this.films.values()].filter(f => f.list === list).sort((a, b) => b.addedAt - a.addedAt);
  }
  /** Adds a film to a list, or moves it there. */
  place(film, list) {
    const old = this.get(film.id);
    const now = Date.now();
    return this.#write([toEntry({
      ...film, list, loved: old?.loved, addedAt: old?.list === list ? old.addedAt : now, fetchedAt: old?.fetchedAt ?? now,
    })]);
  }
  love(id, loved) {
    const f = this.get(id);
    return f?.list === 'watched' ? this.#write([{ ...f, loved }]) : undefined;
  }
  remove(id) { return this.#write([], [id]); }
  restore(entry) { return this.#write([entry]); }

  /** TMDB's terms cap caching at six months, so old details are fetched again. */
  stale(maxAge) {
    const cutoff = Date.now() - maxAge;
    return [...this.films.values()].filter(f => f.fetchedAt < cutoff).sort((a, b) => a.fetchedAt - b.fetchedAt);
  }
  refresh(id, film) {
    const f = this.get(id);
    return f ? this.#write([{ ...f, ...film, fetchedAt: Date.now() }]) : undefined;
  }

  export() {
    return { app: 'movie-swipe', schema: SCHEMA, exportedAt: new Date().toISOString(), films: [...this.films.values()].map(toEntry) };
  }
  /** Compares a file with the lists without changing anything. Throws an Error with a user-ready message. */
  readImport(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('That file isn’t valid JSON.'); }
    if (data?.app !== 'movie-swipe' || !Array.isArray(data.films)) throw new Error('That file isn’t a Movie swipe export.');
    if (!(data.schema <= SCHEMA)) throw new Error('That file is from a newer version. Update the app, then import again.');
    const plan = { added: [], conflicts: [], same: 0, invalid: 0 };
    const seen = new Set();
    for (const raw of data.films) {
      const entry = raw && toEntry(raw);
      if (!entry || seen.has(entry.id)) { plan.invalid++; continue; }
      seen.add(entry.id);
      const mine = this.get(entry.id);
      if (!mine) plan.added.push(entry);
      else if (mine.list !== entry.list || mine.loved !== entry.loved) plan.conflicts.push(entry);
      else plan.same++;
    }
    return plan;
  }
  applyImport(plan, useFile) { return this.#write(useFile ? [...plan.added, ...plan.conflicts] : plan.added); }
}
