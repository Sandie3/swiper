# Movie swipe

A Tinder-style movie picker for your phone. Plain HTML, CSS and JavaScript in `site/`, with no build step or backend.

- **Swipe** right for watched, left for not interested, bookmark for later. On desktop: ← → ↑, and ↓ or Z to undo.
- **Seen it** is a grid of well-known films for marking many as watched quickly.
- **Lists**, **Search** and **Settings** (key, export, import, credits).

## Your TMDB key

Create a free account at [themoviedb.org](https://www.themoviedb.org/signup), open [Settings → API](https://www.themoviedb.org/settings/api) and paste either the API Key or the API Read Access Token into the app. It is stored only in that browser's localStorage. Never commit it: this repo and site are public.

## Run and test

    python3 -m http.server -d site       # then open http://localhost:8000
    node --test tests/*.test.mjs         # suggestions, import and key checks
    node tests/e2e.cjs                   # phone-sized browser test with mocked TMDB (needs Playwright)
    sh tests/scan-tokens.sh              # looks for committed keys

## Deploy

Every push to `main` runs `.github/workflows/pages.yml`, which publishes `site/` to https://sandie3.github.io/swiper/. It writes the commit into `sw.js`, so installed phones download the new version and offer an update. New files in `site/` must also be added to `SHELL` in `sw.js`.

Film data and images come from [TMDB](https://www.themoviedb.org/about). This product uses the TMDB API but is not endorsed or certified by TMDB. Where-to-watch data comes from JustWatch.
