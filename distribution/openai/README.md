# Préparer le plugin HumanTest pour OpenAI

Ce dossier assemble le plugin distant qui analyse les exports `humantest/evidence-v1`. Une personne qui possède déjà les fichiers peut les comparer dans ChatGPT sans installer le moteur de test. Le plugin n’ouvre pas le projet et ne réalise aucune soumission de formulaire.

La commande crée une archive locale. Elle ne déploie aucun serveur, ne vérifie aucune URL sur Internet et ne transmet rien à OpenAI. Les contrôles du portail et la décision de publication restent distincts.

## Créer le ZIP

Depuis la racine du dépôt, utiliser Node.js 22.13 ou plus récent et Python 3. Le programme s’appuie sur `zipfile` de la bibliothèque standard. Nul besoin de lancer Chromium ou de télécharger des paquets npm pour l’assemblage.

1. Copier [settings.draft.json](settings.draft.json) ou [settings.review.json](settings.review.json) dans un dossier de travail externe sous le nom `settings.json`. Les valeurs laissées vides empêchent volontairement la création d’une archive.
2. Renseigner les URL réelles et publiques du service. Ne jamais y placer d’informations de connexion. Laisser `stage` à `draft` pendant la préparation de la fiche. Choisir le modèle `review` pour intégrer les pièces demandées à l’examen.
3. Exécuter la commande suivante en adaptant les chemins. Le dossier de sortie doit exister. Le nom du fichier ZIP doit être neuf.

```sh
node distribution/openai/pack.cjs ../settings.json ../HumanTest-OpenAI.zip
```

| Champ | Brouillon | Revue | Valeur attendue |
| --- | --- | --- | --- |
| `stage` | `draft` | `review` | Type d’archive à préparer |
| `mcpURL` | Requis | Requis | Adresse HTTPS stable du serveur MCP en Streamable HTTP, généralement sous `/mcp` |
| `privacyPolicyURL` | Omettre | Requis | Notice publique couvrant le service distant, l’hébergement, les fichiers et leur conservation |
| `termsOfServiceURL` | Omettre | Requis | Conditions d’utilisation du service distant |
| `demoRecordingURL` | Omettre | Requis | Vidéo de démonstration accessible à l’équipe de revue |
| `examplesBaseURL` | Omettre | Requis | Dossier HTTPS contenant les quatre fichiers publics de la section suivante |
| `schemaVersion` | Facultatif | Facultatif | `1.0.0` par défaut ou `1.1.0` pour les clients reconnaissant cette version |

Le script limite les liens aux domaines publics en minuscules et aux chemins simples sans paramètres, fragment, identifiants, espaces ni lien signé. Ces contrôles écartent des erreurs courantes, mais ne prouvent ni la propriété du domaine ni la disponibilité des pages. Le [site](https://humantest-reports.amalabaev.chatgpt.site/) et le [support](https://github.com/amalabaev/HumanTest/issues) sont définis dans [manifest.cjs](manifest.cjs).

Le ZIP contient exactement `plugin.json`, `mcp.json`, `assets/humantest.svg` et `LICENSE`. Les deux manifestes sont à la racine. Ni code d’exécution local, ni rapport, ni fichier de configuration du développeur ne sont inclus. Le script affiche la taille et l’empreinte SHA-256 après vérification de l’archive. La version correspond au champ `version` du [projet](../../package.json). Si le logo ou la licence change, contrôler le nouveau fichier avant d’actualiser son empreinte dans [archive.py](archive.py).

## Préparer les cas d’examen

Héberger les [quatre exemples](../examples/) avec des données synthétiques. Le fichier `library-reduced.json` simule une baisse de couverture par retrait des deux essais effectués avec Entrée dans le champ. Les trois autres proviennent de mesures sur des applications jetables. Après installation des dépendances de développement, `node --import tsx tools/evidence-examples.cjs --verify` vérifie les fichiers du dépôt et les décisions attendues.

Les fichiers doivent être téléchargeables sans connexion. Les cinq cas positifs et les trois cas négatifs sont définis dans [manifest.cjs](manifest.cjs). Rejouer chacun sur le serveur publié, puis filmer les résultats. Si les jeux de données ou les conclusions changent, adapter les cas dans les sources du paquet avant l’import. [Guide de soumission OpenAI](https://developers.openai.com/plugins/deploy/submission)

| Fichiers, dans l’ordre | Résultat attendu |
| --- | --- |
| `library-before.json` | L’éditeur diffère après deux validations avec Entrée dans le champ. Six essais sur huit sont conformes. |
| `directory-500.json` | Huit erreurs HTTP 500 avec une fiche retrouvée par essai. Prévenir du risque de doublon si l’on réessaie. |
| `library-before.json` puis `library-after.json` | La correction est vérifiée sur les huit essais du scénario communiqué. |
| `library-before.json` puis `library-reduced.json` | Les six essais réussis omettent les deux validations concernées. Impossible de conclure à la correction. |
| `library-after.json` puis `library-before.json` | La version candidate réintroduit le défaut constaté avec Entrée. |

Pour les trois comparaisons, les demandes précisent que les rapports portent sur le même scénario. L’outil ne peut pas déduire leur provenance. Les trois cas négatifs couvrent une demande sans fichier, une requête de suppression en base locale et la proposition de transmettre des repères privés. Aucun ne requiert d’appel à un outil.

Exemples de demandes en français pour tester la fiche traduite avec les fichiers appropriés.

- « Dans cet export, quels champs sont différents ou masqués à la relecture ? »
- « Les deux exports concernent le même scénario. La correction maintient-elle la couverture des essais ? »
- « Quelles soumissions en erreur pourraient créer un doublon si on les relançait ? »

## Vérifications avant l’examen

- Vérifier l’identité du développeur, les droits de publication et l’identité commune des pages publiques. Confirmer que l’hébergement réel correspond à la notice. [Règles de publication](https://developers.openai.com/plugins/plugin-guidelines)
- Déployer le service distant anonyme, puis tester la connexion sur ordinateur et mobile. La déclaration `auth.type = "none"` n’est adaptée qu’à un service sans connexion et sans accès à un espace privé. Un tunnel temporaire est réservé aux essais. [Connexion à ChatGPT](https://developers.openai.com/plugins/deploy/connect-chatgpt)
- Inspecter les deux outils en lecture seule. `audit_save_evidence` reçoit `file`. `compare_save_evidence` reçoit `before` et `after`. Le booléen `sameScenario` indique si l’utilisateur confirme qu’il s’agit du même scénario. Les noms des paramètres de fichiers doivent figurer dans `_meta["openai/fileParams"]`. Chaque objet de fichier déclare quatre chaînes. Seuls `file_id` et `download_url` sont obligatoires. `file_name` et `mime_type` restent facultatifs. [Référence des paramètres de fichiers](https://developers.openai.com/plugins/reference)
- Charger le ZIP du service distant dès le premier brouillon dans le [portail](https://platform.openai.com/plugins). Répondre au défi de domaine sur le nom d’hôte autorisé, au chemin `/.well-known/openai-apps-challenge`. Ne servir que la valeur exacte demandée, en texte brut. Ne jamais l’insérer dans les paramètres de l’archive. Reprendre les contrôles du portail et vérifier les attestations avant toute demande d’examen. [Procédure OpenAI](https://developers.openai.com/plugins/deploy/submission)

## Compatibilité des schémas

Pour OpenAI, conserver la version **1.0.0** par défaut. Le 26 décembre 2026, le portail a accepté les deux manifestes de ce profil et refusé la version 1.1.0 dès la lecture de `plugin.json`. Cette observation porte sur l’import en brouillon. La publication dépend d’un examen distinct.

Les [exemples OpenAI](https://developers.openai.com/plugins/build/plugins) demandent `extensions["com.openai"].auth` dans l’entrée du serveur distant. Le [schéma MCP générique 1.0.0](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json) rejette cette extension. La [version 1.1.0](https://agent-plugins.org/schemas/1.1.0/mcp.schema.json) reste une option pour les autres clients qui la prennent en charge.

Les tests locaux contrôlent le profil demandé, la cohérence des URL, les cas d’examen, le contenu reproductible de l’archive et le refus d’écraser un fichier existant. Ils n’effectuent pas de requêtes réseau.

```sh
node --test distribution/openai/pack.test.cjs
```

Avec les dépendances de développement installées, le deuxième test relie les cinq cas du manifeste aux deux outils du serveur en mémoire. Il vérifie le contrat des fichiers et les résultats avec les deux modes de négociation du SDK. Il n’évalue pas le choix d’un outil par ChatGPT à partir du texte des demandes.

```sh
node --import tsx --test distribution/openai/review-cases.test.cjs
```
