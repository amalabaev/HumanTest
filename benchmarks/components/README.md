# Deux régressions sur des composants publiés

Ce banc utilise les paquets npm officiels verrouillés dans le projet HumanTest. Une petite application locale de carnet d’adresses charge les fichiers des composants tels qu’ils sont installés. L’application de démonstration, son formulaire et son serveur en mémoire sont synthétiques. Les résultats concernent uniquement les versions, les gestes et les paramètres décrits ici.

## Reproduire

Depuis la racine de HumanTest, préparer le projet puis lancer le banc. Le dossier de sortie demandé doit être neuf.

```sh
npm ci --ignore-scripts
npm run build
node skills/humantest/scripts/humantest.cjs setup
node benchmarks/components/run.cjs ../mesures-composants
```

Le contrôle complet effectue deux fois chaque geste sur quatre pages, soit 32 tentatives. Le mode `--quick` réduit la durée et le nombre de répétitions pour une vérification locale. Ce banc passe au moteur la seule URL de l’application. Le lecteur n’a aucun sélecteur, nom de colonne ou accès au compteur privé du serveur.

## Comportement attendu

| Paquet et version | Condition reproduite | Contrôle |
| --- | --- | --- |
| `@fluentui/web-components` 3.0.0-rc.21 | Entrée dans le champ | Deux soumissions, deux requêtes acceptées et deux contacts |
| `@fluentui/web-components` 3.0.0-rc.22 | Les mêmes quatre gestes | Un seul contact conforme par tentative |
| `inputmask` 5.0.2 | Insertion immédiate du téléphone dans le masque, clic ou Entrée | La différence apparaît dans la requête puis dans la fiche relue. La frappe progressive donne la valeur attendue |
| `inputmask` 5.0.3 | Les mêmes quatre gestes | Téléphone conforme dans la requête et dans la fiche |

Le scénario Inputmask reproduit un masque spécifique avec préfixe visible. La saisie immédiate de Playwright `fill` et la frappe caractère par caractère n’ont pas la même séquence d’événements. Une différence sur `fill` ne démontre donc pas un défaut pour toutes les saisies réalisées par un humain.

Le serveur compte les insertions. Sur la passe complète attendue, il reçoit 34 fiches pour 32 gestes, dont les deux lignes supplémentaires de la première version du composant Fluent. Les assertions contrôlent les versions, le profil de chaque geste, le nombre de soumissions et de réponses acceptées, les champs et le compte de fiches. Les mesures, le rapport JSON et le rapport HTML se trouvent dans le dossier de sortie.

Le code du banc et l’application figurent dans [run.cjs](run.cjs) et [fixture.cjs](fixture.cjs). Seul le dépôt de développement installe ces quatre versions. L’archive légère du skill n’embarque aucune de ces bibliothèques.

