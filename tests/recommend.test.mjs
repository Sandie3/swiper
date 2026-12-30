import test from 'node:test';
import assert from 'node:assert/strict';
import { Recommender, taste } from '../site/js/recommend.js';
import { Store } from '../site/js/store.js';
import { cleanToken, toFilm, TmdbError } from '../site/js/tmdb.js';

const ACTION = 28, DRAMA = 18, HORROR = 27, WESTERN = 37;
let next;
const film = (id, genres, extra = {}) => toFilm({ id, title: `Film ${id}`, genre_ids: genres, vote_average: 7, vote_count: 900, ...extra });
const seeded = () => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

function fakeApi(calls = []) {
  next = 1000;
  const page = genres => ({ films: Array.from({ length: 20 }, () => film(next++, genres)), pages: 5 });
  return {
    calls,
    recommendations: async (id, p) => { calls.push(`rec ${id} ${p}`); return page([ACTION]); },
    discover: async (q, p) => {
      calls.push(`discover ${q.sort_by} ${q.with_genres || ''}`);
      return page(q.with_genres ? String(q.with_genres).split(',').map(Number) : [DRAMA]);
    },
  };
}
const swipe = async (rec, store, list) => { const [top] = rec.queue; await store.place(top.film, list); rec.prune(); await rec.fill(); return top; };

test('new user gets widely seen films only', async () => {
  const rec = new Recommender(fakeApi(), new Store(), seeded());
  await rec.fill();
  assert.equal(rec.queue.length, 5);
  assert.ok(rec.api.calls.every(c => c.startsWith('discover vote_count.desc')));
  assert.equal(rec.queue[0].reason, 'Popular with lots of people');
});

test('loved films lead, no film repeats, about 1 in 5 is outside the usual taste', async () => {
  const store = new Store();
  await store.place(film(1, [ACTION], { title: 'Inception' }), 'watched');
  await store.love(1, true);
  await store.place(film(2, [ACTION], { title: 'Heat' }), 'watched');
  const rec = new Recommender(fakeApi(), store, seeded());
  await rec.fill();
  assert.equal(rec.queue[0].reason, 'Because you loved Inception');
  const seen = [];
  for (let i = 0; i < 100; i++) seen.push(await swipe(rec, store, 'skipped'));
  assert.equal(new Set(seen.map(s => s.film.id)).size, 100);
  const explore = seen.filter(s => s.explore);
  assert.ok(explore.length >= 15 && explore.length <= 25, `explore: ${explore.length}`);
  assert.ok(explore.every(s => s.reason.startsWith('Something different')));
});

test('often skipped genres score low, liked genres become favourites', () => {
  const rows = [...Array(8)].map((_, i) => ({ ...film(i + 1, [HORROR]), list: 'skipped' }));
  rows.push({ ...film(50, [WESTERN]), list: 'watched', loved: true });
  const t = taste(rows);
  assert.ok(t.score.get(HORROR) < -0.4);
  assert.deepEqual(t.favorites, [WESTERN]);
});

test('genre filter, undo and removal', async () => {
  const store = new Store();
  const rec = new Recommender(fakeApi(), store, seeded());
  await rec.fill();
  rec.setFilter(HORROR);
  await rec.fill();
  assert.ok(rec.queue.length && rec.queue.every(q => q.film.genres.includes(HORROR)));
  const top = await swipe(rec, store, 'later');
  await store.remove(top.film.id);
  rec.putOnTop(top);
  assert.equal(rec.queue[0].film.id, top.film.id);
});

test('a failed source does not stop the others; total failure is reported', async () => {
  const store = new Store();
  await store.place(film(1, [ACTION]), 'watched');
  const api = fakeApi();
  api.recommendations = async () => { throw new TmdbError('server', 'x'); };
  const rec = new Recommender(api, store, seeded());
  await rec.fill();
  assert.equal(rec.queue.length, 5);
  api.discover = async () => { throw new TmdbError('offline', 'x'); };
  await assert.rejects(new Recommender(api, new Store(), seeded()).fill(), { kind: 'offline' });
});

test('runs dry without looping forever', async () => {
  const api = { recommendations: async () => ({ films: [], pages: 0 }), discover: async () => ({ films: [film(5, [DRAMA])], pages: 1 }) };
  const store = new Store();
  const rec = new Recommender(api, store, seeded());
  await rec.fill();
  assert.equal(rec.queue.length, 1);
  await swipe(rec, store, 'watched');
  assert.equal(rec.queue.length, 0);
});

test('import merges, reports conflicts and drops bad or extra data', async () => {
  const store = new Store();
  await store.place(film(1, [ACTION]), 'watched');
  const file = JSON.stringify({ app: 'movie-swipe', schema: 1, films: [
    { id: 1, title: 'Film 1', list: 'later' }, { id: 2, title: 'New', list: 'later', token: 'secret', poster: '//evil/x.jpg' },
    { id: 'x', title: 'bad', list: 'later' }, null] });
  const plan = store.readImport(file);
  assert.deepEqual([plan.added.length, plan.conflicts.length, plan.invalid], [1, 1, 2]);
  await store.applyImport(plan, false);
  assert.equal(store.get(1).list, 'watched');
  assert.equal(store.get(2).poster, null);
  assert.ok(!JSON.stringify(store.export()).includes('secret'));
  await store.applyImport(plan, true);
  assert.equal(store.get(1).list, 'later');
  assert.throws(() => store.readImport('{"app":"movie-swipe","schema":99,"films":[]}'), /newer version/);
  assert.throws(() => store.readImport('nope'), /JSON/);
});

test('token paste mistakes', () => {
  assert.equal(cleanToken(' ' + 'a'.repeat(32)).value, 'a'.repeat(32));
  assert.ok(cleanToken('a'.repeat(31)).error);
  assert.ok(cleanToken('tok en').error);
  assert.equal(cleanToken(` Bearer ${'x.'.repeat(30)} `).value, 'x.'.repeat(30));
});
