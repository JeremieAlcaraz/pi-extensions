# Accord de création pertinent v2 — validation agents #149

Livraison pour revue, sans acceptation implicite ni création du chantier Interview. Le socle v2 est présent dans le commit local `35f2794`, constaté dans un checkout propre au début de la finition demandée. La finition ci-dessous n’a effectué aucun commit/push, clôture ou reload ; ne pas confondre cet état avec la publication éventuelle du socle par un autre parcours.

## Incident et diagnostic

Les deux tentatives historiques de création Interview ont renvoyé `APPROVED_PLAN_CHANGED / not-attempted`, avec des opérations identiques entre les dry-runs mais des empreintes différentes. Les plans conservés ne contiennent pas les snapshots détaillés : les champs distants exacts responsables de ces deux refus ne peuvent pas être prouvés après coup.

Le défaut structurel est reproductible : `create` v1 hachait le catalogue complet et tous les objets d’issues du dépôt. Une édition du corps/commentaires/statut d’un travail étranger pouvait donc invalider l’accord humain sans changer le POST prévu. Les tests de régression reproduisent notamment `APPROVED_PLAN_CHANGED` sur une édition étrangère avant apply et `FACTS_CHANGED` entre les deux relectures internes.

## Correction bornée

Fichiers de réalisation :

- `scripts/issue-author.mjs` : empreinte de création v2, scan postflight et diagnostic CLI borné.
- `tests/issue-author.test.mjs` : 73 tests supplémentaires ; fixtures/mocks synthétiques uniquement.
- `skills/gitea-issue-author/SKILL.md` et `references/workflow.md` dans ce skill : contrat de consentement pertinent.
- `README.md` : distinction création v2 / autres parcours stricts.
- La présente note de preuves.

Le plan `create` expose `approvalVersion: 2`. L’empreinte lie version, forge, dépôt, action, intention (clé, titre/corps exacts, IDs/noms des labels demandés), opérations et, en no-op, identité/faits métier de l’existant. Pas de migration automatique des empreintes v1.

Les lectures complètes restent obligatoires sur chaque préparation : résolution unique des labels, pagination ouverte/fermée jusqu’à page vide, unicité de clé et titre, état/contenu de l’existant éventuel. Les snapshots étrangers et couleurs/descriptions sans effet ne participent plus à l’accord.

Après POST : GET précis du numéro reçu, scan complet supplémentaire pour les collisions observables, puis dernier GET précis pour les changements intervenus pendant ce scan. Divergence après écriture = partial ; aucune suppression, compensation ou nouvelle création.

**Non modifiés :** politiques de qualification/commentaire, Execute, Epic Plan, API/transport/auth, règles de labels et autres workflows. La fonction de calcul de plan conserve par défaut sa version 1 pour tous les autres appels. Les diagnostics CLI supplémentaires sont réservés à `create` ; les codes/outcomes existants restent conservés.

## Tests et vérifications

Commandes depuis `packages/pi-gitea` :

```sh
node --test tests/issue-author.test.mjs
npm run check
npm run check:package
npm run check:lifecycle
npm run check:discovery
```

Résultats du socle initial (avant la finition parallèle décrite plus bas) :

| Contrôle | Résultat |
|---|---|
| Baseline package avant modification | 1 039/1 039 PASS |
| Suite Author finale | 165/165 PASS |
| Suite package finale + contrôles syntaxiques (`npm run check`) | 1 112/1 112 PASS |
| Suite Author finale contre ancien helper de HEAD initial | 108 PASS / **57 FAIL**, attendus |
| `check:package` | PASS : six skills, zéro extension, runtime installé 1.1.0 |
| `check:lifecycle` | PASS : factories isolées, aucune commande/hook invoqué |
| `check:discovery` | PASS : six skills package, zéro ancien actif, aucun diagnostic |
| `git diff --check` | PASS |

L’ancien helper provient de `233155c72b4f6889b0b0aa7886324a41302fae0e`, copié dans un répertoire temporaire avec la suite finale. Aucun remplacement temporaire du helper vivant, aucune branche/worktree, aucun test sur le vrai backlog. Ces chiffres mesurent les validations disponibles, pas une garantie universelle de concurrence ou de runtime.

### Matrice principale

- Dérives bénignes avant apply, entre ses deux préparations et pendant le postflight : commentaire/titre/corps/statut/assignation/timestamp/métadonnées d’une autre issue ; création/fermeture/suppression étrangère ; label non demandé ajouté/retiré ; catalogue réordonné ; couleur/description d’un label demandé modifiée.
- Modifications pertinentes toujours bloquantes : forge, dépôt, action, clé, titre/corps, labels cibles, version de contrat ; label absent/ambigu ; collision tardive de titre fermée ou clé divergente.
- Course simulée au POST produisant une seconde clé ou un second titre : détection postflight, partial, exactement un POST du client et aucune compensation.
- No-op exact : métadonnées non décisionnelles ignorées, mais nouvelle assignation refusée.
- Pagination stagnante/incomplète/malformée et erreur réseau : aucun POST avant preuve suffisante ; erreur de scan après POST = partial sans replay.
- Sorties de diagnostic bornées, distinction lecture échouée / écriture rejetée / résultat incertain / divergence après écriture, absence de canary privé/credential dans la réponse CLI ; contrat d’erreur des autres actions inchangé.
- Tests existants de qualification, commentaires, conflits de labels, receipts inconnus, redaction et CLI gardés.

## Lecture réelle, sans création

Le CLI du checkout modifié a relu le dépôt `jeremiealcaraz/agents` et produit un dry-run du draft Interview précédemment approuvé :

- `approvalVersion: 2` ;
- aucun existant correspondant ;
- un seul POST **prévu**, non envoyé ;
- `operations` strictement identiques à celles du plan historique Interview.

Preuve : `/tmp/agents-149-interview-readonly-v2-plan.json`. Ce n’est ni un apply, ni une recette de création réelle, ni une autorisation de réutiliser une approbation v1 avec un contrat différent. Un nouvel accord sur le plan v2 sera nécessaire après acceptation de la correction.

## Vérification du coût réseau demandée par le propriétaire

Investigation initiale supplémentaire dans le cadre de #149, alors **sans modification du helper**, sans création réelle, sans cache autoritatif ni changement des gardes. La section Finition ci-dessous décrit l’intégration ensuite autorisée. Toutes les requêtes de mesure sont des GET ; les sondes refusent toute autre méthode avant transport. Les réponses privées ne sont pas enregistrées dans le rapport de mesures.

### Coût observé et comptage

Instance observée : 30 labels et 147 issues ouvertes/fermées, page size 50. Un scan complet fait **6 GET** : deux pages de labels (dont la page vide) et quatre pages d’issues (dont la page vide). Pour une création neuve, le parcours actuel prévoit :

- dry-run : 6 GET ;
- les deux préparations d’apply : 12 GET ;
- un POST de création ;
- postflight : 6 GET de scan et 3 GET ciblés = 9 GET.

Soit **27 GET + un POST** sur l’ensemble dry-run/apply, contre 19 GET + un POST auparavant dans ce profil : **8 GET supplémentaires**. Ce comptage décrit le parcours, pas une écriture réellement effectuée pendant l’étude.

Trois mesures lecture seule d’un scan et de deux GET de l’issue existante 149 (proxy des lectures supplémentaires, pas une mesure de création réelle) :

| Essai | Scan complet | Deux GET ciblés | Total mesuré des lectures supplémentaires |
|---|---:|---:|---:|
| 1 | 2 401 ms | 528 ms | 2 930 ms |
| 2 | 5 143 ms | 508 ms | 5 652 ms |
| 3 | 2 323 ms | 519 ms | 2 842 ms |

Environ 750ko de corps JSON décodés par essai ; ce n’est pas une mesure du trafic TLS sur le fil ni de la mémoire de pointe. Réseau/charge du serveur variables, trois échantillons seulement, aucune garantie de latence. Preuve : `/tmp/agents-149-network-cost.json`.

### Recherche ciblée : disponible, mais pas suffisante pour prouver une absence

Le Swagger live Gitea **1.26.0** expose `q` sur `GET /repos/{owner}/{repo}/issues`. Les recherches du titre de #149 et de sa clé ont retrouvé l’issue (respectivement 480 et 447ms environ).

Toutefois, le code officiel du tag v1.26.0 transmet `q` à l’indexeur d’issues. `SearchIssues` utilise directement la base pour une recherche vide/numérique, précisément parce qu’un index peut prendre du temps à intégrer une création. Avec un mot-clé, l’exhaustivité immédiate dépend du backend/configuration ; celui de cette instance n’a pas été inspecté. Ni le Swagger ni les deux résultats positifs ne garantissent une recherche exacte, exhaustive et immédiatement cohérente des marqueurs. **Ne pas remplacer le scan par un résultat négatif de `q`**, ni par un cache, dans ce garde anti-doublon.

Sources primaires relues :

- https://host.tailnet.example/swagger.v1.json
- https://github.com/go-gitea/gitea/blob/v1.26.0/routers/api/v1/repo/issue.go (`ListIssues`)
- https://github.com/go-gitea/gitea/blob/v1.26.0/modules/indexer/issues/indexer.go (`SearchIssues`, file d’indexation)

### Pistes retenues à l’issue de l’investigation initiale

1. **Lectures indépendantes du catalogue et du backlog en parallèle**, avec au maximum ces deux flux et chaque pagination toujours séquentielle. Prototype lecture seule, trois essais A/B, ordre alterné au deuxième essai :

| Essai | Séquentiel actuel | Deux flux parallèles | GET / effectif |
|---|---:|---:|---|
| 1 | 2 191 ms | 1 949 ms | 6 / 30 labels, 147 issues |
| 2 | 2 221 ms | 1 753 ms | 6 / 30 labels, 147 issues |
| 3 | 3 246 ms | 1 919 ms | 6 / 30 labels, 147 issues |

Médianes observées 2 221 → 1 919ms (environ 14% de moins), sans réduction du nombre de GET. Petit échantillon et charge variable : pas de causalité/performance universelle annoncée. À ce stade du prototype, le helper n’était pas encore changé ; voir Finition pour l’intégration et les mesures suivantes. Preuve : `/tmp/agents-149-parallel-read-probe.json`.

2. **Examiner le premier GET ciblé après POST**, avant le scan qui relit déjà l’existant exact et avant le dernier GET. Il semble redondant, mais son retrait doit être validé avec tests de receipt erroné, cible manquante/malformée, édition concurrente, labels changés et collision tardive, en conservant identité et dernier contrôle. Gain potentiel : un GET (environ 250ms dans les lectures observées), pas la suppression du scan. Aucune suppression effectuée pendant cette investigation.

L’optimisation éventuelle doit rester limitée à `create`, conserver les deux préparations avant écriture, le scan complet postflight et tous les arrêts unknown/partial. Ne pas changer transport/auth, ajouter un index ou réduire la couverture pour gagner du temps. Ces pistes n’étaient pas encore livrées à ce stade de l’investigation ; la section suivante distingue l’intégration des lectures parallèles du GET conservé.

## Finition autorisée : deux lectures parallèles et probes pérennes

Après l’audit et les mesures, le propriétaire a approuvé une finition bornée à #149 : intégrer les deux flux parallèles, pérenniser les trois probes de l’audit et préparer la revue. Le GET de sécurité final reste en place ; aucune création Interview ni clôture/publication Git autorisée par cette finition. Passage Gitea en `review` appliqué et relu avec succès, rapport/commentaire **45506** ; reçu `/tmp/agents-149-finishing-review-receipt.json`. L’issue reste ouverte et assignée au propriétaire.

### Implémentation et contrat inchangé

`create.prepare` utilise `Promise.allSettled` pour lancer les lectures indépendantes de catalogue et backlog, puis attend leur fin à toutes deux avant toute écriture ou libération de `busy`. Un échec ne laisse donc pas l’autre lecture poursuivre après le retour d’erreur/la libération du garde. L’ordre de priorité d’erreur reste déterministe (catalogue d’abord si les deux échouent).

- Au maximum deux flux de lecture ; les pages de chaque flux restent **séquentielles**.
- Nombre de GET, scans complets, deux préparations avant POST, trois GET ciblés postflight et diagnostics inchangés.
- Contrat/empreinte **v2 inchangé** : pas de nouvelle migration des accords v2.
- Qualification/commentaires/autres workflows et transport/auth inchangés ; aucun `q` ou cache introduit.

### Tests permanents et contrôles

Sept nouveaux tests dans `tests/issue-author.test.mjs` : concurrence effectivement démarrée et limitée à deux flux, ordre des pages, drainage après échec de chaque flux (deux tests), erreur déterministe si les deux échouent, scan nominal multi-page avec dérive bénigne, collision fermée en page 3 et édition visible uniquement sur le dernier GET ciblé.

La suite passe de 165 à **172 tests Author**, et de 1 112 à **1 119 tests package**. Les sept tests avant optimisation donnaient 169 PASS / 3 FAIL sur 172 ; ces trois échecs démontrent que le code séquentiel ne satisfait pas le nouveau contrat de concurrence. Les trois probes de sécurité passaient déjà et sont maintenant conservées dans la suite.

`npm run check`, `check:package`, `check:lifecycle`, `check:discovery` et `git diff --check` : **PASS**. Test de mutation dans une copie temporaire : retirer le dernier GET fait échouer son nouveau test (1 FAIL attendu), sans toucher le code vivant.

Journaux : `/tmp/agents-149-finishing-{before-parallel,author,check,package,lifecycle,discovery}.log`, `/tmp/agents-149-finishing-final-get-mutation.log`.

### Mesures du helper réellement modifié, lecture seule

Comparaison de `create(draft)` en dry-run : source séquentielle du commit `35f2794` chargée dans une copie temporaire et helper parallèle réel du checkout, trois paires avec ordre alterné. Le transport refuse toute méthode autre que GET. Même draft Interview, même empreinte v2 sur les six lectures, six GET par dry-run ; aucune création.

| Essai | Helper séquentiel | Helper parallèle | Concurrence observée |
|---|---:|---:|---|
| 1 | 2 203 ms | 2 143 ms | 1 → 2 GET simultanés maximum |
| 2 | 2 039 ms | 2 066 ms | 1 → 2 |
| 3 | 2 201 ms | 2 139 ms | 1 → 2 |

Médianes 2 201 → 2 139ms : environ **3%** sur cette petite série, moins que le prototype initial ; une paire est légèrement défavorable. Le gain dépend du réseau et de la charge : **ni 14% garanti ni réduction du nombre de requêtes annoncés**. La vérification supplémentaire coûte toujours un scan complet ; cette finition ne le cache pas.

Preuve : `/tmp/agents-149-finishing-helper-readonly-cost.json`. Les timings concernent des dry-runs, pas une création réelle ni les POST ; le payload/fingerprint est resté identique entre les deux implémentations.

## Journaux locaux

- Claim #149 confirmé, commentaire 45487 : `/tmp/agents-149-claim-{plan,receipt}.json`.
- Baseline : `/tmp/agents-149-author-baseline.log`, `/tmp/agents-149-package-baseline.log`.
- Régression sur ancien code : `/tmp/agents-149-final-tests-old-source.log`, répertoire indiqué dans `/tmp/agents-149-old-source-path.txt`.
- Résultats finaux : `/tmp/agents-149-check-final.log`, `/tmp/agents-149-{package,lifecycle,discovery}-check-final.log`.
- Les fichiers `/tmp` sont des preuves locales de session, pas des artefacts publiés.

## Limites et reprise

- Toujours pas de transaction/lock/unicité distribuée côté Gitea. Un acteur peut écrire entre les lectures et le POST, ou après les contrôles finaux. Le postflight détecte ce qui est observable ; il ne certifie pas toute l’histoire concurrente.
- Le nombre de scans augmente pour le postflight. Les deux flux indépendants sont maintenant parallèles, sans réduction du nombre de GET. Les mesures de dry-run ci-dessus sont variables et ne garantissent pas une latence de création réelle.
- Le garde `qualify`, les commentaires, Execute et les autres workflows restent stricts ; ne pas leur attribuer cette politique par analogie.
- Unknown/partial : arrêt, relecture et nouvelle décision humaine ; pas de nouvel apply automatique ni recalcul de hash en boucle.
- Aucun install, reload ou changement de configuration Pi. Les futurs processus CLI lisent les sources du checkout ; une session déjà chargée ne doit pas être présentée comme rechargée.
- Travaux concurrents Work Graph/Epic Plan exclus du scope de livraison. La finition a démarré sur un checkout propre après le commit `35f2794` ; aucun stage/commit/push effectué par cette finition.
- Interview et Atlas ne démarrent pas comme effet de bord ; acceptation et éventuelle publication/clôture de #149 restent des décisions séparées.
