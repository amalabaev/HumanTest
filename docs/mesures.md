# Ce qu’HumanTest 0.2.0 a pu vérifier

Mesures locales du 25 décembre 2026, sur Windows avec Chromium 153.0.8010.12 et Playwright 1.63.0. Les applications de test utilisent des données fictives. Le moteur peut lire les données sans connaître les champs métier à l’avance, dans la limite des sources accessibles et de l’autorisation donnée.

**Ce qu’une confirmation indique.** Une seule fiche attribuable avec les valeurs attendues a été relue dans la source considérée pendant la fenêtre de contrôle. Une API peut cacher une erreur. Une table en mémoire peut disparaître à la fermeture du serveur. Il faut vérifier séparément la conservation après redémarrage.

Les [compteurs détaillés](mesures.json) indiquent l’empreinte du moteur. Le [protocole de validation](validation.md) permet de les reproduire. Les scénarios se recoupent et le nombre d’essais ne représente pas un nombre d’utilisateurs ou de projets indépendants.

## Deux applications testées à partir du seul dossier du projet

### Un annuaire qui ne montre pas la ville

La configuration Playwright du projet décrit l’origine locale, un test ouvre le formulaire et une description OpenAPI JSON déclare la liste. HumanTest ne reçoit aucune correspondance de champs, aucun nom de table et aucune requête SQL. Le formulaire ne relit pas la liste. Le serveur répond sans contenu ou renvoie une erreur après avoir enregistré les données.

| Geste, deux essais par ligne | Réponse HTTP | Ville dans la liste web | Ville retrouvée en SQLite |
| --- | --- | --- | --- |
| Clic | 204 | Absente | 2 conformes |
| Frappe progressive puis clic | 204 | Absente | 2 différentes |
| Entrée sur le bouton | 500 | Absente | 2 conformes |
| Entrée dans le champ | 204 | Absente | 2 conformes |

L’API seule ne permettait pas de vérifier la ville. Avec les repères privés de la première passe et la permission de lire la base de test, `recheck --sqlite` a retrouvé les huit fiches, avec six conformes et deux villes différentes. **Le serveur n’a reçu aucun nouvel envoi.** Les deux erreurs 500 n’ont pas empêché l’enregistrement. Un nouvel essai pourrait créer un doublon.

Reproduire avec `node skills/humantest/scripts/example.cjs --lang fr`. Cet exemple établit ce qui est présent au second passage. Pour vérifier aussi la progression du nombre de lignes, demander la lecture de la base dès `check`.

### Une bibliothèque qui affiche toujours « Livre ajouté »

L’application a été conçue séparément du moteur. Le premier essai a trouvé la valeur erronée, mais le retour au catalogue avec un paramètre de confirmation empêchait une conclusion sur les gestes corrects. La version livrée peut aussi consulter le catalogue sans paramètre si elle l’a déjà visité. Ce cas sert maintenant de test de régression.

HumanTest n’avait accès qu’aux réponses HTML. Un témoin extérieur a comparé chaque POST aux lignes écrites en SQLite. Quand l’utilisateur appuyait sur Entrée dans le champ Éditeur, le formulaire désactivait le champ actif. Le serveur recevait un livre sans éditeur et enregistrait une valeur de remplacement. Le scénario Playwright qui ne vérifiait que le message de succès passait malgré ce défaut.

| Version | Fiches relues | Fiches conformes | Résultat du même fichier `regression.cjs` |
| --- | ---: | ---: | --- |
| Désactivation de `document.activeElement` | 8/8 | 6/8 | Échec, code 1 |
| Désactivation de `evenement.submitter` | 8/8 | 8/8 | Succès, code 0 |

Les deux relectures explicites n’ont envoyé aucune nouvelle fiche. Le test de régression strict, lui, recrée ses propres données. Le [banc de bibliothèque](../benchmarks/library/README.md) vérifie l’empreinte du test exporté avant et après le rejeu.

## Ce que l’accès à SQLite a changé

Le [comparateur SQLite](../benchmarks/sqlite/README.md) lance seize petites applications, toutes testées deux fois pour chacun des quatre gestes. Il consigne les requêtes, lit les tables, arrête les services et rouvre les données après relance. HumanTest fait un passage avec l’URL seule et un second avec l’accès au projet et à la base de test, chaque fois sur des données neuves.

| Résultat sur 128 essais par mode | Web seul | Avec SQLite |
| --- | ---: | ---: |
| Nouvelles lignes exactes retrouvées après relance par le témoin | 66 | 66 |
| Confirmations données par HumanTest pendant le contrôle | 50 | 58 |
| Parmi ces confirmations, créations exactes encore présentes après relance | 42 | 58 |
| Avertissements de risque de doublon après une erreur HTTP 500 | 8 | 8 |
| Fiches retrouvées sans augmentation du nombre de lignes | 0 | 8 |
| Champs dont l’égalité ou la différence a été vérifiée | 228 | 244 |
| Champs restants sans conclusion | 36 | 20 |

Avec le web seul, huit confirmations portaient sur des fiches temporaires. Elles étaient présentes lors du contrôle, puis ont disparu à l’arrêt du service. Dans le second mode, la lecture de la base a aussi révélé huit remplacements possibles. Un marqueur retrouvé sans croissance de la table ne suffit pas à établir une création.

Dans les deux modes, les huit enregistrements suivis d’une erreur 500 étaient toujours présents après relance. HumanTest a averti qu’un nouvel envoi risquait de les dupliquer. Ces huit parcours restent défaillants pour l’utilisateur et expliquent l’écart entre les 58 confirmations et les 66 créations retrouvées par le témoin.

Une [expérience distincte](../demo/restart) montre directement l’effet d’un redémarrage. Les deux fiches de chaque service sont visibles avant l’arrêt. À la reprise, on retrouve les deux fiches sur disque. Celles du service en mémoire ne sont plus visibles. Le contrôle de reprise n’a rien soumis.

## Quand le site masque l’erreur même après redémarrage

Dans le [salon des exposants](../benchmarks/projection/README.md), la liste web provient d’une seconde copie des valeurs envoyées. Le service écrit une ville incorrecte en SQLite lorsque le formulaire est validé avec Entrée dans un champ. La vue web demeure conforme à la saisie. Un témoin indépendant vérifie dès la première exécution les identifiants, les noms, les courriels et les villes des deux sources.

Une nouvelle session du navigateur a relu huit fiches conformes. Après l’arrêt du premier processus, le service a redémarré dans un autre processus pour une seconde passe, 30 min et 5 s après la première. Le web a encore montré huit fiches conformes. À partir des mêmes marqueurs, la lecture SQLite autorisée a retrouvé huit fiches, dont seulement six conformes. Les deux écarts concernent la ville lors des validations par Entrée dans le champ. Le serveur n’a reçu aucun nouvel envoi pendant ces deux relectures. Les fichiers de la base et de la vue web sont restés identiques octet par octet.

**Le défaut existait dès la création.** La vérification en base a révélé l’écart. Il serait faux de l’attribuer au redémarrage ou d’affirmer que la lecture web garantissait la valeur réellement stockée.

## Découverte sur des applications Python

### Django

Le [banc Django](../benchmarks/django/README.md) utilise des formulaires rendus côté serveur. Le navigateur suit des redirections après POST et conserve les jetons CSRF dans le contexte de chaque essai. Quatre parcours couvrent un formulaire intégré à la liste, une page séparée accédée directement ou par lien, et un annuaire de cartes. Chaque combinaison utilise des données neuves.

| Lecture | Essais | Conformes | Ville modifiée | Doublon | Champ masqué | Indéterminé |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| HTML, ville visible | 96 | 32 | 31 | 31 | 0 | 2 |
| HTML et SQLite, ville visible | 96 | 32 | 32 | 32 | 0 | 0 |
| HTML, ville omise du tableau | 16 | 0 | 0 | 0 | 16 | 0 |
| HTML et SQLite, ville omise du tableau | 16 | 8 | 8 | 0 | 0 | 0 |

Sur les 192 essais avec ville visible, 190 verdicts concordent avec le témoin. Sur les cartes HTML, deux essais restent indéterminés. Le témoin a constaté une ville modifiée après validation du bouton avec Entrée et un doublon après un clic. Dans les deux cas, la lecture n’était pas assez stable avant la fin du contrôle. La cause de cette instabilité reste inconnue.

Une seconde passe sur les cartes, avec le même moteur et les mêmes réglages, a retrouvé les 24 résultats attendus. Il s’agissait de nouveaux essais sur des données neuves. Le tableau garde les résultats de la première passe.

Le témoin compare les valeurs reçues, les lignes de l’ORM et une lecture à froid depuis un autre processus. Quand la colonne de ville est masquée, les seize contrôles web restent partiels. Dans un contrôle séparé sans jeton CSRF, Django répond 403 et le nombre de lignes ne change pas.

Le cas du tableau anglais a révélé un défaut pendant le développement. Le moteur traitait « Venue name » comme une propriété étrangère. Il peut désormais rapprocher le libellé accessible du formulaire et l’en-tête homonyme sans utiliser un champ imbriqué arbitraire.

### Flask et FastAPI

Le [banc de découverte Python](../benchmarks/python/README.md) fournit le dossier de chaque application. La création renvoie 204 et la page ne demande jamais la collection. Le skill trouve le GET dans les fichiers du serveur. Les deux applications sont testées chacune en français et en anglais, avec cinq comportements et les quatre gestes répétés deux fois.

| Cas | Essais | Première lecture web | Première lecture de la base |
| --- | ---: | --- | --- |
| Valeurs intactes | 32 | Conformes | Conformes |
| Ville modifiée | 32 | Différente | Différente |
| Deux lignes pour un seul envoi | 32 | Doublon | Doublon |
| Ville intacte, masquée | 32 | Incomplète | Conforme |
| Ville modifiée, masquée | 32 | Incomplète | Différente |

Le témoin dénombre 160 POST et 192 lignes ajoutées, avec les 32 doublons volontaires. La route des auteurs n’a pas été consultée. Aucun POST supplémentaire n’a eu lieu pendant les relectures en base. Les tests portent sur des routes littérales et des projets locaux dont la structure permet une sélection non ambiguë.

Quatre contrôles supplémentaires vérifient le choix de la route. Avec les fichiers statiques Flask ou la documentation FastAPI désactivés, les deux listes restent détectées. Lorsqu’une route est déclarée mais que son routeur n’est pas monté, HumanTest ne lui adresse aucune requête dans les deux cas. Il indique que le résultat web reste indéterminé. La relecture SQLite retrouve les quatre fiches, sans les recréer.

## Où la preuve reste insuffisante

Le [banc de conventions](../benchmarks/conventions/README.md) croise des formats de réponses, des relations entre objets, des filtres et des listes paginées. Les 766 variantes utilisent 858 soumissions synthétiques. Certaines fenêtres d’observation sont volontairement courtes. Les variantes simulent différents formats de réponse. Les résultats ne constituent pas une comparaison des bibliothèques dont elles s’inspirent.

| Résultat du banc | Variantes |
| --- | ---: |
| Enregistrement exact confirmé | 189 |
| Défaut prévu reconnu sur les tentatives | 320 |
| Enregistrement délibérément absent, introuvable à la relecture | 41 |
| Conclusion partielle | 213 |
| Anomalie repérée sur une partie seulement des gestes | 2 |
| Valeur fausse en base que la lecture web a présentée comme conforme | 1 |

**Dans un cas, l’API a masqué une erreur en base.** Dans `join-stale-detail`, la liste masque la ville et le détail renvoie systématiquement la valeur saisie, même lorsque la base contient autre chose. Le moteur ne dispose d’aucune information HTTP pour distinguer ce cas d’une sauvegarde exacte. Ce cas reste compté dans les résultats. Aucune fausse alerte sur les cas exacts n’a été relevée dans cette série.

Le [banc des lectures et des formulaires](../benchmarks/semantic/README.md) couvre 110 scénarios et deux essais temporels complémentaires. Les 112 contrôles ont produit la conclusion prévue, y compris lorsque la réponse attendue était une abstention.

## Temps et volume transmis à l’agent

Sur les douze applications de démonstration, la durée médiane des huit essais par application a été de 30,5 s, avec un minimum de 28,9 s et un maximum de 30,7 s. La fenêtre demandée était de 3,2 s après chaque geste, avec 640 ms de stabilisation. Ces durées dépendent de la machine et de la charge. Le mode `--quick` accepte un résultat plus tôt et omet la vérification en session neuve.

Sur les mêmes 96 essais, les douze rapports individuels sérialisés en JSON compact représentent 93 276 octets. Leurs bilans `--summary` représentent 22 622 octets, soit une réduction de 75,7 %. Le calcul utilise les octets UTF-8 des deux représentations. Il ne mesure ni le coût d’un modèle ni le nombre de jetons. Le kit conserve la ventilation par application dans `examples/data/context.json`.

## Limites d’utilisation

Ces essais portent sur des créations de fiches avec des marqueurs synthétiques. Une application qui ne révèle qu’un message ou une seule fiche, une opération asynchrone tardive, une session personnalisée ou un champ opaque peuvent empêcher la vérification. Le moteur s’appuie sur Chromium. L’application locale doit être déjà lancée. Il ne lance pas les scripts d’un projet étranger. La lecture SQL directe est limitée à une petite base SQLite de test explicitement autorisée. Les écritures des vrais contrôles restent dans l’application testée.

Quatre versions de composants ont aussi été comparées avec le [banc dédié](../benchmarks/components/README.md). Dans les conditions de ce banc, Fluent UI Web Components 3.0.0-rc.21 crée un doublon avec Entrée dans un champ, absent sur rc.22. Inputmask 5.0.2 produit une valeur différente lors de plusieurs gestes, absente sur 5.0.3. Ces observations concernent les configurations précises du banc.

