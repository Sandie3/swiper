// Chooses what to show next. Knows nothing about the DOM; `api` and `store` are passed in.
import { genres } from './tmdb.js';

const QUEUE = 5;                 // top card plus the next ones, so three posters can preload
const SEED = { loved: 3, later: 1.8, watched: 1 };
const EXPLORE_EVERY = 5;

const seedKind = f => (f.loved ? 'loved' : f.list);
const seedWeight = f => (f ? SEED[seedKind(f)] || 0 : 0);   // skipped films give 0

/** Genre scores from -1 (always skipped) to 1 (always liked), and the favourites. */
export function taste(films) {
  const like = new Map(), skip = new Map();
  for (const f of films) {
    const into = f.list === 'skipped' ? skip : like;
    for (const g of f.genres) into.set(g, (into.get(g) || 0) + (f.list === 'skipped' ? 1 : seedWeight(f)));
  }
  // Most people skip far more than they keep, so skips count relative to how often this person skips.
  const liked = films.reduce((n, f) => n + seedWeight(f), 0);
  const skipped = films.filter(f => f.list === 'skipped').length;
  const perSkip = skipped ? Math.min(1, Math.max(liked, 8) / (2 * skipped)) : 0;
  const score = new Map();
  for (const g of new Set([...like.keys(), ...skip.keys()])) {
    const l = like.get(g) || 0, s = (skip.get(g) || 0) * perSkip;
    score.set(g, (l - s) / (l + s + 4));
  }
  const favorites = [...score].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);
  return { score, favorites };
}

export class Recommender {
  queue = [];                    // [{film, sources, jitter, reason, explore}]
  filter = 0;
  onchange = () => {};
  #pool = new Map();             // id -> {film, sources: Map, jitter}
  #cursors = new Map();          // source key -> {page, done}
  #sinceExplore = 0;
  #running = null;
  #again = false;

  constructor(api, store, random = Math.random) { this.api = api; this.store = store; this.random = random; }

  // ---- scoring ----
  #context() {
    const films = [...this.store.films.values()];
    const t = taste(films);
    const seeds = films.filter(seedWeight);
    const usual = new Set(t.favorites.filter(g => g !== this.filter));
    return { ...t, seeds, usual, cold: !seeds.length };
  }
  #sourceWeight(s) {
    if (s.type === 'rec') return seedWeight(this.store.get(s.id)) * (1 - s.rank / 40);
    return { genre: 1.2, back: 1.2, popular: 0.5, explore: 0.5 }[s.type];
  }
  #rate(entry, ctx) {
    const weights = [...entry.sources.values()].map(s => [this.#sourceWeight(s), s]).sort((a, b) => b[0] - a[0]);
    const [top, best] = weights[0];
    const extra = Math.min(1, weights.slice(1).reduce((n, [w]) => n + w * 0.25, 0));
    const g = entry.film.genres;
    const affinity = g.length ? g.reduce((n, id) => n + (ctx.score.get(id) || 0), 0) / g.length : 0;
    return {
      entry, best, usable: top > 0,
      score: top + extra + affinity * 2 + (entry.film.votes > 50 ? (entry.film.rating - 6.5) * 0.15 : 0) + entry.jitter,
      main: weights.some(([w, s]) => w > 0 && s.type !== 'explore'),
      // Outside the usual taste: shares no genre with the favourites.
      explore: !ctx.cold && ctx.usual.size > 0 && !g.some(id => ctx.usual.has(id)),
    };
  }
  #reason(best, explore, film) {
    if (best.type === 'rec') {
      const seed = this.store.get(best.id);
      return `Because you ${{ loved: 'loved', later: 'saved', watched: 'watched' }[seedKind(seed)]} ${seed.title}`;
    }
    if (best.type === 'back') return 'Back in the running';
    if (explore) return `Something different: ${genres.get(film.genres[0]) || 'new territory'}`;
    if (best.type === 'genre') return `Because you like ${genres.get(best.genre) || 'this genre'}`;
    return this.filter ? `Popular in ${genres.get(this.filter)}` : 'Popular with lots of people';
  }
  #ranked(ctx) {
    const out = [];
    for (const [id, entry] of this.#pool) {
      if (this.store.has(id)) { this.#pool.delete(id); continue; }
      if (this.filter && !entry.film.genres.includes(this.filter)) continue;
      const r = this.#rate(entry, ctx);
      if (r.usable) out.push(r);
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /** Moves the best films from the pool to the queue; every fifth is from outside the usual taste. */
  #draw(ctx, last) {
    const ranked = this.#ranked(ctx);
    const take = test => { const i = ranked.findIndex(test); return i < 0 ? null : ranked.splice(i, 1)[0]; };
    while (this.queue.length < QUEUE && ranked.length) {
      const due = this.#sinceExplore >= EXPLORE_EVERY - 1;
      let explore = false, pick = null;
      if (due) {
        pick = take(r => r.explore && r.entry.sources.has('explore')) || take(r => r.explore);
        explore = !!pick;
      }
      pick ||= take(r => r.main && (!r.explore || ctx.cold)) || take(r => r.main);
      if (!pick && last) pick = take(() => true);
      if (!pick) break;
      if (!ctx.cold) this.#sinceExplore = explore || pick.explore ? 0 : this.#sinceExplore + 1;
      const { film } = pick.entry;
      this.#pool.delete(film.id);
      this.queue.push({ ...pick.entry, explore, reason: this.#reason(pick.best, explore, film) });
    }
    this.onchange();
  }

  // ---- fetching ----
  #open(key) { return !this.#cursors.get(key)?.done; }
  #plan(ctx, round) {
    const ranked = this.#ranked(ctx);
    const main = ranked.filter(r => r.main).length;
    const recs = ranked.filter(r => r.best.type === 'rec').length;
    const jobs = [];
    const f = this.filter;
    const withFilter = g => (f && f !== g ? `${g},${f}` : String(g));   // comma means "and"

    const page = s => this.#cursors.get(`rec:${s.id}`)?.page || 0;
    const seeds = ctx.seeds.filter(s => this.#open(`rec:${s.id}`));
    const fresh = seeds.filter(s => !page(s) && (s.loved || recs < 5));
    (main < 15 ? seeds : round === 0 ? fresh : [])
      .map(s => [seedWeight(s) * (0.5 + this.random() / 2) / (1 + page(s)), s])
      .sort((a, b) => b[0] - a[0]).slice(0, 3)
      .forEach(([, s]) => jobs.push({
        key: `rec:${s.id}`, source: rank => ({ type: 'rec', id: s.id, rank }), get: p => this.api.recommendations(s.id, p),
      }));

    const discover = (key, source, params) => {
      if (this.#open(key)) jobs.push({ key, source: () => source, get: p => this.api.discover(params, p) });
    };
    const fav = ctx.favorites.filter(g => this.#open(`genre:${g}:${f}`));
    if (main < 15 && fav.length) {
      const g = fav[Math.floor(this.random() * fav.length)];
      discover(`genre:${g}:${f}`, { type: 'genre', genre: g },
        { with_genres: withFilter(g), sort_by: 'popularity.desc', 'vote_count.gte': 300, 'vote_average.gte': 6.3 });
    }
    if (main < (ctx.cold ? 15 : 8)) {
      discover(`popular:${f}`, { type: 'popular' },
        { with_genres: f || undefined, sort_by: 'vote_count.desc', 'vote_count.gte': f ? 200 : 1000 });
    }
    if (ctx.usual.size && ranked.filter(r => r.explore).length < 3) {
      const other = [...genres.keys()].filter(g => !ctx.usual.has(g) && g !== f && g !== 10770);
      const fair = other.filter(g => (ctx.score.get(g) || 0) > -0.3 && this.#open(`explore:${g}:${f}`));
      const from = fair.length ? fair : other;
      const g = from[Math.floor(this.random() * from.length)];
      if (g) {
        discover(`explore:${g}:${f}`, { type: 'explore' },
          { with_genres: withFilter(g), without_genres: [...ctx.usual].join(','), sort_by: 'vote_count.desc', 'vote_count.gte': 300, 'vote_average.gte': 6.8 });
      }
    }
    return jobs;
  }
  async #run({ key, source, get }) {
    const cursor = this.#cursors.get(key) || { page: 0, done: false };
    const page = cursor.page + 1;
    const { films, pages } = await get(page).catch(e => {
      if (e.kind === 'notfound') return { films: [], pages: 0 };   // the film left TMDB: stop asking
      throw e;
    });
    this.#cursors.set(key, { page, done: page >= pages || !films.length });
    const type = key.split(':')[0];
    films.forEach((film, rank) => this.#add(film, type === 'rec' ? key : type, source(rank)));
  }
  #add(film, key, source) {
    if (this.store.has(film.id) || this.queue.some(q => q.film.id === film.id)) return;
    let entry = this.#pool.get(film.id);
    if (!entry) this.#pool.set(film.id, entry = { film, sources: new Map(), jitter: this.random() * 0.6 });
    if (!entry.sources.has(key)) entry.sources.set(key, source);
  }

  /** Tops up the queue, fetching when the pool runs low. Rejects only if nothing could be fetched. */
  fill() {
    if (this.#running) { this.#again = true; return this.#running; }
    this.#running = (async () => {
      do {
        this.#again = false;
        for (let round = 0; round < 5; round++) {
          this.prune();
          const ctx = this.#context();
          this.#draw(ctx, false);
          const jobs = this.#plan(ctx, round);
          if (!jobs.length) break;
          const results = await Promise.allSettled(jobs.map(j => this.#run(j)));
          const failed = results.filter(r => r.status === 'rejected').map(r => r.reason);
          const auth = failed.find(e => e.kind === 'auth');
          if (auth) throw auth;
          if (failed.length === results.length) { this.#draw(this.#context(), true); throw failed[0]; }
        }
        this.prune();
        this.#draw(this.#context(), true);
      } while (this.#again);
    })().finally(() => { this.#running = null; });
    return this.#running;
  }

  // ---- changes from outside ----
  prune() { this.queue = this.queue.filter(q => !this.store.has(q.film.id)); }
  #recycle(keep) {
    for (const { film, sources, jitter } of this.queue.splice(keep)) this.#pool.set(film.id, { film, sources, jitter });
  }
  setFilter(genre) { this.filter = genre; this.#recycle(0); this.onchange(); }
  /** Lists were edited by hand: rechoose everything behind the visible card. */
  rethink() { this.prune(); this.#recycle(1); }
  /** A film removed from a list can come up again. */
  putInRunning(film) { this.#add(film, 'back', { type: 'back' }); }
  /** Undo: the film goes back on top. */
  putOnTop(item) {
    this.#pool.delete(item.film.id);
    this.queue = [item, ...this.queue.filter(q => q.film.id !== item.film.id)];
  }
}
