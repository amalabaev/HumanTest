# Tester un formulaire avec le serveur MCP local

[English](mcp-local.en.md) · HumanTest 0.3.0 · Node.js 22.13+ et npm

Ton agent lance HumanTest sur ta machine via `stdio`, sans ouvrir de port MCP. Tu choisis l’application et les permissions au démarrage.

**Lance une application de test isolée.** Même sur `localhost`, désactive les intégrations avec les bases partagées et les messageries. Les fiches fictives créées restent dans l’application.

## Préparer le moteur

Si tu as [HumanTest-0.3.0-mcp-local.zip](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-mcp-local.zip), extrais tous les fichiers et ouvre un terminal dans le dossier contenant `mcp-local.cjs`. Pour compiler depuis les sources, exécute ce bloc à la racine du dépôt.

```sh
npm ci --ignore-scripts
npm run build:local
cd artifacts/mcp
```

Dans les deux cas, prépare le moteur. `setup` peut télécharger Playwright Core et Chromium.

```sh
node humantest.cjs setup
node humantest.cjs doctor --json
node mcp-local.cjs --help
```

Vérifie que `doctor` renvoie `"ok": true`. Lance ton client MCP avec le même compte système.

## Connecter ton agent sans autoriser d’envoi

**Codex CLI** ajoute le serveur à ton profil global. Adapte les chemins absolus et choisis un nom de serveur disponible.

```sh
codex mcp add humantest-local -- node "/opt/HumanTest/mcp-local.cjs" --project "/work/annuaire-test"
codex mcp get humantest-local
```

Avec un **client stdio** compatible `mcpServers`, tu peux cibler uniquement une URL. Le ZIP fournit aussi `mcp.example.json` pour la découverte dans un projet.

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

Sous Windows, tu peux écrire `C:/outils/HumanTest/mcp-local.cjs`. Si le client ne trouve pas `node`, indique son chemin absolu.

| Arguments de démarrage        | Périmètre                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `--project DOSSIER`           | Détection automatique de la page dans les sources. Sans cible, le dossier courant sert de projet. |
| `--url URL`                   | Aucune lecture du projet. HTTP ou HTTPS sur `localhost`, `127.0.0.1` ou `[::1]` uniquement.       |
| `--project DOSSIER --url URL` | Page imposée et recherche de sources de vérification dans le projet.                              |

## Contrôler une seule campagne

Dans une nouvelle session, demande un aperçu à ton agent.

> Utilise `plan_form_check`. Donne-moi le `planId`, les catégories de champs, les gestes, le nombre d’essais et les permissions. Attends mon accord avant tout envoi.

| Outil              | Arguments        | Résultat                                                                                             |
| ------------------ | ---------------- | ---------------------------------------------------------------------------------------------------- |
| `plan_form_check`  | `{}`             | Inspecte sans soumettre. Si `available` vaut `true`, le `planId` est valable 10 minutes.             |
| `start_form_check` | `{"planId":"…"}` | Lance les envois et renvoie un `runId`. Une seule campagne par plan.                                 |
| `get_check_result` | `{"runId":"…"}`  | Lit le bilan local. Répète cet appel toutes les quelques secondes tant que le statut vaut `running`. |
| `recheck_records`  | `{"runId":"…"}`  | Relit les fiches admissibles dans une nouvelle session web, sans nouvel envoi.                       |

Remplace `…` par l’identifiant fourni. Chaque geste retenu est testé deux fois, soit jusqu’à huit essais. Un défaut de duplication peut créer davantage de fiches.

**Pour autoriser les envois**, ajoute `--allow-test-data` aux arguments de démarrage et redémarre le serveur. Avec Codex, exécute `codex mcp remove humantest-local`, répète `add` avec cette option à la fin et ouvre une nouvelle session. La permission couvre tous les plans du serveur. Après le test, retire-la et ferme les sessions concernées.

> Lance uniquement le plan `<planId>` que j’ai validé. Donne-moi le `runId`, attends le résultat, puis distingue anomalies et essais incomplets. Ne relance aucun envoi.

`completed` indique qu’un bilan est disponible. Le verdict figure dans `review.decision` (`verified`, `issue` ou `incomplete`).

Le moteur vérifie la destination et la commande du formulaire avant chaque essai. Un changement détecté peut invalider le plan ou interrompre la campagne avec `summary.status: partial`. Vérifie les tentatives déjà effectuées avant de créer un nouveau plan. Un changement dans le code JavaScript peut échapper à ce contrôle si le formulaire reste identique à l’écran et dans le DOM.

Une campagne peut continuer après déconnexion. Reprends avec `get_check_result` et le `runId`, à version, projet, URL et stockage identiques. En cas de statut `uncertain` ou d’erreur HTTP, vérifie les fiches existantes avant tout nouvel essai.

## Exemple reproductible avec SQLite

Lance cet annuaire temporaire depuis le dossier du moteur. Laisse le terminal ouvert.

```sh
node humantest.cjs serve sqlite --json
```

1. Configure un serveur temporaire avec `--project "<testProject>" --url "<url>" --allow-test-data`. Remplace les deux paramètres par les valeurs du JSON affiché.
2. Prépare et valide un plan, lance-le puis récupère le bilan. L’application masque sa liste. Les huit essais web restent incomplets.
3. Remplace uniquement `--allow-test-data` par `--allow-test-sqlite`, puis redémarre le serveur MCP. Appelle `recheck_records` avec `{"runId":"…","sqlite":true}`.
4. Le bilan doit montrer huit fiches visibles (`visible`) et six conformes (`found`). Les deux essais avec Entrée dans un champ (`enter-field`) ont enregistré une ville erronée.
5. Retire la configuration temporaire puis arrête la démo avec `Ctrl+C`.

SQLite nécessite un projet et une base de test identifiable sans ambiguïté, par exemple `annuaire.test.sqlite`. Cette première lecture vérifie les valeurs présentes. La croissance de la table pendant le test reste inconnue.

## Rapports et dépannage

Pour examiner la campagne initiale dans le comparateur, clique sur **Exporter le bilan initial (JSON)** dans le rapport. Une relecture SQLite effectuée séparément reste locale.

Par défaut, ouvre `~/.humantest/mcp/<runId>/claim/check/report.html`. Le fichier voisin `report.json` contient le bilan initial. Garde `checkpoint.private.json` en local. Le client reçoit les synthèses et les identifiants, qui peuvent figurer dans la conversation. Tu peux supprimer le dossier `<runId>` après la campagne et les relectures.

| Signal                                     | Action                                                                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `target-unavailable` ou `available: false` | Vérifie que l’application tourne, précise `--url` et consulte `reason` si présent.                                               |
| `plan-expired` ou `plan-changed`           | Inspecte à nouveau le formulaire avant de valider un nouveau plan.                                                               |
| `writes-disabled` ou `sqlite-disabled`     | Vérifie les permissions de démarrage. Un appel d’outil ne peut pas les élargir.                                                  |
| `no-markers`                               | Aucune fiche ne peut être relue par cette méthode. Si `lookupMarkers` est positif, la relecture SQLite autorisée reste possible. |
| Stockage refusé                            | Définis `HUMANTEST_MCP_HOME` sur un dossier privé distinct du projet, sans lien symbolique ni jonction.                          |
