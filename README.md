# <img src="skills/humantest/assets/humantest.svg" width="35" height="35" alt=""> HumanTest

**Did your web form actually save the right data?** HumanTest is a skill for coding agents and a local Playwright CLI. It tries four ways to submit a form, finds where to read the data back and compares what you typed with what the app stored.

[![0.3.0 beta 1](docs/media/version.svg)](https://github.com/amalabaev/HumanTest/releases/tag/v0.3.0-beta.1)
[![Tests on Windows](docs/media/tests.svg)](docs/validation.md)
[![Node.js minimum](docs/media/node.svg)](README.en.md#install)
[![Agent Skills](docs/media/agents.svg)](docs/plugins.md)
[![MIT license](docs/media/license.svg)](LICENSE)

### [Compare two reports](https://humantest-reports.amalabaev.chatgpt.site/?lang=en) · [Download the skill](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-skill.zip) · [Français](README.fr.md)

**Six passing checks. Is the bug fixed?** In the [library example](https://humantest-reports.amalabaev.chatgpt.site/?lang=en&example=reduced), the two missing trials are exactly the ones that failed. [See the actual fix](https://humantest-reports.amalabaev.chatgpt.site/?lang=en&example=fix) or [watch the 102-second walkthrough](https://humantest-reports.amalabaev.chatgpt.site/demo?lang=en).

| What you want to do | Where to start |
| --- | --- |
| Test a disposable local app | [Install the skill](#install-in-a-codex-project) or use the [local MCP server](docs/mcp-local.en.md). Form submissions require permission. |
| Inspect a result or verify a fix | [Compare offline](#compare-reports-offline) or [open one or two exports in the browser](https://humantest-reports.amalabaev.chatgpt.site/?lang=en). The browser keeps the selected files in the tab. |
| Ask an assistant to review a result | [Remote MCP guide](docs/mcp.md). Share only the evidence exports you select. The remote tools cannot run the app or access the database. |

**[Watch three 24-second clips](https://amalabaev.github.io/HumanTest/videos/?lang=en)** about missing checks, contacts saved despite HTTP 500, and a form that loses a field when you press Enter.

For desktop agents, [set up the local MCP bundle](distribution/registry/README.md) listed in the [MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.amalabaev%2Fhumantest/versions/0.3.0) or [run the isolated Docker example](docs/glama.md). [Explore the four tools on Glama](https://glama.ai/mcp/servers/amalabaev/HumanTest). Form submissions and direct SQLite reads start disabled.

## Install in a Codex project

Use a fresh test repository with Git, npm and Node.js 22.20+. Choose project scope if prompted.

```sh
npx skills add amalabaev/HumanTest --skill humantest -a codex
```

[![HumanTest finds a saved row despite HTTP 500, then checks eight submissions in SQLite and catches two wrong cities without resubmitting the form.](docs/media/humantest.gif)](https://amalabaev.github.io/HumanTest/?source=sqlite#annuaire)

**See the results in your browser.** [Switch from Click to Enter](https://amalabaev.github.io/HumanTest/?gesture=click#demo) to see one contact turn into two. In the [directory example](https://amalabaev.github.io/HumanTest/#annuaire), switch from Web to SQLite to reveal two wrong cities. The demo replays recorded tests. It never connects to your app.

### Run the example locally

From the same project folder, run the following commands. First use may download Playwright and headless Chromium. The runner needs no AI API key.

```sh
node .agents/skills/humantest/scripts/humantest.cjs setup --lang en
node .agents/skills/humantest/scripts/example.cjs --lang en
```

Open the printed `index.html` path. The disposable app deliberately saves two wrong cities. Expect **8 records found, 6 matching, 2 incorrect cities, 0 resubmissions**.

The example's `lookup.json` combines multiple stages. Use a single-run `report.json` from `check` or the [four public exports](https://humantest-reports.amalabaev.chatgpt.site/guide?lang=en) for report comparison.

<details>
<summary><b>Prefer one command after downloading the ZIP?</b> · Codex user install · Node.js 22.13+</summary>

Choose one installation method. For a user-wide install, extract the [portable ZIP](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-skill.zip). Run this in the folder containing `humantest`.

```sh
node humantest/scripts/install.cjs --demo --lang en
```

This installs the skill for your Codex user, prepares the browser and runs the same example. Omit `--demo` to skip the example. The installer preserves a different existing installation. [Installer options](README.en.md#install)

</details>

[Claude Code](docs/plugins.md#claude-code) · [GitHub Copilot CLI](docs/plugins.md#github-copilot-cli) · [Codex CLI](docs/plugins.md#codex-cli) · [Cursor](docs/plugins.md#cursor) · [Local MCP ZIP](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-mcp-local.zip)

## Compare reports offline

From a checkout of this repository, use Node.js 22.13+ to try the public examples. These commands need no package install, browser, API key or running test app.

```sh
node skills/humantest/scripts/humantest.cjs compare distribution/examples/library-after.json --from distribution/examples/library-before.json --same-scenario --out review
node skills/humantest/scripts/humantest.cjs audit distribution/examples/directory-500.json --json
```

Open `review/review.html`. The first command shows a change from six to eight verified trials. The second intentionally exits with code 1. All eight HTTP 500 responses left observable records, so retrying could create duplicates.

For your own checks, use `compare <after> --from <before>`. Only use `--same-scenario` if you confirmed the same form and workflow.

To prepare a file for sharing, choose **Export initial report (JSON)** in a single-run HTML report or run `node skills/humantest/scripts/humantest.cjs export path/to/report.json --out evidence.json`. Review it first. Keep raw reports and private checkpoints local. [Format, limits and exit codes](docs/mcp.md) · [21 examples with expected results](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-exemples-MCP-0.3.0.zip)

## Ask your agent

Start a trusted, disposable local app. In a new Codex chat, try this prompt.

> $humantest Check whether adding a contact creates exactly one record with the right values on click and Enter. You may create synthetic contacts in this disposable test app. Give me the HTML report and a Playwright regression test.

Start from a **project folder, local form URL or Playwright test**. No project-specific field map or SQL query is required. HumanTest looks for list pages, REST or GraphQL reads, browser storage and, with permission, a small test SQLite database.

> [!IMPORTANT]
> A normal check can submit up to eight times. Records stay in your app. Use an isolated test environment with no shared data, real accounts, payments or outbound messages. Keep private checkpoints and raw reports out of Git.

## What can go wrong after “Saved”?

| What the user sees | What HumanTest found in the example |
| --- | --- |
| [One press of Enter](https://amalabaev.github.io/HumanTest/#demo) | Two contacts appeared. Clicking saved one. |
| [HTTP 500](https://amalabaev.github.io/HumanTest/?source=sqlite#annuaire) | Both failed requests left a row. Retrying could create duplicates. |
| [“Book added”](https://amalabaev.github.io/HumanTest/#bibliotheque) | Two books lost the publisher. The same exported test failed before the fix and passed after it. |
| [Two rows before restart](https://amalabaev.github.io/HumanTest/examples/en/restart/index.html) | Both survived on disk. Neither survived in the temporary table. |

A missing field or conflicting read can leave a result **partial**. The report identifies the source and time of each observation. Use a private checkpoint to check the same records later without submitting again.

[CLI guide](README.en.md) · [How discovery works](skills/humantest/references/discovery.md) · [Evidence levels](skills/humantest/references/persistence.md) · [Measurements](docs/mesures.json) · [Privacy](PRIVACY.md) · [MIT license](LICENSE)

**Found a case we missed?** [Report it in English or French](https://github.com/amalabaev/HumanTest/issues/new?template=bug_report.md) with a minimal example using invented data.

