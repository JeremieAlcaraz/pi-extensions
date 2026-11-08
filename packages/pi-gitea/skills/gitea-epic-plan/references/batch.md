# Lot Epic Plan approuvé — protocole v1 (#140)

## Parcours humain court

**Epic + outline complet → un accord sur le lot exact → exécution vérifiée → récapitulatif.** L'outline doit permettre la revue des corps complets et des quatre sources, pas masquer un contenu encore à inventer. Inclure forge/dépôts, labels manquants (noms/couleurs/descriptions), parents/backlinks, writeback local et éventuelle autorisation de suivi/publication Git. Le helper n'exécute aucun Git : cette dernière permission reste explicite et extérieure.

Pour une umbrella multi-repos, joindre systématiquement la [proposition Work Graph](umbrella.md#proposition-work-graph-à-la-revue) : checkout/destination exacts, dépôts du lot à ajouter, réglages existants conservés et diff de configuration. Inclure son écriture locale dans le même accord si souhaitée ; ce n'est **pas** un nouvel effet du helper ni de `--writeback`. Appliquer ce diff local séparément après succès vérifié du lot et relecture anti-dérive, sans activation Pi. Sans accord, proposition seulement.

Le plan de lot résout les inconnues techniques prévues sans multiplier les questions : les références `{{issue:KEY}}` sont des symboles annoncés, pas des numéros attribués. Après accord, parent puis enfants sont synchronisés par le helper existant une clé ; seules leurs créations/relectures vérifiées alimentent le ledger et les empreintes internes. Aucune nouvelle confirmation par enfant/label/backlink déjà annoncé. Changement de contenu/périmètre, conflit, panne ou incertitude : **arrêt**, pas de replanification silencieuse.

## Révision d'issues existantes

Pour réviser plusieurs issues déjà liées d'un même plan, `plan --revise-keys EPIC-ROOT,TASK-ONE --output /tmp/revision.json` limite le lot à ces clés existantes ouvertes. Aucun writeback, bootstrap ou création n'est permis. Les titres, parents, contextes Related umbrella, états, assignations et labels restent inchangés ; les issues actives ou assignées sont refusées. Le plan complet, les corps et la sélection sont liés à la même empreinte ; l'apply ordinaire utilise son journal et ses contrôles avant/après chaque PATCH. Deux dossiers Factory produisent deux lots distincts. Sans option, les règles historiques restent en vigueur.

## Sessions concurrentes (agents#164)

Plusieurs sessions peuvent travailler dans le même dépôt et la même epic. Les contrôles réduisent les conflits détectés ; ils ne garantissent pas l'atomicité entre deux sessions.

- **Rapprocher plan et exécution.** Examiner rapidement tout arrêt, sans relancer automatiquement une écriture incertaine. Une reprise peut attendre si les faits ne sont pas encore suffisamment clairs.
- **Réconcilier avant toute reprise.** Après un résultat `partial` ou `unknown`, conserver le journal, vérifier les clés et bindings sur la forge et préparer une reprise liée avec `--resume-from`, puis obtenir un nouvel accord. Si les sources ont changé, ne pas contourner ce refus avec un plan neuf : examiner d'abord les effets et les différences, puis soumettre une opération distincte à validation.
- **Avant chaque plan, vérifier les changements concurrents.** Examiner l'état du checkout, les commits distants et l'historique du dossier `_factory/<epic>` depuis l'accord ; ne pas lancer un `git pull` sur un espace partagé sans vérifier ses modifications. Comparer aussi les issues liées. Expliquer les différences pertinentes avant l'exécution ; une session qui modifie l'epic d'une autre le note dans son `ai-resume.txt`.

## CLI depuis le package root

Données d'exemple, pas une permission de mutation :

```sh
node scripts/epic-batch.mjs plan \
  --origin https://forge.example --repo owner/main \
  --dir _factory/epic-example --labels /tmp/labels-proposes.json \
  --writeback --output /tmp/lot-plan-NOUVEAU.json
```

`--labels` est facultatif quand le catalogue est complet. Fichier JSON, uniquement les labels référencés par les lignes du plan :

```json
[{"repo":"owner/main","name":"type:task","color":"0075ca","description":"Tâche concrète"}]
```

Le plan montre les labels réellement manquants ; aucun catalogue existant n'est modifié/renommé. Couleur hex six caractères (préfixe # facultatif), description explicite non vide, doublons/labels hors scope refusés. Exemple de fichier minimal, pas un catalogue suffisant pour toute epic.

Après revue et accord humain **sur cette version exacte**, utiliser l'empreinte retournée :

```sh
node scripts/epic-batch.mjs apply \
  --origin https://forge.example --repo owner/main \
  --plan /tmp/lot-plan-NOUVEAU.json \
  --approved --expected-fingerprint EMPREINTE_HEXA64_EXACTE \
  --journal /tmp/lot-tentative-NOUVELLE.jsonl
```

`--approved` est une déclaration, pas une signature ni une preuve de consentement. Une instruction utilisateur claire doit précéder l'appel ; le helper ne lit pas la conversation. L'accord est lié à l'origine/autorité, tous les dépôts déclarés, aux quatre sources exactes, code/manifests, faits paginés, corps finaux et options. Les sources physiques sont relues si un dossier est lié. Les status locaux draft/done/archived ne permettent pas apply batch ; utiliser reconcile en lecture pour un plan terminé.

Les fichiers de plan et journal sont nouveaux wx/0600 : jamais de remplacement d'une preuve existante. Le journal fsync précède la première mutation ; header complet puis deltas de reçus vérifiés pour éviter une taille quadratique. Conservé après succès/échec, sans cleanup automatique. Ne pas choisir un autre chemin pour rejouer une tentative incertaine.

## Contrôles et effets bornés

- 50 lignes/16 dépôts ; pagination complète et borne de 1000 issues/500 labels par dépôt, refus des objets ambigus, doublons (y compris closed), keys déplacées ou bindings contradictoires.
- Phases de création, versions d'édition et état des parents d'une cible à créer/modifier sont validés avant le bootstrap, avec le garde parent partagé du mode une clé. Un parent fermé reste compatible avec une réconciliation sans changement. Toute URL de binding déjà connue doit correspondre à la forge/repo/numéro déclaré, avant enrichissement par GET : jamais de réparation silencieuse d'une URL étrangère. `assignee`/`plannedOwner` est documentaire (responsable proposé), affiché avec `assignmentExecuted:false` : pas une permission d'assignation/claim. Tous les titres/corps finaux sont visibles, prose externe conservée ; preview et mode une clé partagent le renderer. Sans option de révision, une epic ready ne reçoit que ses backlinks ; `--revise-keys` ouvre explicitement la révision du contenu géré pour les clés sélectionnées, sans changement de titre ni de qualification.
- Périmètre des contrôles de dérive (agents#164) : uniquement ce que le lot possède, dans tous ses dépôts. Ce sont les issues portant une de ses clés, où qu'elles soient (une copie créée ailleurs arrête donc toujours le lot), les `referenceContexts` et les labels dont le lot utilise le nom. Sur ces issues, titre, corps, labels, état, assignations et `content_version` restent comparés strictement ; `updated_at` et `comments` ne le sont pas. L'activité d'une autre session sur une issue hors lot, une citation ou un commentaire sur une issue du lot, et la date que Gitea déplace quand un enfant cite son parent ne bloquent plus le lot. `factsDigest` porte sur cette même vue.
- Avant chaque écriture : sources et faits du lot doivent correspondre au ledger, qui est ensuite rafraîchi. Méthode/endpoint/payload doivent correspondre à l'opération interne annoncée ; POST labels manquants, POST issues déclarées, PATCH titre/body/version seulement. Aucun DELETE, state, assignee, commentaire, wiki, dépendance native ou action arbitraire.
- Après chaque écriture : collecte indépendante de tous les dépôts du lot, vérification de la cible ET des autres faits du lot. IDs connus seulement par réponse + GET vérifiés. Toute divergence dans ce périmètre bloque, même après un HTTP 2xx.
- Profil API optionnel annoncé dans le plan : `referenceEffects:true,referenceActor:"LOGIN_ATTENDU"`. Il qualifie les liens parent/backlink vers une **ligne déclarée du lot** et les `related_umbrellas` explicites vers un **umbrella existant dans un dépôt déjà lu pour le lot**. Ces derniers figurent dans `referenceContexts` (repo/numéro/ID/clés sources, maximum50), lié à l'empreinte et aux faits ; cible absente ou non-umbrella refuse avant écriture. Aucun dépôt documentaire supplémentaire n'est découvert/authentifié. Baseline de timeline et nouveaux événements `issue_ref` exacts requis : acteur, source ID/numéro/repo/URL, cible URL, pas de commentaire/auto-close, date correspondante. Anciens événements et tous les autres champs sont préservés, effet journalisé. Les événements ajoutés sont aussi vérifiés lorsque la date ne bouge pas (résolution à la seconde) : même seconde admise seulement avec cette preuve complète, jamais une régression de date. Avec ce profil, toute nouvelle référence vers une cible déclarée doit encore être prouvée par sa timeline ; manque de preuve ou timeline ambiguë refuse. L'acteur doit être vérifié séparément par l'appelant. Le CLI reste strict par défaut ; `plan`/`reconcile` acceptent l'opt-in conjoint `--reference-effects --reference-actor LOGIN_VERIFIE`. `apply` restaure uniquement le profil contenu dans le plan approuvé, sans option permettant de le remplacer.
- Après les clés, backlinks des parents explicitement inclus et contrôle de tous les corps contre le modèle approuvé, symboles résolus. Labels/états/assignations existants sont affichés/préservés, pas requalifiés implicitement.
- `--writeback` annoncé : patch final de tous les seuls issue_id/url/state vérifiés. Sources intent inchangées, lock coopératif partagé avec le mode une clé, fsync/rename/readback, mode ordinaire du fichier conservé par chmod explicite malgré l'umask, aucun lock étranger retiré. Sans cette option : table proposée retournée seulement.

Pas d'atomicité Gitea/FS ni de CAS distribué : un autre écrivain peut agir entre la dernière lecture et l'écriture ; contrôles/postflight ne prouvent pas toute histoire concurrente. Checkout local uniquement, pas garantie de durabilité NFS/directory. Processus/transport/journaux sont locaux et de confiance, pas une enclave hostile. Le token connu est filtré, pas tous les secrets possibles : relire humainement les sources.

## Préflight complet des références Gitea

Depuis agents#164, le profil par défaut accepte les dates déplacées par Gitea : ce profil est facultatif. Il sert quand on veut en plus une preuve de timeline pour chaque référence. Dans ce cas, préparer **dès le premier plan** le profil complet : `--reference-effects --reference-actor LOGIN_VERIFIE --documentary-references`. Vérifier le login par une lecture authentifiée `/api/v1/user`, jamais par déduction du owner. Présenter le profil et la liste `referenceContexts` avec le lot avant accord ; `apply` restaure la politique du plan, pas des flags supplémentaires.

Le helper parcourt les corps réellement rendus et recense, dans les seuls dépôts déjà observés, les URLs canoniques, `owner/repo#N` et `#N` résolu dans le dépôt de l'issue source. Les anciennes issues citées ne deviennent pas des parents ou des issues modifiables : elles sont seulement des cibles de preuves read-only, bornées et liées à l'empreinte. Privilégier les URLs complètes pour les liens multi-repos ; éviter les références locales ambiguës. Les dépôts externes ne sont jamais ajoutés implicitement au scope authentifié.

Le profil expose `documentaryReferences:true,verifiedSourceProjections:true`. Gitea peut changer la date d'une issue citée et ajouter un événement `issue_ref` : acteur/source/cible/identités et dates doivent être prouvés, sans auto-close ni commentaire. Gitea projette aussi la **source actuelle** dans le champ `ref_issue` d'un événement ancien : lors d'un PATCH déjà vérifié, seuls title/body/updated_at/content_version de cette source exacte peuvent être rafraîchis, avec comparaison au GET postflight. L'identité, les autres champs et l'enveloppe historique de l'événement doivent rester identiques. Une simple variation de date n'est jamais suffisante ; une modification métier, un acteur étranger ou une projection falsifiée refuse toujours. Les effets qualifiés sont journalisés séparément.

Avant livraison du helper, tester en une seule recette : parent/enfants dans plusieurs dépôts, ancien contexte hors lot, shorthand local/scopé, backlinks vers enfants déjà créés, projection `ref_issue` dynamique, plusieurs références dans la même seconde, échec/réconciliation sans doublon. Un test mocks qui fige `ref_issue` ne reproduit pas correctement Gitea. La finalisation exige les corps/backlinks exacts, tous les bindings et un writeback vérifié ; le nombre de POST réussis seul ne prouve pas la fin du lot.

Ce profil qualifie des effets attendus, **pas une autorisation de rejouer une écriture incertaine**. En cas de vraie panne, réconcilier les faits et présenter le reste sans demander une validation par enfant. Ne pas élargir la tolérance au-delà de `updated_at`/`comments` des faits du lot.

## Performance et délai d'exécution

Les inventaires sont lus avec concurrence bornée : quatre dépôts maximum, deux listes par dépôt, pagination séquentielle de chaque liste. Toutes les lectures lancées sont attendues même en cas d'échec. Le planner une clé projette le ledger vérifié au lieu de relire les mêmes inventaires pour ses dry-runs internes. Les gardes ne partagent pas ce cache : **relecture indépendante de tous les dépôts avant chaque écriture et après chaque écriture**, puis contrôle final, comparés sur la vue du lot. Les preuves de timeline restent des lectures indépendantes.

Ne pas réduire ces gardes à la seule cible pour accélérer : une dérive sur un fait du lot dans un autre dépôt doit toujours arrêter le lot. Les tests de performance portent sur le nombre de requêtes, pas une promesse de durée réseau. Sur la fixture sept issues/six labels, les GET passent de 339 à 195, pour les mêmes quatorze écritures et contrôles de dérive.

Prévoir un timeout d'orchestration explicite suffisamment long pour un lot multi-dépôts (par exemple 1800 secondes pour vingt entrées), distinct des timeouts HTTP bornés. Un gros backlog, la pagination et les preuves de référence peuvent rallonger le lot ; aucune durée n'est garantie. Ne jamais relancer apply après expiration du délai : inspecter le processus/journal et réconcilier en lecture seule. Le code du helper fait partie de l'empreinte : une optimisation impose un nouveau plan lié au journal antérieur et un nouvel accord exact avant reprise, pas la réutilisation de l'ancien plan.

## Profil de référence depuis le CLI

Vérifier indépendamment l'acteur associé au token `Pi-Issues` avant de préparer le plan ; ne pas déduire son login du propriétaire du dépôt. Opt-in pour `plan` et `reconcile` seulement : `--reference-effects --reference-actor LOGIN_VERIFIE`, complété par `--documentary-references` pour le profil complet décrit ci-dessus. Flags incomplets/invalides refusés avant auth. Sans ces options, profil strict inchangé.

```sh
node harness/pi/packages/pi-gitea/scripts/epic-batch.mjs plan \
  --origin "$FORGE_VERIFIEE" --repo "$DEPOT_VERIFIE" \
  --dir "$FACTORY_VERIFIEE" --output "$NOUVEAU_PLAN" \
  --resume-from "$JOURNAL_PARTIEL" \
  --reference-effects --reference-actor "$ACTEUR_VERIFIE" --documentary-references
```

Ajouter les descripteurs `--labels` et l'option `--writeback` uniquement s'ils font partie du périmètre convenu. Inspecter le **nouveau** plan : créations déjà confirmées bindées, profil, faits, source et empreinte. L'ancien journal reste inchangé ; aucune permission de rejouer l'ancien apply.

Après accord sur ce nouveau plan exact :

```sh
node harness/pi/packages/pi-gitea/scripts/epic-batch.mjs apply \
  --origin "$FORGE_VERIFIEE" --repo "$DEPOT_VERIFIE" \
  --plan "$NOUVEAU_PLAN" --expected-fingerprint "$EMPREINTE_APPROUVEE" \
  --journal "$NOUVEAU_JOURNAL" --resume-from "$JOURNAL_PARTIEL" --approved
```

`apply` vérifie l'intégrité/forge/autorité du fichier avant auth, puis reconstruit le profil exact du plan, pas celui d'un argument mutable. Les flags de profil sont interdits sur `apply` ; politique malformée/non reconnue refusée. L'API reste responsable de la relecture des sources/faits et du refus des écritures non annoncées. Reprise sans doublon démontrée en mock avec un root déjà créé au numéro14, pas comme nouvelle preuve live.

## Erreur et reprise explicitement autorisée

4xx hors 408 avant succès = rejected ; réponse perdue/5xx/receipt absent = unknown ; succès puis divergence/conflit = partial. Journal conservé, arrêt sans retry/rollback/POST compensatoire, code CLI non nul.

```sh
node scripts/epic-batch.mjs reconcile \
  --origin https://forge.example --repo owner/main \
  --dir _factory/epic-example --labels /tmp/labels-proposes.json \
  --writeback --resume-from /tmp/lot-tentative.jsonl \
  --output /tmp/lot-reconciliation-NOUVELLE.json
```

Reconcile est read-only sur la forge et écrit seulement le nouveau rapport demandé. Examiner `plan` dans ce rapport. Pour appliquer le reste, produire un nouveau fichier `plan` via la commande plan avec le même `--resume-from`, puis obtenir un **nouvel accord exact** ; apply reprend également `--resume-from` et un nouveau journal. Les key/IDs créés sans writeback sont retrouvés sans recréation. Le journal antérieur reste intact. Un changement d'intention/forge/autorité est refusé pour une reprise liée ; ne pas traiter un ancien accord comme une permission pour un autre lot.

Journal tronqué/malformé : status-only, lecture des faits pour réconciliation manuelle, pas fallback au dernier checkpoint ni autorisation de replay. Les journaux ne sont pas signés : des markers ou un JSON modifié ne prouvent pas un accord humain.

## API et validation

`createEpicBatch({auth,repo,transport?,reader?,referenceEffects?,referenceActor?,documentaryReferences?})` : `plan(input,{labelSpecs,writeback,resumeFrom})`, `apply(plan,{humanApproved,expectedFingerprint,journalPath,resumeFrom})`, `reconcile(input,options)`. Entrées/transport injectés de confiance pour tests, aucune exécution au chargement. Le mode `epic-plan.mjs sync --key` et ses empreintes/receipts propres restent disponibles.

Tests locaux avec scénario Joby synthétique, catalogue vide, six enfants/ready parent, no-op, writeback, drift, interruption/reprise, erreurs HTTP et identities multi-repos. Aucun test de mutation sur Joby ni le vrai backlog. Recette Gitea réelle, publication, reload et clôture restent des autorisations distinctes. Swagger Gitea 1.26.0 relu : CreateLabelOption name/color/description, CreateIssueOption title/body/labels, EditIssueOption content_version ; pas de batch/CAS natif supposé.
