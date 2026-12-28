# HumanTest · Guide en français

[**Comparer des rapports**](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr) · [Télécharger le skill](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-skill.zip) · [Démo sous-titrée](https://humantest-reports.amalabaev.chatgpt.site/demo?lang=fr) · [0.3.0 bêta 1](https://github.com/amalabaev/HumanTest/releases/tag/v0.3.0-beta.1) · [English](README.md)

**Le bouton affiche « Enregistré ». Combien de fiches ont réellement été créées, et avec quelles valeurs ?**

HumanTest est un skill pour les agents de code et un outil local en ligne de commande. Sur une application web de test, il remplit un formulaire, compare le clic et la touche Entrée, puis recherche lui-même une source où relire les données. Il sépare la saisie prévue, les valeurs envoyées et les valeurs retrouvées.

[Comment ça marche](docs/architecture.md) · [Résultats mesurés](docs/mesures.md) · [Reproduire les essais](docs/validation.md) · [Changements](CHANGELOG.md)

[![HumanTest retrouve les deux fiches créées malgré une erreur 500 et repère deux villes incorrectes sans nouvel envoi](docs/media/humantest.gif)](https://amalabaev.github.io/HumanTest/?lang=fr&source=sqlite#annuaire)

[Voir les trois vidéos de 24 secondes](https://amalabaev.github.io/HumanTest/videos/?lang=fr). Chaque vidéo permet ensuite d’explorer le cas dans le navigateur, sans installation.

Pour un client MCP de bureau, [installer le paquet MCPB](distribution/registry/INSTALL.md#français) référencé dans le [registre MCP officiel](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.amalabaev%2Fhumantest/versions/0.3.0) ou [essayer le conteneur Docker](docs/glama.md). [Glama présente les quatre outils](https://glama.ai/mcp/servers/amalabaev/HumanTest). Les envois de formulaires et la lecture directe de SQLite sont désactivés par défaut.

## Passer de la version 0.2.0 à 0.3.0

Sauvegarde tes personnalisations hors des répertoires de skills de ton agent. Si tu as installé le ZIP manuellement, déplace l’ancien dossier `humantest` vers cette sauvegarde avant de lancer le nouvel installateur. Il préserve toute version différente déjà en place. Avec la CLI `skills`, une réinstallation peut remplacer les fichiers personnalisés. Extrais le skill, les sources et le MCP local dans des dossiers séparés.

## Vérifier une correction

Dans [cet exemple](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr&example=reduced), les six essais réussis l’étaient déjà avant la modification. Les deux essais avec Entrée dans le champ ont disparu. Le comparateur refuse de conclure à une correction. [Rétablis les huit essais](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr&example=fix) pour voir le résultat du vrai correctif.

Pour essayer la comparaison hors ligne dans une copie du dépôt avec Node.js 22.13 ou plus récent, exécute ces commandes. Elles n’ont besoin ni de Chromium, ni de dépendances npm, ni d’une application en cours d’exécution.

```sh
node skills/humantest/scripts/humantest.cjs compare distribution/examples/library-after.json --from distribution/examples/library-before.json --same-scenario --out bilan --lang fr
node skills/humantest/scripts/humantest.cjs audit distribution/examples/directory-500.json --lang fr
```

Ouvre `bilan/review.html`. Le premier rapport passe de six à huit essais conformes. La seconde commande se termine volontairement avec le code 1. Les huit erreurs HTTP 500 ont laissé huit fiches visibles. Relancer la saisie risque de créer des doublons.

Pour partager un résultat, clique sur **Exporter le bilan initial (JSON)** dans le rapport HTML d’une campagne ou lance `node skills/humantest/scripts/humantest.cjs export chemin/report.json --out preuve.json`. Relis le fichier avant tout envoi.

Le [comparateur web](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr) garde les fichiers dans l’onglet. Le [MCP distant](docs/mcp.md#français) traite les exports que tu joins à l’assistant. Le [MCP local](docs/mcp-local.md) lance les vrais tests sur ton ordinateur avec les autorisations choisies. Pour essayer sans application, télécharge les [21 exemples et leurs résultats attendus](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-exemples-MCP-0.3.0.zip).

## Installer le skill

Choisis **une** méthode. La [démo en ligne](https://amalabaev.github.io/HumanTest/?lang=fr#demo) permet déjà d’explorer les rapports sans installer le skill.

### Dans un projet Codex

Avec Git, npm et Node.js 22.20 ou plus récent, ouvre un dépôt de test neuf. Choisis la portée projet si la CLI te le demande.

```sh
npx skills add amalabaev/HumanTest --skill humantest -a codex
```

```sh
node .agents/skills/humantest/scripts/humantest.cjs setup --lang fr
node .agents/skills/humantest/scripts/example.cjs --lang fr
```

Avec une version de GitHub CLI qui inclut `gh skill`, tu peux remplacer la commande `npx` par `gh skill install amalabaev/HumanTest humantest --agent codex --scope project`. Conserve les deux commandes Node.js.

Pour utiliser le catalogue du dépôt avec Claude Code, Codex CLI ou GitHub Copilot CLI, ou pour installer le skill dans Cursor, consulte le [guide des plugins](docs/plugins.md).

### Avec le ZIP pour ton profil Codex

Avec **Node.js 22.13 ou plus récent** et npm, extrais l’[archive légère](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-skill.zip) et exécute cette commande depuis le dossier qui contient `humantest`.

```sh
node humantest/scripts/install.cjs --demo --lang fr
```

Depuis les sources, le chemin est `node skills/humantest/scripts/install.cjs --demo --lang fr`. L’installateur copie le skill dans `$CODEX_HOME/skills/humantest` ou `~/.codex/skills/humantest`. Il conserve toute installation différente. Le moteur Playwright 1.63.0 utilise un cache séparé et Chromium en mode sans interface. Le premier lancement peut télécharger ces dépendances.

- `--demo` lance un annuaire temporaire et affiche le chemin du bilan HTML. Retire cette option pour installer le skill seul.
- `--offline` utilise uniquement les caches npm et Chromium disponibles.
- `--files-only` copie les fichiers sans préparer le navigateur. Utilise cette option seule, sans `--demo` ni `--offline`.
- `--skills-dir <dossier>` choisit un autre dossier parent de skills. L’installateur y crée `humantest`.

Dans un nouveau chat, avec une application de test isolée et déjà lancée, écris par exemple ce message.

> $humantest Vérifie que le formulaire d’ajout de contact du projet garde les bonnes valeurs une seule fois, au clic et avec Entrée. Tu peux créer des fiches fictives dans cet environnement jetable. Fournis le rapport et un test de régression.

L’agent peut partir du dossier, de l’URL d’un formulaire ou d’un test Playwright existant. Il n’a besoin ni d’un fichier de configuration HumanTest ni d’une requête SQL écrite pour l’application.

Si la base SQLite du projet est dédiée aux tests et que tu acceptes sa lecture, précise-le dans la demande. Le moteur recherche alors le fichier admissible et les colonnes qui correspondent à la saisie. Une application peut présenter la bonne valeur sur le web tout en stockant une autre valeur. Le [cas des exposants](benchmarks/projection/README.md) montre cette limite sur huit fiches après redémarrage.

## Essayer sans toucher à un projet

Pour rejouer la démo après l’installation par ZIP, lance cet exemple depuis le dossier qui contient `humantest` dans l’archive légère.

```sh
node humantest/scripts/example.cjs --lang fr
```

Le script crée un annuaire temporaire et donne au moteur uniquement le dossier de l’application. Le bilan `index.html` permet de passer du contrôle web à la relecture SQLite. Deux villes sont incorrectes et deux autres fiches sont présentes malgré une réponse 500. Le script vérifie les résultats avec le journal du serveur, ferme l’application et retire les données de démonstration. L’option `--out <nouveau-dossier>` choisit où conserver le bilan.

Ces commandes utilisent les démonstrations intégrées. Chacune lance puis ferme ses propres services locaux. Depuis une archive légère, remplace `skills/humantest` par `humantest`.

```sh
node skills/humantest/scripts/humantest.cjs setup --lang fr
node skills/humantest/scripts/humantest.cjs demo doublon --lang fr
node skills/humantest/scripts/humantest.cjs demo erreur --lang fr
node skills/humantest/scripts/humantest.cjs demo restart --lang fr
```

Dans `doublon`, Entrée dans un champ crée deux fiches. Dans `erreur`, le serveur a déjà enregistré la fiche quand il renvoie une erreur 500. Dans `restart`, deux serveurs s’arrêtent et redémarrent. Seule la table sur disque conserve les fiches. Les rapports HTML fonctionnent hors ligne.

## Tester une application

Utilise uniquement une application locale de confiance, isolée des données réelles, des comptes, des paiements et des services de messagerie. Un serveur local peut lui-même contacter un service externe. **Les fiches créées restent dans l’application.** HumanTest ne supprime rien dans la cible.

Depuis ce dépôt, remplace l’adresse par celle du formulaire de création.

```sh
node skills/humantest/scripts/humantest.cjs plan http://127.0.0.1:3000/contacts/new --lang fr
node skills/humantest/scripts/humantest.cjs check http://127.0.0.1:3000/contacts/new --test-data --proof --lang fr
```

| Besoin | Utilisation |
| --- | --- |
| Retrouver le formulaire | Donne le chemin du projet à `inspect` puis à `plan`. Le serveur doit déjà être lancé. |
| Fournir le contexte du projet | Ajoute `--project <dossier>` à une URL pour identifier les lectures déclarées dans les sources. |
| Vérifier une base de test autorisée | Ajoute `--sqlite` au dossier du projet ou à l’URL avec `--project`. Le fichier, la table et les colonnes sont découverts automatiquement dans le périmètre admissible. |
| Vérifier les mêmes fiches plus tard | Ajoute `--checkpoint` à `check` puis utilise `recheck <cible> --from <dossier-initial>` avec le même périmètre. Aucune nouvelle soumission. |
| Contrôler après coup un champ masqué | Avec les marqueurs et l’autorisation de lire la base de test, utilise `recheck <cible> --from <dossier-initial> --sqlite`. Pour une URL ou un fichier de test, ajoute `--project .` depuis le projet. |
| Économiser le contexte de l’agent | Utilise `--summary` avec `check` et `recheck`. Les rapports HTML et JSON détaillés restent dans le dossier de sortie. |
| Empêcher le retour d’un défaut | Ajoute `--proof` pour obtenir `regression.cjs`, `regression.spec.cjs` et les instructions de relance. |

Le réglage courant exécute quatre gestes deux fois, dans des profils Chromium neufs. Le contrôle peut donc créer huit fiches, davantage en cas de doublon. Il observe environ 3,2 secondes par geste et attend une stabilisation de 640 ms. Si plusieurs fiches sont vérifiables côté serveur, une nouvelle session les recherche ensemble. Le mode `--quick` écourte certaines observations et omet cette dernière étape.

### Retrouver la ville que l’API ne montre pas

Dans un projet de test déjà lancé, l’API peut afficher le nom et le courriel, sans donner la ville. Voici un exemple avec le dossier courant comme seul point de départ. Exécute la deuxième commande uniquement si tu peux lire la base SQLite de test.

```sh
node "<chemin du skill>/scripts/humantest.cjs" check . --test-data --checkpoint --summary --out .humantest/web
node "<chemin du skill>/scripts/humantest.cjs" recheck . --from .humantest/web --sqlite --lang fr --out .humantest/base
```

Dans l’annuaire fourni, la nouvelle session web relit partiellement six fiches. Deux autres envois ont reçu une erreur HTTP 500. La deuxième commande retrouve les huit fiches dans SQLite sans nouvel envoi. Six sont conformes et deux ont une ville incorrecte. Les deux erreurs 500 ont bien laissé une fiche chacune. Réessayer pourrait créer des doublons.

Même sans liste web accessible, des marqueurs transmis peuvent suffire à retrouver les fiches en base. Ce premier accès à la base vérifie les valeurs présentes au moment de la relecture. Il ne permet pas de mesurer la croissance de la table pendant l’essai. Passe à `--from` le dossier initial ou son fichier `checkpoint.private.json`. Garde ce fichier en local.

Pour reproduire cet exemple depuis les sources préparées, lance `node skills/humantest/scripts/example.cjs --lang fr`. La commande `npm run smoke` en donne une version courte en terminal.

## Interpréter le rapport

Le code de sortie de `check` vaut `0` pour un résultat conforme ou un avertissement, `1` pour une anomalie, `2` pour un résultat partiel et `3` pour une erreur de lancement. Un double envoi avec une seule fiche retrouvée reste un avertissement. Le test strict produit par `--proof` échoue aussi dans ce cas. La commande `demo` permet d’examiner des défauts intentionnels.

Un résultat positif porte sur les champs visibles, une source et une durée. Une liste filtrée, un champ absent, une réponse optimiste ou une lecture contradictoire peuvent empêcher la conclusion. Le stockage du navigateur, l’API et le disque apportent des preuves différentes. Si toutes les lectures mentent de la même façon, un contrôle HTTP seul peut être trompé.

Dans `freshSession`, `visible` compte les essais dont le marqueur a été retrouvé. `found` compte les essais avec une seule fiche conforme. Une valeur déjà erronée au premier passage peut rester différente à la relecture. Un marqueur encore absent reste indéterminé s’il n’a jamais été vu. Après une erreur réseau, vérifie les fiches avant de réessayer.

Lis le [guide du skill](skills/humantest/SKILL.md), les [vérifications de persistance](skills/humantest/references/persistence.md) et les [commandes de validation](docs/validation.md). Pour développer, utilise `npm ci --ignore-scripts`, `npm run build`, `node skills/humantest/scripts/humantest.cjs setup` puis `npm run check`.

## Confidentialité

Le moteur travaille localement. Les rapports et les fiches créées dans ton application restent disponibles après le test. Consulte la [notice de confidentialité en anglais](PRIVACY.md) pour connaître les données traitées, les services concernés et les options de suppression.

## Licence

HumanTest est distribué sous [licence MIT](LICENSE), y compris la bêta `v0.2.0-beta.1`. Les archives de cette première bêta sont accompagnées d’un fichier de licence séparé.

Les versions construites depuis ce dépôt incluent la licence et les notices des dépendances dans [THIRD-PARTY.txt](skills/humantest/scripts/THIRD-PARTY.txt). Ce fichier accompagne le skill et les tests de régression exportés.
