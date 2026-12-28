# HumanTest Local · MCP bundle

[Download the MCPB](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-mcp-local.mcpb) · [SHA-256](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-mcp-local.mcpb.sha256) · [Installation en français](INSTALL.md#français) · [Privacy](../../PRIVACY.md)

The [official MCP Registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.amalabaev%2Fhumantest/versions/0.3.0) lists this package as `io.github.amalabaev/humantest` version `0.3.0`.

Use a local desktop agent to check which records survive a form submission.
HumanTest compares clicking, typing and pressing Enter, then reads the saved
records back. The server runs over stdio on your computer. There is no remote
MCP service in this bundle.

## Set up a test

1. Use **Node.js 22.13 or later with npm** and an MCPB client with a compatible
   Node runtime. If your client only accepts stdio commands, use the [manual
   installation guide](../../docs/mcp-local.en.md).
2. Prepare the browser once under the same operating system account as your
   client. Extract a copy of the MCPB as a ZIP or use the
   [local runner ZIP](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-mcp-local.zip).
   Open a terminal in the folder containing `humantest.cjs`. Setup may download
   Playwright Core and Chromium. Check that the second command returns `"ok": true`.

   ```sh
   node humantest.cjs setup
   node humantest.cjs doctor --json
   ```

3. Start an isolated, disposable test app with synthetic data. Disconnect shared
   databases, payment, messaging and production integrations. A local URL can
   still reach live services.
4. Open the original MCPB in your client. Check these four settings and restart
   the server after any change.

| Setting | Initial value | Effect |
| --- | --- | --- |
| Disposable test project | Required | Select one trusted project folder. The server can inspect its sources. |
| Form URL | `auto` | Discover a single form or enter its loopback URL, e.g. `http://127.0.0.1:3000/new`. |
| Allow synthetic submissions | Off | Enables form submissions for **all plans** on this server. |
| Allow test SQLite reads | Off | Allows explicit readback from one identified test database inside the project. |

Ask your agent for a preview.

> Use `plan_form_check`. Show me the gestures, attempt count and permissions. Wait for my approval.

Preview saves a private plan for ten minutes. To create synthetic records, enable
submissions, restart, preview and approve a plan. Use `start_form_check` with the
plan ID and poll `get_check_result` with the returned run ID. Records remain in
the test app. If a request fails, use `recheck_records` before trying another
submission. Turn permissions off again after testing.

The server stores private state in `~/.humantest/mcp`. Keep raw reports,
checkpoints and database files local. Your assistant receives summaries and
IDs. See [the SQLite walkthrough](../../docs/mcp-local.en.md#try-the-sqlite-example)
for a full test using a disposable directory. In the bundle settings, use the
printed project path and URL instead of command-line flags.

## Reproduce the release

From a checkout containing this directory, use Node.js 22.13+, npm and
Python 3.11+. Run these commands from the repository root.

```sh
npm ci --ignore-scripts
npm run build:local
python -B distribution/registry/pack.py
python -B distribution/registry/pack.py --verify
python -B distribution/registry/test_bundle.py
```

The [generator](pack.py) writes the bundle, its SHA-256 file and
`server.json` under `artifacts/registry/`. It selects a fixed list of files,
checks the runner and notices against the source tree, fixes ZIP timestamps
and refuses to replace differing outputs. The verification command compares
all three files against a fresh build without writing. None of these commands
publishes anything.

The optional browser test uses the upstream MCPB validator and configuration
resolver, the MCP SDK and a temporary SQLite app. Install the validator
separately under the ignored output folder. Prepare Chromium as above, then run:

```sh
npm install --prefix artifacts/registry/validate --ignore-scripts --no-save --no-package-lock --no-audit --no-fund @anthropic-ai/mcpb@2.1.2
python -B distribution/registry/test_bundle.py --live
```

The test checks that the client requires a project and that the default
configuration refuses writes. It then enables submissions on the temporary
app, checks eight attempts, restarts with only SQLite reads enabled and
expects six matches with zero repeat submissions.

The [MCP Registry package format](https://modelcontextprotocol.io/registry/package-types)
uses the exact release URL and checksum. After the artifact is public, the
[publisher CLI](https://modelcontextprotocol.io/registry/quickstart) can validate
the public metadata online with `mcp-publisher validate artifacts/registry/server.json`.
Validation sends that record to the registry. It does not publish it.
