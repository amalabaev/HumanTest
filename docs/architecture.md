# Comment HumanTest établit un résultat

## Le point de départ

Le moteur lui-même fonctionne sans modèle ni clé d’API. Le rôle de l’agent consiste à choisir l’application de test autorisée, interpréter les limites et, si demandé, corriger le défaut. Le même moteur s’utilise avec ou sans agent.

La cible est une URL locale, un dossier ou un fichier de test Playwright. [La sélection](../src/cli/target.ts) exploite les [indices du projet](../src/discovery/index.ts) sans importer son code. Les scores ordonnent ces indices. Ils ne mesurent aucune probabilité d’enregistrement.

Le choix automatique d’un dossier requiert une origine locale unique, une analyse complète et au plus une route de formulaire suffisamment explicite. Si aucune route n’est indiquée, le moteur ouvre la racine. Il peut suivre un seul lien de création ou ouvrir une boîte de dialogue marquée comme telle. Les routes concurrentes demandent un arbitrage. Donner l’URL exacte suffit souvent.

Une URL accompagnée de `--project` peut bénéficier d’indices de lecture. Ceux-ci doivent correspondre à la ressource effectivement écrite. Une adresse trouvée dans un fichier OpenAPI, un exemple de code ou un script npm n’autorise jamais l’accès à un autre service.

Si un indice fort désigne une origine différente, les lectures statiques du projet sont écartées pour cette URL. `localhost` et `127.0.0.1` sont deux origines différentes, même sur le même port. Pour [OpenAPI](../src/discovery/openapi.ts), une description textuelle du résultat du GET ne suffit pas. Le moteur exige un schéma de collection lisible dans la réponse 200. Les requêtes observées dans le navigateur restent disponibles.

## Une tentative

1. [Ouvrir un contexte Chromium isolé](../src/runner/session.ts) et poser les restrictions réseau avant la première navigation. Retrouver le formulaire, son bouton et la cible du geste.
2. [Préparer des valeurs synthétiques](../src/form/values.ts) à partir des libellés, noms, types et contraintes. Un marqueur aléatoire permet de distinguer l’essai courant des fiches existantes. Quand le format l’interdit, le moteur peut utiliser une autre valeur suffisamment distinctive.
3. Observer les requêtes de lecture déjà effectuées. Une [page de liste liée](../src/runner/navigation.ts) peut être consultée dans une session distincte, sans autoriser de création. Conserver les références disponibles avant l’action.
4. Saisir les champs. Vérifier si l’application a déjà produit un brouillon pendant la frappe. Un enregistrement fait avant la validation ne suffit pas à créditer un bouton inerte.
5. Soumettre avec le geste prévu. Comparer le contenu de la [requête](../src/evidence/wire.ts) à l’intention quand le format est compris. Compter les événements de formulaire, écritures attribuées et réponses séparément.
6. Faire des [lectures indépendantes](../src/runner/read.ts) pendant la fenêtre d’observation. Un succès HTTP, le corps de la réponse de création et le texte d’une notification ne constituent jamais à eux seuls une relecture.
7. [Évaluer les observations](../src/core/decision.ts) et signaler les divergences. Les essais répétés sont regroupés seulement si leur interprétation concorde.

Le scénario `click` sert de référence. `type` simule la frappe progressive des contrôles compatibles avant de cliquer. `enter-button` active le bouton au clavier. `enter-field` utilise Entrée dans un champ monoligne compatible. L’absence de cible sûre produit une couverture partielle.

## Où regarder

| Source | Comment elle est trouvée | Limite importante |
| --- | --- | --- |
| REST | Trafic réel, ressource soumise, liste indiquée par le serveur ou le formulaire, GET du projet corrélé | Une seule fiche ou une page filtrée ne prouve pas l’unicité |
| GraphQL | Requête de lecture observée, analyse de l’opération et relation avec la mutation | Les requêtes opaques ou changeantes peuvent empêcher la relecture |
| HTML | Navigation, lien de retour, redirection après POST et nouvelle réponse HTML | L’analyse du HTML téléchargé est hors ligne, scripts désactivés |
| Navigateur | Contenu structuré de localStorage ou IndexedDB dans un document inerte de même origine | Une requête serveur ne peut pas être confirmée par le cache du navigateur |
| SQLite de test | Option explicite `--sqlite` et unique fichier admissible dans le périmètre local | Les colonnes ambiguës, les lignes non attribuables et les grandes bases empêchent une conclusion |

Les identifiants d’une réponse permettent de rapprocher des lectures complémentaires. Pour assembler une [liste abrégée avec le détail d’une fiche](../src/core/paired.ts), le moteur exige une identité unique sur la même ressource. Une ville lue dans l’entreprise du contact ne complète pas un champ absent sur le contact lui-même.

Dans une [réponse HTML](../src/evidence/match-record.ts), un libellé accessible tel que « Venue name » peut désigner la colonne homonyme du tableau après normalisation. Un exemple de saisie affiché dans le champ ne suffit pas. Ce rapprochement est limité aux en-têtes explicites. Un objet JSON imbriqué décrivant un lieu reste séparé du reste de la fiche.

Quand une soumission HTML redirige vers le catalogue avec un paramètre de confirmation, le moteur peut aussi consulter la version sans paramètre déjà visitée au début du parcours. Il exige la même origine et le même chemin, puis compare les lectures. Il ne retire jamais un filtre pour inventer une adresse. Le [banc de bibliothèque](../benchmarks/library/README.md) reproduit ce cas avec un navigateur et un catalogue en HTML.

Quand une liste liée omet des colonnes, un [lien explicite de la ligne](../src/runner/linked-detail.ts) peut suffire. Il faut une liste complète, un marqueur attribuable, une seule ligne, un identifiant et un lien `self` qui désigne directement cet identifiant dans la même collection. La relecture exige que le lien soit encore déclaré. HumanTest ne fabrique pas de requêtes à partir d’identifiants isolés.

La [pagination](../src/evidence/pagination.ts) suit les liens suivants explicites et cohérents d’une même collection. Elle borne une lecture à six pages et 1 000 lignes. Les totaux incompatibles, filtres, curseurs opaques et caches signalés limitent la portée. Deux fiches visibles contenant le marqueur peuvent suffire pour constater un doublon même si la liste est incomplète.

## Une réponse d’erreur, une fiche déjà enregistrée

Le diagnostic reste partiel quand le serveur signale une erreur et que la fiche exacte est retrouvée. Le signal `retryRisk` décrit une seule écriture attribuée, une collection lisible, une correspondance complète et stable et aucune contradiction entre lectures. Un nouvel envoi pourrait créer un doublon. Le test cherche à relire la fiche sans rejouer l’écriture de cette tentative.

Le compteur `writes` mesure les requêtes observées par le navigateur. Une coupure sur une connexion réutilisée peut s’accompagner d’une répétition au niveau du transport sans nouvel événement de formulaire. Si des lectures indépendantes stables montrent deux lignes distinctes ou un champ incorrect malgré l’erreur, le résultat indique le défaut avec `error-with-records`. Un échec ne permet pas de suivre les liens contenus dans la réponse d’erreur.

## Fin de série et nombre de lignes

Les observations positives nécessitent plusieurs lectures stables. Le réglage courant vise 3 200 ms après le geste avec 640 ms de calme. Le temps réel figure dans chaque rapport. `--quick` peut accepter une observation stable plus tôt et omet la relecture de fin de série.

- Les fiches de plusieurs essais serveur suffisamment identifiables sont recherchées dans une nouvelle session. Une lecture commune à plusieurs fiches est mutualisée. Si seule la dernière fiche reste visible, le bilan de la série peut échouer malgré des gestes réussis individuellement.
- Une perte de visibilité de toutes les fiches HTTP peut s’expliquer par l’isolation des sessions. Une anomalie ne permet jamais de dater une suppression définitive.
- Pour une application purement locale, le moteur quitte la page de création et ferme l’onglet. Il compare encore les données dans le même profil isolé. Cette étape détecte notamment les nettoyages de fin de page.
- Avec SQLite, l’évolution du nombre de lignes de la table est comparée à la référence sans exporter sa taille. Retrouver le marqueur dans une table qui ne grandit pas peut indiquer un remplacement. L’ajout de lignes concurrentes ne suffit pas pour annoncer un doublon.
- `--checkpoint` conserve en privé des repères pour une [relecture ultérieure](../src/runner/recheck.ts). Un redémarrage réel se vérifie séparément. Le moteur ne redémarre jamais l’application de l’utilisateur de sa propre initiative.

`freshSession.visible` compte les essais retrouvés, y compris lorsqu’il existe une divergence, plusieurs lignes ou un changement d’identité. `found` retient les essais avec une seule fiche conforme. `initial` et `initialCount` distinguent les défauts déjà présents au départ. Un repère jamais observé sur une collection complète reste indéterminé s’il n’apparaît pas à la relecture. Il peut aussi apparaître tardivement.

Un premier contrôle web avec `--checkpoint` conserve séparément les marqueurs effectivement transmis. `lookupMarkers` en donne le nombre. Une commande ultérieure avec `--sqlite` exige un dossier et une autorisation de lecture distincte. Elle reconstitue l’intention à partir du même formulaire. Deux lectures de la même table sont nécessaires pour attribuer des données. Le rapport porte `lookup: true` et le verdict web d’origine dans `prior`. Une absence en base reste indéterminée puisqu’aucune table ni ligne d’origine n’a été identifiée avant cette première lecture.

## Comparer des campagnes sans ouvrir l’application

1. Le [lecteur local](../src/cli/review.ts) prend un rapport unique, le répertoire de ce rapport ou un export. Le [décodeur](../src/review/validation.ts) construit un nouvel objet à partir des propriétés autorisées. Le téléchargement proposé par le rapport HTML produit le même fichier que `export`.
2. L’[analyse](../src/review/assess.ts) examine chaque essai. Une erreur HTTP suivie d’une fiche retrouvée signale un risque de doublon. L’agent doit d’abord examiner les fiches qui existent déjà.
3. Le [comparateur](../src/review/analyze.ts) aligne le geste et son numéro de répétition, puis examine les changements de parcours, de source, de champs et de période d’observation. Le fichier ne contient pas l’adresse du formulaire. Une personne doit donc confirmer que les deux campagnes portent sur le même scénario.
4. Le [comparateur web](../src/explorer/browser.ts) calcule le résultat dans l’onglet. Le [MCP distant](../src/mcp/remote.ts) reçoit seulement des références temporaires vers les exports sélectionnés ou les exemples publics. Son code ne contient pas le moteur de test. L’analyse vérifie la cohérence interne des exports. Elle ne peut pas garantir leur authenticité.

Le [MCP local](../src/mcp/local/workflow.ts) prépare un plan privé valable dix minutes. Une réservation exclusive rattache chaque lancement à une seule campagne. Reconnecter un client avec le même identifiant permet de suivre cette campagne. Le contrôle de la destination et de la commande du formulaire peut arrêter les essais si la page change. Les autorisations sont fixées au démarrage. La lecture SQLite s’autorise séparément. Voir le [guide des deux serveurs](mcp.md#français).

## Rejouer une régression

`--proof` produit deux scripts qui soumettent des valeurs inédites. Lorsqu’un GET du projet intervient dans la comparaison avec SQLite, les deux scripts recherchent de nouveau cette route dans le dossier autorisé avec `HUMANTEST_SQLITE_PROJECT`. Le [test de bout en bout](../tests/acceptance/cli-engine.test.ts) conserve une base correcte et présente une ville erronée dans l’API. Les scripts échouent tant que ce désaccord persiste. Les scripts originaux passent une fois la réponse corrigée. Pour consulter les anciennes fiches sans création supplémentaire, il faut utiliser `recheck`.

## Protection des données et coût

Le contrôle est conçu pour des applications locales de test de confiance. Le [filtre réseau](../src/runner/guard.ts) restreint le navigateur aux origines autorisées. Il bloque notamment les WebSockets, les navigations hors périmètre et les écritures qui ne portent pas les valeurs attendues. Une limite de huit écritures attribuées par tentative protège des boucles. La soumission peut déjà avoir produit des effets quand cette limite est atteinte.

Le lecteur utilise des requêtes indépendantes avec cache désactivé, limite la concurrence réseau et n’envoie pas de justificatifs d’identité importés. Les cookies générés par la session de test peuvent accompagner ses lectures. Le moteur observe les formulaires et peut consommer une copie bornée de petites réponses `fetch` pour distinguer les réponses terminées des flux encore ouverts. Cela ne crée pas une seconde requête. L’instrumentation, le navigateur headless et le blocage de ressources peuvent modifier le comportement d’une application.

Les rapports usuels utilisent des catégories de champs, des compteurs et des raisons prédéfinies. Ils excluent les valeurs, noms réels des champs, réponses brutes, adresses privées et noms des tables. L’analyse `inspect`, la sortie `spec`, une copie effectuée par `variant`, les journaux de l’application et `checkpoint.private.json` restent privés. Les données fictives persistent dans la cible. Seules les démonstrations internes nettoient leurs propres environnements.

Le cache d’exécution est distinct des projets inspectés. `HUMANTEST_HOME` permet de choisir un cache isolé. La préparation vérifie une version et une empreinte verrouillées de Playwright Core. Le téléchargement de Chromium et l’installation de dépendances peuvent demander un accès réseau. Le contrôle lui-même ne nécessite aucun service d’IA externe.

