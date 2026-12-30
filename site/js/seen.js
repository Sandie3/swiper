// "Seen it": a poster grid of well-known films for marking many as watched quickly.
import { h, $, icon, poster } from './dom.js';
import { tmdb, token, imageUrl } from './tmdb.js';

const BATCH = 18;          // new films to add before waiting for more scrolling
const MAX_PAGES = 25;      // per batch, in case most films are already on a list

export class SeenGrid {
  #tiles = new Map();      // film id -> tile
  #genre = 0;
  #page = 0;
  #done = false;
  #busy = false;
  #run = 0;                // changes when the genre does, so late answers are dropped

  /** @param on {toggle(film), problem(error)} */
  constructor(store, on) {
    this.store = store;
    this.on = on;
    this.scroller = $('seen-rows').parentElement;
    this.scroller.addEventListener('scroll', () => this.#maybeMore(), { passive: true });
    $('seen-retry').onclick = () => this.#more();
  }

  setGenre(id) {
    this.#genre = id;
    this.#run++;
    this.#page = 0;
    this.#done = this.#busy = false;
    this.#tiles.clear();
    $('seen-rows').replaceChildren();
    this.scroller.scrollTop = 0;
    this.open();
  }
  open() { this.sync(); if (!this.#tiles.size) this.#more(); else this.#maybeMore(); }

  /** Shows the current lists on the tiles. */
  sync() {
    for (const [id, tile] of this.#tiles) tile.setAttribute('aria-pressed', String(this.store.get(id)?.list === 'watched'));
    $('seen-count').textContent = `${this.store.all('watched').length} watched`;
  }

  #maybeMore() {
    const s = this.scroller;
    if (s.clientHeight && s.scrollHeight - s.scrollTop - s.clientHeight < s.clientHeight * 1.5) this.#more();
  }
  #note(text, retry) { $('seen-note').textContent = text; $('seen-retry').hidden = !retry; }

  async #more() {
    if (this.#busy || this.#done) return;
    if (!token.get()) return this.#note('Add your TMDB key on the Swipe tab first.');
    const run = this.#run;
    this.#busy = true;
    this.#note('Loading films…');
    try {
      let added = 0;
      for (let i = 0; i < MAX_PAGES && added < BATCH && !this.#done; i++) {
        const { films, pages } = await tmdb.discover(
          { with_genres: this.#genre || undefined, sort_by: 'vote_count.desc', 'vote_count.gte': 100 }, this.#page + 1);
        if (run !== this.#run) return;
        this.#page++;
        this.#done = this.#page >= pages;
        const fresh = films.filter(f => !this.#tiles.has(f.id) && !this.store.has(f.id));
        $('seen-rows').append(...fresh.map(f => h('li', {}, this.#tile(f))));
        added += fresh.length;
      }
      this.#busy = false;
      this.#note(this.#done ? 'That’s all of them.' : added ? '' : 'You’ve already sorted the best-known ones.', !this.#done && !added);
      if (added) this.#maybeMore();
    } catch (e) {
      if (run !== this.#run) return;
      this.#busy = false;
      this.#note(e.message, true);
      this.on.problem(e);
    }
  }

  #tile(film) {
    const tile = h('button', { class: 'tile', 'aria-pressed': 'false', 'aria-label': `${film.title}${film.year ? `, ${film.year}` : ''}`, onclick: () => this.on.toggle(film) },
      poster(imageUrl(film.poster, 'w342'), film.title),
      h('span', { class: 'tick' }, icon('watched')),
      h('span', { class: 'tile-title', 'aria-hidden': 'true' }, film.title));
    this.#tiles.set(film.id, tile);
    return tile;
  }
}
