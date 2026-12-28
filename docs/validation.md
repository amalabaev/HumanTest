# Reproduire la validation

## 0.3.0 · Bêta 1

Le 26 décembre 2026, `npm run check` a exécuté **642 tests** sous Windows avec Node.js 24.19.0 et `HUMANTEST_TEST_CONCURRENCY=2`. Tous ont réussi, sans test ignoré. Le badge du dépôt reprend cette exécution. Les 10 contrôles du paquet OpenAI et les 3 tests de construction des archives sont comptés séparément.

Le test `npm run smoke` a créé huit fiches dans un annuaire temporaire. Il en a retrouvé huit, dont six conformes et deux avec une autre ville. Deux requêtes avaient renvoyé une erreur HTTP 500 après écriture. Le contrôle n’a fait aucune soumission supplémentaire.

La [démo du comparateur](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr&example=reduced) contient une nouvelle campagne à six réussites sur six. Le contrôle attendu est `incomplete` parce que les deux essais qui échouaient ont disparu. Avec [les huit essais de la version corrigée](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr&example=fix), on obtient `fixed`. Inverser les fichiers donne `regression`. Chaque comparaison suppose que le scénario commun a été confirmé.

Le [lot de 21 exemples](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-exemples-MCP-0.3.0.zip) contient 156 essais enregistrés avec la version 0.2.0. Le manifeste fournit les empreintes, les résultats individuels et les 13 comparaisons attendues avec le moteur 0.3.0. Les quatre exemples du site restent disponibles dans `distribution/examples`. Le cas réduit a été fabriqué à partir du rapport corrigé.

Les tests locaux utilisent des formulaires jetables. Ils vérifient en particulier le refus des écritures sans permission, l’arrêt si la destination du formulaire change, la reprise après déconnexion et la relecture SQLite sans nouvel envoi. Pour les reproduire, suivre la préparation ci-dessous. Le contrôle final du service HTTPS est facultatif et utilise seulement les exemples publics.

```sh
npm run build:mcp
npm run test:openai
python -B tools/test_release.py
node tools/check-remote.cjs https://humantest-reports.amalabaev.chatgpt.site/api/mcp
```

## 0.2.0 · Bêta 2

Pour la distribution `v0.2.0-beta.2`, `npm run check` a réussi sous Windows avec Node.js 24.19.0 et `HUMANTEST_TEST_CONCURRENCY=2`. Les **543 tests** sont passés sans échec ni test ignoré. Le moteur 0.2.0 conserve son empreinte.

Le premier essai avec un profil Codex isolé, un cache npm vide, un nouveau dossier de navigateur et un nouveau `HUMANTEST_HOME` a installé Playwright 1.63.0 et Chromium 153.0.8010.12. La commande `node humantest/scripts/install.cjs --demo --lang fr` a retrouvé huit fiches dont deux villes erronées, sans soumission supplémentaire. Le contrôle indépendant `npm run smoke` confirme aussi les deux écritures suivies d’une erreur HTTP 500.

## Périmètre

Les [résultats mesurés](mesures.md) et les [compteurs JSON](mesures.json) correspondent au moteur identifié par son empreinte SHA-256. Un changement du moteur nécessite une nouvelle campagne pour le comparer à ces mesures.

Les bancs utilisent des données synthétiques et des serveurs sur la boucle locale. Un test réussi peut correspondre à une anomalie volontaire que le moteur a bien identifiée ou à une conclusion partielle attendue. Les volumes ne s’additionnent pas. Des scénarios sont communs à plusieurs bancs.

## Préparation du dépôt

Utiliser Node.js 22.13 ou plus récent avec npm. L’installation des outils et du navigateur peut nécessiter le réseau. Les essais courants n’ont pas besoin de clés d’API, d’une connexion utilisateur ni d’une base externe.

```sh
npm ci --ignore-scripts
npm run build
node skills/humantest/scripts/humantest.cjs setup
node skills/humantest/scripts/humantest.cjs doctor --json
npm run check
npm run verify:build
npm run smoke
npm run format:check
```

`check` vérifie TypeScript, construit le moteur et lance les tests. Les fichiers de test utilisent jusqu’à trois processus en parallèle par défaut. Régler `HUMANTEST_TEST_CONCURRENCY=1` ou `2` si les ressources du poste sont limitées. `node tools/test.cjs acceptance/failed-commit` cible une famille sans reconstruire le moteur.

`npm run verify:build` reconstruit le moteur en mémoire et contrôle la copie distribuée, le service de démonstration et les notices sans modifier les fichiers. Lancer cette vérification avant de créer les archives.

`npm run smoke` utilise le moteur compilé. Un annuaire est créé dans un dossier temporaire avec un test Playwright, un descriptif OpenAPI et une base SQLite de test. Le moteur reçoit seulement le chemin de l’application. Le témoin compare indépendamment les huit envois, les lectures en base et l’absence d’envoi supplémentaire. Le mode `node tools/smoke.cjs --measure ../mesure-annuaire` conserve les rapports sans les repères privés, avec les délais normaux. Le script `node skills/humantest/scripts/example.cjs --lang fr` produit aussi une page de synthèse avec les deux rapports HTML.

## Bancs reproductibles

| Banc | Question | Itinéraire |
| --- | --- | --- |
| [Lectures et formulaires](../benchmarks/semantic/README.md) | Le moteur distingue-t-il une preuve, un indice et une projection incomplète sur 110 cas ? | `node benchmarks/semantic/run.cjs` puis `node benchmarks/semantic/run.cjs --settling` |
| [Composants](../benchmarks/components/README.md) | Deux paires de versions publiées reproduisent-elles les écarts par geste ? | `node benchmarks/components/run.cjs ../comparaison-composants` |
| [SQLite indépendant](../benchmarks/sqlite/README.md) | Les champs, envois, verdicts et avertissements concordent-ils avec les requêtes, les lignes actives et le disque après relance ? | Depuis `benchmarks/sqlite`, lancer `npm ci --ignore-scripts`, `npm test`, `npm run full` et `npm run full -- --sqlite` |
| [Conventions](../benchmarks/conventions/README.md) | Les formats, relations, filtres et pages déclenchent-ils des certitudes injustifiées ? | `node benchmarks/conventions/conventions.cjs skills/humantest --suite retest --setup-offline --out ../conventions` |
| [Django](../benchmarks/django/README.md) | Le contrôle retrouve-t-il les fiches créées avec de vrais formulaires, middleware CSRF et ORM ? | Banc optionnel en Python avec une version verrouillée de Django, dans un environnement virtuel séparé |
| [Bibliothèque](../benchmarks/library/README.md) | Le test exporté distingue-t-il le formulaire défectueux de la version corrigée quand un simple message de confirmation reste visible dans les deux cas ? | `node benchmarks/library/run.cjs --out ../mesures-bibliotheque` |
| [Salon et annuaire web](../benchmarks/projection/README.md) | Que vaut une confirmation quand une vue web séparée masque une erreur en base, même après redémarrage ? | `node benchmarks/projection/run.cjs record ../essai-salon` puis `node benchmarks/projection/run.cjs reopen ../essai-salon` |
| [Flask et FastAPI](../benchmarks/python/README.md) | Après un POST qui renvoie une réponse 204 vide, la bonne collection est-elle découverte automatiquement ? La relecture en base confirme-t-elle les champs cachés sans soumettre le formulaire à nouveau ? | Banc optionnel avec les deux langues et un contrôle où la route n’est pas montée |

Les bancs à démarrage rapide ne remplacent pas les essais complets de temporisation. Lancer les campagnes longues en série sur une machine peu puissante. Les dossiers de traces du banc SQLite contiennent des bases et des valeurs de test. Ils restent hors des distributions.

## Interpréter les nombres

Le banc SQLite compare 16 petites applications React, Vue, JavaScript et HTML. Chacune est testée huit fois. Une création durable dans le vocabulaire de ce banc est une ligne supplémentaire unique, exacte et encore lisible après un arrêt et une relance du service. Une confirmation HTTP décrit seulement la réponse visible pendant la fenêtre du test. Une erreur HTTP après écriture peut laisser une ligne exacte en base, avec un parcours global qui reste défaillant. Une réponse à chaque requête peut également masquer une table temporaire.

Le banc de conventions inclut une API qui dissimule systématiquement l’erreur en base. C’est un cas où la relecture produit une confiance excessive si on l’interprète comme une garantie sur le disque. Le résumé du banc conserve cet écart séparément. Les résultats ne sont pas des taux de détection généralisables à des projets réels.

## Rapprocher les observations

Le script `tools/validation.py` remonte les compteurs de plusieurs bancs, sans recopier les valeurs des formulaires ni les chemins locaux. Il compare chaque empreinte de moteur avec la copie compilée du dépôt. Les options peuvent être utilisées séparément. Chaque dossier correspond à une campagne d’essais terminée.

```sh
node benchmarks/semantic/run.cjs --json > ../lectures.json
node benchmarks/semantic/run.cjs --settling --json > ../delais.json
node benchmarks/conventions/conventions.cjs skills/humantest --suite all --setup-offline --out ../conventions-toutes
python tools/validation.py --semantic ../lectures.json --semantic ../delais.json --conventions ../conventions-toutes --out ../synthese.json
```

La campagne de conventions complète exerce 766 variantes. Les comparaisons SQLite permettent de rapprocher les deux modes sur un même jeu d’applications. Depuis la racine du dépôt préparé, exécuter par exemple les commandes suivantes.

```sh
npm --prefix benchmarks/sqlite run full -- --out ../../../sqlite-web
npm --prefix benchmarks/sqlite run full -- --sqlite --out ../../../sqlite-direct
python tools/validation.py --sqlite-web ../sqlite-web/comparison.json --sqlite-direct ../sqlite-direct/comparison.json
```

Après les campagnes Python, `--django` et `--django-hidden` acceptent les fichiers `comparison.json` des deux matrices Django. L’option répétable `--python` prend les fichiers de résultats Flask et FastAPI complets sans recouvrement. Pour associer les démonstrations, utiliser `--gallery` avec le dossier produit par `tools/measure.cjs`. L’option `--out` exige un nouveau fichier.

Une passe complémentaire sur le profil de cartes HTML s’exécute avec `--profile cards --mode url` dans le banc Django. Le collecteur accepte son rapport via `--django-repeat`. Les lectures sans conclusion de la première campagne restent dans `django.unresolved`. La seconde passe est conservée séparément dans `djangoRepeat`, sans modifier les résultats initiaux.

Le contrôle des routes Python facultatives s’exécute avec `--smoke --effect custom --effect unmounted` dans le banc Flask et FastAPI. Ajouter le résultat au collecteur avec `--python-controls`. Ces quatre clics sont comptés séparément des vingt scénarios complets.

Pour associer la comparaison des deux vues de l’annuaire, utiliser `--projection` avec le fichier `reread-…-result.json` du salon. Le délai indique le nombre de secondes entre la fin du contrôle initial et le début des relectures. Le script conserve uniquement les compteurs et les indicateurs de contrôle.

## Vérifier les archives

À partir d’une source préparée, générer les archives avec Python 3.11 ou plus récent. Aucune dépendance Python n’est nécessaire pour cette étape. L’installateur et le moteur du skill ne demandent pas Python.

```sh
npm run build:mcp
python -B tools/release.py --out ../livraison --mcp
```

La commande produit les trois ZIP du skill, des sources et du MCP local, avec leurs empreintes. À l’extraction, les dossiers `humantest/`, `HumanTest-0.3.0-source/` et `HumanTest-0.3.0-mcp-local/` restent distincts, même sur un disque qui ignore la casse. Le lot de 21 exemples provient des essais de la version précédente et se télécharge séparément.

### Reproduire la galerie publique de la bêta 0.3.0

La [galerie](https://amalabaev.github.io/HumanTest/?lang=fr#comparer) conserve les 96 essais des 12 cas enregistrés en 0.2.0. Elle propose les téléchargements de la bêta 0.3.0, son comparateur et [trois vidéos](https://amalabaev.github.io/HumanTest/videos/?lang=fr) en français et en anglais. Les essais historiques ne constituent pas une nouvelle mesure du moteur.

1. Extraire le [kit 0.2.0](https://github.com/amalabaev/HumanTest/releases/download/v0.2.0-beta.2/HumanTest-0.2.0-kit.zip) dans le dossier parent du dépôt. Seuls ses fichiers de démonstration sont nécessaires.
2. Placer dans `../downloads` les quatre ZIP d’origine de la [bêta 0.3.0](https://github.com/amalabaev/HumanTest/releases/tag/v0.3.0-beta.1) et leur fichier `SHA256SUMS.txt`. Ce sont le skill, les sources, le MCP local et les exemples MCP.
3. Vérifier les [empreintes des clips](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/SHA256-CLIPS.txt) puis extraire les [vidéos et miniatures](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-clips.zip) dans le dossier parent. Pour refaire le rendu, suivre le README des [sources des animations](https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/HumanTest-0.3.0-clips-source.zip).
4. Depuis la racine de la branche `main`, choisir un dossier de sortie neuf et lancer les commandes suivantes après la préparation du dépôt.

```sh
node tools/pages.cjs ../HumanTest-0.2.0 ../site v0.3.0-beta.1 ../downloads
node tools/showcase/clips.cjs ../HumanTest-clips/Videos ../site
node tools/verify-pages.cjs ../site
node tools/showcase/verify-clips.cjs ../site
```

Pour tester le déploiement, remplacer `../site` dans les deux dernières commandes par `https://amalabaev.github.io/HumanTest/`. Le contrôle des clips vérifie les liens, les images, les langues et la mise en page. Si Chromium ne décode pas le H.264, le résultat indique `"playback":false`. Ajouter l’argument `msedge` ou `chrome` pour imposer une lecture avec le navigateur installé et vérifier la durée, la résolution et la mise en pause des autres clips.

### Reproduire le kit interactif de la version 0.2.0

Les commandes historiques de cette section concernent le code du tag [v0.2.0-beta.2](https://github.com/amalabaev/HumanTest/tree/v0.2.0-beta.2).

Depuis une copie de `v0.2.0-beta.2`, pour joindre les rapports mesurés et le guide interactif bilingue, exécuter la procédure complète dans des dossiers neufs. Elle refuse les mesures issues d’un moteur différent. La dernière étape des mesures rejoue une régression exportée en dehors du dépôt. Prévoir les caches npm et Chromium ou préparer `HUMANTEST_HOME` comme indiqué pour la [bibliothèque](../benchmarks/library/README.md).

```sh
node tools/measure.cjs ../mesures
python tools/release.py --out ../livraison-complete --lab ../mesures
node tools/verify-guide.cjs ../livraison-complete/HumanTest-0.2.0
node tools/pages.cjs ../livraison-complete/HumanTest-0.2.0 ../site v0.2.0-beta.2
node tools/verify-pages.cjs ../site
```

Le ZIP léger contient uniquement `humantest/`. Les sources sont sous `HumanTest/`. Le kit complet conserve le guide, les deux archives, les rapports bilingues, les mesures publiques et les empreintes. Le programme de publication locale vérifie les chemins, le contenu et l’empreinte de chaque entrée. Il ne déploie rien.

`pages.cjs` prépare un nouveau dossier pour GitHub Pages à partir du kit vérifié. Le dernier argument désigne la version GitHub qui héberge les téléchargements. Seuls les fichiers publics prévus sont copiés. Ne publie jamais le dossier du laboratoire ni les repères privés. `verify-pages.cjs` vérifie le site sur la boucle locale. Il accepte aussi l’adresse HTTPS du site déployé.

Pour tester la copie installée sans toucher au profil courant, utiliser des chemins temporaires avec `--skills-dir` et `HUMANTEST_HOME`. L’installateur refuse d’écraser une copie différente. Une fois l’archive extraite, appeler le moteur depuis un autre dossier, lancer `doctor` puis `demo restart`. Le second processus doit retrouver les deux fiches sur disque et aucune dans la table temporaire, sans effectuer de nouvelle soumission.

