# Formulaires Flask et FastAPI

Ce banc vérifie la découverte de routes dans de véritables projets Python. Chaque scénario lance un seul serveur sur `127.0.0.1` avec un port éphémère et une nouvelle base SQLite contenant un livre témoin. Un navigateur à la fois. Aucun compte ou projet utilisateur n’est requis.

## Reproduire

Prévoir Python, Node et le moteur compilé `humantest.cjs`. Banc vérifié avec Python 3.11.3, Node 24.19.0, Flask 3.1.3 et FastAPI 0.168.4. Depuis `benchmarks/python` dans le dépôt préparé, exécuter ces commandes PowerShell.

```powershell
$bundle = (Resolve-Path -LiteralPath '../../skills/humantest/scripts/humantest.cjs').Path
$lab = New-Item -ItemType Directory -Path '../../../ht-python-lab'
python -m venv (Join-Path $lab '.venv')
$python = Join-Path $lab '.venv/Scripts/python.exe'
& $python -m pip install -r requirements.txt
node $bundle doctor --json
& $python -B run.py --bundle $bundle --smoke --out (Join-Path $lab 'smoke.json')
& $python -B run.py --bundle $bundle --out (Join-Path $lab 'full.json')
```

Sous macOS ou Linux, utiliser `.venv/bin/python`. Préparer le moteur et Chromium en suivant [le guide de validation](../../docs/validation.md) avant les essais. Le banc ne télécharge rien pendant la mesure. `--out` est facultatif et doit désigner un nouveau fichier. Le code de sortie du banc vaut 0 si les observations concordent avec l’oracle, y compris pour les anomalies attendues.

Les commandes suivantes ciblent un seul cas, puis les deux contrôles de couverture. Les deux dernières complètent la matrice par les langues inversées.

```powershell
& $python -B run.py --bundle $bundle --framework fastapi --language fr --effect hidden-city
& $python -B run.py --bundle $bundle --smoke --effect unmounted --effect custom
& $python -B run.py --bundle $bundle --framework flask --language en --out (Join-Path $lab 'en-flask.json')
& $python -B run.py --bundle $bundle --framework fastapi --language fr --out (Join-Path $lab 'fr-fastapi.json')
```

## Protocole

La commande `check DOSSIER --test-data --checkpoint` reçoit le dossier de l’application. `playwright.config.ts` fournit l’origine et `book.spec.ts` ouvre `/books/new`. Aucun point de lecture ni nom de colonne n’est fourni à HumanTest. Le formulaire envoie seulement un POST JSON sur `/api/books/create`. Le serveur renvoie un HTTP 204 vide. La page ne lit jamais la collection. Le GET de Flask est déclaré par `@app.route("/api/books", methods=["GET"])`, celui de FastAPI par `@app.get("/api/books/all")`. La route des auteurs reste hors périmètre.

Le banc lance ensuite une seule commande `recheck DOSSIER --from SORTIE --sqlite --no-save`, sans nouvelle création. Le témoin HTTP de type WSGI ou ASGI compte les requêtes, confronte chaque POST aux nouvelles lignes SQLite, contrôle le contenu du GET et vérifie que la base reste identique pendant la relecture. Il rouvre la base après arrêt du serveur. La sortie JSON ne contient que les versions, le SHA-256 du bundle, les mesures, les gestes et les états des champs. Les saisies, le checkpoint privé et la base restent dans les données temporaires supprimées à la fin de chaque scénario.

| Cas | Fait en base | Lecture initiale | Première relecture SQLite |
| --- | --- | --- | --- |
| `normal` | Une ligne exacte | confirmed | found |
| `city` | Ville remplacée | wrong-value | changed |
| `double` | Deux lignes par POST | duplicate | multiple |
| `hidden-normal` | Ligne exacte, ville absente du GET | observed | found |
| `hidden-city` | Ville remplacée, absente du GET | observed | changed |

Par défaut, Flask est en français et FastAPI en anglais. Les cinq cas utilisent quatre gestes répétés deux fois, soit 80 POST attendus. Le mode `--smoke` limite chaque cas à un clic. `--language` change la langue de la page, des libellés et des messages. Les clés `title` et `city` restent identiques dans les deux langues.

Dans le contrôle facultatif `unmounted`, le routeur ou Blueprint n’est pas monté. Le banc exige `inconclusive`, aucun GET de la collection, puis `found` en SQLite. Dans `custom`, les fichiers statiques de Flask ou la documentation de FastAPI sont désactivés. La route reste disponible. Le banc exige au moins deux lectures conformes du projet, `confirmed` puis `found`.

Ces observations concernent des applications locales, des routes littérales, des écritures immédiates et une seule table SQLite. Les gestes proviennent du rapport et sont rapprochés des POST par ordre d’arrivée. Le témoin compare la base au JSON reçu. Il ne vérifie pas les caractères tapés avant l’envoi et ne simule ni concurrence ni redémarrage de la machine.
