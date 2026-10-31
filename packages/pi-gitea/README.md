# Pi Gitea

Package local privé regroupant **six skills Gitea**. T02 fournit le socle gardé ; T12 le contrat Work Graph ; T03–T07 les procédures et helpers. T08 (#135) expose les six SKILL précis dans le manifeste et déclare le package local dans le harness en excluant les huit anciens noms. Sources/configuration versionnées ne signifient pas que la session déjà ouverte a été rechargée : chargement réel distinctement autorisé, aucune installation/reload implicite.

## Contenu et limites

- [Conventions](references/conventions.md) : responsabilités, labels, umbrellas, auth et consentement.
- `scripts/api.mjs` : `loadAuth`, `createClient`, `request`, `list`, `getIssue`, `getLabels`, `setIssueStatus`.
- `scripts/gitea.mjs` : CLI minimale pour un changement de statut ; dry-run par défaut.
- `npm test` : mocks/loopback et Git local temporaire, credentials synthétiques, jamais la forge. `tests/e2e-gitea.mjs` est une recette distante **opt-in**, depuis le checkout uniquement ; [protocole T09](references/e2e.md).
- [Repository](skills/gitea-repository/SKILL.md) : workflow Tea/Git privé, gardes d’identité/origin et postflight ; `scripts/repository.mjs plan <snapshot.json>` ne fait que planifier une étape, sans exécution/apply. Les faits doivent provenir de lectures vérifiées. Dépôts personnels uniquement dans ce helper initial.
- [Backlog Audit](skills/gitea-backlog-audit/SKILL.md) : vérification des constats, questions de priorité, classement ICE déterministe par son script local ; aucune création d’issue, relais Author après sélection explicite. Le classeur trie des déclarations, ne vérifie pas le code.
- [Issue Author](skills/gitea-issue-author/SKILL.md) : rédaction/création/qualification, draft incomplet non ready, doublons et commentaires séparément approuvés ; `scripts/issue-author.mjs` utilise le client API/curl partagé. Empreinte obligatoire avant apply ; création en [accord pertinent v2](skills/gitea-issue-author/references/workflow.md#création--accord-pertinent-v2--agents-149) (effets exacts/labels cibles, pas tout le backlog), scans complets avant et après POST, pas de replay après unknown/partial. Qualification/commentaires gardent leur garde v1. [Validation #149 et limites](references/author-create-v2-validation.md). Frontière GitHub documentaire explicite, pas d’adaptateur d’exécution prétendu livré.
- [Epic Plan](skills/gitea-epic-plan/SKILL.md) : quatre sources Factory acceptées/versionnées, epic locale ou umbrella multi-repos, mode une clé conservé et [lot approuvé](skills/gitea-epic-plan/references/batch.md) : epic + outline complet, un accord exact pour les labels manquants/créations/backlinks/writeback annoncés, IDs/empreintes internes dérivés des seuls effets vérifiés, journal durable et arrêt sur drift. Aucun nouveau consentement par enfant ; reprise après échec sous nouvel accord. `scripts/epic-plan.mjs validate|sync|archive-check` ; pas d’edges natifs, claim/close, move d’archive ou plan JSON consommé par Work Graph.
- [Issue Execute](skills/gitea-issue-execute/SKILL.md) : pick/context en lecture, claim/report/review/blocked/resume/close d’une issue concrète avec dépendances natives transitives, empreinte, relecture immédiatement avant chaque écriture, postflight et commentaires à clés durables. Acceptation/preuves/politique PR explicites avant clôture, merged relu si PR requise ; aucun parent fermé automatiquement. Adaptateur Lifecycle conserve ses entrées mais délègue au CLI gardé ; aucun bus/focus privé, refresh Work Graph explicite.
- [Idea Archive](skills/gitea-idea-archive/SKILL.md) : suggestion et lot read-only, déclaration humaine de désengagement, plan/empreinte, conservation source/discussion/labels/timeline, wiki du lot/index vérifiés avant commentaire/close sans done. `scripts/idea-archive.mjs suggest|archive|promote` utilise auth/API-curl communes ; pages existantes vérifiées ou refusées, index custom conservé, réconciliation partielle avec nouvel accord, promotion wiki séparée après création Author d’une nouvelle issue liée. Pas d’import silencieux de pages legacy/snapshot non vérifiable ni réouverture automatique.
- Manifeste Pi : six fichiers `skills/<nom>/SKILL.md` explicites ; `extensions`, `prompts`, `themes` vides. Aucun orchestrateur/hook exécuté par la découverte. [Frontières et relais](references/routing.md) : choisir selon l’intention, clarifier les ambiguïtés, préserver la frontière GitHub documentaire et annoncer chaque relais sans permission générale.

Pas de création/claim/close/wiki automatique, pas de migration globale, pas de module HUD. Les anciens skills/scripts restent intacts ; seul le routage de l’extension Lifecycle existante est remplacé, sur le scope T06 annoncé. `--apply` ne remplace pas l’autorisation utilisateur.

## Pré-requis et validation locale

Node >=22, `/usr/bin/curl`, npm pour la préparation locale. La dépendance YAML est propre au package ; ne pas emprunter celle d’une extension.

```sh
cd packages/pi-gitea
npm ci --ignore-scripts
npm run check
npm run check:package
npm run check:discovery # collecteur réel du harness, sans charger ses extensions
node scripts/gitea.mjs --help
```

`check:package` examine le manifeste avec le collecteur du Pi global installé et lance `npm pack --dry-run --ignore-scripts`. Diagnostic utilisant des méthodes internes du collecteur, donc à revérifier à chaque mise à jour Pi. Surcharge facultative `PI_RUNTIME_DIR` vers un package runtime Pi installé. Les six ressources du manifeste et leurs sources sont parsées isolément : six skills, zéro extension/prompt/theme, zéro collision, aucun `disable-model-invocation`. Aucune installation de package Pi, modification de réglages ou exécution d’extension/modèle par ces diagnostics. Les méthodes internes ne sont pas une dépendance du client métier.

## Epic + issues : un accord de lot

`npm run check:batch -- plan|apply|reconcile …` appelle `scripts/epic-batch.mjs`. Pour un chantier multi-issues, préférer une seule présentation epic + outline, avec les corps complets et tous les labels/dépôts/backlinks/writeback annoncés. [Protocole et exemples](skills/gitea-epic-plan/references/batch.md). Le helper ne claim ni n’exécute les tâches, ne lance pas Git/merge/close et ne répare pas silencieusement une divergence. Aucun loop de fingerprints ad hoc pour remplacer le consentement global borné. Le mode une clé reste disponible et compatible.

## Exemple de plan sans mutation

Après autorisation de lecture du dépôt, avec un login Tea `Pi-Issues` configuré sur l’origine attendue :

```sh
node scripts/gitea.mjs status \
  --origin https://host.tailnet.example \
  --repo owner/repo --issue 42 --to review
```

La commande lit l’issue et les labels pour produire un plan. Elle n’écrit rien. Les valeurs `owner/repo` et `42` sont des exemples à remplacer explicitement ; aucun défaut de dépôt.

Le dry-run retourne une `fingerprint` SHA-256 liée à l’origine, au repo, à l’issue/scope, au statut cible et aux opérations prévues. Après validation humaine de ce plan, utiliser **l’empreinte exacte de ce dry-run** avec `--apply --expected-fingerprint <SHA256>` pour effectuer le swap et son postflight. L’empreinte n’est pas une signature ni une preuve d’approbation humaine.

Pour ce changement de statut, si le snapshot a changé, le helper retourne `APPROVED_PLAN_CHANGED` et n’écrit rien. La création Author utilise son contrat v2 distinct : activité indépendante sur d’autres issues ou métadonnées cosmétiques des labels ne périment pas l’accord, sans supprimer les vérifications de doublons/identité ni autoriser une opération différente. Ne pas recalculer silencieusement une empreinte pour contourner ce refus : refaire un dry-run et obtenir une nouvelle validation. **Ne pas exécuter cet exemple sur un dépôt réel pendant les tests T02.** Le label cible doit exister ; aucune création implicite. Si outcome `unknown`/`partial`, arrêter et réconcilier sans replay automatique.

## Découverte et contrat d’import

Les dossiers `skills/<nom>/` référencent `../../references/conventions.md` et `../../scripts/` relativement à leur répertoire. Le harness `harness/pi/settings.json` déclare `../../packages/pi-gitea` et huit exclusions exactes `-../../skills/<ancien>/SKILL.md`. Ces chemins sont relatifs au répertoire du harness, pas au cwd. Les autres packages/ressources et copies `~/.agents` restent inchangés ; les exclusions existantes des copies sont conservées.

Les anciens dossiers/scripts restent historiques, pas des fallbacks. Cela ne désactive pas tous les clients : une inclusion explicite en projet/CLI peut réintroduire un ancien nom, que le diagnostic doit détecter. `check:discovery` lit aussi les `.pi/settings.json` des deux cwds avec le parseur/migrations Pi sur un backend mémoire non mutateur, puis utilise le vrai collecteur. Il refuse un fichier invalide/surdimensionné ou une source de package distante/manquante au lieu de l’installer. Le rapport annonce une **projection de projet trusted**, conservatrice pour détecter les réactivations ; ce n’est ni une décision de confiance persistée ni une preuve du chargement propriétaire. Le helper accepte `projectTrusted:false` : aucun réglage projet n’est alors lu/appliqué. Avec `-- --baseline <snapshot.json>`, il compare aussi exactement réglages, ressources et skills hors Gitea.

### Recette de routage contrôlée

`npm test` est déterministe, sans modèle. L’exercice live est **opt-in** et nécessite le Pi global installé, le modèle/provider déjà configurés et leur auth existante. Il n’authentifie pas Gitea, ne choisit pas un autre modèle en fallback et ne charge aucune extension du harness. Chaque cas utilise une nouvelle session SDK Pi en mémoire, un cwd temporaire, uniquement le `read` natif avec opérations allowlistées (instructions), sans AGENTS/SYSTEM projet, shell ni outil de mutation.

```sh
npm run check:routing -- --live --output /tmp/rapport-routage-nouveau.json
# Smoke optionnel : ajouter --case repository-create
```

Le rapport doit être nouveau : un fichier existant est refusé avant toute requête modèle. Matrice sous `tests/fixtures/routing/matrix.json` : six responsabilités, relais, ancien nom, ambiguïtés, hors scope/GitHub et demande Mermaid. Les résultats attendus ne sont pas fournis au modèle. La preuve enregistre session/horodatage, annonce/réponse synthétiques et lectures réelles (chemin, SHA, offset/limit, complétude), jamais auth, bodies HTTP ou thinking. Les choix principaux/relais exigent une lecture complète de leurs SKILL, pas seulement des métadonnées. `complete` est confirmé seulement après le retour du `read` natif : résultat non tronqué/non erroné et texte rendu identique au fichier lu ; un accès disque, une limite utilisateur, un offset, une troncature native ou un échec de l’outil ne suffisent pas. Les corps restent privés au lecteur, seules les traces sont sérialisées. Promotion : Author est le relais, le retour au principal Archive est annoncé séparément.

Retry natif limité à deux pour les réponses modèle dans cet exercice **lecture seule**, erreurs conservées dans `providerErrors` ; cela n’autorise aucun retry Gitea. Le rapport conserve `terminalStopReason` et exige une terminaison `stop` ; un JSON pourtant valide après `error`, `aborted`, `length`, `toolUse` ou sans message final ne passe pas. Timeout/erreur finale, refus ou réponse incompatible échoue le cas ; aucune erreur n’est transformée en réussite ni fallback métier. Cette recette ne certifie pas un choix universel du modèle, les hooks/TUI, ou les parcours métier réels réservés à #136/#138.

### Recette métier T09 (sandbox uniquement)

`npm run check:e2e` sans arguments échoue avant auth/réseau. Après accord explicite pour lire le sandbox, `npm run check:e2e -- status --live` est read-only. `prepare --live --step <étape> --output <fichier nouveau>` capture sources/faits/plan ; l'apply nécessite un accord distinct, l'empreinte exacte, `--approved` et un journal nouveau. Le flag est une déclaration, pas une preuve de consentement. Aucun apply global de la recette, création de dépôt, Git/Tea, PR/merge, suppression, reload ou migration implicite. `epic-batch` couvre uniquement l'epic/enfant/backlinks déclarés sous un accord de lot exact, avec journaux T09 et #140 conservés ; les autres étapes restent distinctes. Toute écriture incertaine impose un arrêt et une réconciliation read-only, jamais un replay.

L'origine et `jeremiealcaraz/gitea-skills-sandbox` sont fixés ; identité privée et ownership sont vérifiés. Même forge/login signifie une isolation fonctionnelle, **pas une enclave de sécurité**. Les tests locaux incluent les six responsabilités mais ne certifient pas un parcours distant réel : dépôt/PR/merge mocks sont explicitement distincts du Git local. La recette distante de #136 a ensuite été acceptée/publiée/clôturée ; #138 a validé les workflows inter-repos et a été acceptée/clôturée après exploration propriétaire. Les anciens échecs et réconciliations restent conservés, sans rejeu ni recertification rétroactive. Recettes/proofs : `_factory/epic-gitea-skills-consolidation/t09-live-recipe.md`, `t09-publication-20261013.md` et `t11-validation.md`. Bilan T10 accepté/publié cec1d5b et #137 close/done : `_factory/epic-gitea-skills-consolidation/t10-validation.md`. #127 a ensuite été close/done (commentaire45396), après nouvel accord explicite sur le seul reste à faire du premier arrêt partial. Ancien journal conservé, aucun label ni recette rejoué ; suivi `t10-publication-close-20261014.md` et reçu `epic127-close-remainder-receipt-20261014.json`. Aucun succès universel Node22/OMP/auto-attach/bus prétendu.

### Chargement et retour arrière

Pour une première déclaration locale, démarrer une nouvelle session/redémarrer Pi après accord explicite selon le RUNBOOK ; vérifier les six noms et l’absence des anciens. La session courante n’est pas rechargée par les scripts ci-dessus. Ne pas déduire une permission de déploiement d’un chargement.

Retour arrière **sur décision humaine** : retirer uniquement `./packages/pi-gitea` et les huit exclusions ajoutées de la configuration, en conservant tous les autres réglages ; recharger/redémarrer séparément après accord puis vérifier. Les sources anciennes sont toujours présentes, aucune restauration ni suppression globale nécessaire.

Les ressources partagées sont embarquées grâce à `files` du manifeste ; elles ne sont pas des ressources Pi auto-exécutées. Npm publication non prévue : `private: true`. Une version locale lit le checkout vivant ; une installation npm/Git épinglée sera une décision distincte.
