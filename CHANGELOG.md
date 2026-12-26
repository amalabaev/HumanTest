# Évolution de HumanTest

## 0.3.0 · Bêta 1

- Le [comparateur](https://humantest-reports.amalabaev.chatgpt.site/?lang=fr) analyse un ou deux exports dans l’onglet. Il distingue correction observée, régression, anomalie et comparaison incomplète. Les essais omis et les changements de parcours, de délai, de pagination ou de source restent visibles.
- `export`, `audit` et `compare` fonctionnent hors ligne, sans installer Chromium. Les rapports à une seule campagne et les repères privés de la version 0.2.0 restent lisibles localement.
- Le [serveur MCP distant](docs/mcp.md#français) fournit deux outils en lecture seule pour les exports sélectionnés. Une [démonstration sous-titrée](https://humantest-reports.amalabaev.chatgpt.site/demo?lang=fr) illustre les résultats et le risque de doublon après une erreur HTTP 500.
- Le [serveur MCP local](docs/mcp-local.md) fournit un aperçu, un démarrage sur autorisation, un suivi après déconnexion et une relecture sans nouvel envoi. Les permissions pour créer des fiches et consulter SQLite sont indépendantes.
- Le rapport HTML d’une campagne permet de télécharger un export en un clic. Les relectures séparées et les repères privés en sont exclus.
- Le serveur local contrôle la commande et la destination du formulaire avant chaque tentative. En cas de changement détecté, il interrompt les envois.
- Une dernière réponse plus lente que les deux premières dispose d’un délai supplémentaire borné. Si la fiche disparaît ou change, le contrôle reste indéterminé.
- Les distributions du skill et du serveur local sont séparées. Les deux gardent la licence MIT et les notices des bibliothèques embarquées. Un lot de 21 exports fictifs permet de reproduire 13 comparaisons.

## 0.2.0 · Bêta 2

- L’option `--demo` de l’installateur prépare Chromium, teste un annuaire temporaire et affiche le chemin du rapport. Une installation différente reste intacte.
- La [démo en ligne](https://amalabaev.github.io/HumanTest/?lang=fr) reprend les 96 essais de 12 formulaires. Les liens conservent le scénario, le geste, la source et la langue.
- L’accueil en anglais, le [guide en français](README.fr.md) et le [guide des plugins](docs/plugins.md) détaillent les installations par projet ou par utilisateur.
- Les catalogues et manifestes du dépôt réutilisent les fichiers du skill. Le moteur 0.2.0 et les mesures qui lui correspondent restent inchangés.
- L’archive légère contient la licence MIT et les notices des dépendances. Le kit inclut les rapports consultables hors ligne.

## 0.2.0 · Version locale

### Découverte de la preuve

- Dossier de projet, URL locale ou scénario Playwright comme point de départ.
- Analyse statique des configurations de test, routes, appels de lecture et descriptions OpenAPI JSON. Les scripts de l’application restent inactifs pendant cette analyse.
- Détection des listes REST et GraphQL, des vues HTML, du stockage local et d’IndexedDB. Lecture directe d’une petite base SQLite de test sur autorisation explicite.
- Prise en compte du filtrage, des pages suivantes, des compteurs, des branches annexes et des identifiants contradictoires.
- Lecture du détail explicitement lié à une ligne identifiée dans une liste abrégée. Détection statique de déclarations GET simples dans des points d’entrée Flask et FastAPI.
- Rapprochement des 64 premières routes de lecture avec la ressource réellement soumise. Après redirection HTML, prise en compte d’une liste sans filtre déjà visitée.

### Diagnostic

- Quatre gestes dans des contextes neufs, comparaison des champs saisis, envoyés et retrouvés.
- Distinction entre doublon, envoi répété dédoublonné, valeur différente et champ invisible.
- Contrôle après sortie du formulaire ou en session neuve. Signalement des écrasements possibles et des fiches visibles malgré une réponse d’erreur.
- Repères privés facultatifs pour relire les mêmes fiches après une relance autorisée, sans nouvelle soumission.
- Suivi des doublons, des valeurs différentes et des apparitions tardives. Première lecture SQLite possible après un contrôle web avec repères privés, sans recréer de données.
- Après une erreur ou une coupure réseau, distinction entre le signal du navigateur et les fiches relues. Prise en charge des lectures lentes avec une fenêtre d’observation étendue.

### Utilisation

- Installateur local sans remplacement, vérification du moteur et mode hors ligne si les dépendances sont en cache.
- Rapports bilingues HTML et terminal, JSON complet et bilan compact pour les agents.
- Export de régressions strictes pour Node et Playwright Test. Variante d’un scénario existant dans une copie distincte.
- Douze applications de démonstration, un atelier qui redémarre deux services SQLite et un exemple portable de découverte par dossier avec vérification indépendante.

### Validation

- Le [bilan mesuré](docs/mesures.md) distingue les confirmations pendant la fenêtre de lecture des créations encore présentes après redémarrage. Les applications de test couvrent aussi le cas où une API masque une ville erronée dans SQLite.

- Tests automatisés, bancs de lectures imparfaites, comparateur SQLite séparé et comparaison de deux paires de versions publiées de composants. Rejeu d’une même régression sur les versions initiale et corrigée d’une bibliothèque en HTML. Les procédures et limites sont documentées dans le [guide de validation](docs/validation.md).

## 0.1 · Pilote

Prototype conservé séparément du projet 0.2.0. Cette version ne l’écrase pas.

