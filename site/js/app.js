import { h, $, icon, poster, toast } from './dom.js';
import { tmdb, token, cleanToken, genres, imageUrl } from './tmdb.js';
import { Store } from './store.js';
import { Recommender } from './recommend.js';
import { SeenGrid } from './seen.js';
import { Deck, filmLine, ratingText } from './deck.js';

const store = new Store();
const rec = new Recommender(tmdb, store);
const LABEL = { later: 'Later', watched: 'Watched', skipped: 'Skipped' };
const ICON = { later: 'later', watched: 'watched', skipped: 'skip' };
const REFRESH_AFTER = 150 * 864e5;   // 5 months; TMDB allows 6

let tab = 'swipe';
let history = [];                    // [{item, before}] for Undo
let problem = null;                  // the last error from loading suggestions
let loading = false;

// ---------- swiping ----------
const deck = new Deck($('cards'), {
  swipe: dir => decide(dir === 'right' ? 'watched' : 'skipped'),
  open: item => openDetails(item.film),
});
const FLY = { watched: 'right', skipped: 'left', later: 'up' };

function decide(list) {
  const item = rec.queue[0];
  if (!item || !token.get()) return;
  history.push({ item, before: store.get(item.film.id) });
  if (history.length > 50) history.shift();
  deck.fly(item.film.id, FLY[list]);
  store.place(item.film, list);
  rec.prune();
  $('announce').textContent = `${item.film.title}: ${LABEL[list]}`;
  if (store.films.size === 1) navigator.storage?.persist?.().catch(() => {});
  drawDeck();
  load();
}

function undo() {
  const last = history.pop();
  if (!last) return;
  if (last.before) store.restore(last.before); else store.remove(last.item.film.id);
  rec.putOnTop(last.item);
  $('announce').textContent = `${last.item.film.title} is back`;
  drawDeck();
}

async function load() {
  if (!token.get()) return;
  loading = true;
  drawDeck();
  try { await rec.fill(); problem = null; }
  catch (e) {
    problem = e;
    if (e.kind === 'auth') tokenRejected();
  }
  loading = false;
  drawDeck();
  // The browser's "online" event isn't reliable, so an empty deck also retries by itself.
  clearTimeout(retryTimer);
  if (problem && problem.kind !== 'auth' && !rec.queue.length) retryTimer = setTimeout(() => { if (problem && !document.hidden) load(); }, 5000);
}
let retryTimer;
rec.onchange = () => drawDeck();

function drawDeck() {
  const has = token.get();
  const items = has ? rec.queue : [];
  deck.sync(items);
  $('undo').disabled = !history.length || !has;
  for (const id of ['skip', 'later', 'watched', 'info']) $(id).disabled = !items.length;
  $('actions').hidden = $('filter-wrap').hidden = !has;
  const box = $('deck-message');
  const state = !has ? 'token' : items.length ? '' : loading && !problem ? 'loading' : problem ? `problem:${problem.message}` : 'empty';
  if (box.dataset.state === state) return;      // don't rebuild a form someone is typing in
  box.dataset.state = state;
  box.hidden = !state;
  box.replaceChildren(...{
    token: () => welcome(),
    loading: () => [h('div', { class: 'spinner' }), h('p', {}, 'Finding films…')],
    problem: () => [h('h2', {}, problem.kind === 'offline' ? 'You’re offline' : 'Couldn’t load films'), h('p', {}, problem.message),
      h('p', { class: 'quiet' }, 'Your lists still work.'), h('button', { class: 'btn', onclick: () => { problem = null; load(); } }, 'Try again')],
    empty: () => [h('h2', {}, 'No more films here'),
      h('p', {}, rec.filter ? 'You’ve been through this genre.' : 'You’ve been through every suggestion. Mark films as loved to open up new ones.'),
      rec.filter ? h('button', { class: 'btn', onclick: () => { $('filter').value = '0'; setFilter(0); } }, 'Show all genres') : null].filter(Boolean),
    '': () => [],
  }[state.split(':')[0]]());
}

function setFilter(id) {
  rec.setFilter(id);
  $('filter-wrap').classList.toggle('active', !!id);
  problem = null;
  load();
}
function drawFilter() {
  const names = [...genres].sort((a, b) => a[1].localeCompare(b[1]));
  for (const select of [$('filter'), $('seen-filter')]) {
    const chosen = select.value || '0';
    select.replaceChildren(h('option', { value: '0' }, 'All genres'), ...names.map(([id, n]) => h('option', { value: id }, n)));
    select.value = chosen;
  }
}

// ---------- token ----------
let rejected = false;
function tokenRejected() {
  rejected = true;
  token.clear();
  $('deck-message').dataset.state = '';
  if ($('details').open) $('details').close();
  show('swipe');
}

function tokenForm(button) {
  const input = h('input', {
    type: 'password', id: 'token', name: 'tmdb-token', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    placeholder: 'Paste it here', 'aria-describedby': 'token-error',
  });
  const error = h('p', { class: 'error', id: 'token-error', role: 'alert' });
  const submit = h('button', { class: 'btn' }, button);
  return h('form', {
    class: 'token-form',
    onsubmit: async e => {
      e.preventDefault();
      const { value, error: bad } = cleanToken(input.value);
      error.textContent = bad || '';
      if (bad) return;
      submit.disabled = true;
      submit.textContent = 'Checking…';
      try {
        await tmdb.validate(value);
        try { token.set(value); } catch { throw new Error('This browser is blocking storage, so the key can’t be saved.'); }
        rejected = false;
        problem = null;
        start();
        show('swipe');
      } catch (err) {
        error.textContent = err.kind === 'auth' ? 'TMDB doesn’t accept this key. Copy it again and check nothing is missing.' : err.message;
      } finally {
        submit.disabled = false;
        submit.textContent = button;
      }
    },
  }, h('label', { for: 'token' }, 'API key'), input, error, submit);
}
const external = (url, text, cls) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: cls }, text);
const tokenHelp = () => h('ol', { class: 'steps' },
  h('li', {}, 'Sign in or create a free account at ', external('https://www.themoviedb.org/signup', 'themoviedb.org'), '.'),
  h('li', {}, 'Open ', external('https://www.themoviedb.org/settings/api', 'Settings → API'), ' and request a key for personal use.'),
  h('li', {}, 'Copy either the API Key or the API Read Access Token and paste it below.'));

function welcome() {
  return [
    h('h2', {}, rejected ? 'Your key stopped working' : 'Connect to TMDB'),
    h('p', {}, rejected ? 'TMDB no longer accepts the saved key, so it was removed. Your lists are safe.'
      : 'Films and posters come from The Movie Database. Paste your free TMDB key once and you’re set.'),
    tokenHelp(), tokenForm('Start swiping'),
    h('p', { class: 'quiet' }, 'The key stays on this device and is only sent to TMDB.'),
  ];
}

// ---------- film actions shared by lists, search and details ----------
/** A manual change: the matching Undo step no longer makes sense, and suggestions should react. */
function edited(id) {
  history = history.filter(s => s.item.film.id !== id);
  rec.rethink();
  drawDeck();
  load();
}
function place(film, list) {
  store.place(film, list);
  edited(film.id);
  toast(`${film.title} is in ${LABEL[list]}`);
}
function remove(film) {
  const entry = store.get(film.id);
  if (!entry) return;
  store.remove(film.id);
  rec.putInRunning(film);
  edited(film.id);
  toast(`${film.title} is back in the running`, { label: 'Undo', run: () => { store.restore(entry); edited(film.id); } });
}
function loveButton(entry) {
  return h('button', {
    class: `chip love${entry.loved ? ' on' : ''}`, 'aria-pressed': String(entry.loved), 'aria-label': `Love ${entry.title}`,
    onclick: () => { store.love(entry.id, !entry.loved); edited(entry.id); },
  }, icon('heart'), entry.loved ? 'Loved' : 'Love');
}
/** Three list buttons showing where the film is now. */
function listButtons(film) {
  const now = store.get(film.id)?.list;
  return ['skipped', 'later', 'watched'].map(list => h('button', {
    class: `chip ${list}${now === list ? ' on' : ''}`, 'aria-pressed': String(now === list),
    'aria-label': `${LABEL[list]}: ${film.title}`,
    onclick: () => (now === list ? remove(film) : place(film, list)),
  }, icon(ICON[list]), LABEL[list]));
}
const thumbs = new Map();             // reused, so redrawing a list doesn't make posters blink
function thumb(film) {
  if (!thumbs.has(film.id)) thumbs.set(film.id, poster(imageUrl(film.poster, 'w154'), film.title, 'thumb'));
  return thumbs.get(film.id);
}
/** Replaces the rows and keeps keyboard focus on the same button. */
function setRows(ul, rows) {
  const label = ul.contains(document.activeElement) && document.activeElement.getAttribute('aria-label');
  ul.replaceChildren(...rows);
  if (label) [...ul.querySelectorAll('[aria-label]')].find(b => b.getAttribute('aria-label') === label)?.focus({ preventScroll: true });
}
function row(film, buttons) {
  return h('li', { class: 'row' },
    h('button', { class: 'row-main', onclick: () => openDetails(film) },
      thumb(film),
      h('span', { class: 'row-text' }, h('strong', {}, film.title),
        h('span', { class: 'meta' }, ratingText(film) && h('span', { class: 'rating' }, `★ ${ratingText(film)}`), filmLine(film)))),
    h('div', { class: 'row-buttons' }, buttons));
}

// ---------- lists ----------
let list = 'later';
let shown = 60;
const plain = s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
function drawLists() {
  for (const b of $('list-tabs').children) {
    const name = b.dataset.list;
    b.setAttribute('aria-pressed', String(name === list));
    b.replaceChildren(LABEL[name], ' ', h('span', { class: 'count' }, String(store.all(name).length)));
  }
  const query = plain($('list-search').value.trim());
  const all = store.all(list);
  const films = all.filter(f => plain(f.title).includes(query));
  const empty = all.length ? `Nothing in ${LABEL[list]} matches that.` : {
    later: 'Films you save with the bookmark button show up here.', watched: 'Swipe right on films you’ve seen. Love the best ones to steer your suggestions.',
    skipped: 'Films you swipe left on end up here, in case you change your mind.',
  }[list];
  setRows($('list-rows'), films.slice(0, shown).map(f => row(f, [
    f.list === 'later' && h('button', { class: 'chip watched', 'aria-label': `Watched: ${f.title}`, onclick: () => place(f, 'watched') }, icon('watched'), 'Watched'),
    f.list === 'watched' && loveButton(f),
    h('button', { class: 'chip', 'aria-label': `Remove ${f.title}`, onclick: () => remove(f) }, icon('remove'), 'Remove'),
  ])));
  $('list-empty').textContent = films.length ? '' : empty;
  $('list-more').hidden = films.length <= shown;
}

// ---------- search ----------
const found = { query: '', films: [], page: 0, pages: 0, note: '', busy: false };
let searchTimer;
async function search(more) {
  const query = $('search').value.trim();
  if (more && found.busy) return;
  if (!more) Object.assign(found, { query, films: [], page: 0, pages: 0 });
  found.note = !token.get() ? 'Add your TMDB key on the Swipe tab to search.' : query ? 'Searching…' : 'Find a film you already know and put it on a list.';
  found.busy = !!query && !!token.get();
  drawSearch();
  if (!found.busy) return;
  try {
    const page = await tmdb.search(query, found.page + 1);
    if (query !== found.query) return;           // a newer search has started
    const known = new Set(found.films.map(f => f.id));
    found.films.push(...page.films.filter(f => !known.has(f.id)));
    found.page++;
    found.pages = page.pages;
    found.note = found.films.length ? '' : 'No films match that. Check the spelling or try the original title.';
  } catch (e) {
    if (query !== found.query) return;
    found.note = e.message;
    if (e.kind === 'auth') tokenRejected();
  }
  found.busy = false;
  drawSearch();
}
function drawSearch() {
  setRows($('search-rows'), found.films.map(f => row(f, listButtons(f))));
  $('search-note').textContent = found.note;
  $('search-more').hidden = found.busy || !found.films.length || found.page >= found.pages;
}

// ---------- seen it ----------
let marked = false;                  // suggestions are rethought once, on leaving the grid, not per tap
const seen = new SeenGrid(store, {
  toggle(film) {
    if (store.get(film.id)?.list === 'watched') store.remove(film.id); else store.place(film, 'watched');
    history = history.filter(s => s.item.film.id !== film.id);
    marked = true;
  },
  problem: e => { if (e.kind === 'auth') tokenRejected(); },
});

// ---------- details ----------
let detailsId = 0;
let detailsFilm = null;
function openDetails(film) {
  detailsId = film.id;
  const extra = h('div', { class: 'details-extra' }, h('p', { class: 'quiet' }, 'Loading trailer and where to watch…'));
  const overview = h('p', {}, film.overview || 'No description yet.');
  const facts = h('p', { class: 'meta' });
  const setFacts = (f, runtime) => facts.replaceChildren(...[
    ratingText(f) && h('span', { class: 'rating' }, `★ ${ratingText(f)}`), filmLine(f), runtime ? ` · ${runtime} min` : ''].filter(Boolean));
  setFacts(film);
  $('details-body').replaceChildren(
    poster(imageUrl(film.poster, 'w500'), film.title, 'details-poster'),
    h('div', { class: 'details-text' }, h('h2', { id: 'details-title' }, film.title), facts,
      h('div', { class: 'row-buttons', id: 'details-buttons' }), overview, extra));
  drawDetailsButtons(film);
  detailsFilm = film;
  if (!$('details').open) $('details').showModal();
  $('details-body').scrollTop = 0;

  const loadExtra = async () => {
    try {
      const d = await tmdb.details(film.id);
      if (detailsId !== film.id) return;
      if (d.film?.overview) overview.textContent = d.film.overview;
      if (d.film) setFacts(d.film, d.runtime);
      extra.replaceChildren(
        d.trailer ? h('a', { class: 'btn', href: d.trailer, target: '_blank', rel: 'noopener noreferrer' }, icon('play'), 'Watch trailer')
          : h('p', { class: 'quiet' }, 'No trailer on TMDB.'),
        h('h3', {}, 'Where to watch in Denmark'),
        ...(d.watch.groups.length ? d.watch.groups.map(g => h('div', { class: 'providers' }, h('h4', {}, g.label),
          h('ul', {}, g.items.map(p => h('li', {}, p.logo && h('img', { src: p.logo, alt: '', referrerpolicy: 'no-referrer' }), p.name)))))
          : [h('p', {}, 'Not listed on any Danish service right now.')]),
        h('p', { class: 'quiet' }, 'Availability data from ', external('https://www.justwatch.com/dk', 'JustWatch'), '.',
          d.watch.link && [' ', external(d.watch.link, 'See links and prices')]));
    } catch (e) {
      if (detailsId !== film.id) return;
      extra.replaceChildren(h('p', {}, e.message), h('button', { class: 'btn plain', onclick: loadExtra }, 'Try again'));
      if (e.kind === 'auth' && token.get()) tokenRejected();
    }
  };
  loadExtra();
}
function drawDetailsButtons(film) {
  if (!film || !$('details-buttons')) return;
  const entry = store.get(film.id);
  // On the visible card these count as a swipe, so Undo works; elsewhere they edit the lists.
  const isTop = tab === 'swipe' && rec.queue[0]?.film.id === film.id;
  const buttons = listButtons(film);
  if (isTop) ['skipped', 'later', 'watched'].forEach((name, i) => {
    const b = buttons[i].cloneNode(true);
    b.addEventListener('click', () => { $('details').close(); decide(name); });
    buttons[i] = b;
  });
  $('details-buttons').replaceChildren(...buttons, ...(entry?.list === 'watched' ? [loveButton(entry)] : []));
}

// ---------- settings ----------
function drawSettings() {
  const has = !!token.get();
  $('token-status').textContent = has ? 'A key is saved on this device.' : 'No key saved.';
  $('token-remove').hidden = !has;
  $('token-change').replaceChildren(tokenForm(has ? 'Check and replace' : 'Check and save'));
  $('export').disabled = !store.films.size;
}
async function exportLists() {
  const name = `movie-swipe-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(store.export(), null, 1)], name, { type: 'application/json' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
async function importLists(file) {
  const box = $('import-result');
  const finish = async (plan, useFile) => {
    await store.applyImport(plan, useFile);
    history = [];
    rec.rethink();
    load();
    box.replaceChildren(h('p', {}, [
      `${count(plan.added.length, 'film')} added.`,
      plan.conflicts.length && `${count(plan.conflicts.length, 'film')} ${useFile ? 'changed to match the file' : 'kept as on this device'}.`,
      plan.same && `${plan.same} already here.`,
      plan.invalid && `${count(plan.invalid, 'entry').replace('entrys', 'entries')} couldn’t be read.`,
    ].filter(Boolean).join(' ')));
  };
  try {
    if (file.size > 30e6) throw new Error('That file is too big to be a Movie swipe export.');
    const plan = store.readImport(await file.text());
    if (!plan.conflicts.length) return finish(plan, false);
    const where = f => (f.loved ? 'Loved' : LABEL[f.list]);
    box.replaceChildren(
      h('h3', {}, `${count(plan.conflicts.length, 'film')} differ${plan.conflicts.length === 1 ? 's' : ''} from your lists`),
      h('ul', { class: 'conflicts' }, plan.conflicts.slice(0, 50).map(f =>
        h('li', {}, h('strong', {}, f.title), ` Here: ${where(store.get(f.id))}. File: ${where(f)}.`))),
      plan.conflicts.length > 50 && h('p', {}, `And ${plan.conflicts.length - 50} more.`) || '',
      h('p', {}, `${count(plan.added.length, 'new film')} will be added either way.`),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => finish(plan, false) }, 'Keep mine'),
        h('button', { class: 'btn plain', onclick: () => finish(plan, true) }, 'Use the file’s'),
        h('button', { class: 'btn plain', onclick: () => box.replaceChildren(h('p', {}, 'Import cancelled. Nothing changed.')) }, 'Cancel')));
    box.scrollIntoView({ block: 'start' });
  } catch (e) { box.replaceChildren(h('p', { class: 'error' }, e.message)); }
}

// ---------- tabs ----------
function show(name) {
  if (marked && name !== 'seen') { marked = false; rec.rethink(); load(); }
  tab = name;
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== `view-${name}`;
  for (const b of $('tabs').children) {
    if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (name === 'swipe') drawDeck();
  if (name === 'seen') seen.open();
  if (name === 'lists') drawLists();
  if (name === 'search') { if (found.films.length) drawSearch(); else search(); }
  if (name === 'settings') { drawSettings(); $('import-result').replaceChildren(); }
}

// ---------- start ----------
async function refreshOld() {
  for (const f of store.stale(REFRESH_AFTER).slice(0, 60)) {
    try { await store.refresh(f.id, (await tmdb.film(f.id)) || {}); }
    catch (e) { if (e.kind !== 'notfound') return; await store.refresh(f.id, {}); }
  }
}
function start() {
  if (!token.get()) { drawDeck(); return; }
  tmdb.loadGenres().then(() => { drawFilter(); }, () => {});
  load().then(refreshOld);
}

async function serviceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadOne = !!navigator.serviceWorker.controller;
  let asked = false;                 // reload only for an update this page requested, and only once
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (asked) { asked = false; location.reload(); }
  });
  const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
  const activate = () => { if (reg.waiting) { asked = true; reg.waiting.postMessage('activate'); } };
  // A version that finished downloading last time goes live now, before anything is in progress.
  if (reg.waiting && hadOne) return activate();
  reg.addEventListener('updatefound', () => {
    const next = reg.installing;
    next?.addEventListener('statechange', () => {
      if (next.state === 'installed' && navigator.serviceWorker.controller) {
        toast('A new version is ready', { label: 'Update', run: activate, sticky: true });
      }
    });
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  const names = await caches.keys();
  $('version').textContent = names.filter(n => n.startsWith('movieswipe-shell-')).pop()?.slice(17) || '';
}

for (const b of document.querySelectorAll('[data-icon]')) b.prepend(icon(b.dataset.icon));
$('skip').onclick = () => decide('skipped');
$('later').onclick = () => decide('later');
$('watched').onclick = () => decide('watched');
$('undo').onclick = undo;
$('info').onclick = () => rec.queue[0] && openDetails(rec.queue[0].film);
$('seen-filter').onchange = e => {
  $('seen-filter-wrap').classList.toggle('active', e.target.value !== '0');
  seen.setGenre(Number(e.target.value));
};
$('filter').onchange = e => setFilter(Number(e.target.value));
for (const b of $('tabs').children) b.onclick = () => show(b.dataset.tab);
for (const b of $('list-tabs').children) b.onclick = () => { list = b.dataset.list; shown = 60; $('list-search').value = ''; drawLists(); $('list-rows').parentElement.scrollTop = 0; };
$('list-search').oninput = () => { shown = 60; drawLists(); };
$('list-more').onclick = () => { shown += 60; drawLists(); };
$('search').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(search, 350); };
$('search-form').onsubmit = e => { e.preventDefault(); clearTimeout(searchTimer); $('search').blur(); search(); };
$('search-more').onclick = () => search(true);
$('details-close').onclick = () => $('details').close();
$('details').addEventListener('close', () => { detailsId = 0; });
$('details').addEventListener('click', e => { if (e.target === $('details')) $('details').close(); });
$('token-remove').onclick = () => { token.clear(); rejected = false; drawSettings(); drawDeck(); toast('Key removed from this device'); };
$('export').onclick = exportLists;
$('import').onchange = e => { const [f] = e.target.files; e.target.value = ''; if (f) importLists(f); };

document.addEventListener('keydown', e => {
  if (tab !== 'swipe' || $('details').open || e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.closest('input, select, textarea')) return;
  const act = { ArrowLeft: () => decide('skipped'), ArrowRight: () => decide('watched'), ArrowUp: () => decide('later'), ArrowDown: undo, z: undo }[e.key];
  if (act) { e.preventDefault(); act(); }
});
store.addEventListener('change', () => {
  if (tab === 'seen') seen.sync();
  if (tab === 'lists') drawLists();
  if (tab === 'search') drawSearch();
  if (tab === 'settings') $('export').disabled = !store.films.size;
  if ($('details').open) drawDetailsButtons(detailsFilm);
});
store.addEventListener('savefailed', () => toast('Couldn’t save that change on this device. Storage may be full.'));
window.addEventListener('online', () => { if (problem) load(); });
document.addEventListener('visibilitychange', () => { if (problem && !document.hidden) load(); });

serviceWorker().catch(() => {});
drawFilter();
try { await store.open(); }
catch { toast('This browser is blocking storage, so your lists won’t be saved.', { label: 'OK', run() {}, sticky: true }); }
show('swipe');
start();
