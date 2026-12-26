# Playwright and reusable regressions

Replace `<ht>` with the absolute path of the installed `scripts/humantest.cjs`. Use a fresh destination each time.

## Find a form from an existing test

```sh
node "<ht>" spec tests/create.spec.ts
node "<ht>" plan tests/create.spec.ts --test-index 0 --project . --json
node "<ht>" check tests/create.spec.ts --test-index 0 --project . --test-data --summary --checkpoint --proof
```

`spec` recognizes a bounded set of JS and TS scenarios statically. Test indexes start at zero. A verified `--base http://127.0.0.1:3000` resolves a relative navigation if the project exposes no origin. A test supplied to `check` locates the page for new synthetic attempts. Project tests, hooks, configuration, credentials and logged-in profiles are never replayed.

## Change a gesture in a private copy

```sh
node "<ht>" variant tests/create.spec.ts --test-index 0 --gesture enter-field --out review/create-enter.spec.ts
```

Use `type`, `enter-field` or `enter-button`. A supported variant keeps the original assertions, hooks and surrounding tests. Review the diff and relative imports before running. Keep it outside automatic test discovery until reviewed. The copy contains the original source, potentially including credentials and fixture data. A toast assertion still only checks the toast. Use `check` for independent readback. Preserve private markers locally when using `--checkpoint`.

## Export a strict regression

Add `--proof` to an authorized `check` to create five portable files. Keep `humantest.cjs`, `THIRD-PARTY.txt`, `regression.cjs`, `regression.spec.cjs` and `REPLAY.md` together. Follow the generated instructions for that run. Never include `checkpoint.private.json` with the proof.

### Node

From the proof directory, after starting the trusted test app in a clean state, use the following commands. The first is a one-time setup when the isolated runtime is missing.

```sh
node humantest.cjs setup
node regression.cjs http://127.0.0.1:3000/contacts/new --test-data
```

No test project or `@playwright/test` installation is required for this route. Use `setup --offline` if both the npm package and browser are cached.

### Playwright Test

Use a trusted test project with a Chromium project and `@playwright/test`. Version 1.63.0 matches this build. Review its own startup, hooks, retries and recording options. Put the files in a location the project can discover. Set `HUMANTEST_URL` to the local form and `HUMANTEST_TEST_DATA=1` only for this authorized process. Run the project's test executable with `test regression.spec.cjs --workers=1 --retries=0`, selecting only Chromium if necessary. Keep traces, screenshots and video private.

### Both workflows

The proof regenerates unique synthetic values and looks for the read path again. It omits app URLs, raw selectors, field contents, database paths and original app source. Supply additional variables only when specified in `REPLAY.md`. They can include `HUMANTEST_PROJECT`, `HUMANTEST_SQLITE_PROJECT`, `HUMANTEST_API_ORIGIN`, `HUMANTEST_FORM` and `HUMANTEST_SUBMIT`.

A strict proof requires one conforming record per attempt without repeated sends. Lost evidence, changed field kinds, an end-of-series discrepancy and failures of the original verification channel can fail it. Inspect the cause before declaring a product regression. Preserve the red result, then replay the same proof on clean data after a fix. Every replay performs new writes.

