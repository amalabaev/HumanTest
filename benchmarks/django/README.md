# Contre-épreuve Django de HumanTest

Ce banc local teste de vrais `ModelForm`, `CreateView`, `ListView` et le middleware CSRF de Django. Les pages HTML fonctionnent sans JavaScript. La version testée est Django 5.2.20 avec Python 3.11.

## Lancement

Depuis ce dossier, créer et activer un environnement virtuel Python. Le moteur doit déjà disposer de Node, Playwright et Chromium. Remplacer le chemin fourni à `--bundle` par celui du fichier public `humantest.cjs` si nécessaire.

```sh
python -m venv .venv
```

Activer avec `.\.venv\Scripts\Activate.ps1` sous PowerShell ou `. .venv/bin/activate` sous Unix, puis lancer les commandes suivantes.

```sh
python -m pip install --only-binary=:all: -r requirements.txt
node ../../skills/humantest/scripts/humantest.cjs doctor --json
python run.py --bundle ../../skills/humantest/scripts/humantest.cjs --smoke
```

Le mode court effectue trois clics sur trois bases indépendantes. Il vérifie un ajout conforme, une ville remplacée et deux insertions issues d’un même POST.

Le banc copie le moteur hors des sources. Si `doctor` affiche `runtime: source` et que le cache privé est vide, choisis un répertoire temporaire pour `HUMANTEST_HOME`. Dans le même terminal, exécute `node ../../skills/humantest/scripts/humantest.cjs setup` avant de lancer le banc. L’option `--offline` suffit si les dépendances sont en cache.

- Retirer `--smoke` pour exécuter les 192 essais complets en série, soit environ treize minutes.
- `--mode url` limite le test à l’URL seule. `--mode sqlite` autorise la lecture du dossier temporaire contenant l’unique base de test.
- `--profile direct --effect city` cible une page séparée qui remplace la ville.
- `--hide-city` omet la ville du tableau de résultats pour comparer les limites du HTML et la lecture SQLite. Avec `--smoke`, ce contrôle prend quatre clics.

## Lecture des résultats

Chaque passe copie le bundle dans un répertoire temporaire et consigne son empreinte. Un second processus rouvre chaque base en lecture seule et sert de nouveau la liste. Les valeurs de référence sont celles du POST reçu par Django. La transformation des champs avant envoi reste hors périmètre.

Le dossier affiché contient `bilan.md`, les versions et les résultats synthétiques. Choisir un nouveau dossier avec `--out`, ou conserver le dossier temporaire proposé. Les bases et les traces privées sont supprimées après la passe. `python compare.py DOSSIER` refait le rapprochement sans navigateur. `python -B -m unittest test_comparison` contrôle le comparateur.

Le code de sortie 0 indique que les constats concordent avec la base, y compris les abstentions justifiées quand la ville est masquée. Le code 2 signale un écart à examiner.
