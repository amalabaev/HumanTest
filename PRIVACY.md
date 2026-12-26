# HumanTest privacy notice

This notice covers [HumanTest](https://github.com/amalabaev/HumanTest) 0.2.0, a skill and local testing tool maintained by [amalabaev](https://github.com/amalabaev). The runner works on your machine. It has no built-in usage analytics and does not send test results to the maintainer.

**Use a trusted, disposable local app with invented data.** Keep production data, real accounts, credentials, payments and outbound messaging out of the test environment.

## What the runner processes

- **Project discovery.** HumanTest can read selected project files, source code, routes, configuration, API descriptions and Playwright tests to find a form and ways to check saved records. Paths and source files may contain personal or confidential information.
- **Form checks.** In isolated Chromium sessions, HumanTest examines page content, form controls, requests, responses and records returned by the app. It may read localStorage and IndexedDB in those sessions. Session cookies can accompany requests. Existing records could include names, email addresses, identifiers or other personal data if the test environment contains them.
- **Test writes.** A check with `--test-data` submits generated values to your test app. A standard check tries four gestures twice each. A bug can create extra records. The runner compares what it entered, what was sent and what it can read back. Replaying an exported regression test creates new test data.
- **Database access.** With explicit permission and `--sqlite`, HumanTest can locate a small test SQLite database and read its schema and records in read-only mode. This permission concerns the database check. The form itself can still write through your app.

## Where information can go

The runner restricts browser requests to the local app and any allowed local API. The app can log requests or forward data to shared databases, email providers or other services. Isolate those connections before testing.

If you use a coding agent, its provider or your organization may process prompts, selected files, commands, paths and results under your account and workspace settings. Review the host's permissions and retention settings. You can run the CLI directly without an AI service.

GitHub, your plugin directory, npm and Playwright download servers may receive network details such as your IP address and the requested package or version during installation or updates. The optional [skills CLI](https://www.skills.sh/privacy) has its own installation telemetry controls. With the required packages and browser cached, `setup --offline` avoids runtime downloads.

The [online demo](https://amalabaev.github.io/HumanTest/) shows recorded examples. It does not test your app. [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) logs visitors’ IP addresses for security. You can also use the offline demo kit.

## Retention and controls

- HumanTest closes temporary browser sessions after a run. The bundled directory example removes its temporary app and database during normal cleanup. Its reports remain.
- By default, checks save HTML and JSON under `.humantest/`. Standard reports use counts, field categories and findings. Treat all output as private, especially `inspect` and `spec` results, source copies from `variant`, application logs and terminal history. Use `--out` to select a private folder or `--no-save` on a check to skip report files. Terminal output and app writes can still occur.
- `--checkpoint` saves synthetic markers and comparison details in `checkpoint.private.json` for later checks without another submission. Omit this option if you do not need it. Never share the file.
- Reports, checkpoints, exported tests and copied files have no automatic expiry. Delete them when finished and review backups and synced folders. Reset your test app separately to remove records and logs. Uninstalling the skill does not clear them.
- The runtime cache defaults to `~/.cache/humantest`. Use `HUMANTEST_HOME` to choose a separate location. npm and Playwright can keep their own caches. Cached software remains until removed or cleared by the relevant tool. Other services apply their own retention policies.

## Support and privacy questions

Use [GitHub Issues](https://github.com/amalabaev/HumanTest/issues) for general questions. Issues are public. The maintainer and other visitors can see your GitHub profile and submitted content, which may remain available until removed. Share only a minimal, invented example. Never post personal data, secrets, private URLs, local paths, database files, reports or checkpoints. See [GitHub’s privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) for GitHub account and data controls.
