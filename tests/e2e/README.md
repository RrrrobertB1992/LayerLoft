# Browser tests

These tests start LayerLoft and click through its pages in a headless Chromium,
the way a person would: logging in, adding models, the 3D viewer, collections,
the Folders view, Settings, roles, and restoring a backup. They run in GitHub
Actions on every pull request (`.github/workflows/browser-tests.yml`), except one
that changes only docs (`*.md` files). A PR that adds or changes a feature on a page
adds or updates a test for it here.

## Running them on your computer

```bash
npm ci
npx playwright install chromium   # once: downloads the test browser
npm run test:e2e
```

The tests start their own LayerLoft on port 3123 (set `E2E_PORT` to change it),
with an empty data folder in your system's temporary folder that is deleted
afterwards. They never touch your real LayerLoft data or a LayerLoft that is
already running.

Useful options: `npm run test:e2e -- --headed` shows the browser,
`npm run test:e2e -- library.spec.js` runs one file, and
`npx playwright show-trace test-results/<test>/trace.zip` replays a failed test.

## Screenshots of every page

`npm run screenshots` takes pictures of every main page at phone (360 x 780),
tablet (820 x 1180) and computer (1440 x 900) sizes, with a few sample models, as
the Owner and as a guest (issue #64). It uses the same empty test LayerLoft as the
tests, and saves the pictures in `screenshots/current/`, one folder per size, which
Git ignores. It isn't part of `npm run test:e2e`.

The Screenshots workflow (`.github/workflows/screenshots.yml`) does the same in
GitHub Actions on a pull request that changes `screenshots.shots.js`, or by hand
from the Actions tab for any branch. The pictures are a download named
`screenshots` on the run's page, kept for 30 days.

## The new front end

`next.spec.js` checks the new front end at `/next/` (issue #67): its first page,
the error box that a page shows when its file can't load, and switching themes.
`npm run test:e2e` builds it first when `client/` has changed.

## How they are laid out

- `support/server.js` starts LayerLoft with a temporary `DATA_DIR`.
- `support/fixtures.js` makes the sample models (a 20 mm cube as STL, 3MF,
  OBJ with MTL, and ZIP) in a temporary folder. They are written by the tests
  themselves, so no model files from elsewhere are kept in the repository.
- `support/test.js` has the shared steps, and records browser console errors so
  each test can check a page loaded cleanly.
- `auth.setup.js` makes the admin account and logs in once; the other tests
  reuse that login (LayerLoft allows 5 logins per 15 minutes from one address).
- A test that needs someone who isn't logged in (a guest, or a new person who
  registers) makes its own browser with
  `browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } })`.
  Without the empty `storageState`, a new context (and `playwright.request.newContext`)
  gets the admin's login from the config.
- `restore.spec.js` runs after the others, because restoring a backup rolls the
  database back, and `reset.spec.js` runs last of all, because resetting LayerLoft
  to stock removes everything but the Owner.

All tests share one LayerLoft, so they run one at a time.
