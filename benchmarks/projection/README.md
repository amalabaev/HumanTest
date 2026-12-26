# Le salon dont l’API garde la ville saisie

Cette expérience reproduit une application qui publie un annuaire depuis une source séparée. Quand la touche Entrée valide un champ du formulaire, le serveur remplace la ville en base. La liste web continue de publier la ville d’origine. Le défaut résiste aux rechargements de page, aux nouvelles sessions et au redémarrage du serveur.

## Reproduire

Depuis la racine du [dépôt préparé](../../docs/validation.md), choisir un nouveau dossier privé, hors des sources. Les deux commandes sont des processus distincts.

```sh
node benchmarks/projection/run.cjs record ../essai-salon
node benchmarks/projection/run.cjs reopen ../essai-salon
```

On peut laisser s’écouler le délai souhaité entre ces commandes. Le serveur est arrêté pendant cet intervalle. Garder le dossier, le moteur et le port disponibles. La première commande crée huit fiches fictives dans sa propre application de test. La seconde rouvre la base en lecture seule et refuse toute nouvelle soumission. En cas de port momentanément occupé, relancer uniquement la seconde commande une fois le port de nouveau disponible.

Les traces contiennent des données de test, une base et des repères privés. Conserver le dossier en local. Pour partager les compteurs, utiliser le petit fichier `reread-…-result.json` produit à la fin de la seconde commande.

## Ce qui est contrôlé

1. Le moteur reçoit le dossier de l’application, sans table, colonne, requête ou sélecteur. Une configuration Playwright donne l’origine. Le premier contrôle identifie la collection à partir du POST. Le GET indépendant et la session neuve voient huit fiches conformes.
2. Le service redémarre dans un nouveau processus. Le moteur relit les repères d’origine sur le web. Les huit fiches semblent toujours conformes. La liste lit un autre fichier que SQLite.
3. Les mêmes repères servent à la première lecture SQLite autorisée. Les huit fiches sont visibles. Les deux essais avec Entrée dans le champ ont une ville différente. Les valeurs de nom et de courriel concordent.
4. Un témoin séparé compare par identifiant les lignes de la base et le contenu publié. Il exige zéro nouveau POST et vérifie que les octets des deux fichiers n’ont pas changé.

Le terme `changed` signifie que la valeur diffère de la saisie. Dans cette expérience, le défaut existe dès la création. Le redémarrage ne l’a pas causé. Le témoin peut l’établir car il compare les deux sources dès la première commande. Pour une vraie application sans témoin, un premier accès à SQLite après coup démontre seulement l’état de la base au moment du contrôle.

