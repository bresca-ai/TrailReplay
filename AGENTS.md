# TrailReplay web maintenance

Read [CLAUDE.md](CLAUDE.md) for project boundaries and [CONTRIBUTING.md](CONTRIBUTING.md) for review and test requirements. Merging to `main` deploys the site through Cloudflare Pages. Preserve the `check` and `Cloudflare Pages` gates on the exact revision. Keep fork previews isolated from deployment credentials.

## Maintenance reviews

During periodic maintenance, before significant releases or when a regression appears, choose Theo's skills by symptom. Use `ci-wins` for slow or repeated checks, `compute-wins` or `ten-x-hunt` for replay and import costs, `cost-wins` for service usage, `slop-audit` for redundant code, `test-purge` for redundant coverage, `backlog-purge` for stale issues, and `history-evals` or `tool-call-wins` for recurring workflow failures. Measure first and retain critical tests.

For a full review or changes to state, retries, data or versions, use `t3-code` on a fixed revision. Run Marko's six checks read-only. Cover state invariants, retries and concurrency, interruptions, mixed versions and rollback, silent failures, and conflicting sources of truth. Include cached clients, saved replay files and preview versus export timing. Have a different agent try to refute every finding before fixing it. Record confirmed, refuted and unresolved findings with evidence and retest each confirmed regression on synthetic fixtures.

If a skill is missing, use the same checks manually against code, tests and history. Record gaps and keep findings provisional until independently challenged.

## Checks before a pull request

Use Node 22. While you work, run only the tests of what you change. Then, once per candidate, from the repository root:

```sh
npm run check:changed
```

It runs release metadata, lint, types and the tests nearest to the change side by side, inside the host's test wrapper where there is one, and aims at two minutes. It says how many affected tests it left. Changes to payments, sign-in, permissions, stored data or project files run every affected test and may take longer.

Do not run the whole suite or the build locally before a merge: `check` on GitHub runs both for every pull request, at no cost because the repository is public, and Cloudflare Pages builds it again. Both must pass on the exact revision. `check` on `main` repeats the parts only when the merged files differ from the ones the pull request passed with. After a failure run only what failed, never the same commit again once it is green.

`main` accepts only pull requests that include its latest commit, so each merge makes the other open ones wait for `check` again. Group small fixes into one pull request.

`npm run ship` takes a committed branch live: it pushes, opens the pull request, waits for both gates, merges that exact revision, waits until trailreplay.com serves it and prints the time of each step. The limit is three minutes. It changes the live site, so run it only when the request includes a release. Because the pull request runs every check, `check:changed` does not have to come first; it only finds a mistake sooner.

The commands for the whole set are `npm run lint`, `npm test` and `npm run build`. After a merge, follow the short live check in the [release runbook](docs/operations/release-runbook.md), which also covers versioned releases and rollback.
