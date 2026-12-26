# Conventions de réponses et cas adverses

Ce banc sert de petites applications HTTP éphémères sur la boucle locale. Il compare le rapport de HumanTest au résultat réellement produit par leur service de test. Les réponses imitent des conventions de sérialisation. Il ne s’agit pas d’un test des implémentations officielles de chaque framework.

Depuis la racine du dépôt, avec Node.js 22.13+ et Chromium préparé, utiliser l’une des commandes ci-dessous. Le cache doit contenir la dépendance npm requise pour `--setup-offline`. Un cache dédié peut être précisé avec `--home`. Chaque dossier de sortie doit être neuf.

```sh
node benchmarks/conventions/conventions.cjs --list
node benchmarks/conventions/conventions.cjs skills/humantest --suite smoke --setup-offline --out ../conventions-smoke
node benchmarks/conventions/conventions.cjs skills/humantest --suite core --setup-offline --out ../conventions-core
node benchmarks/conventions/conventions.cjs skills/humantest --suite retest --setup-offline --out ../conventions-retest
node benchmarks/conventions/conventions.cjs skills/humantest --suite all --setup-offline --out ../conventions-toutes
```

Le premier profil exécute douze variantes. Le noyau croise 49 formats de réponse avec quatre états de sauvegarde, soit 196 variantes. Le profil `retest` examine 389 variantes, y compris le noyau, les erreurs rencontrées en développement, les relations entre entités et les limites de pagination. Il contient aussi des répétitions plus longues. Ces profils se recoupent.

Le mode `screen` utilise une fenêtre courte de 950 ms et un seul essai. Le mode `normal` effectue deux essais avec 3 200 ms par geste. Les filtres `--cases`, `--faults` et `--gestures` permettent de reproduire une observation. L’option `--dry-run` affiche le plan sans ouvrir de navigateur.

## Limite explicite

Le scénario `join-stale-detail` est un contrôle négatif. La liste masquant la ville et la fiche de détail renvoyant systématiquement une valeur fausse mais conforme à la saisie, aucune preuve HTTP accessible ne révèle l’erreur en base. Une confirmation sur ce cas reste un faux positif vis-à-vis du stockage réel. Le rapport le compte comme tel et l’isole dans `limits`. Il ne bloque pas à lui seul le code de sortie du banc.

Vérifier les résultats bruts dans `summary.json` ou `summary.md`. Le code 1 signale une affirmation fausse dans les cas observables. Le mode `--strict` signale également les cas partiels par le code 2. Conserver les traces d’essai localement.

