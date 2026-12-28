# HumanTest · Detailed guide

[**Compare reports**](https://humantest-reports.amalabaev.chatgpt.site/?lang=en) · [Download the skill](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-skill.zip) · [Watch the demo](https://humantest-reports.amalabaev.chatgpt.site/demo?lang=en) · [0.3.0 beta 1](https://github.com/amalabaev/HumanTest/releases/tag/v0.3.0-beta.1) · [Français](README.fr.md)

**“Saved” appeared on screen. How many records were actually created, and which values came back?**

HumanTest is an agent skill with a local command-line runner. It fills a web creation form, compares click with Enter, and discovers where it can read the data back. The report separates intended input, transmitted fields and retrieved records.

[Agent instructions](skills/humantest/SKILL.md) · [Discovery](skills/humantest/references/discovery.md) · [Evidence levels](skills/humantest/references/persistence.md)

[Watch three 24-second examples](https://amalabaev.github.io/HumanTest/videos/?lang=en). Each video links to a sample you can explore without installing anything.

For a desktop MCP client, [install the local MCP bundle](distribution/registry/README.md) or [try the Docker example](docs/glama.md). Form submissions and direct SQLite reads start disabled.

Across 16 local test apps and 128 trials per mode, an independent check found 66 exact new records that survived a restart. HumanTest confirmed 42 of those using web reads alone and 58 with access to a disposable SQLite database. These are fixture-specific counts. See the [measurements](docs/mesures.json) and [method in French](docs/mesures.md).

## Review existing results

Choose **Export initial report (JSON)** in a single-run 0.3 HTML report. Check the JSON before sharing it. To try the comparator without testing an app, download [21 examples with expected results](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-exemples-MCP-0.3.0.zip).

You can [compare two reports offline](README.md#compare-reports-offline) or open a single export in the [report explorer](https://humantest-reports.amalabaev.chatgpt.site/?lang=en). The browser processes your files in the tab. In a connected assistant, the selected exports are shared with the provider and [remote MCP server](docs/mcp.md). To exercise a local form from an MCP client, see the [local server guide](docs/mcp-local.en.md).

## Install

For project installation, see the [quick start](README.md#install-in-a-codex-project) or [agent-specific instructions](docs/plugins.md). Pick a single method.

With GitHub CLI supporting `gh skill`, you can also use this command in a fresh repository. It replaces the `npx skills add` step in the [quick start](README.md#install-in-a-codex-project). Continue with the [two Node.js commands](README.md#run-the-example-locally).

```sh
gh skill install amalabaev/HumanTest humantest --agent codex --scope project
```

For a user-wide Codex installation, use Node.js **22.13 or later** with npm. Extract the [skill archive](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-skill.zip). From its parent directory, run the installer.

```sh
node humantest/scripts/install.cjs --demo --lang en
```

In the source tree, use `node skills/humantest/scripts/install.cjs --demo --lang en`. The installer copies the skill into `$CODEX_HOME/skills/humantest` or `~/.codex/skills/humantest`. It preserves a differing installation. First setup can download Playwright Core 1.63.0 into an isolated cache and install headless Chromium.

- `--demo` runs an isolated contact form after setup and prints the HTML report path. Omit it to install only.
- `--offline` uses cached npm packages and Chromium.
- `--files-only` skips runtime setup. Use it without `--demo` or `--offline`.
- `--skills-dir <folder>` selects another parent directory for the skill.

**Updating from 0.2.0.** Back up any edits outside the agent's skill folders first. For a manual ZIP installation, move the old `humantest` directory there before running the new installer. The installer preserves a different copy. For an installation managed by the skills CLI, rerunning the install can replace local edits. Extract the skill, sources and local MCP archives into separate directories.

In a new chat with your trusted local test app already running, try this prompt.

> $humantest Check whether adding a contact saves exactly one record with the right values for both click and Enter. You may create synthetic records in this disposable test environment. Give me a report and a regression test.

Use the local app folder, the form URL or an existing Playwright test. There is no per-project HumanTest config, SQL query or field map to maintain.

## Try the built-in apps first

To repeat the example after ZIP installation, run this command from the folder containing `humantest` in the lightweight archive.

```sh
node humantest/scripts/example.cjs --lang en
```

The example creates a temporary directory app and gives the engine only the path to the project. Open `index.html` to compare the web check with the SQLite readback. Two cities are incorrect and two other records were saved despite an HTTP 500. The script checks the results against the server log, stops the service and removes its test data. Use `--out <new-folder>` to select a report directory.

Each command runs local demonstrations with their own disposable data. In the portable archive, use `humantest` in place of `skills/humantest`.

```sh
node skills/humantest/scripts/humantest.cjs setup --lang en
node skills/humantest/scripts/humantest.cjs demo doublon --lang en
node skills/humantest/scripts/humantest.cjs demo erreur --lang en
node skills/humantest/scripts/humantest.cjs demo restart --lang en
```

The first app creates two contacts on Enter in a field. The second returns HTTP 500 after storing the record. The restart experiment stops two servers and starts new processes. Only the disk-backed table retains the test records. Open the HTML reports offline.

## Check a real local test environment

Use only a trusted, isolated app without shared data, accounts, payments, outbound communication or other real effects. A loopback server can still reach external systems. **Test records remain in the application.** There is no automatic deletion.

```sh
node skills/humantest/scripts/humantest.cjs plan http://127.0.0.1:3000/contacts/new --lang en
node skills/humantest/scripts/humantest.cjs check http://127.0.0.1:3000/contacts/new --test-data --proof --lang en
```

| Goal | How |
| --- | --- |
| Discover the form | Give `inspect` and `plan` a project folder. Start its trusted test server first. |
| Include source hints | Supply `--project <dir>` alongside the URL. |
| Read an authorized test database | Add `--sqlite` to a project folder, or supply a URL with `--project`. The reader discovers the eligible database, table and columns. |
| Verify the same records later | Save a private `--checkpoint` during `check`. Run `recheck <target> --from <output-folder>` with the same scope. This makes no new submission. |
| Resolve hidden fields later | With saved markers and permission to inspect the test database, run `recheck <target> --from <output-folder> --sqlite`. For a URL or test file, add `--project .` from the matching project. |
| Minimize agent context | Use `--summary`. Detailed evidence remains in `report.json` and `report.html`. |
| Export a strict regression | Use `--proof` to generate a standalone Node replay, a Playwright test and instructions. |

The default uses four gestures twice each, in separate Chromium profiles. It can create eight records or more if duplicates occur. The observation budget is 3.2 seconds after each gesture with 640 ms of quiet time. When two or more eligible server-backed records can be checked, a fresh session looks for them together. `--quick` can miss late changes and skips that final pass.

### Find a city hidden by the API

In an already running test project, a list might show names and emails while omitting cities. Start from the project folder. Only run the second command with authorization to read the disposable SQLite database.

```sh
node "<skill folder>/scripts/humantest.cjs" check . --test-data --checkpoint --summary --out .humantest/web
node "<skill folder>/scripts/humantest.cjs" recheck . --from .humantest/web --sqlite --lang en --out .humantest/database
```

In the bundled directory example, a fresh web session partially verifies six records. Two more submissions returned HTTP 500. The second command finds all eight in SQLite without submitting the form again. Six match and two contain the wrong city. Both errors left a record. Retrying could create duplicates.

Even when no list is readable on the web, transmitted markers can help find records in a test database. A first database lookup tells you what is visible now. It has no pre-write baseline for table growth. Pass the original output folder or its `checkpoint.private.json` file to `--from`. Keep this file private.

To reproduce this example on an isolated app, run `npm run smoke` in a prepared source checkout. An independent reader compares each submission with SQLite and checks for extra writes during readback.

## Understand the evidence

`check` exits with `0` for a pass or warning, `1` for issues, `2` for partial evidence and `3` for input or runtime trouble. Two sends and a single visible record are a warning. The strict regression fails on that warning as well. Built-in demos intentionally show defects.

A confirmation applies only to the tested fields, source and time window. A filtered projection, hidden field, optimistic cache or contradictory response can leave the check unresolved. Browser-local storage, an API and a database are different evidence sources. HTTP alone cannot detect an incorrect database value if every observable read consistently masks it.

In `freshSession`, `visible` counts trials whose records were found, while `found` counts trials with exactly one conforming record. A field that was already wrong may still differ from the intended input. A marker never seen in the first place stays inconclusive if it remains missing. Check existing records before retrying a failed request.

See [Playwright workflows](skills/humantest/references/playwright.md) and [validation commands](docs/validation.md). For development, run `npm ci --ignore-scripts`, `npm run build`, `node skills/humantest/scripts/humantest.cjs setup` and `npm run check`.

## Privacy

Read the [privacy notice](PRIVACY.md) for the scope of local checks, optional database reads, third-party services and how to remove saved reports and test data.

## License

HumanTest is released under the [MIT License](LICENSE), including `v0.2.0-beta.1`. The license file is provided separately alongside that first beta’s archives.

Builds from this repository include the license and bundled dependency notices in [THIRD-PARTY.txt](skills/humantest/scripts/THIRD-PARTY.txt). This file ships with the skill and exported regression tests.

