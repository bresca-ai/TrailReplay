# Release runbook

TrailReplay uses a continuous deployment model: merges to `main` are production deployments through Cloudflare Pages. A GitHub Release marks a deliberate public milestone; it does not deploy a separate artifact.

Production builds retain fingerprinted assets from prior deployments for 30 days
after they stop being the live build. This lets an open editor load older lazy
panels without a reload that would discard its in-memory work. The build fetches
the live site's retention manifest and fails if it cannot carry the assets
forward. The list holds at most 5,000 files: when many releases fill it, the
oldest ones go before their 30 days. The first build bootstraps from the live site's Vite dependency graph.
The manifest must remain served with `Cache-Control: no-store`. A session left
open beyond the retention period is not protected by this mechanism, so users
should save their work before reloading. Preview and local builds do not fetch
production assets unless `TRAILREPLAY_ASSET_SOURCE` is explicitly set.

## Checking sidebar recovery

After building the app, run `node scripts/check-media-retry.mjs` with the root
Playwright dependency and Chromium installed. It serves only local files through
request interception. It drops the first two downloads of each of the six
sidebar entries and retries by keyboard. After another failure, Retry keeps
focus. On success, the named panel has focus and Tab enters its controls.
The check also reopens Media and imports a synthetic image. A simulated
canvas marker checks paint order and horizontal alignment
under the mobile drawer. Map and Camera share the same entry. In browsers that identify the failed
module, retry requests the same fingerprint with a fresh query. If the file
has expired, a shared dependency failed or the browser cannot identify the
module, save the project before reloading.

On a narrow preview, select a photo without GPS data and choose **Place on
map**. The media drawer should close, leaving the map, the selection count and
**Cancel map placement** accessible. The zoom buttons should work without
placing a photo, even at 320 px next to the draggable statistics card.
Cancel with the keyboard and check the
selection and coordinate input. Start again and tap the map to place the
photo. Reopen Media to check the result. At desktop width the panel stays open.
Check the bottom tabs on mobile and the playback buttons on desktop while
the photo warning is visible and again as it disappears.

At 320 × 568 and 390 × 844, open Media with the timeline collapsed. Check
that the stats and elevation are readable. Edit a placed photo by keyboard,
rotate the viewport, choose Preview and reopen Media. The draft and scroll
position should survive. Cancel and Save should both return focus to that
photo. Preview a photo and rotate with its editor open. The photo should
sit beside the drawer in landscape and leave the player controls clear.
With Generate open, verify the entire 16:9 video frame fits between
the map controls and the player. Close and reopen the drawer and check that
the composition inside the frame stays the same.

At 320 px in Generate, drag a lower statistic where the clear part of the
elevation chart crosses the card. Only the card should move. Dragging the
painted graph or the empty area beside the card should move only the profile.
Repeat with the profile hidden and check that all four statistics still drag.

## Before a release

1. Merge only reviewed pull requests with successful CI and Cloudflare Pages checks.
2. Test the deployed `main` revision on trailreplay.com: page load, GPX import, map render, replay controls, and the relevant changed workflow.
3. Date the current version's `CHANGELOG.md` section and bump the same SemVer value in `package.json`, `app/package.json`, `app/package-lock.json`, and `APP_VERSION`.
4. Run `npm run verify:release -- --publish`. The pull request's `check` runs lint, the whole suite and the build; do not repeat them locally.
5. Merge the release-preparation pull request into `main` and verify the Cloudflare Pages production check for that exact commit.

## Publish the GitHub Release

In GitHub Actions, run **Release → Tag and publish GitHub Release** from `main`. Enter the package version without `v`, such as `1.0.1`. The workflow validates metadata, rebuilds the app, creates an immutable `v1.0.1` tag at the deployed `main` commit, and generates GitHub release notes.

Never move, reuse, or delete a published release tag. Publish a new patch version to correct a release.

## Roll back a bad deployment

1. Identify the last known-good release tag and Cloudflare Pages deployment.
2. Use Cloudflare Pages to roll production back to that deployment immediately.
3. Open a fix pull request; do not rewrite `main` or change a published tag.
4. Record customer impact and the corrective release in the next GitHub Release.

## Versioning

- `MAJOR`: a breaking change to the public project-file format or supported public integration.
- `MINOR`: backwards-compatible functionality.
- `PATCH`: backwards-compatible fix, content correction, or operational improvement.

The `.replay` format has an independent `formatVersion`; do not bump it merely because the application version changes.
