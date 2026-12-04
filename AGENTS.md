# Audio-Birdle Project Overview

Context for AI agents working on this project.

## Project Overview

Audio-Birdle is a web-based bird identification game inspired by Wordle. Players
listen to bird songs and guess the correct species. It is a fully static site:
Python renders Jinja pages at build time, then vanilla ES modules run in the
browser. There is no React, no bundler, and no client-side build step.

### Game modes

- **Normal:** daily challenge, 4 multiple-choice options, 4 guesses.
- **Hard:** daily challenge, free-text autocomplete, 6 guesses, progressive
  taxonomic hints (order → family → genus).
- **Practice:** unlimited rounds; normal or hard mechanics; no stats persistence.

### Stack

| Layer | Choice |
|---|---|
| Site generator | Python 3 + Jinja2 (`sitegen/`) |
| Browser | Vanilla ES modules, no runtime framework |
| Styles | Hand-written mobile-first CSS with a warm paper / pixel-nature theme |
| Data pipeline | Python 3, pandas, requests, BeautifulSoup, Selenium |
| Hosting | Cloudflare Workers static assets only |
| Tests | pytest, Node `node:test`, Playwright |

### Visual system

- Warm parchment panels on a pixel-art dawn chorus scene.
- Wood-framed HUD controls, hard offset shadows, square corners.
- Vendored **VT323** display font (`sitegen/static/fonts/`) plus system mono UI.
- Original SVG scene art: `sitegen/templates/partials/forest-scene.html` and
  `sitegen/static/img/bird-mark.svg`.
- Fonts and Forever components are SHA/commit pinned in `sitegen/vendor/` and
  documented in `THIRD_PARTY_NOTICES.md`.

## Repository Structure

```
sitegen/
├── build.py                 Render pages, hash assets, write data manifest
├── data.py                  Validate committed JSON data
├── data_manifest.py         SHA-256 data manifest
├── cli.py                   build / manifest / serve commands
├── templates/
│   ├── base.html            Head, header, tab bar, toast template
│   ├── macros.html          Inline SVG icon macro and nav helpers
│   └── pages/               home, play, game, stats, archive, settings, 404
├── static/
│   ├── css/                 tokens, base, layout, components, game, pages,
│   │                        animations
│   ├── fonts/               vendored VT323 woff2
│   ├── img/                 original SVG scene art + bird mark
│   └── js/
│       ├── app.js           Region chrome, jelly-button feedback
│       ├── core/            constants, dates, storage, data, hash, taxonomy,
│       │                    answers, daily, gameState, practice, audio, share
│       ├── ui/              autocomplete, completion, countdown, gameView,
│       │                    guessList, refresh, toast
│       └── pages/           one small entry point per page
└── vendor/                  Pinned Forever AI Components provenance + license

public/
├── data/                    Generated game data + manifest.json
├── _headers                 CSP and Cloudflare cache rules
└── audio-birdle.svg

scripts/                     Data acquisition and generation pipeline
tests/
├── test_*.py                Python unit tests (data + sitegen)
├── integration/             Python data pipeline integration
├── js/                      Node unit tests for browser modules
└── e2e/                     Playwright browser + live-site tests

dist/                        Generated site (gitignored)
```

## Site Generator

### Build pipeline

`bash scripts/build-site.sh` (or `python -m sitegen build` when Jinja is
already installed):

1. Validates every required data file (`sitegen/data.py`).
2. Copies `public/` into `dist/` (data, `_headers`, icon).
3. Copies `sitegen/static/` into `dist/assets/<build-id>/`, where `build-id` is
   a SHA-256 prefix of the static tree. CSS/JS URLs therefore change whenever
   their content changes.
4. Renders every page with Jinja. HTML must reference assets through
   `{{ asset_base }}`.
5. Writes `dist/data/manifest.json` with a SHA-256 for every data file.
6. Writes `version.json`, `sitemap.xml`, `robots.txt`, and `build-summary.json`.

### Rules

- **No HTML in Python.** All markup lives in `sitegen/templates/`.
- **No inline scripts or styles.** JavaScript and CSS live in
  `sitegen/static/` and are linted. This keeps CSP at `script-src 'self'` and
  `style-src 'self'`.
- **No monolithic page scripts.** Shared behavior belongs in `core/` or `ui/`;
  page entry points only orchestrate.
- **Templates use `<template>` elements** for repeated DOM fragments
  (guess rows, answer options, archive entries, toasts, stats cards). Avoid
  building HTML strings in JavaScript.
- **Use `textContent`**, never `innerHTML`, for data-derived text.

### Adding a page

1. Add a route to `PAGES` and a script name to `SCRIPTS` in `sitegen/build.py`.
2. Add `sitegen/templates/pages/<name>.html` extending `base.html` and set
   `page_script`.
3. Add `sitegen/static/js/pages/<name>.js`; import shared modules, call
   `initPage()`, and keep the file small.
4. Add page-specific styles to `sitegen/static/css/pages.css` or a focused file
   linked from `base.html`.
5. Add a pytest build assertion in `tests/test_sitegen_build.py` and an E2E
   test if it has behavior.

### Using Forever AI Components

The project adapts selected patterns from
[`isas1/forever-ai-components`](https://github.com/isas1/forever-ai-components)
(MIT). The pinned upstream revision and adapted files are recorded in
`sitegen/vendor/forever-components.json`; the license is alongside it and in
`THIRD_PARTY_NOTICES.md`. Renovate tracks the pinned commit but does **not**
automerge it.

When adapting a component:

- Extract its CSS into a lintable file under `sitegen/static/css/`.
- Remove idle/auto-replay loops and theme-broadcast hooks.
- Preserve `prefers-reduced-motion` handling and namespaced class prefixes
  where practical.
- Update the provenance JSON and notices.
- Never ship the upstream HTML or inline scripts.

## Cache Strategy (Important)

Cloudflare static assets and browser caches can otherwise mix old and new data.

- `public/_headers` sets:
  - HTML and data manifest: `no-cache` / `no-store`.
  - `/assets/*`: one-year `immutable` (URL contains a content hash).
  - `/data/*`: one-year `immutable`; the client only requests data through
    `?v=<sha256-prefix>` from the manifest.
- `sitegen/static/js/core/data.js` fetches `/data/manifest.json?t=...` with
  `cache: "no-store"`, then fetches each file with `?v=<hash>`.
- If the fetched file's SHA-256 does not match the manifest, the manifest is
  refreshed and the file is retried with a cache-busting query. Never remove
  this verification.
- The daily-update workflow runs `python -m sitegen manifest --data-dir
  public/data` after generating data. A deploy must never publish data without
  its manifest.
- There is no service worker. Do not add one without revisiting this strategy.

## Game State

Persisted key: `audio-birdle-game`, version 2. The envelope matches the former
Zustand format so existing players keep their games and stats:

```js
{
  version: 2,
  state: {
    dailyGames: {
      "us-2026-11-24-normal": {
        region: "us",
        date: "2026-11-24",
        mode: "normal",
        guesses: [{ birdId, correct, timestamp }],
        completed: true,
        won: true,
        maxGuesses: 4,
        statsApplied: true,
        boardResultSent: true
      }
    },
    stats: {
      totalGamesPlayed: 1,
      totalGamesWon: 1,
      currentStreak: 1,
      maxStreak: 1,
      regionStats: {
        us: { gamesPlayed, gamesWon, totalGuesses, averageGuesses }
      }
    }
  }
}
```

- `statsApplied` prevents resetting a completed daily game and replaying it
  from double-counting stats.
- `boardResultSent` marks a completed daily whose Discord board update the
  Worker acknowledged. The completed game is the outbox: unsent results are
  retried on Activity launch, reconnect, visibility change, and page hide
  (`keepalive`). `/api/result` upserts, so a replay is safe.
- Legacy keys are migrated: `audio-birdle-game-state` (v0 single game /
  v1 multi-game), `audio-birdle-normal-game`, and `audio-birdle-hard-mode`.
- Region and last-mode keys remain `audio-birdle-region`,
  `audio-birdle-region-name`, and `audio-birdle-last-mode`.

## Canonical Hash

The DJB2 variant must remain identical in Python and JavaScript.

- Formula: `hash = ((hash << 5) - hash) + char_code`, 32-bit unsigned.
- Sugar: `hashString()` in `sitegen/static/js/core/hash.js`.
- Bird IDs: `hashBirdId(id) = hashString(`${id}-birdle-salt-2025`)`.
- Python: `hash_bird_id()` in `scripts/generate-daily-birds.py`.
- Output: exactly 8 lowercase hex characters.
- Test vector: `amerob` → `104c723e`.

Never change the algorithm without updating both implementations, all test
vectors, `daily.json`, and `history.json`.

## Data Pipeline

Critical scripts:

- `scripts/generate-daily-birds.py` — deterministic daily answers, no repeats
  within `--days`, subregion-aware selection, history/daily JSON. It
  pre-generates yesterday through `PRE_GENERATION_DAYS` (7) days ahead and
  only fills missing dates, so a stretch of failed or GitHub-delayed
  scheduled runs cannot leave a date without an answer.
- `scripts/verify-daily-coverage.py` — fails the daily workflow unless
  `daily.json` covers today and tomorrow for every region (a missing date
  silently replays the previous bird in the browser).
- `scripts/generate-daily-region-data.py` — eBird observations per subregion.
- `scripts/game-data-generator.py` — per-region bird shards from taxonomy + audio metadata.
- `scripts/enhance-bird-data.py`, `xc-audio-fetch.py`, and the `ebird-*`
  scripts — supporting acquisition tools.

The daily workflow `.github/workflows/daily-update.yml`:

1. Fetches observations for every subregion.
2. Generates daily birds.
3. Verifies today and tomorrow exist for every region
   (`scripts/verify-daily-coverage.py`).
4. Regenerates `public/data/manifest.json`.
5. Runs generator tests against real data.
6. Commits and pushes. Cloudflare rebuilds from `main`.

Data files are generated; do not hand-edit `public/data/*.json`.

## Region expansion

Add countries one at a time, not as one giant dataset. Run the read-only audit
first:

```bash
python scripts/region-audit.py --region CA --output region-audits/ca.json
```

By default the audit excludes rare vagrants before checking audio. It pulls the
last 14 days of eBird observations for each subregion and keeps species with at
least 5 valid observations on at least 5 distinct days. That pool is a
seasonal snapshot used for the audio readiness check; it is not the shipped
year-round filter. Pass `--regular-days 0` to audit every eBird species.

After the audio gate passes, build the year-round regular pool that the daily
job will use:

```bash
python scripts/build-regular-pool.py --region GB \
  --subregions-file scripts/data/regions/gb-subregions.json \
  --output scripts/data/regions/gb-regular-species.json
```

It samples one short window in each of the last 12 months so summer migrants
and winter visitors are retained. For a faster six-sample pass across a full
year, use `--months 6 --month-step 2`. `generate-daily-region-data.py`
automatically reads the sibling `<region>-regular-species.json` file and
intersects the current eBird observations with it; no workflow change is
needed, and regions without a filter file keep their old behavior. An optional
`<region>-daily-regular-species.json` takes priority for the current season
when a country-level pool needs a stricter seasonal filter.

The pilot gate is **50% audio coverage of the regular pool** and **at least 100
playable species** for the country (150 preferred). Each gameplay shard must
stay at or below **200 KB gzip**; the build fails above that budget. Subregions are optional: their playable
counts are advisory, and `--min-playable-per-subregion` only controls a warning
— it never blocks a country. A subregion with no playable species should be
excluded or grouped, but a country with one thin territory is still playable at
the country level. Override the gate with `--target-coverage` and
`--min-playable-species`.

After a country passes:

0. Keep the existing US/GB taxonomy pinned. For the new country, fetch the
   current eBird taxonomy and build a region-scoped snapshot with
   `scripts/build-region-taxonomy.py`; pass it to the audit, audio fetcher, and
   `game-data-generator.py`.
1. Generate its optional subregions, year-round regular-species filter, and
   Xeno-canto URL records. A country-level pool is a single entry such as
   `{"code": "CA", "name": "Canada"}`; no provinces are required.
2. Generate `public/data/birds/<region>.json` for the region.
3. Add its subregion file so the daily workflow fetches it.
4. Generate its daily subregion lists through the filtered generator.
5. Add the region to `public/data/regions.json`.
6. Regenerate `public/data/manifest.json`.
7. Add region-specific data-invariant tests.

Bird data is sharded per region under `public/data/birds/`. The client loads
only the selected region's shard; the manifest includes every shard.

## Testing

Run the full suite:

```bash
pip install -r requirements-dev.txt
npm ci
python -m playwright install chromium
make test
```

Individual layers:

```bash
pytest tests/ -m "not e2e and not live" -v   # Python, coverage gate 70%
node --test tests/js/*.test.js               # browser module unit tests
pytest tests/e2e -m "not live" -v --no-cov    # local built site
LIVE_SITE_URL=... pytest tests/e2e/test_live_site.py -m live --no-cov
```

CI is `.github/workflows/smart-test.yml`; it selects lint/tests/build based on
changed paths and commit title. `live-site.yml` verifies the deployed site on a
schedule.

### Test landmarks

- `tests/test_sitegen_build.py` — pages, hashed assets, no inline code,
  manifest hashes, `_headers`, version output.
- `tests/js/gameState.test.js` — v2 envelope, stats once, legacy migration.
- `tests/e2e/test_cache_consistency.py` — manifest-pinned requests, cache
  headers, CSP, no service worker.
- `tests/e2e/test_normal_game.py`, `test_hard_game.py`, `test_practice.py`,
  `test_settings.py` — real browser flows.

## Commands

```bash
make serve                  # Build + serve at 127.0.0.1:8000
make build                  # Render dist/ via scripts/build-site.sh
make manifest               # Regenerate public/data/manifest.json
make lint                   # ESLint + Stylelint + djlint + pylint
make check                  # lint + Python/JS tests + build
make check-all              # make check + browser tests
make hooks                  # Install pre-commit and pre-push hooks
npm run test:js             # Node unit tests
pytest tests/ -m "not e2e and not live" -v
pytest tests/e2e -m "not live" -v --no-cov
```

Run `make hooks` once per checkout. Commits then run the ESLint, Stylelint,
djlint, pylint, gitleaks, and whitespace hooks; pushes run `make check`.
Use `pre-commit run --all-files` for an explicit full pass.

Python lint: `pylint scripts/*.py sitegen/*.py --errors-only`.
Template lint: `djlint sitegen/templates --check --lint`.
CSS: `npm run lint:css`. JS: `npm run lint:js`.

## Commit Message Conventions

The smart-test workflow classifies PR titles / commit messages:

- `Update challenge: ...` — daily data update (game logic tests).
- `Update dependency ...` / `chore(deps): ...` — dependency checks.
- `feat: ...` — full suite.
- `fix: ...` — integration + build + browser tests.
- `chore: ...` — minimal lint/build.
- Other / merge — standard build verification.

## Security

- CSP and security headers are in `public/_headers`.
- All rendered URLs are limited to `https:` in `core/data.js`.
- Never use `innerHTML` for data-derived content.
- Do not add inline scripts/styles; CSP forbids them.
- eBird API keys come from GitHub secrets / `.env` and are never committed.
- gitleaks runs in pre-commit.
