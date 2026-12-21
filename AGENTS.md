# BetterFetch MCP

This is the public CLI and stdio server for BetterFetch. The documented
GitHub install runs committed JavaScript from `dist/`. Users need Node 20
or later. Keep that contract separate from the compiler and lint tools.

## Commands

- Use Node 24.24.0 from `.nvmrc`, npm 11.21.3 and `npm ci`.
- Run `npm run verify` before a PR. CI runs this command for toolchain and
  directive checks, Oxlint, strict TypeScript compilation, a complete `dist/`
  comparison and the local mock-router tests. Fix lint findings in source.
- Make source changes under `src/` and run `npm run compile`. Stage every
  generated change, including new and removed files. Check the committed
  result with `npm run check:dist`. Never hand-edit `dist/`.
- Keep `build` and `prepare` out of package scripts. GitHub installs run
  the bundled CLI without installing development tools. CI also exercises
  packed files and the exact GitHub revision on Linux, macOS and Windows.

## Configuration

Only `BETTERFETCH_API_KEY` and `BETTERFETCH_API_URL` configure the service.
An environment key wins over local paired credentials. Keep stored keys in
the user's private credential file. Browser launching also respects the
host's `BROWSER` and platform display settings. Test with disposable homes
and the mock router. Do not use live accounts or write diagnostics to stdout.

## Deploying

A merge to main changes what unpinned GitHub installs receive. Obtain
explicit release approval before merging. Confirm the successful aggregate,
inspect `npm pack --dry-run` and run the CLI’s `--version` and `--help` in
a disposable installation. Roll back with a reviewed revert including the
matching `dist/` or pin consumers to the previous good commit.
No CI job publishes to npm. The npm prepublish check requires an approved
version tag on a tested main commit via `scripts/deploy-gate.sh`.

## Database

No database or migrations. Preserve the local credentials format.

## Standard

Engineering standard v1, T1 distribution. S1 exception for the public GitHub
install source. `engines.node` describes consumers and `devEngines.runtime`
pins development. Require **All required checks** and a squash PR. Keep
gitleaks, the production audit and the compatibility matrix required.
Hosted service health, alerts and edge controls belong to the API operator.
