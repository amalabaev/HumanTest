# Test a form with the local MCP server

[Français](mcp-local.md) · HumanTest 0.3.0 · Node.js 22.13+ and npm

Your agent starts HumanTest on your machine over `stdio` without opening an MCP port. You choose the app and permissions at startup.

**Start a trusted, disposable test app.** Even on `localhost`, disable integrations with shared databases and messaging services. Synthetic records stay in the app.

## Prepare the runner

If you have [HumanTest-0.3.0-mcp-local.zip](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-mcp-local.zip), extract all files and open a terminal in the folder containing `mcp-local.cjs`. If building from source, run this block from the repository root.

```sh
npm ci --ignore-scripts
npm run build:local
cd artifacts/mcp
```

Prepare the runner for either installation. `setup` may download Playwright Core and Chromium.

```sh
node humantest.cjs setup
node humantest.cjs doctor --json
node mcp-local.cjs --help
```

Check that `doctor` returns `"ok": true`. Run your MCP client under the same operating system account.

## Connect your agent with submissions disabled

**Codex CLI** adds the server to your global profile. Adapt the absolute paths and choose an available server name.

```sh
codex mcp add humantest-local -- node "/opt/HumanTest/mcp-local.cjs" --project "/work/test-directory"
codex mcp get humantest-local
```

A **stdio client** that supports `mcpServers` can target a URL alone. The ZIP also includes `mcp.example.json` for project discovery.

```json
{
  "mcpServers": {
    "humantest-local": {
      "command": "node",
      "args": ["/opt/HumanTest/mcp-local.cjs", "--url", "http://127.0.0.1:3000/contacts/new"]
    }
  }
}
```

On Windows, you can use `C:/Tools/HumanTest/mcp-local.cjs`. If your client cannot find `node`, use its absolute path.

| Startup arguments               | Scope                                                                                                 |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--project DIRECTORY`           | Discovers the page in the project sources. With no target, the working directory becomes the project. |
| `--url URL`                     | No project access. HTTP or HTTPS on `localhost`, `127.0.0.1` or `[::1]` only.                         |
| `--project DIRECTORY --url URL` | Selects the page and uses the project to discover possible read paths.                                |

## Run one check

Open a new session and ask your agent for a preview.

> Use `plan_form_check`. Show me the `planId`, field categories, gestures, number of attempts and permissions. Wait for my approval before submitting anything.

| Tool               | Arguments        | Result                                                                                       |
| ------------------ | ---------------- | -------------------------------------------------------------------------------------------- |
| `plan_form_check`  | `{}`             | Inspects without submitting. If `available` is `true`, the `planId` is valid for 10 minutes. |
| `start_form_check` | `{"planId":"…"}` | Starts submissions and returns a `runId`. At most one run per plan.                          |
| `get_check_result` | `{"runId":"…"}`  | Reads local results. Poll every few seconds while the status is `running`.                   |
| `recheck_records`  | `{"runId":"…"}`  | Checks eligible records in a fresh web session without resubmitting.                         |

Replace `…` with the returned identifier. HumanTest tests each supported gesture twice, for up to eight attempts. A duplication bug can create more records.

**To allow submissions**, append `--allow-test-data` to the startup arguments and restart the server. With Codex, run `codex mcp remove humantest-local`, repeat `add` with the flag at the end and open a new session. This permission covers all plans on the server. Remove it after the test and close the sessions that used it.

> Start only my approved plan `<planId>`. Give me the `runId`, wait for the result and distinguish issues from incomplete tests. Do not resubmit.

`completed` means a report is available. Read `review.decision` for the verdict (`verified`, `issue` or `incomplete`).

Before each attempt, the runner checks the form target and submit action. A detected change can invalidate the plan or stop the run with `summary.status: partial`. Review previous attempts before approving another plan. A change in JavaScript can go undetected when the visible form and its DOM remain identical.

A run can continue after a disconnect. Resume with `get_check_result` and your `runId`, keeping the same version, project, URL and storage. If you see `uncertain` or an HTTP error, inspect existing records before starting another run.

## Try the SQLite example

From the runner folder, start this temporary contact directory. Leave the terminal open.

```sh
node humantest.cjs serve sqlite --json
```

1. Configure a temporary server with `--project "<testProject>" --url "<url>" --allow-test-data`. Replace both placeholders with the values in the printed JSON.
2. Preview and approve a plan, start it and get the result. The app hides its list, leaving all eight web checks incomplete.
3. Replace only `--allow-test-data` with `--allow-test-sqlite`, then restart the MCP server. Call `recheck_records` with `{"runId":"…","sqlite":true}`.
4. Check for eight visible records (`visible`) and six matches (`found`). Both attempts using Enter in a field (`enter-field`) saved the wrong city.
5. Remove the temporary configuration and stop the demo with `Ctrl+C`.

SQLite requires a project and a clearly identifiable test database, such as `directory.test.sqlite`. This first lookup checks the values currently stored. Table growth during the check remains unknown.

## Reports and troubleshooting

To examine the initial run in the comparator, choose **Export initial report (JSON)** in the HTML report. A separate SQLite recheck stays local.

The default report is `~/.humantest/mcp/<runId>/claim/check/report.html`. The adjacent `report.json` contains the initial results. Keep `checkpoint.private.json` on your machine. The client receives summaries and identifiers, which may appear in the conversation. You can delete the `<runId>` directory after the run and any follow-up checks are complete.

| Signal                                     | Action                                                                                                          |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `target-unavailable` or `available: false` | Check that the app is running, specify `--url` and inspect `reason` if present.                                 |
| `plan-expired` or `plan-changed`           | Inspect the form again before approving a new plan.                                                             |
| `writes-disabled` or `sqlite-disabled`     | Check startup permissions. A tool call cannot expand them.                                                      |
| `no-markers`                               | No records qualify for that method. If `lookupMarkers` is positive, an authorized SQLite lookup may still help. |
| Storage refused                            | Set `HUMANTEST_MCP_HOME` to a private directory separate from the project, with no symlinks or junctions.       |
