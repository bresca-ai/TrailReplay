# Contributing to TrailReplay

Thanks for helping make outdoor stories easier to share. Issues, discussions, documentation improvements, tests, and code contributions are all welcome. The repository uses a [custom attribution license](LICENSE), so read its terms before reusing the code.

## Before opening an issue

Use a GitHub Discussion for questions, ideas, or early product exploration. Use an issue for a reproducible bug or a concrete, scoped proposal. Never upload private GPX files, exact home/work locations, unredacted personal media, API tokens, or account credentials.

## Local setup

TrailReplay requires Node.js 22.

```bash
git clone https://github.com/bresca-ai/TrailReplay.git
cd TrailReplay
npm --prefix app ci
npm run dev
```

Before opening a pull request, run:

```bash
npm run check:changed
```

It checks release metadata, lint, types and the tests nearest to your change. The pull request's CI runs the whole suite and the build, so you do not need to repeat them locally.

## Pull requests

Create a focused branch from `main`, explain the user impact, and include evidence in the pull request template. Every pull request receives CI. Pull requests from this repository receive Cloudflare Pages previews automatically; Cloudflare does not automatically preview pull requests from forks. A maintainer can run **Actions → Approved fork preview** with the fork PR number after reviewing the change. The workflow builds the fork commit without deployment credentials, then deploys its static output with the repository's `CLOUDFLARE_API_TOKEN` secret. Do not merge a change based solely on a successful build: test the affected user flow in the preview when practical.

Keep commits and pull requests small enough to review. Add or update tests for behavior changes. Changes that alter public behavior, configuration, privacy, deployment, or project-file compatibility need matching documentation.

### Fork preview cleanup

Closing an external PR signals the trusted preview workflow through a job with no permissions. The trusted job checks the source workflow, fork, branch, revision and current closed state with GitHub before removing only `cloudflare-preview/pr-<number>`. Approval and manual builds stay separate. A missing signal, unavailable fork metadata or a reopened PR can leave the mirror in place. Check the PR and exact mirror with a maintainer in that case. Do not enable `pull_request_target` to recover a missing signal.

Run `node --test scripts/fork-preview.test.mjs` locally to check cleanup with synthetic GitHub responses. No fork, token or deployment is needed.

## Release policy

`main` is the production branch. Cloudflare Pages deploys it to trailreplay.com; CI and Cloudflare Pages checks must pass before changes can merge. GitHub Releases are deliberate product milestones, tagged from `main` as `vMAJOR.MINOR.PATCH`; see [the release runbook](docs/operations/release-runbook.md).
