# CLAUDE.md

TrailReplay is a browser app (React 19 + TypeScript + Vite in `app/`) that turns
GPX/KML into animated route replays and video. Cloudflare Pages Functions are in
`functions/api/` with shared code in `functions-lib/`; the cloud render worker is
in `render-worker/`.

## Done

Do what was asked, choose how, and list other problems instead of fixing them.
Run the tests for what you changed while working, then once at the end:
`npm run lint`, `(cd app && npx tsc -b --noEmit)`, `npm test` (app and functions
suites), and `npm run build` if build, assets or SEO output changed. Single file:
`cd app && npx vitest run src/utils/units.test.ts`. A change to what the viewer
sees needs the rendered replay or page checked, not only unit tests.

## Production and safety

- `main` is production: a merge deploys trailreplay.com. Work on a branch; push,
  merge, release or deploy only when asked. Never move or delete a release tag
  (`docs/operations/release-runbook.md`).
- `trailreplay-leads` D1 (`migrations-leads/`) holds the mailing list and render
  jobs: never wipe or drop it. `trailreplay-landmarks` (`migrations/`) is a
  rebuildable cache. `--remote` D1 commands, secrets and the render worker deploy
  need an explicit request.
- The Expo app's API Worker (`bresca-ai/trailreplay-expo` `server/`) also reads
  and writes the leads database, and owns `trailreplay.com` paths
  `/.well-known/*`, `/a/*` (beta), `/c`, `/app/privacy*`, `/beta/android*` and
  `/beta/decline*`. Do not add site content there.
- The fork-preview workflow builds fork code without credentials; keep it so.

## Things that are not obvious from the code

- **Camera:** read `app/src/components/map/CAMERA.md` before changing replay
  camera movement (marker stays framed, preview and export identical, behaviour
  independent of route length).
- **Video export:** photos and clips pause the timeline and are encoded as a
  hold. A photo advances `exportPictureHoldElapsedMs`; a clip advances
  `exportVideoHoldTimeSeconds` and the popup *seeks*, because playing would run
  ahead of the encoder. `html2canvas` cannot rasterize `<video>` or an
  `object-fit: contain` `<img>`, so both are drawn by hand in
  `useExportOverlayCapture.ts`.
- **Distances:** `calculateDistance` returns metres in `utils/gpx/trackStats.ts`
  and kilometres in `utils/journeyUtils.ts`. Recipe resolution stays in the app
  (`utils/recipe/`) so there is one implementation of the maths.
- **Recipe report:** an agent cannot see the render, so checks for problems that
  only show in the video belong in `state.recipeReport`.
- **Project files:** `.replay` holds a recipe, a resolved project or both
  (`utils/projectFile/`). Only `formatVersion` and `tracks` are required; keep
  new `ReplayProjectFile` fields optional and document author-facing ones in
  `app/public/replay-file.md` (`docCoverage.test.ts` enforces coverage).
- **Agent surface:** `app/public/` (`llms.txt`, `replay-file.md`,
  `make-replay.mjs`, `example-recipe.json`) is served publicly;
  `make-replay.mjs` uses Node built-ins only so it can be fetched and run.
- **Measuring a replay:** `npm run probe` (`scripts/probe-replay.mjs`) plays it
  in headless Chromium and reports framing, reversals, freezes, jitter, tiles
  and errors. Under software WebGL the camera channels are not representative.
  Use `?probe=1` (`window.__trailreplay`) rather than walking React fibers.

## Orientation

One Zustand + Immer store built from `app/src/store/slices/`; types in
`app/src/types/`; map logic in `components/map/` (`TrailMap.tsx` plus `hooks/`);
translations in `i18n/locales/` (en, es, ca, fr, de, zhTW) through `useI18n()`.
No client-side router; marketing and help pages are separate HTML entry points
in `app/`. `@/` maps to `app/src/`. Tests sit next to their source.
