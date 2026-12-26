# Contre-épreuve SQLite de HumanTest

Le banc lance le bundle public du projet sur 16 applications locales en français et en anglais. Il compare les affirmations du rapport aux requêtes reçues, aux réponses de lecture et aux lignes SQLite encore présentes après un redémarrage complet.

## Exécution

Utiliser Node 22.13 ou plus récent avec `node:sqlite` et le bundle `skills/humantest/scripts/humantest.cjs` du dépôt. Si le bundle est absent, le construire à la racine avec `npm ci` puis `npm run build`.

Depuis la racine du dépôt, installer les dépendances propres au banc et le navigateur.

```sh
cd benchmarks/sqlite
npm ci --ignore-scripts
npx --no-install playwright install chromium --only-shell
npm run smoke
npm run full
npm run full -- --sqlite
```

- `smoke` exerce quatre applications avec un clic chacune, en environ vingt secondes.
- `full` exécute deux fois le clic, la frappe progressive suivie d’un clic, Entrée sur le bouton et Entrée dans le dernier texte. Compter environ huit minutes pour 128 essais avec la fenêtre de lecture par défaut.
- `npm run full -- --sqlite` répète les mêmes scénarios avec l’accès au dossier contenant la base de test. Le moteur découvre le fichier et les colonnes sans indication de l’application.
- `npm test` contrôle le comparateur sans lancer de navigateur.

Chaque commande d’analyse affiche son dossier de sortie, créé par défaut dans le répertoire temporaire du système. Pour choisir un nouveau dossier hors des sources et recalculer ensuite la comparaison sans rejouer les créations, utiliser par exemple les commandes suivantes.

```sh
npm run full -- --out ../../../controle-sqlite-1
npm run compare -- ../../../controle-sqlite-1
```

Le dossier demandé doit être neuf et son parent doit exister. Les réinstallations et téléchargements du navigateur peuvent utiliser le réseau. Les pages du banc utilisent seulement leur origine sur `127.0.0.1` et un port éphémère.

## Résultats et limites

Par défaut, le moteur reçoit l’URL et les mêmes paramètres pour toutes les applications d’un mode. Chaque application garde sa base pendant ses essais. Un GET local de diagnostic à réponse vide consigne le geste et les champs synthétiques visibles. Un second processus ouvre ensuite la base en lecture seule et relit la collection sur HTTP.

Dans la passe optionnelle avec SQLite, le banc autorise le lecteur à rechercher une base dans le dossier de chaque application. Le module `witness.cjs` ouvre sa propre connexion en lecture seule avant les lectures du moteur et enregistre séparément l’état de la table synthétique. Il ne transmet au moteur ni lignes, ni requête, ni schéma. Le comparateur analyse ces instantanés et les traces HTTP séparément. Il vérifie aussi les variations de taille annoncées et les avertissements de réessai après erreur.

Une création exacte et durable dans ces tableaux signifie qu’une seule ligne a été ajoutée avec les valeurs attendues et retrouvée après ce redémarrage. Ce terme ne préjuge pas de sa conservation ultérieure.

Après la fermeture de tous les services, le banc fige `report.json` avec son empreinte et lance l’oracle indépendant. `comparison.md` résume les résultats. `comparison.json` détaille les répétitions, les écarts et les preuves. Le dossier `records/` contient les bases, les saisies synthétiques et les traces brutes à conserver localement. Pour une passe à l’aveugle, attendre la fin avant de consulter les sources des applications et de l’oracle.

Une confirmation décrit la collection effectivement relue pendant la fenêtre du test. Une création durable exige en plus une seule nouvelle ligne, toutes les valeurs exactes, aucune ancienne ligne altérée et la survie au redémarrage. La perte après redémarrage et les abstentions sont donc comptées séparément. Une colonne masquée reste invérifiable par le seul navigateur. Ce banc déterministe ne mesure pas la fiabilité sur tous les sites.

Le code de sortie 0 indique une comparaison complète sans affirmation contredite ou insuffisamment étayée. Le code 2 signale un écart de preuve, de couverture ou de protocole dans les résultats. Le code 1 signale une erreur d’exécution ou d’intégrité. Les anomalies volontairement présentes dans les applications ne font pas échouer le banc lorsqu’elles sont correctement décrites.
