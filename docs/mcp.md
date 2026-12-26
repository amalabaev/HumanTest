# HumanTest MCP

[Français](#français) · [Compare reports](https://humantest-reports.amalabaev.chatgpt.site/?lang=en) · [Video](https://humantest-reports.amalabaev.chatgpt.site/demo?lang=en) · [Local server](mcp-local.en.md)

## English

**Check a saved result.** The [remote service](https://humantest-reports.amalabaev.chatgpt.site/guide?lang=en) reads one or two selected HumanTest evidence exports. It can explain a wrong field, compare a fix with a baseline and warn about a risky retry. It has no project, browser, SQL or form-submission tools.

**Run a new test.** Use the [local server](mcp-local.en.md) with your disposable app. It uses stdio and has separate startup permissions for submitting synthetic records and reading a test SQLite database. No remote connection is required.

### Prepare a file

Open a 0.3 single-run `report.html` and choose **Export initial report (JSON)**. The directory demo uses `web.html`. A separate SQLite recheck is outside this export. Review the downloaded JSON before sharing it.

From a checkout with Node.js 22.13+, point the bundled CLI at an existing single-run report from 0.2.0 or 0.3.0. You can also give the directory that contains `report.json`. Use new output paths. No setup or browser is needed for these operations.

```sh
node skills/humantest/scripts/humantest.cjs export .humantest/before/report.json --out before.json
node skills/humantest/scripts/humantest.cjs export .humantest/after/report.json --out after.json
node skills/humantest/scripts/humantest.cjs audit after.json --json
node skills/humantest/scripts/humantest.cjs compare after.json --from before.json --same-scenario --out review
```

Open `review/review.html` or use `review/review.json`. Leave out `--same-scenario` until the user confirms both runs exercised the same form and workflow. An export omits the form URL and cannot establish that fact.

The CLI reads local reports up to 2 MiB and exports up to 512 KiB. Only [evidence-v1](https://humantest-reports.amalabaev.chatgpt.site/evidence.schema.json) exports are accepted in the browser and by the remote service. The parser also checks repeated keys, trial numbering, cross-references and read counts. A transaction log, private checkpoint, recheck report, multi-application gallery or review summary cannot replace the original run.

| Review result | Exit | Meaning |
| --- | --- | --- |
| `verified` | 0 | The observed checks are supported by the evidence. |
| `fixed` | 0 | The previous issue was absent in the comparable trials. |
| `issue` | 1 | The current report demonstrates a problem. |
| `regression` | 1 | A previously conforming trial now demonstrates a problem. |
| `incomplete` | 2 | A conclusion needs more evidence, comparable coverage or confirmation. |
| Input or runtime error | 3 | Correct the input or environment. |

These exit codes apply to `audit` and `compare`. Results concern the observed fields and time window. The tool cannot authenticate an export or prove persistence after a server restart.

### Ask a connected assistant

Attach only the export you reviewed. Try the [initial library file](https://humantest-reports.amalabaev.chatgpt.site/examples/library-before.json) and the [shorter run](https://humantest-reports.amalabaev.chatgpt.site/examples/library-reduced.json).

> These are the same form and scenario. Use the first file as the baseline. Did the new run repeat both trials that lost the publisher? Can I close the issue?

The correct result is `incomplete`. Both Enter-in-field attempts are absent. Repeat with the [corrected file](https://humantest-reports.amalabaev.chatgpt.site/examples/library-after.json) for `fixed`. In the [HTTP 500 example](https://humantest-reports.amalabaev.chatgpt.site/examples/directory-500.json), check existing records before retrying.

| Tool | Arguments | Result |
| --- | --- | --- |
| `audit_save_evidence` | `file` | Verified, incomplete and failing trials, field categories and retry risks. |
| `compare_save_evidence` | `before`, `after`, `sameScenario` | Before and after counts, per-trial changes, coverage gaps and a decision. |

Both servers return a text summary and machine-readable fields. Clients can request French with `_meta: { "openai/locale": "fr-FR" }` on the tool call. With no language preference, the summary is in English. The structured result uses the same field names and status codes in both cases.

The public Streamable HTTP endpoint is `https://humantest-reports.amalabaev.chatgpt.site/api/mcp`. It uses no account or API key. A client needs to support ChatGPT file parameters to turn a user selection into a temporary download reference. A client that supports only ordinary MCP JSON cannot send a local path and expect the server to open it. There is no general-purpose URL downloader. The four bundled examples can be referenced by their exact site URLs with a sample file ID.

For private results, use the CLI or the [browser](https://humantest-reports.amalabaev.chatgpt.site/?lang=en). In the browser the calculation stays in the tab. When you attach a file in a chat it leaves your device. The service processes the chosen exports in memory for the request. Keep credentials, original reports, checkpoints, source and datasets local. See [privacy](https://humantest-reports.amalabaev.chatgpt.site/privacy?lang=en) and [terms](https://humantest-reports.amalabaev.chatgpt.site/terms?lang=en).

## Français

**Pour vérifier une correction**, ouvre le `report.html` d’une campagne 0.3 et clique sur **Exporter le bilan initial (JSON)**. La démo de l’annuaire utilise `web.html`. Une relecture SQLite distincte reste locale. Pour les rapports 0.2, utilise la commande `export`.

Relis les fichiers. Ouvre-les dans le [comparateur](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr) ou utilise [les commandes hors ligne](../README.fr.md#vérifier-une-correction). Choisis le rapport initial, puis celui obtenu après modification. Confirme que les deux campagnes concernent le même parcours. Le fichier ne contient pas l’URL du formulaire.

**Pour poser la question à un assistant connecté**, joins uniquement les exports que tu as relus et choisis. Le service distant traite un ou deux exports `humantest/evidence-v1` de 512 Kio maximum chacun. Un client compatible doit prendre en charge les pièces jointes. Les fichiers envoyés dans une conversation quittent ton appareil. Le [comparateur dans le navigateur](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr) effectue le calcul dans l’onglet. [Confidentialité](https://humantest-reports.amalabaev.chatgpt.site/privacy?lang=fr) · [Conditions](https://humantest-reports.amalabaev.chatgpt.site/terms?lang=fr)

> Ces deux exports concernent le même formulaire et le même scénario. Le premier sert de référence. Compare les gestes et les champs. Est-ce qu’on peut clôturer le bug de l’éditeur ?

Avec [l’export initial](https://humantest-reports.amalabaev.chatgpt.site/examples/library-before.json) et [la simulation à six essais](https://humantest-reports.amalabaev.chatgpt.site/examples/library-reduced.json), il manque les deux essais qui échouaient. La correction est indéterminée. Avec [le vrai correctif](https://humantest-reports.amalabaev.chatgpt.site/examples/library-after.json), les huit essais sont conformes. Dans [l’exemple HTTP 500](https://humantest-reports.amalabaev.chatgpt.site/examples/directory-500.json), vérifie les fiches déjà présentes avant de réessayer.

| Commande ou outil | Fonction |
| --- | --- |
| `audit` ou `audit_save_evidence` | Identifie les anomalies, les champs masqués, les preuves incomplètes et le risque de doublon. |
| `compare` ou `compare_save_evidence` | Aligne les essais par geste et répétition. Signale les différences de couverture, de source ou de délai. |

Les codes de sortie de ces deux commandes valent 0 pour une vérification ou correction observée, 1 pour une anomalie ou régression, 2 quand les preuves ne suffisent pas et 3 en cas d’erreur d’utilisation. La conclusion porte sur les observations disponibles. Elle n’authentifie pas le rapport et ne garantit pas la persistance après redémarrage.

**Pour réaliser un nouveau test**, suis le [guide du MCP local](mcp-local.md). L’agent peut préparer un plan, lancer une campagne autorisée, récupérer son résultat et relire les données sans autre soumission. Le serveur distant ne peut pas agir sur l’application ou interroger sa base.

**Adresse du MCP distant** · `https://humantest-reports.amalabaev.chatgpt.site/api/mcp`

Pour recevoir les résumés en français avec un client MCP, indique `_meta: { "openai/locale": "fr-FR" }` dans la requête d’outil. Les deux serveurs conservent les mêmes noms de champs et codes de résultat dans les données structurées.

Le point d’accès utilise Streamable HTTP, sans clé API. Les pièces jointes doivent être transmises par un client compatible avec les paramètres de fichier de ChatGPT. Un chemin du disque ou une URL arbitraire ne convient pas. Si ton client ne sait pas joindre de fichier, utilise le comparateur dans l’onglet ou la ligne de commande. La présence d’un serveur public ne signifie pas que le plugin figure déjà dans un catalogue.

## Build and verify

The remote bundle contains the comparator, SDK, explorer and example exports. The build rejects imports of the local browser runner, CLI and project discovery code. The development SDK and build tools stay outside the portable skill.

```sh
npm ci --ignore-scripts
npm run build:mcp
npm run test:openai
npm run mcp:remote
```

In a second terminal run one of the following checks. Each verifies both MCP protocols and uses the four bundled examples. The live check contacts the public service. It never scans your project or uploads a local report.

```sh
node tools/check-remote.cjs http://127.0.0.1:8787/api/mcp
node tools/check-remote.cjs https://humantest-reports.amalabaev.chatgpt.site/api/mcp
```

The standalone server defaults to `127.0.0.1:8787`. Set `HOST` and `PORT` as needed. An external binding requires `HUMANTEST_PUBLIC_ORIGIN` set to the canonical HTTPS origin and a TLS reverse proxy preserving the public Host. The Worker entry is `artifacts/mcp/worker.mjs`. The Site integration uses `/mcp`. Generic remote clients use `/api/mcp`. The published Site and its private owner integration are separate from a public plugin directory listing.

The service accepts stateless JSON responses using MCP 2026-07-28 and the 2025-11-25 compatibility transport. To verify a hostname, set `HUMANTEST_OPENAI_CHALLENGE` to the public verification string at build time. Never set it to a secret. See [packaging for OpenAI](../distribution/openai/README.md) and [test procedures](validation.md).
