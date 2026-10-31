# Recette E2E — protocole de validation, pas un orchestrateur de skills

## T11 : recette multi-repos distincte

La recette [T11 / agents#138](../../../_factory/epic-gitea-skills-consolidation/t11-validation.md) qualifie deux sandboxes privés IDs164/165, un umbrella, deux epics locales, une dépendance native et **la TUI réelle isolée** de Work Graph. Harness `tests/e2e-umbrella.mjs` (exports, aucun CLI/import à effet de bord), fixtures `tests/fixtures/umbrella/scenarios.mjs` et tests dédiés. Scope/faits/source/empreinte/journal avant chaque écriture ; les DTO restent privés. Le [plan exact et les reprises autorisées](../../../_factory/epic-gitea-skills-consolidation/t11-live-recipe.md) conserve les échecs, sans replay.

Correctif Watchdog local après cette recette : la garde exclut les numéros historiques1–7 du principal (PR6 incluse), indépendamment des marqueurs. `guardTransport` exige pour les cibles existantes des `bindings` vérifiés (key/repo/number/url), sans adoption par marqueur seul ; nouvelles bindings après réponse POST et GET indépendant concordants. Placement des clés et unicité sont contrôlés. Un plan ancien ou un script consommé ne doit pas être rejoué pour s'adapter à cette interface.

Le helper batch qualifie désormais les contextes `related_umbrellas` explicitement déclarés dans les dépôts déjà observés, sous profil opt-in et preuves exactes de timeline. Régressions `umbrella-guard-regressions.test.mjs` et `epic-related-context.test.mjs`. Cette qualification est **locale/mock**, pas un nouveau parcours nominal live : les anciens hashes/captures T11 restent historiques et la PATCH documentaire réelle n'est pas réétiquetée comme succès du helper corrigé.

Les sections ci-dessous restent le protocole **T09 mono-fixture historique**, pas une permission de le rejouer dans le dépôt désormais partagé avec T11. Ses six clés/neuf labels et refus d'objets étrangers ne sont pas assouplis. T11 protège les objets T09 et qualifie séparément les seules nouvelles fixtures et le delta de compteur technique. Aucun succès T11 ne certifie Node22/OMP, le panneau propriétaire, un provider métier, un bus/auto-attach absent ou un nouveau close PR-required.

## Deux niveaux de preuve

- `npm test` ne charge aucun credential réel et ne contacte pas la forge. La nouvelle suite utilise les helpers Author/Epic/Execute/Archive sans réécrire leur code ; audit du défaut volontaire reproduit puis ICE, planificateur Repository pur, Git avec remote **bare local** dans un répertoire temporaire. PR/merge API sont des fixtures déclarées, pas des merges Gitea réels.
- Le runner `tests/e2e-gitea.mjs` s'exécute uniquement depuis le checkout. Il ne fait rien au chargement. `--live` est obligatoire avant auth/réseau. Les modèles/hooks/panneau et le cross-repo ne sont pas certifiés ici. Ni ces tests ni un statut final ne suffisent à prouver les accords humains ou toutes les transitions passées.

## Cible et garde-fous

Origine fixée : `https://host.tailnet.example`. Unique dépôt : `jeremiealcaraz/gitea-skills-sandbox`. Login `Pi-Issues`, sans fallback d'environnement. Aucun paramètre pour choisir une autre forge/repo. Le sandbox doit être personnel, privé, non archivé/fork/mirror, `main`, avec issues/wiki/PR et droit push, description exacte `pi-gitea T09 — synthetic E2E sandbox, retained`. L'ID distant est lié au plan et relu avant chaque écriture.

Seules six issues portant les clés `t09-task`, `t09-idea`, `t09-vague`, `t09-promotion`, `T09-EPIC`, `T09-CHILD` sont admises ; marqueurs hors fence, un seul par issue, ownership unique dans le repo. Aucun objet existant non géré n'est adopté. Catalogue borné à neuf labels, wiki borné à la page `T09 synthetic idea` et l'index Ideas, PR bornée à une fixture `t09-parser` → `main`. Toute présence étrangère, drift, page inconnue, identité invalide ou liste incomplète bloque.

Les opérations des helpers sont liées à leur propre empreinte et au digest du runner, des fixtures de scénario, des helpers métier (Epic single-key et batch inclus), du client commun et des manifests npm. Les écritures isolées hors archive doivent correspondre, dans l'ordre, aux méthodes/pathnames/payloads approuvés. Pour `epic-batch`, le ledger #140 vérifie exactement les opérations/IDs/corps dérivés du lot approuvé ; le garde fixe T09 n'est ni retiré ni remplacé par une boucle d'empreintes. Archive conserve ses propres gardes de contenu exact ; la deuxième ligne du runner limite les issues et titres wiki à la source approuvée. Le transport revalide cible/ownership avant la mutation. Cela ne fournit **pas de CAS** et n'empêche pas toute concurrence entre la dernière lecture et l'écriture.

Même compte/forge : isolation fonctionnelle seulement. Le transport et le processus locaux sont de confiance ; ce n'est pas un sandbox hostile ni une protection contre un opérateur qui contournerait volontairement les outils.

## Une étape ou un lot exact, un accord

Après approbation de lecture du sandbox :

```sh
npm run check:e2e -- status --live
npm run check:e2e -- prepare --live --step author-task --output /tmp/t09-author-task-plan-NOUVEAU.json
```

Relire le fichier complet, ses opérations, son scope et son empreinte. Ne pas régénérer silencieusement un plan changé pour contourner un refus. Après accord humain **sur ce plan exact**, seulement :

```sh
npm run check:e2e -- apply --live --approved \
  --plan /tmp/t09-author-task-plan-NOUVEAU.json \
  --expected-fingerprint EMPREINTE_HEXA_64_EXACTE \
  --journal /tmp/t09-author-task-attempt-NOUVEAU.jsonl
```

Les noms/empreinte de cet exemple ne sont pas exécutables tels quels. `--approved` est une déclaration de l'opérateur, pas une signature ni une preuve d'autorisation. L'API embarquée ne sait pas vérifier un accord conversationnel. L'agent doit demander cet accord, y compris pour la fermeture de fixtures.

`prepare` compare deux captures indépendantes et ne doit provoquer aucune écriture. L'apply replanifie read-only, vérifie l'empreinte, crée un journal `wx`/0600 et fsync **avant** d'écrire. Les résultats sont ajoutés au même descriptor, sans effacer l'entrée started. Chaque erreur de la phase apply est conservée `unknown-or-partial` et provoque l'arrêt ; pas de retry, rollback ni reprise cachée. Le journal déjà utilisé est refusé. Conserver son chemin : ne pas choisir un nouveau fichier pour rejouer une opération incertaine.

Après interruption ou transport incertain : `status --live` et lectures API indépendantes seulement. Conserver tous les journaux/plans/échecs ; déterminer ce qui a réellement eu lieu. Une éventuelle opération corrective/reprise exige un nouveau scope/plan/accord explicite, elle n'est pas orchestrée par ce runner.

## Lot Epic sous garde T09

Après `labels` (un accord sur le catalogue neuf labels) et les étapes Author prévues :

```sh
npm run check:e2e -- prepare --live --step epic-batch --output /tmp/t09-epic-batch-plan-NOUVEAU.json
```

Relire les deux lignes `T09-EPIC`/`T09-CHILD`, leurs corps complets, labels, parent/backlink symboliques et sources en mémoire dans `native`, ainsi que l'ID privé de dépôt, les digests des faits et du code et l'empreinte T09 extérieure. Après **un accord sur ce lot entier exact**, appliquer avec les mêmes arguments génériques `apply` que ci-dessus, plan/empreinte/journal propres au lot. Aucun accord par enfant/backlink et aucune boucle des anciens apply. `humanApproved` transmis au helper est une déclaration uniquement, pas une preuve conversationnelle.

Deux journaux durables sont conservés : celui choisi par `--journal`, et **ce même chemin suffixé `.batch.jsonl`** pour le ledger #140. Montrer les deux chemins lors de l'accord. Ils sont ouverts exclusivement wx/0600 et fsync avant les premières écritures ; aucun remplacement automatique. Un échec après création du journal T09 consomme la tentative, même si le journal natif n'a pas pu démarrer. Le reçu/failure T09 indique le chemin natif ; son journal conserve sa classification `rejected/unknown/partial` propre. La classification extérieure reste conservatrice `unknown-or-partial`.

Le batch T09 exige le catalogue neuf labels complet : pas de bootstrap dans cette étape ni réparation automatique d'un label disparu. Il limite POST issues/PATCH body/titre/version aux deux clés Factory, interdit metadata/state/assignees/wiki/commentaires/dépendances/labels hors ces créations, et relit owner authentifié, repository ID/privacité et ownership avant chaque écriture. Les discussions/edges/wiki/PR sont contrôlés séparément ; postflight indépendant compare les corps symboliques résolus approuvés, labels, état initial, assignations et objets non ciblés. Les fixtures existantes doivent encore être ouvertes/non assignées : root sans statut et enfant unique ready. Une étape initiale batch ne redevient pas une permission de modifier une fixture déjà claim/closed.

Le profil T09 déclare dans le plan natif `referenceEffects:{actor:"jeremiealcaraz",timestampsOnly:true,timelineProofRequired:true}`. Gitea produit des références système lors des liens parent/backlinks : seuls les changements de `updated_at` sur une autre ligne **déclarée du lot** peuvent être reconnus, avec timeline avant/après, anciens événements intégralement préservés, nouveaux `issue_ref` du même acteur/source/repo/ID/URL, sans auto-close ni commentaire, et date exacte. Corps, titres, versions, labels, états, assignations et objets non déclarés restent protégés. Sans ce profil API explicite, le helper générique conserve son refus strict des dates modifiées.

L'API embarquée peut préparer/appliquer un nouveau lot avec `batchResumeFrom` issu de `readBatchJournal`, après réconciliation et nouvel accord/scope ; le digest du journal antérieur et son empreinte sont liés au nouveau plan. Ce n'est ni un argument CLI de reprise automatique, ni un moyen de réutiliser un journal/plan consommé. Une reprise de backlink sur deux IDs déjà vérifiés ne doit pas recréer leurs issues.

`writeback:false` : table proposée retournée dans le reçu natif, aucune écriture Factory ni Git. La seconde préparation du même lot confirmé puis son apply explicitement approuvé est un no-op. Après erreur : conservation des deux journaux, lectures seulement ; aucun argument de reprise automatique dans la CLI T09. Une éventuelle reprise exige réconciliation des journaux/faits et un nouveau scope/plan/accord ; ne pas changer de chemin pour rejouer le premier plan. L'existence du helper ne donne pas de consentement distant.

## Étapes disponibles et assertions

Parcours recommandé (`STEPS`, 21 étapes) : `labels`, `author-task`, `author-idea`, `author-vague`, `author-triage`, `epic-batch`, `epic-update`, `dependency-add`, `execute-claim`, `execute-blocked`, `execute-resume`, `execute-report`, `execute-review`, `execute-close`, `child-claim`, `child-review`, `child-close`, `epic-accept`, `archive`, `promotion-author`, `promotion`.

Compatibilité single-key (`SUPPORTED_STEPS`) : `epic-create`, `epic-child`, `epic-backlinks` restent disponibles séparément avec accords/empreintes propres. Elles ne sont pas enchaînées sous un accord batch.

Les captures incluent les timelines bornées des fixtures. Gitea 1.26 retourne parfois un HTTP 200 contenant littéralement JSON `null` sur la page vide de timeline : le client commun n'admet cette terminaison que sur ce pathname précis, après une page tableau non vide. Null initial, autre endpoint, 204, 404, corps vide/malformé restent refusés. Exception locale pour la timeline initialement vide de l'unique PR fixe déjà vérifiée indépendamment : seulement ce parent connu et le HTTP 200/littéral `null`, jamais une PR étrangère. Aucun autre résultat d'API n'est normalisé.

Une dépendance ajoute aussi un `add_dependency` à la tâche référencée. La vérification T09 protège tous ses champs sauf la date : une différence de date exige l'unique nouvel événement du bon acteur, URL cible et ID/numéro de l'enfant, à la date exacte ; discussions et autres edges restent identiques. Ce n'est pas une permission de requalifier/assigner cette tâche.

Lors d'une fermeture annoncée, une seule issue open→closed et le compteur live repo diminuant exactement d'un (ou lors de la seule création `promotion-author` annoncée : une nouvelle issue open, compteur exactement +1), le runner peut reconnaître ce même `open_issues_count` dans les deux DTO repo embarqués de la PR fixe. IDs/private/full_name doivent être identiques au repo observé, tous les autres champs PR/base/head/SHA/ref/dates sont comparés strictement. Ce n'est pas une normalisation générale de metadata, ni une solution au `PR_CHANGED` du helper Execute causé par son propre commentaire `PR : #N` : cette divergence conserve sa failure et requiert une réconciliation distincte.

Pour T09 seulement, le profil Archive déclare `wikiDisplayAlias:"https://host.tailnet.example"` : URL documentaire forge ou cet alias unique, exact repo/page/slug. Toutes les requêtes authentifiées restent sur FORGE ; aucun redirect ni destination depuis html_url. Plan/digests affichent l'alias, les snapshots des pages existantes doivent correspondre intégralement avant reprise. Les helpers génériques restent forge-only sans opt-in, le CLI n'adopte aucun alias automatiquement.

La création de la promotion peut aussi générer un `issue_ref` vers l'idée historique fermée : date seule, champ `Historical source:` annoncé, unique nouvel événement au bon acteur/source/repo/ID/URL/date, pas de ref_comment/auto-close, anciens événements et corps/labels/état/assignations/discussions/edges préservés. Toute autre dérive refuse ; création déjà observée se réconcilie en lecture, jamais second POST.

Le contrôle `dependency-add` compare **toujours** discussions et dépendances complètes de la tâche référencée, même si son DTO/date ne change pas. Sa seule exclusion couvre le reverse event exact annoncé, pas une exemption générale ; timelines des autres issues également immuables. Régressions `e2e-dependency-preservation.test.mjs`.

Compléments Watchdog : `pick` réel GET-only attend #3/#7 sans claim ; archivage filesystem seulement sur copie synthétique privée, après archive-check réel et accord distinct, déplacement/index historique/status archived vérifiés. Le helper Epic ne déplace toujours rien. `e2e-factory-archive.test.mjs` exerce le move/index sur un root mkdtemp possédé, jamais la Factory réelle. Correctif Execute testé par `execute-pr-reference.test.mjs` et replay **offline** des DTO historiques privés ; ne pas rouvrir/rejouer #1/PR6 pour fabriquer un nouveau first-pass distant.

Chaque étape réalise des GET indépendants après le helper : contenu/labels/statut, rattachement des commentaires, preservation des autres issues/discussions/edges, identité du dépôt. Une dépendance native de l'enfant sur la tâche bloque sa sélection jusqu'à close+done de la tâche. `child-close` ne ferme pas le parent. `epic-accept` est une **étape administrative synthétique distincte** avec accord propre, pas une action Execute sur un conteneur ni une acceptation du vrai chantier #127. `archive` ferme la source sans done et conserve contenu/discussion ; promotion crée une nouvelle issue Author avant une mutation wiki distincte.

Le runner ne crée ni dépôt ni checkout, ne pousse pas, ne crée/merge pas de PR et ne déplace pas Factory vers `_archive`. Repository/Git/Tea restent des étapes humaines distinctes, avec plan et OID exacts avant chaque écriture. Les sources Factory synthétiques sont construites en mémoire : ceci teste le contrat helper/writeback retourné, pas un archivage filesystem réel. Les tests existants d'Epic couvrent le writeback atomique séparément.

```sh
npm run check:e2e -- verify --live
```

La seconde passe est read-only : état final, neuf marqueurs de transitions Execute, close sans opération, promotion exacte, éligibilité archive Factory. Un parcours incomplet reste un échec. Elle ne rejoue pas Author sur une issue depuis fermée, ne considère pas `AUTHOR_KEY_CONFLICT` comme un succès et ne recrée aucun objet. Les journaux par étape et les deux journaux du lot Epic, ainsi que les preuves Git/PR, restent indispensables ; le snapshot final seul ne prouve pas l'historique des transitions.

## Sources primaires consultées

Swagger de l'instance Gitea 1.26.0 : `https://host.tailnet.example/api/swagger` et `/swagger.v1.json` ; `/api/v1/version` relu. `IssueMeta` contient `owner`, `repo`, `index` pour la dépendance. Le merge expose `head_commit_id`/`do` ; aucun CAS wiki. Tea local : `tea repos create --help`, `tea pulls create --help`, `tea pulls merge --help`. Si un contrat réel diverge, conserver la preuve, arrêter et demander un scope de réparation ; ne pas modifier les helpers métier implicitement.
