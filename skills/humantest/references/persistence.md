# Persistence checks and evidence limits

Use the strongest authorized source the app exposes. State both what was found and how the reader could have missed a record.

## Reading the report

| Evidence | Supported statement | Still open |
| --- | --- | --- |
| Click, submit or HTTP 2xx | The interaction or response was observed | Whether any data was saved |
| Success toast, mutation echo, session storage | A transient acknowledgement or value was present | Independent storage |
| Detail view with matching fields | This visible record matched | Other records with the same probe |
| Complete REST, GraphQL or HTML list | The visible collection held the reported number of matches | Hidden filtering, future changes and server restart |
| localStorage or IndexedDB after leaving the page | The value survived leaving the form in the same browser profile | Another device, browser restart or server durability |
| Authorized SQLite read | The test database exposed the matched fields through a separate read-only connection | Later changes, business identity, replicas and process restart |
| Recheck after an actual restart | The regenerated probes were recovered or missing at that specific time | Indefinite durability |

The default observation budget per gesture is 3,200 ms with a 640 ms quiet period. Stable positive evidence requires repeated independent reads. Each trial uses a new isolated profile. A visible exact match can still be an update to an existing row. Explain that limitation where the app might replace data.

## Fresh session and explicit restart

By default, if two or more server or database trials have repeatable collection evidence, HumanTest attempts to check them together again in a fresh session after the series. This includes attributable wrong values and duplicates. It can also follow an initially unseen marker when a single accepted write transmitted it and the complete linked collection was readable. The optional `--quick` skips this automatic cross-check.

Use `freshSession` in the compact summary or `runs[0].followUp` in the full report. Count trials, not rows. Two duplicate rows under a single marker count as one visible trial.

- `attempts` counts candidates, `unavailable` those without a usable follow-up result. Initial report coverage may be larger. For a separate `recheck` the denominator is the original number of trials.
- `visible` includes attributable records whose values, identity or number differ. `found` counts a single conforming record per trial, with the same ID when the initial lookup provided one. `partialRecords` counts markers with fields still hidden. `initial: "observed"` means fields were hidden from the first view.
- `exceptions` includes resolved discrepancies. With `initial: "wrong-value"`, an outcome of `changed` still differs from the intended input. It cannot say when a change occurred. With `initial: "unseen"`, `missing` means the record remains unseen. The result stays partial.

A later write can displace an earlier one. If every HTTP record is inaccessible in a new session, session-specific visibility can explain it. A fresh session alone cannot establish process durability.

For an explicit later check, keep synthetic markers privately on the first run. For example, given an authorized app at a known URL and a matching project, use the following.

```sh
node "<ht>" check http://127.0.0.1:3000/contacts/new --project . --test-data --checkpoint --summary --out .humantest/before
```

Record how many attempts have saved checkpoints. If a real restart is requested and authorized, restart only the disposable service using its normal trusted procedure, preserving its database. Confirm that the same app is ready. Use the original route and the new port if necessary.

```sh
node "<ht>" recheck http://127.0.0.1:3000/contacts/new --project . --from .humantest/before --json --out .humantest/after
```

`recheck` does not submit or fill the form. It verifies the original intent and retrieves eligible records. A missing field, changed form, unavailable GraphQL query, unsafe read path or missing local scope can leave the result incomplete. It does not restore prior login state. Link `recheck.html` and compare attempts, matches, changes and missing probes. An empty checkpoint cannot recover an earlier failed submission. Browser-local probes cannot cross this session boundary. For compact output replace `--json` with `--summary`. Its `groups` array combines repeated trials only when their evidence agrees.

The private checkpoint contains synthetic markers, comparison digests and bounded relative paths. Use only an original, trusted local checkpoint and keep it outside source control. Keep the public reports separate. Avoid copying whole output directories into tickets.

An HTTP failure can follow a successful write. Check `httpErrors` and `retryRisk` before considering another submission. `writes` counts browser-observed requests. A dropped transport connection can produce more server receipts. `error-with-records` means a stable independent read revealed a defect despite an error. A matching record can justify a read-only recheck even if the overall command is partial. Use `demo erreur` for an isolated example.

## Optional SQLite verification

Use only when inspecting the local test data is authorized. Supply the application folder, never a database URL, arbitrary filename, connection secret or SQL.

```sh
node "<ht>" plan . --sqlite --json
node "<ht>" check . --sqlite --test-data --summary --checkpoint --out .humantest/sql-before
node "<ht>" recheck . --sqlite --from .humantest/sql-before --out .humantest/sql-after
```

With a known URL, use that target followed by `--project . --sqlite`. The runner searches conventional folders for one small, explicitly test-scoped file such as `inventory.test.sqlite` or `tests/records.db`. It ignores unmarked live databases and declines ambiguity, links, unsupported structures and incomplete sidecar sets. Leave user files in place. Never rename or move a database to force discovery.

A separate read-only SQLite connection searches for the synthetic marker, checks the baseline and maps eligible columns. The read is bounded to 8 MiB per database, 10,000 candidate rows and 16 hits. This is an additional requested source. An absent, inaccessible, unsupported or ambiguous database cannot silently yield a successful SQLite claim. A visible API conflict matters even when the database is readable. SQLite may coordinate access through existing WAL sidecars. Use an isolated test copy.

The compact report exposes `tableGrowth` as `one`, `none` or `more`. An exact marker and no growth can indicate replacement. Several new rows may come from concurrent activity. Only multiple records attributed to this probe establish a duplicate. Absolute table sizes and unrelated primary keys remain private.

## First database lookup after a web check

An initial web check can leave data hidden. To avoid creating test records twice, include `--checkpoint` on that first run and keep the private file local. `checkpoints` counts eligible same-source readbacks. `lookupMarkers` separately counts transmitted synthetic markers that can be compared against the original intent later. These markers do not grant database access.

```sh
node "<ht>" check . --test-data --checkpoint --summary --out .humantest/web
```

If a first read of this project's disposable SQLite database is subsequently authorized, use the same target and scope.

```sh
node "<ht>" recheck . --from .humantest/web --sqlite --json --out .humantest/lookup
```

With `lookup: true` the initial web verdict is in `prior`. The runner regenerates the synthetic intent from the same form and searches the selected database twice without submitting. No original database identifier or table-size baseline exists. Report what is visible now. A missing marker, an ambiguous table or different readings cannot establish loss. Compare the original HTTP result separately, including any error that could prompt an unsafe retry. Keep an initial failure visible even if the later data matches.

The standalone `demo restart` controls its own services, compares a disk-backed table and a temporary table, stops both processes and starts new ones. It does not restart the user's application.

