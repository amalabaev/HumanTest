# Use HumanTest in your coding agent

[Explore the demo](https://amalabaev.github.io/HumanTest/) or pick **one** installation below. If your agent already has the [standalone skill](../skills/humantest/SKILL.md), you can keep using it. Both packages run the same checks.

Use Node.js 22.13+ with npm on the machine running your disposable test app. The first run may need to download Playwright Core and headless Chromium. Use synthetic data only. A localhost app can still write to a shared backend.

## Install from GitHub

`humantest-tools` is the one-plugin catalog in this repository. These commands follow the default branch. To use a reviewed checkout instead, replace `amalabaev/HumanTest` with `./HumanTest` from its parent directory.

### Claude Code

```sh
claude plugin install humantest --marketplace amalabaev/HumanTest
```

In a fresh session, type `/humantest:humantest` to invoke the skill.

### GitHub Copilot CLI

```sh
copilot plugin marketplace add amalabaev/HumanTest
copilot plugin install humantest@humantest-tools
```

### Codex CLI

```sh
codex plugin marketplace add amalabaev/HumanTest
codex plugin add humantest@humantest-tools
```

The [OpenAI manifest](../plugin.json) requests [local execution](https://developers.openai.com/plugins/deploy/desktop-only) because the runner needs access to your app and browser.

### Cursor

From the project you want to test, use the installer from a separate HumanTest checkout. Adjust the source path to your checkout.

```sh
node ../HumanTest/skills/humantest/scripts/install.cjs --skills-dir .cursor/skills --files-only --lang en
```

This places the skill in [Cursor's project skills folder](https://cursor.com/docs/context/skills). The first run still needs runtime setup.

## Try the bundled example

Open a new local session and ask your agent to run the example.

> Use HumanTest to run its bundled disposable example in English. Show me which two records have the wrong city and give me the path to the HTML report.

Expect eight records, six matching cities and two incorrect ones. HumanTest rechecks the same records in SQLite without submitting the form again.

## Verification

We tested local installs in isolated Windows profiles with Claude Code 2.1.358, Copilot CLI 1.0.129 and Codex CLI 0.180.0-alpha.5.1. The runner's `doctor` check passed for all three and for the Cursor folder. The example passed from the Codex plugin cache. Testing covered the files and CLIs. Cursor's editor, the ChatGPT desktop UI and third-party directory reviews remain unverified.

The [portable manifest](../plugin.json) follows [Agent Plugins 1.0](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json). The [Claude Code catalog](../.claude-plugin/marketplace.json) points to the same skill. See the [Claude Code](https://code.claude.com/docs/en/plugins/create-marketplace), [Copilot CLI](https://docs.github.com/en/copilot/reference/cli-plugin-reference) and [OpenAI](https://developers.openai.com/plugins/build/plugins) references.
