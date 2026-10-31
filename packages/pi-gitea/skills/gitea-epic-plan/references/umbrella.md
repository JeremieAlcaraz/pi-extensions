# Epic locale et umbrella multi-repos

Le dépôt qui porte l’objectif contient le plan commun accepté. Un seul root principal : epic locale si chantier mono-repo, ou `[EPIC]` + type:epic + role:umbrella si plusieurs dépôts. Les epics locales enfant appartiennent à leurs dépôts d’exécution ; une coordination secondaire est seulement un lien de contexte, pas un deuxième umbrella principal.

Dans la table, parent_key vise une clé du même plan : epic locale → umbrella root ; story/task/bug → epic locale **non umbrella**. Le modèle Work Graph n’attache pas une tâche sous une story comme parent epic. Lors d’un import legacy, proposer la conservation de ce lien de story comme contexte et l’epic comme parent principal ; pas de retarget automatique.

Quand le parent est lié et son identité/rôle vérifiés, écrire exactement hors fence :

```text
Parent umbrella: owner/coordination#12
```

pour une epic locale, ou :

```text
Parent epic: owner/execution#34
```

pour une issue concrète. Un parent non lié bloque la création d’enfant. Un parent fermé ne reçoit pas de nouvelle création/modification d’enfant ; aucune réouverture compensatoire.

`related_umbrellas` contient des références same-forge `owner/repo#N`, séparées par virgules. Elles produisent `Related umbrella: <URL>` seulement, sans GET/écriture dans ces dépôts ni edge contains/dependency. Les liens retour sur parents sont régénérés à partir des enfants **liés** du plan, dans leur bloc géré, sous approbation distincte. Reprendre ce dry-run après chaque writeback utile ; pas de renumérotation.

Depends on décrit l’intention du plan ; les dépendances natives `/dependencies`/`/blocks` sont des faits distincts. Aucune écriture d’edge dans T05. Execute doit contrôler les prérequis réels, sans croire qu’une prose/parenté les établit.

Work Graph garde par défaut le projet courant et ses branches liées : les liens retour canoniques servent à découvrir des candidats dans les dépôts configurés, puis chaque parent déclaré et type est vérifié. Il ne certifie pas tous les enfants externes depuis l’umbrella et ne lit pas le plan. Proposer leur raccordement dès la revue ci-dessous, sans écriture implicite. Ne pas annoncer une couverture complète ni inventer un format/runtime public. Voir [le contrat partagé](../../../references/work-graph-contract.md).

## Proposition Work Graph à la revue

Pour chaque lot umbrella multi-repos, inclure systématiquement dans la présentation :

1. Le checkout Git porteur vérifié et la destination exacte `.pi/work-graph.json` à sa racine. Le dépôt courant reste implicite via `origin` ; vérifier la même forge et les droits existants, sans demander de nouvelles permissions.
2. Présenter `repositories` comme une **allowlist de lectures ciblées**, pas une agrégation implicite de tous les backlogs. Conserver le défaut projet ; ne pas proposer/écrire `mode: federated` sans demande explicite distincte sur cette fédération. Une configuration déjà opt-in est préservée, jamais migrée silencieusement. Les dépôts distincts des **lignes déclarées du lot**, pas ceux de `related_umbrellas`, des corps, URLs documentaires ou anciens contextes. Montrer lesquels sont déjà configurés et lesquels seraient ajoutés. Un dépôt cité seulement en contexte ne devient pas un dépôt autorisé.
3. Lire le JSON existant sans modification. Conserver toutes ses autres clés, `mapping`, `maxItems`, réglages inconnus et dépôts existants ; ne pas les retirer ni les migrer. Dédupliquer les ajouts et omettre le repo courant des nouveaux ajouts. Fichier/forme invalides ou destination symlink : arrêter, ne pas remplacer par un fichier neuf.
4. Montrer le contenu final et le diff exact. Si absent, proposer un objet avec `repositories` et une borne `maxItems` justifiée par les inventaires ouverts/fermés ; défaut250, limites20–500, borne globale incluant les références. Si la borne existante paraît insuffisante, proposer son changement **séparément** dans ce même diff, jamais le modifier silencieusement. Au-delà500, expliquer le périmètre partiel plutôt que promettre un total complet.
5. Inclure explicitement **l'écriture locale de cette configuration** dans l'accord sur le lot. Refus/absence d'accord : garder seulement la proposition, aucune création de `.pi` ou écriture. Accord exact couvrant ce diff : pas de nouvelle question par dépôt.
6. Après les opérations Gitea vérifiées du lot, relire la destination et ses réglages : changement concurrent, disparition ou symlink = arrêt et nouvelle revue, pas de merge improvisé. Appliquer seulement le diff approuvé avec les outils de fichiers, puis relire le JSON et vérifier les seuls ajouts/réglages annoncés. Le helper batch ne réalise **pas** cette écriture : son `--writeback` reste limité aux bindings Factory.
7. Rapporter séparément les faits Gitea et cette écriture locale. Un échec local ne permet jamais de rejouer le lot distant. Proposer `R` ou la réouverture pour contrôler les dépôts et warnings, sans installer/recharger Pi ni muter des issues. Une configuration existante identique signifie zéro édition.

Exemple fictif : checkout `owner/main`, lot déclaré `owner/main` + `owner/app`, contexte `owner/notes`. Avec une configuration existante :

```json
{"repositories":["owner/existing"],"maxItems":321,"mapping":{"statuses":{"done":["custom:success"]}},"other":{"keep":true}}
```

La proposition ajoute uniquement `owner/app` à `repositories`. Elle conserve `owner/existing`,321, le mapping et `other`. Ni `owner/main` implicite, ni `owner/notes` contextuel ne sont ajoutés. Une validation du skill ou un dry-run Gitea ne crée pas cette configuration et n'autorise pas son écriture.

Aucun credential, URL de nouvelle forge, token ou valeur Tea/1Password dans le fichier. Work Graph conserve la distinction parenté/dépendance, statut absent/prêt et compteurs de tâches uniques. Les backlinks canoniques gérés peuvent signaler un dépôt enfant non configuré : avertissement de scope, pas de GET externe non configuré. Pour les dépôts autorisés, ils découvrent uniquement des candidats individuels dont la propre déclaration de parent doit être confirmée. Ce n'est ni une parenté inférée ni une preuve d'exhaustivité ; les compteurs restent partiels si les branches externes ne peuvent être certifiées.
