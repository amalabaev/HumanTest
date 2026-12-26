# HumanTest · 110 contrôles sémantiques

Le banc reprend les 110 cas de l’audit indépendant des sauvegardes. Il mesure la justesse du **diagnostic**. Par exemple, si une soumission crée deux fiches visibles, le contrôle réussit quand HumanTest annonce un doublon.

## Exécution

Depuis la racine du projet, avec Node.js 22.13 ou plus récent et le Chromium de HumanTest déjà installé, vérifier le moteur puis choisir une commande. En cas de dépendance manquante, voir la [préparation de HumanTest](../../README.fr.md#installer-le-skill).

```sh
node skills/humantest/scripts/humantest.cjs doctor --json
node benchmarks/semantic/run.cjs --quick
node benchmarks/semantic/run.cjs
node benchmarks/semantic/run.cjs timing --json
node benchmarks/semantic/run.cjs timing/slow-get
```

Le mode complet joue les 110 cas. Le mode rapide en sélectionne 16 dans les dix familles, avec les mêmes durées et exigences. Chaque cas utilise un clic dans un contexte Chromium neuf et un serveur éphémère sur la boucle locale. Toutes les données sont fictives, en mémoire. Le banc charge directement le [bundle compilé](../../skills/humantest/scripts/humantest.cjs) et n’installe rien.

## Cas d’origine

| Famille    | Cas | Ce que le banc vérifie                                                                        |
| ---------- | --: | --------------------------------------------------------------------------------------------- |
| pagination |   4 | Un filtre ou une autre page limite la preuve d’unicité.                                       |
| dictionary |   5 | Les métadonnées de pagination comptent aussi sur une table indexée par identifiant.           |
| reads      |  15 | Les caches, identifiants changeants et lectures contradictoires empêchent une confirmation.   |
| html       |  12 | Le balisage conserve les mots. Les coupures, différences et doublons restent distincts.       |
| timing     |  12 | Les refus en plusieurs fragments, délais, réponses 503 et créations tardives sont observés.   |
| controls   |  17 | Validation dynamique, contrôles natifs, transformations et champs préremplis sont distingués. |
| graph      |   8 | Les requêtes GraphQL simulées isolent filtres, fragments, branches et lectures tardives.      |
| envelope   |  14 | Les objets annexes, libellés et brouillons restent séparés des fiches.                        |
| storage    |  13 | Stockage persistant, session, cache optimiste et sauvegarde avant le clic restent distincts.  |
| relations  |  10 | Une entité liée ne fournit un champ que si le chemin le justifie.                             |

Les contrôles dynamiques sont simulés en JavaScript natif. Le serveur local simule huit scénarios GraphQL avec des réponses prédéfinies. Le banc reste indépendant de React et de tout serveur GraphQL externe.

## Deux contrôles temporels complémentaires

La commande `node benchmarks/semantic/run.cjs --settling` joue deux cas supplémentaires. Ils restent hors des 110, du mode rapide et de la sélection `timing`. Le scénario ajoute une seconde fiche après 1 350 ms. La deuxième lecture commence vers la moitié du budget de 3 200 ms.

- Avec 820 ms de délai de réponse, les deux fiches peuvent rester visibles pendant les 640 ms exigées. Le verdict attendu est `duplicate`.
- Avec 1 030 ms de délai, la durée restante est insuffisante. Le verdict attendu est `inconclusive` avec le motif `unfinished`.

Dans les deux cas, deux fiches doivent apparaître dans au moins deux lectures concordantes. Le banc utilise le temps réel de la machine.

## Critères et sortie

[criteria.cjs](criteria.cjs) fixe les verdicts recevables par cas. Les alternatives explicites, par exemple `inconclusive|duplicate`, admettent plusieurs diagnostics prudents quand les lectures se contredisent. Une confirmation exige une collection, une fiche, deux lectures stables au minimum et tous les champs contrôlés égaux. Un doublon exige au moins deux fiches. Une valeur incorrecte exige un écart explicite. Le banc vérifie aussi les canaux HTML et GraphQL, les refus, la couverture et les écritures avant soumission.

Les délais réels figurent dans [run.cjs](run.cjs). Les résultats portent sur la fenêtre observée. Ajouter `--json` pour obtenir les compteurs et les seuls écarts sur la sortie standard. Aucun fichier de rapport n’est créé.

| Code | Sens                                          |
| ---: | --------------------------------------------- |
|    0 | Tous les contrôles sélectionnés passent.      |
|    1 | Au moins un écart de diagnostic ou de preuve. |
|    2 | Arguments invalides ou exécution impossible.  |
|  130 | Interruption demandée.                        |
