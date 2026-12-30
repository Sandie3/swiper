// TMDB client. The token (or the short API key; TMDB accepts either) lives only in localStorage and is sent only to api.themoviedb.org.
const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const TOKEN_KEY = 'movieswipe.token';
const MAX_PARALLEL = 6;
const TIMEOUT = 12000;

export class TmdbError extends Error {
  /** @param {'auth'|'rate'|'offline'|'notfound'|'server'} kind */
  constructor(kind, message) { super(message); this.kind = kind; }
}

export const token = {
  get() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } },
  set(value) { localStorage.setItem(TOKEN_KEY, value); },
  clear() { localStorage.removeItem(TOKEN_KEY); },
};

const isShortKey = v => /^[0-9a-f]{32}$/i.test(v);

/** Catches the common paste mistakes before anything is sent. Returns {value} or {error}. */
export function cleanToken(raw) {
  const value = String(raw).trim().replace(/^bearer\s+/i, '');
  if (!value) return { error: 'Paste your key first.' };
  if (!isShortKey(value) && (!/^[\w.-]+$/.test(value) || value.length < 40)) {
    return { error: 'That doesn’t look like a complete key. Copy the whole API Key or API Read Access Token.' };
  }
  return { value };
}

let active = 0;
const waiting = [];
async function slot(fn) {
  if (active >= MAX_PARALLEL) await new Promise(r => waiting.push(r));
  else active++;
  try { return await fn(); }
  finally { const next = waiting.shift(); if (next) next(); else active--; }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function request(path, params = {}, bearer = token.get()) {
  if (!bearer) throw new TmdbError('auth', 'No TMDB key.');
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, v);

  const headers = { Accept: 'application/json' };
  if (isShortKey(bearer)) url.searchParams.set('api_key', bearer);   // TMDB takes the short key only in the URL
  else headers.Authorization = `Bearer ${bearer}`;

  for (let attempt = 0; ; attempt++) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT);
    let status, retryAfter, data;
    try {
      const res = await fetch(url, {
        headers, signal: abort.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
      });
      status = res.status;
      retryAfter = Number(res.headers.get('Retry-After'));
      if (res.ok) data = await res.json();
    } catch (e) {
      if (status) throw new TmdbError('server', 'TMDB sent an answer that couldn’t be read.');
      throw new TmdbError('offline', 'Can’t reach TMDB. Check your connection.');
    } finally { clearTimeout(timer); }

    if (data !== undefined) return data;
    if (status === 401) throw new TmdbError('auth', 'TMDB doesn’t accept this key.');
    if (status === 404) throw new TmdbError('notfound', 'TMDB no longer has this film.');
    const busy = status === 429;
    if (attempt >= (busy ? 3 : 1)) {
      throw busy ? new TmdbError('rate', 'TMDB is getting too many requests. Wait a moment and try again.')
        : new TmdbError('server', 'TMDB is having problems. Try again shortly.');
    }
    await sleep(Math.min(retryAfter > 0 ? retryAfter * 1000 : 600 * 2 ** attempt, 10000));
  }
}
const call = (path, params, bearer) => slot(() => request(path, params, bearer));

const imagePath = p => (typeof p === 'string' && /^\/[\w.-]+$/.test(p) ? p : null);
export const imageUrl = (path, size) => (imagePath(path) ? IMG + size + path : null);

/** Built-in names so cards read correctly before (or without) the genre request. */
export const genres = new Map(Object.entries({
  28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary',
  18: 'Drama', 10751: 'Family', 14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music',
  9648: 'Mystery', 10749: 'Romance', 878: 'Science Fiction', 10770: 'TV Movie', 53: 'Thriller',
  10752: 'War', 37: 'Western',
}).map(([id, name]) => [Number(id), name]));

/** The one shape used across the app; also applied to imported files. Returns null if unusable. */
export function toFilm(raw) {
  const id = Number(raw?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const title = text(raw.title, 300) || text(raw.original_title, 300);
  if (!title) return null;
  const ids = raw.genre_ids || raw.genres || [];
  const num = v => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
  return {
    id, title,
    year: (text(raw.release_date, 10) || text(raw.year, 4)).match(/^\d{4}/)?.[0] || '',
    genres: (Array.isArray(ids) ? ids : []).map(g => Number(g?.id ?? g)).filter(Number.isSafeInteger).slice(0, 12),
    poster: imagePath(raw.poster_path ?? raw.poster),
    rating: Math.min(10, num(raw.vote_average ?? raw.rating)),
    votes: num(raw.vote_count ?? raw.votes),
    overview: text(raw.overview, 3000),
  };
}

function toPage(data) {
  return {
    films: (Array.isArray(data.results) ? data.results : []).filter(r => !r?.adult).map(toFilm).filter(Boolean),
    pages: Math.min(500, Number(data.total_pages) || 0),
  };
}
const common = { language: 'en-US', include_adult: false };

export const tmdb = {
  /** Rejects with an 'auth' error if the token is wrong. */
  validate: bearer => call('/authentication', {}, bearer),
  async loadGenres() {
    const data = await call('/genre/movie/list', { language: 'en' });
    for (const g of data.genres || []) genres.set(Number(g.id), String(g.name));
  },
  recommendations: async (id, page) => toPage(await call(`/movie/${id}/recommendations`, { language: 'en-US', page })),
  discover: async (params, page) => toPage(await call('/discover/movie', { ...common, include_video: false, ...params, page })),
  search: async (query, page) => toPage(await call('/search/movie', { ...common, query, page })),
  film: async id => toFilm(await call(`/movie/${id}`, { language: 'en-US' })),

  async details(id) {
    const d = await call(`/movie/${id}`, {
      language: 'en-US', append_to_response: 'videos,watch/providers', include_video_language: 'en,da,null',
    });
    const videos = (d.videos?.results || []).filter(v => /^(YouTube|Vimeo)$/.test(v.site) && /^[\w-]+$/.test(v.key));
    const trailer = videos.find(v => v.type === 'Trailer' && v.official) || videos.find(v => v.type === 'Trailer')
      || videos.find(v => v.type === 'Teaser');
    const dk = d['watch/providers']?.results?.DK;
    const groups = [['Stream', 'flatrate'], ['Free', 'free'], ['With ads', 'ads'], ['Rent', 'rent'], ['Buy', 'buy']]
      .map(([label, key]) => ({
        label,
        items: (dk?.[key] || []).map(p => ({ name: String(p.provider_name), logo: imageUrl(p.logo_path, 'w92') })),
      })).filter(g => g.items.length);
    return {
      film: toFilm(d),
      runtime: Number(d.runtime) || 0,
      trailer: trailer && (trailer.site === 'YouTube'
        ? `https://www.youtube.com/watch?v=${trailer.key}` : `https://vimeo.com/${trailer.key}`),
      watch: { groups, link: /^https:\/\/www\.themoviedb\.org\//.test(dk?.link) ? dk.link : null },
    };
  },
};
