# TrailReplay web maintenance

Read [CLAUDE.md](CLAUDE.md) for project boundaries and [CONTRIBUTING.md](CONTRIBUTING.md) for review and test requirements. Merging to `main` deploys the site through Cloudflare Pages. Preserve the `check` and `Cloudflare Pages` gates on the exact revision. Keep fork previews isolated from deployment credentials.

## Maintenance reviews

During periodic maintenance, before significant releases or when a regression appears, choose Theo's skills by symptom. Use `ci-wins` for slow or repeated checks, `compute-wins` or `ten-x-hunt` for replay and import costs, `cost-wins` for service usage, `slop-audit` for redundant code, `test-purge` for redundant coverage, `backlog-purge` for stale issues, and `history-evals` or `tool-call-wins` for recurring workflow failures. Measure first and retain critical tests.

For a full review or changes to state, retries, data or versions, use `t3-code` on a fixed revision. Run Marko's six checks read-only. Cover state invariants, retries and concurrency, interruptions, mixed versions and rollback, silent failures, and conflicting sources of truth. Include cached clients, saved replay files and preview versus export timing. Have a different agent try to refute every finding before fixing it. Record confirmed, refuted and unresolved findings with evidence and retest each confirmed regression on synthetic fixtures.

If a skill is missing, use the same checks manually against code, tests and history. Record gaps and keep findings provisional until independently challenged.

## Full local gate

Use Node 22. Run these commands from the repository root, through the host's test wrapper where available.

```sh
npm run verify:release
npm --prefix app ci
npm run lint
npm test
npm run build
```

The build includes TypeScript and the Pages asset size check. Follow the [release runbook](docs/operations/release-runbook.md) for release-only checks and a production smoke test.
