# La fiche de livre qui perd son éditeur

Ce banc confronte un message de succès, les données envoyées par le navigateur, le catalogue consultable en HTML et les lignes relues par un témoin SQLite. Le moteur ne connaît ni le schéma de la base ni le routage. Il reçoit seulement le chemin du projet, où une configuration Playwright indique la racine de l’application.

## Reproduire

Depuis les sources [préparées](../../docs/validation.md), lancer la commande suivante.

```sh
node benchmarks/library/run.cjs --out ../mesures-bibliotheque
```

Le test exporté fonctionne en dehors du dépôt. Par défaut, le banc prépare son environnement temporaire avec `setup --offline`. Si les fichiers nécessaires manquent, définir `HUMANTEST_HOME` sur un dossier temporaire puis lancer `node skills/humantest/scripts/humantest.cjs setup`. Garder la variable dans le même terminal pour le banc. L’option `--engine` utilise l’environnement déjà préparé pour le skill indiqué.

Le dossier de sortie doit être neuf. Sans `--out`, un dossier temporaire est créé. L’option `--quick` réduit le nombre d’essais à un par geste avec une observation plus courte. Pour vérifier une archive extraite, fournir `--engine` avec le chemin du fichier `humantest.cjs`.

## Le défaut

La bibliothèque présente un formulaire de création et un catalogue. Après le POST, le serveur ajoute une ligne et redirige vers le catalogue avec un paramètre de confirmation. Le bouton doit se désactiver pendant l’envoi. Deux implémentations de la même ligne sont comparées.

| Variante | Contrôle désactivé | Effet quand on appuie sur Entrée dans le champ Éditeur |
| --- | --- | --- |
| Défectueuse | `document.activeElement` | L’éditeur est absent du formulaire sérialisé. Le serveur enregistre sa valeur de secours. |
| Corrigée | `evenement.submitter` | Le bouton est désactivé. Les trois champs arrivent au serveur. |

Le message « Livre ajouté au catalogue » figure bien dans la variante défectueuse. Un scénario Playwright qui se contente de l’attendre réussit.

## Contrôles indépendants

1. Un essai vérifie la présence du message malgré le champ manquant.
2. Sur chaque version et sur une base neuve, `plan` trouve le lien de création et reste sans écriture. `check` essaie les quatre gestes, deux fois chacun. Les résultats attendus sont six fiches conformes sur huit avant correction, huit ensuite.
3. Les mêmes fiches sont contrôlées en session neuve puis avec `recheck`. Le témoin vérifie l’absence d’envoi supplémentaire et l’égalité des lignes avant et après cette relecture.
4. Le fichier `regression.cjs` produit sur la version défectueuse est rejoué tel quel sur deux nouvelles bases. Le banc vérifie son empreinte et exige le code 1 avant le correctif, puis 0 après.

La passe complète produit 33 requêtes d’écriture en tout, dont 16 lors du rejeu du test exporté. Chaque requête doit correspondre à une seule ligne. Le témoin confronte la charge reçue à une seconde connexion SQLite. HumanTest accède uniquement au site. Les bases, les valeurs de formulaire et les repères privés sont conservés dans les répertoires temporaires de chaque phase, retirés à leur fermeture normale. Les rapports HTML, les preuves exportées et le bilan `summary.json` restent dans le dossier de sortie.

Ces résultats décrivent un formulaire HTML avec redirection et un catalogue complet. Ils ne couvrent pas les listes virtuelles ou filtrées. Le serveur et toutes les écritures appartiennent aux applications jetables de ce banc.

