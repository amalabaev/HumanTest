# <img src="skills/humantest/assets/humantest.svg" width="35" height="35" alt=""> HumanTest

**Did your web form actually save the right data?** HumanTest is a skill for coding agents and a local Playwright CLI. It tries four ways to submit a form, finds where to read the data back and compares what you typed with what the app stored.

[![Beta 2](docs/media/version.svg)](https://github.com/amalabaev/HumanTest/releases/tag/v0.2.0-beta.2)
[![Tests on Windows](docs/media/tests.svg)](docs/validation.md#beta-2)
[![Node.js minimum](docs/media/node.svg)](README.en.md#install)
[![Agent Skills](docs/media/agents.svg)](docs/plugins.md)
[![MIT license](docs/media/license.svg)](LICENSE)

### [Try the interactive demo](https://amalabaev.github.io/HumanTest/) · [Download the skill](https://github.com/amalabaev/HumanTest/releases/download/v0.2.0-beta.2/HumanTest-0.2.0-skill.zip) · [Français](README.fr.md)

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

<details>
<summary><b>Prefer one command after downloading the ZIP?</b> · Codex user install · Node.js 22.13+</summary>

Choose one installation method. For a user-wide install, extract the [portable ZIP](https://github.com/amalabaev/HumanTest/releases/download/v0.2.0-beta.2/HumanTest-0.2.0-skill.zip). Run this in the folder containing `humantest`.

```sh
node humantest/scripts/install.cjs --demo --lang en
```

This installs the skill for your Codex user, prepares the browser and runs the same example. Omit `--demo` to skip the example. The installer preserves a different existing installation. [Installer options](README.en.md#install)

</details>

[Claude Code](docs/plugins.md#claude-code) · [GitHub Copilot CLI](docs/plugins.md#github-copilot-cli) · [Codex CLI](docs/plugins.md#codex-cli) · [Cursor](docs/plugins.md#cursor) · [Offline demo kit](https://github.com/amalabaev/HumanTest/releases/download/v0.2.0-beta.2/HumanTest-0.2.0-kit.zip)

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

