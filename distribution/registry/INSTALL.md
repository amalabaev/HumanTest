# HumanTest Local · 0.3.0

[Installation guide](https://github.com/amalabaev/HumanTest/blob/main/distribution/registry/README.md) · [Guide en français](https://github.com/amalabaev/HumanTest/blob/main/docs/mcp-local.md)

## English

Use Node.js 22.13+ with npm and a desktop client that supports MCP bundles.
Prepare the browser once under the same OS account as your client. Run the
commands below in the extracted bundle folder. If the client manages that
folder, the [local ZIP](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-mcp-local.zip)
includes the same runner. Setup may download Playwright Core and Chromium.

```sh
node humantest.cjs setup
node humantest.cjs doctor --json
```

1. Start your trusted, disposable app. Disconnect live services and shared databases.
2. Open the original MCPB in your client. Select the test project folder.
   Keep `auto` for discovery or enter a loopback form URL. Leave both permissions off.
3. Ask for `plan_form_check` and inspect the proposed gestures and attempt count.
4. Only enable synthetic submissions for an isolated app. Restart the server
   after changing settings. Approval applies to every plan until disabled.
   Start a fresh plan, then use `start_form_check` and `get_check_result`.
5. Use `recheck_records` to read the same records again without submitting.
   A direct test SQLite read needs separate permission.

Test records remain in the app. A check can continue after disconnect.
Keep the reports and private checkpoints under `~/.humantest/mcp` on your device.
Your client receives summaries and IDs which may appear in conversations.

## Français

Utilise Node.js 22.13 ou plus récent, npm et un client compatible MCPB.
Depuis le dossier extrait du paquet ou du ZIP local, lance les deux commandes
ci-dessus avec le même compte système que ton client. La préparation peut
télécharger Playwright Core et Chromium.

1. Démarre ton application de test jetable, sans service réel ni base partagée.
2. Ouvre le MCPB original dans le client. Sélectionne le dossier du projet.
   Garde `auto` ou indique une URL locale du formulaire. Laisse les deux permissions désactivées.
3. Demande `plan_form_check` puis vérifie les gestes et le nombre d’essais.
4. Active les envois fictifs uniquement dans un environnement isolé et redémarre
   le serveur. Cette autorisation couvre tous les plans jusqu’à sa désactivation.
   Prépare un nouveau plan, puis utilise `start_form_check` et `get_check_result`.
5. Utilise `recheck_records` pour relire les mêmes fiches sans nouvel envoi.
   La lecture directe de SQLite exige une autorisation distincte.

Les fiches restent dans l’application. Un test peut continuer après déconnexion.
Conserve les rapports et les fichiers privés de reprise dans `~/.humantest/mcp`.
Les résumés et identifiants transmis au client peuvent figurer dans la conversation.
