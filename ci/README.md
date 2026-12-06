# CI

`github-actions.yml` is the GitHub Actions workflow for this repository: type check and offline tests on Node 22 and
24, then a check that `data/latest.json`, `data/snapshots.csv` and the README tables match the per-chain data files.
The tests never touch the network.

To enable it, copy it to `.github/workflows/ci.yml` and push from an account (or a token with the `workflow` scope)
that may change workflows:

```sh
mkdir -p .github/workflows && git mv ci/github-actions.yml .github/workflows/ci.yml
```

Locally, the same checks are:

```sh
npm ci && npm test && npm run build:data && git diff --exit-code -- data/latest.json data/snapshots.csv README.md
```
