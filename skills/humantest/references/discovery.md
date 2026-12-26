# Discovery and troubleshooting

Run `node "<ht>" help` to see exact flags. Resolve `<ht>` to the bundled script. Keep the shell in the corresponding project.

## Choose the smallest reliable scope

| Available evidence | Command after `node "<ht>"` |
| --- | --- |
| Known form and project | `plan http://localhost:3000/books/new --project . --json` |
| Form URL only | `plan http://localhost:3000/books/new --json` |
| Local project, running server | `plan . --json` |
| Local project with unclear origin | `inspect .` then `plan . --base http://127.0.0.1:3000 --json` if only the port is missing |
| Existing Playwright scenario | `spec tests/create.spec.ts` then `plan tests/create.spec.ts --test-index 0 --project . --json` |
| More than one form | Add one-based `--form-index 2` or a unique `--form "form#inventory"` |
| Several submission controls | Add a unique `--submit "button#add"` |
| Separate authorized local API | Add its exact origin with `--api-origin http://127.0.0.1:4000` after verifying isolation |

Replace `plan` with `check`, preserving target and scope. Remove `--json` when using `--summary` alone. Add `--test-data` only for authorized synthetic writes. Never infer permission for another service or a real account.

## Project clues

`inspect` returns local origins, candidate pages, collection hints and test files, with source locations. Treat its output as private. The static scan can use literal Playwright or Cypress settings, explicit development ports, client HTTP reads, file routes, some Express, Fastify, Hono, Next.js and SvelteKit routes, and relative collection GETs in `openapi.json` or `swagger.json`. It imports no application code. It never loads secrets, executes a startup script or scans ports.

Simple direct GET decorators on Flask and FastAPI applications can provide additional read hints. The detector recognizes a narrow subset of common Python entry points, including literal FastAPI metadata and disabled documentation or Flask static serving. It skips dynamic routes, routers, blueprints and ambiguous prefixes. No Python interpreter is required for discovery.

Ambiguous or truncated scans need a specific form URL. Prefer an actual running app address already supplied by the developer or its trusted local startup output. Use the most specific project folder that contains the relevant frontend and read routes. The scan is bounded to 512 files and 8 MiB, with 192 KiB per file. It skips symlinks, common build outputs, private environment files and dependency trees. Large applications often work better via a URL with `--project`.

## Learning what to read

When a strong project clue points to a different origin, the runner omits static read hints for an explicit URL. The same port on `localhost` and `127.0.0.1` still produces two origins. Check `inspect`, choose the app's actual origin and narrow `--project` to the relevant subfolder when possible. Continue using observed web reads if the project remains ambiguous.

- A separate, unarmed browser can visit one clearly related list link before any input. Explicit creation links or dialogs can lead to the form itself. An unrelated category list need not be the collection being saved.
- The runner correlates synthetic inputs with the actual write, normal navigation, observed collection reads and current project hints. It can use a matching collection link in the page or creation response. It can try a GET of the exact submitted resource. A returned ID or success message alone proves no save.
- The scanner retains up to 64 distinct read paths. The runner selects matching resources after the write and limits the initial set to seven read targets. For example, a declared `/api/tickets/list.json` can match a submission to `/api/tickets/save`. Resource names are case-sensitive.
- A description-only OpenAPI GET is insufficient. The HTTP 200 schema must expose a collection. A literal array or an envelope with a supported array property can establish the expected shape. Continue with observed application reads if the schema is incomplete.
- A GraphQL read must be a supported query seen in this isolated app. Only the read can be repeated. The runner never replays the mutation to verify it.
- HTML tables and lists are reloaded independently with scripts disabled. When a submit redirects back to the catalogue with a query, the runner can also revisit the unfiltered document it actually saw earlier at the same origin and path. It never removes parameters to invent URLs. A client-rendered toast has no evidentiary weight.
- A paginated collection requires coherent evidence of completeness. The reader can follow bounded explicit next links on the same collection. It refuses to invent IDs, guess page numbers or silently combine unrelated records.
- The runner may join a short list row to its detail only with a matching, unambiguous identity. A complete list can supply an explicit `links.self` or `_links.self` for the row carrying the marker. The ID must agree with the direct local child URL. A single detail cannot establish uniqueness across a collection.

## Resolve a partial result

| Result or symptom | Useful next action |
| --- | --- |
| No reliable origin or page | Use the actual local form URL. Keep `--project .` for matching static reads. |
| No form | Check that the app is running and the intended creation view is open. Increase `--action-ms 9000` for a slow page. |
| Filtered, hidden fields, single detail | Look for the full collection in the existing app. If authorized, use a [first SQLite lookup](persistence.md#first-database-lookup-after-a-web-check) on the existing markers. |
| Unseen or unfinished | Check the server's normal processing time. A longer run, for example `--wait-ms 6500 --settle-ms 2500`, creates new records. Prefer `recheck` for records already captured. |
| Blocked origin | Verify the local API and authorization. Leave external or sensitive services blocked. |
| Two signals, one row | Report repeated sending separately. Test the same gesture on an isolated system where side effects can be observed. |
| Unexpected disagreement | Inspect both the API and SQLite observations, if available. Do not discard one to obtain a green result. |

## Operational limits

Use trusted HTTP(S) test apps on `localhost`, `127.0.0.1` or `[::1]`. The browser guard limits navigation and blocks undeclared origins, WebSockets and service workers. It is a precaution for trusted applications. Servers can still make outbound calls, and a poorly designed GET or GraphQL query can have side effects. Use an isolated environment.

Accounts, payments, outbound communications, file uploads, destructive actions, arbitrary iframes, closed shadow roots, complex widgets, multistep flows and editing existing records are outside the intended scope. A skipped gesture describes coverage. It does not diagnose a defect in the app.

