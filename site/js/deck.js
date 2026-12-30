// The card stack: drawing and swipe gestures. Decisions are made by the caller.
import { h, poster, icon } from './dom.js';
import { imageUrl, genres } from './tmdb.js';

const VISIBLE = 3;
const PRELOAD = 3;
export const filmLine = f => [f.year, f.genres.slice(0, 3).map(g => genres.get(g)).filter(Boolean).join(', ')].filter(Boolean).join(' · ');
export const ratingText = f => (f.votes || f.rating ? f.rating.toFixed(1) : '');

export class Deck {
  #cards = new Map();
  #images = new Map();
  /** @param on {swipe(dir), open(item)} — dir is 'left' or 'right' */
  constructor(root, on) { this.root = root; this.on = on; }

  sync(items) {
    const show = items.slice(0, VISIBLE);
    const ids = new Set(show.map(i => i.film.id));
    for (const [id, el] of this.#cards) if (!ids.has(id)) { el.remove(); this.#cards.delete(id); }
    show.forEach((item, depth) => {
      let el = this.#cards.get(item.film.id);
      if (!el) {
        el = this.#card(item);
        this.#cards.set(item.film.id, el);
        this.root.append(el);
      }
      el.dataset.depth = depth;
      el.inert = depth > 0;
    });
    // Keep references, so the browser doesn't drop the decoded pictures.
    const next = items.slice(0, PRELOAD + 1).map(i => imageUrl(i.film.poster, 'w500')).filter(Boolean);
    for (const src of this.#images.keys()) if (!next.includes(src)) this.#images.delete(src);
    for (const src of next) {
      if (this.#images.has(src)) continue;
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = src;
      this.#images.set(src, img);
    }
  }

  /** Animates the film's card away; the next one is usable at once. */
  fly(id, dir) {
    const el = this.#cards.get(id);
    if (!el) return;
    this.#cards.delete(id);
    el.inert = true;
    el.classList.remove('dragging');
    el.classList.add('flying', `to-${dir}`);
    el.dataset.stamp = dir;
    el.style.transform = '';
    setTimeout(() => el.remove(), 320);
  }

  #card(item) {
    const f = item.film;
    const rating = ratingText(f);
    const el = h('article', { class: 'card', tabindex: '0', role: 'button', 'aria-label': `${f.title}${f.year ? `, ${f.year}` : ''}. Open details` },
      poster(imageUrl(f.poster, 'w500'), f.title, 'card-poster'),
      h('p', { class: `reason${item.explore ? ' explore' : ''}` }, item.reason),
      h('div', { class: 'stamp stamp-left' }, icon('skip'), 'Not interested'),
      h('div', { class: 'stamp stamp-right' }, icon('watched'), 'Watched'),
      h('div', { class: 'card-text' },
        h('h2', {}, f.title),
        h('p', { class: 'meta' }, rating && h('span', { class: 'rating', 'aria-label': `TMDB rating ${rating} out of 10` }, `★ ${rating}`), filmLine(f)),
        f.overview && h('p', { class: 'overview' }, f.overview)));
    this.#gestures(el, item);
    return el;
  }

  #gestures(el, item) {
    let start = null, dx = 0, moved = false;
    const settle = () => { el.classList.remove('dragging'); el.style.transform = ''; delete el.dataset.stamp; start = null; };
    el.addEventListener('pointerdown', e => {
      if (start || !e.isPrimary || e.button !== 0 || el.dataset.depth !== '0') return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      dx = 0; moved = false;
      this.trail = [[e.timeStamp, e.clientX]];
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      if (e.pointerId !== start?.id) return;
      dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      this.trail.push([e.timeStamp, e.clientX]);
      this.trail = this.trail.filter(([t]) => e.timeStamp - t < 100);
      el.classList.add('dragging');
      el.style.transform = `translate(${dx}px, ${dy * 0.25}px) rotate(${dx * 0.05}deg)`;
      if (Math.abs(dx) > 24) el.dataset.stamp = dx > 0 ? 'right' : 'left'; else delete el.dataset.stamp;
    });
    el.addEventListener('pointerup', e => {
      if (e.pointerId !== start?.id) return;
      const [t0, x0] = this.trail[0];
      const speed = e.timeStamp - t0 < 100 ? (e.clientX - x0) / Math.max(16, e.timeStamp - t0) : 0;   // px per ms
      const far = Math.abs(dx) > Math.min(130, el.offsetWidth * 0.3);
      const flick = Math.abs(dx) > 30 && Math.abs(speed) > 0.5 && Math.sign(speed) === Math.sign(dx);
      const tap = !moved;
      const dir = dx > 0 ? 'right' : 'left';
      if (moved && (far || flick)) { start = null; this.on.swipe(dir); return; }
      settle();
      if (tap) this.on.open(item);
    });
    el.addEventListener('pointercancel', settle);
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.on.open(item); }
    });
  }
}
