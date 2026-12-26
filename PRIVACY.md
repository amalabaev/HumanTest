# HumanTest privacy notice

This notice covers [HumanTest](https://github.com/amalabaev/HumanTest) 0.3.0, maintained by [amalabaev](https://github.com/amalabaev). The skill, CLI and optional local MCP process run on your machine. Local commands have no built-in usage analytics and do not send test results to the maintainer. A separate, optional remote service receives files you choose to share through an assistant.

**Use a trusted, disposable local app with invented data.** Keep production data, real accounts, credentials, payments and outbound messaging out of the test environment.

## Choose where to review results

- **HTML export.** The HTML report for an eligible single run embeds the same limited evidence as the CLI export. The download button saves it locally on request. A separate SQLite recheck stays outside that file. Keep the original HTML private.
- **Offline CLI.** `audit`, `compare` and `export` read local files without opening your app or contacting the remote service. An export keeps field categories, ordinal labels, gestures, timing settings, request counts, response codes and readback outcomes. It omits project paths, URLs, input values, record IDs and private markers. Review every file before sharing. Categories and counts can still reveal information about a project.
- **[Web comparator](https://humantest-reports.amalabaev.chatgpt.site/).** HumanTest analyzes selected exports in the open tab. It does not upload them or save them in browser storage. Loading the site, examples and video still sends network requests to the host. Close the tab and remove any saved downloads when finished.
- **Remote MCP.** Attaching an export to a chat transmits it to the assistant provider. A tool call supplies temporary download links, file identifiers and any filename or media type provided. The service retrieves up to two selected exports, processes them in memory and returns a structured review and text summary. A rejected file can be read during validation. Never attach a raw report, private checkpoint, log or database. The service has no report storage, advertising, analytics or application logs of file contents.

The hosted comparator and service use ChatGPT Sites and Cloudflare infrastructure. Hosting and assistant providers may process connection and account information and retain operational or conversation records under their own policies. HumanTest does not use account identity headers. Manage chat files and history with the assistant provider. See the [service notice](https://humantest-reports.amalabaev.chatgpt.site/privacy), [terms](https://humantest-reports.amalabaev.chatgpt.site/terms) and [OpenAI privacy policy](https://openai.com/policies/privacy-policy/).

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
- The [local MCP server](docs/mcp-local.en.md) stores private plans, run state, reports and checkpoints in `~/.humantest/mcp` or `HUMANTEST_MCP_HOME` outside the project. The client receives opaque IDs, field categories and summaries. An unused plan expires after ten minutes. Expiry does not erase files. An authorized campaign may continue after disconnect. Once it finishes, remove its run directory when no longer needed. Disable `--allow-test-data` and `--allow-test-sqlite` in the client configuration to withdraw those permissions and restart the server.
- Reports, checkpoints, exported tests and copied files have no automatic expiry. Delete them when finished and review backups and synced folders. Reset your test app separately to remove records and logs. Uninstalling the skill does not clear them.
- The runtime cache defaults to `~/.cache/humantest`. Use `HUMANTEST_HOME` to choose a separate location. npm and Playwright can keep their own caches. Cached software remains until removed or cleared by the relevant tool. Other services apply their own retention policies.

## Support and privacy questions

Use [GitHub Issues](https://github.com/amalabaev/HumanTest/issues) for general questions. Issues are public. The maintainer and other visitors can see your GitHub profile and submitted content, which may remain available until removed. Share only a minimal, invented example. Never post personal data, secrets, private URLs, local paths, database files, reports or checkpoints. See [GitHub’s privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) for GitHub account and data controls.
