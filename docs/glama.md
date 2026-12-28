# HumanTest Local · Docker and Glama

[HumanTest on Glama](https://glama.ai/mcp/servers/amalabaev/HumanTest) · [Français](#français) · [Local MCP guide](mcp-local.en.md) · [Guide du MCP local](mcp-local.md)

## English

The [image](../Dockerfile) runs the four local MCP tools over stdio as the unprivileged `node` user. By default it looks in an empty `/workspace`, opens no listening port and cannot submit forms or read SQLite. A cloud container cannot reach a form on your computer through its own loopback address. For an app running on your computer, use the [native runner](mcp-local.en.md).

### Test a disposable form

From the repository root with Docker running Linux containers, build the image and verify Chromium. The build downloads dependencies. Both commands that run the image use [loopback only](https://docs.docker.com/engine/network/drivers/none/).

```sh
docker build -t humantest-local .
docker run --rm --init --network none humantest-local node /opt/humantest/artifacts/mcp/humantest.cjs doctor --json
docker run --rm --init --network none --shm-size=256m --name humantest-demo humantest-local node /opt/humantest/artifacts/mcp/humantest.cjs serve doublon --json
```

Expect `"ok": true` from the doctor. Leave the last command running. Replace the example URL below with the printed `url` in your MCP client. This starts the MCP process **inside the same container**. Use `-i` without a TTY.

```json
{
  "mcpServers": {
    "humantest-demo": {
      "command": "docker",
      "args": [
        "exec",
        "-i",
        "humantest-demo",
        "node",
        "/opt/humantest/artifacts/mcp/mcp-local.cjs",
        "--url",
        "http://127.0.0.1:43210/"
      ]
    }
  }
}
```

Call `plan_form_check` with `{}`. Expect eight attempts, `canWrite: false` and `canReadSqlite: false`. To create synthetic records **only in this disposable demo**, append `"--allow-test-data"` to the arguments, reconnect, request a fresh plan and approve it. Call `start_form_check` with its `planId` and poll `get_check_result` with the returned `runId`. Expect `review.decision` to be `issue` because pressing Enter in a field can create a duplicate.

Disconnect the client and press Ctrl+C in the demo terminal when done. Removing this container discards the app, plans and reports. Keep private checkpoints local. Use invented data only. Never provide production records, health information or credentials.

### Directory checks

### How Glama checks the server

The [Glama listing](https://glama.ai/mcp/servers/amalabaev/HumanTest) exposes the four tool definitions for version 0.3.0. The [maintainer file](../glama.json) identifies the GitHub owner. The directory uses its own build configuration. It compiles the public code with Node.js 24 and `npm run build:local`, installs [Chromium headless shell](https://playwright.dev/docs/browsers#chromium-headless-shell) and runs `doctor --json` as an unprivileged user. The process starts with `--project /workspace` and an empty project. No credentials or write permissions are needed to list the tools. Checking actual form behavior requires a running test app.

## Français

L’[image](../Dockerfile) lance les quatre outils MCP locaux sur l’entrée et la sortie standard avec l’utilisateur non privilégié `node`. Par défaut, le serveur cherche un projet dans le dossier vide `/workspace`. Il n’ouvre aucun port et n’autorise ni l’envoi de formulaires ni la lecture de SQLite. Pour atteindre une application lancée sur ton ordinateur, utilise le [serveur natif](mcp-local.md). Dans un conteneur hébergé, `127.0.0.1` désigne le conteneur lui-même.

### Essayer un formulaire jetable

1. Avec Docker en mode conteneurs Linux, lance les [trois commandes ci-dessus](#test-a-disposable-form) à la racine du dépôt. La construction télécharge les dépendances. Les deux exécutions utilisent uniquement la boucle locale du conteneur. Vérifie que le diagnostic renvoie `"ok": true`, puis laisse le terminal de démonstration ouvert.
2. Dans la configuration JSON ci-dessus, remplace l’adresse d’exemple par la valeur `url` affichée et ajoute le serveur au client MCP. La commande `docker exec -i` démarre le serveur dans le même conteneur que le formulaire. Garde l’entrée ouverte sans pseudo-terminal.
3. Appelle `plan_form_check` avec `{}`. Tu dois obtenir huit essais prévus, `canWrite: false` et `canReadSqlite: false`.
4. Pour créer des enregistrements fictifs **uniquement dans cette démo jetable**, ajoute `"--allow-test-data"` à la fin du tableau `args`. Reconnecte le client, demande un nouveau plan et approuve-le. Passe son `planId` à `start_form_check` puis le `runId` obtenu à `get_check_result` jusqu’à la fin. Le verdict attendu est `issue`, car la touche Entrée dans un champ peut créer un doublon.
5. Déconnecte le client et arrête la démo avec Ctrl+C. La suppression du conteneur efface les données fictives, les plans et les rapports. Garde les fichiers privés en local. Ne fournis aucune donnée de production, information médicale ou clé d’accès.

### Ce que vérifie Glama

La [fiche Glama](https://glama.ai/mcp/servers/amalabaev/HumanTest) présente les quatre outils de la version 0.3.0. Le fichier `glama.json` identifie le responsable du dépôt. Glama utilise sa propre configuration de compilation avec Node.js 24 et `npm run build:local`, installe Chromium et lance `doctor --json` sans droits administrateur. Le serveur démarre avec `--project /workspace` sur un dossier vide. La découverte des outils ne nécessite ni clé ni autorisation d’écriture. Pour vérifier un formulaire, il faut une application de test en cours d’exécution.
