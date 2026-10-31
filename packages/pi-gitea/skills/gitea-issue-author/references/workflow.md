# Opérations d’authoring gardées

## Sources et contrat

[Swagger live de l’instance](https://host.tailnet.example/swagger.v1.json), Gitea 1.26.0, relu pour T04 :

- GET issues avec `state=all&type=issues`, page/limit ; GET labels et issue précise.
- POST issues accepte title/body/labels (IDs) ; pas de champ type natif.
- PATCH issue accepte title/body et `content_version` ; version optimiste des edits du body, conflit 409. Le helper refuse une édition sans version disponible. Ce verrou de body n’est pas un verrou de labels, titre seul ou création inter-agents.
- POST labels est additif ; DELETE d’un label précis, jamais clear/replace global. Le client partagé ne fournit pas PUT ; cette stratégie préserve les autres labels.
- GET commentaires d’une issue : Swagger actuel sans pagination ; requête directe, bornée par transport et 1000 records, pas `list()` répétant la première page. POST commentaire, puis GET ciblé `/issues/comments/{id}` ; contrôler aussi `issue_url` pour ne pas confirmer le commentaire d’une autre issue. Le GET réel du commentaire de suivi #44633 a renvoyé une URL **web**, contrairement au libellé « API URL » du Swagger. Accepter uniquement les deux chaînes exactes de la cible attendue : `<forge>/<owner>/<repo>/issues/<N>` ou `<forge>/api/v1/repos/<owner>/<repo>/issues/<N>`. Pas d’autre forge/dépôt/numéro, credentials, query ou fragment ; ne jamais suivre cette URL comme endpoint. Réévaluer ce contrat lors d’un changement de forge/version.

Helper : `../../../scripts/issue-author.mjs` depuis cette référence ; `createAuthor({auth,repo,transport})` compose le client API/curl partagé sans modifier ses primitives. Méthodes `create(draft,options)`, `qualify(number,draft,options)`, `comment(number,{key,body},options)` ; `options={apply:false}` par défaut. Apply exige l’empreinte du plan réellement approuvé, avant réseau de mutation. CLI :

```sh
node scripts/issue-author.mjs create --origin https://forge.example --repo owner/sample --file draft.json
node scripts/issue-author.mjs qualify --origin https://forge.example --repo owner/sample --issue 12 --file draft.json
node scripts/issue-author.mjs comment --origin https://forge.example --repo owner/sample --issue 12 --file comment.json
```

Ces chemins sont depuis le **package root** ; sinon résoudre en absolu. Origine/repo exemples synthétiques, jamais une autorisation. Ajouter `--apply --expected-fingerprint <empreinte-approuvée>` uniquement après accord humain sur le plan exact. La CLI lit auth Pi-Issues (ou paire d’environnement complète expressément autorisée selon conventions), n’affiche pas credentials/erreurs HTTP brutes. Lire le JSON local avec l’outil avant dry-run et retirer les autres secrets : aucun scanner universel.

## Plan et postflight

1. Lire draft, catalogue et état concerné, proposer opérations et fingerprint forge/repo/version/intentions/faits/opérations. Apply relit les préconditions puis les relit encore avant écriture. Pour **create**, seuls les faits décisionnels décrits ci-dessous entrent dans l’empreinte v2 ; qualification/commentaire gardent leur snapshot strict v1. Garde locale busy uniquement, pas de lock distribué.
2. Création : toutes les issues ouvertes/closes restent paginées à **chaque** préparation, même après approbation ; une même clé et contenu exact déjà présents donnent un plan sans écriture, confirmé par GET précis et gardes d’état. Même clé divergente, titre exact déjà pris ou records ambigus : arrêt. Publier title/body/labels en un POST puis relire l’issue : texte exact, état ouvert/non assigné, labels exacts et numéro. Refaire le scan complet pour détecter une collision clé/titre observable après le POST, puis un dernier GET ciblé pour détecter une édition pendant ce scan. Une divergence est partial, sans suppression/fermeture compensatoire. L’absence de numéro en receipt est unknown, pas succès.
3. Qualification : uniquement issue ouverte/non assignée sans statut de cycle actif. Lire toutes les issues ouvertes/closes pour vérifier l’unicité de la clé dans le dépôt, même si le titre est inchangé ou le résultat attendu est un no-op. Une clé portée par une autre issue est conflictuelle ; plusieurs propriétaires sont ambigus. Ces faits paginés entrent dans l’empreinte et sont relus avant apply, sans réutiliser une approbation périmée. Les gardes umbrella comparent les noms de labels en minuscules, conformément au lecteur Work Graph ; conserver leurs noms et IDs originaux pour les opérations, sans migration globale de casse. Readiness retirée avant tout changement ; PATCH avec version de body ; ajouter nouvelles qualifications non statut, vérifier, retirer uniquement anciens IDs type/priorité/complexité approuvés, ajouter ready **en dernier** si draft complet. Après chaque étape, GET et comparaison des champs/labels attendus, autres données conservées ; encore GET avant l’étape suivante pour détecter un changement concurrent. Une version modifiée par une opération préalable peut faire refuser le PATCH : partial, réconcilier sans replan/retry automatique.
4. Commentaire : **opération/approbation séparées**, clé stable et body exact ; même clé/contenu = no-op, contenu divergent/multiples = conflit. POST puis GET ciblé, texte/ID/issue_url contrôlés. Ni succès de création ni qualification n’autorise automatiquement `/triage`.
5. Second passage : d’abord nouveau dry-run de réconciliation. S’il confirme état final exact, apply de ce nouveau plan est sans écriture ; l’ancienne empreinte d’avant mutation n’est pas réutilisable. Ne pas appeler apply après unknown simplement parce que le programme peut être relancé.

Détection automatisée limitée aux clés/titres exacts ; lire et résoudre humainement les doublons sémantiques avant accord. Un commentaire copié avec marqueur n’est pas une preuve de consentement. La pagination n’est pas transactionnelle ; deux agents peuvent encore créer entre dernière lecture et POST. Si doublon découvert après coup, le signaler, ne pas supprimer/fermer automatiquement.

## Création : accord pertinent v2 — agents #149

Le plan `create` expose `approvalVersion: 2`. L’empreinte lie toujours forge, dépôt, action, clé, title/body exacts, IDs/noms des labels demandés et opérations exactes. En réconciliation sans écriture, elle lie aussi le numéro et les faits métier de l’existant : titre/corps, état, assignations et labels. Le contenu complet du catalogue, les issues étrangères et les métadonnées sans effet n’entrent plus dans cette empreinte. Les anciennes empreintes v1 sont refusées ; refaire un dry-run v2 et faire approuver cette version, sans migration/rejeu automatique.

| Dérive | Effet sur un accord de création v2 |
|---|---|
| Une autre issue reçoit un commentaire, change de titre/corps/statut/assignation, est créée/fermée/supprimée, sans devenir une collision | L’accord reste valable si les effets et préconditions pertinents sont identiques |
| Label non demandé ajouté/retiré, catalogue réordonné, couleur/description changée | L’accord reste valable si les labels demandés restent uniques et identiques en ID/nom |
| Forge/dépôt/action/clé/title/body ou labels demandés changés | Ancien accord refusé ; nouveau plan/accord requis |
| Nouvelle collision de titre/clé ouverte **ou fermée**, clé divergente/ambiguë | Arrêt explicite avant POST, ou partial si découverte après écriture |
| Pagination/lecture/catalogue invalide, label demandé manquant/ambigu | Arrêt, jamais absence de doublon supposée |
| Métadonnées de l’existant exact changées (timestamp, commentaires, version de contenu, avatar…) | No-op toujours possible après double relecture si contenu/état/labels/assignations restent conformes |

**Ne pas confondre empreinte et lectures :** les lectures complètes de catalogue/backlog sont conservées pour les gardes, mais ne verrouillent plus l’activité indépendante des autres agents. Catalogue et backlog sont lus en parallèle dans `create`, avec **deux flux au maximum** et les pages de chaque flux toujours séquentielles. Les deux flux sont attendus même en cas d’échec avant de libérer le garde local busy ; aucun POST si l’un échoue, et priorité déterministe à l’erreur catalogue si les deux échouent. Le nombre de GET et les contrôles restent inchangés ; aucun résultat négatif d’index `q` ni cache ne remplace le scan. Aucun worktree, arrêt des autres agents ou verrou global n’est nécessaire pour accepter une dérive bénigne. Qualification, commentaires, Execute et les autres workflows sont inchangés.

La CLI ajoute seulement pour `create` un diagnostic borné `{operation:"create", category:…}` : `approval-mismatch`, `relevant-facts-changed`, `title-conflict`, `key-conflict`, `target-label-invalid`, `matching-issue-unavailable`, `incomplete-read`, `uncertain-result`, `postflight-divergence`, `write-rejected` ou `precondition-failed`. `approval-mismatch` ne permet pas de déduire à lui seul quel champ de l’ancien plan a changé : aucune raison historique ni donnée d’issue étrangère n’est inventée/affichée. Les codes et outcomes existants restent conservés.

Il ne s’agit **pas** d’unicité atomique serveur : une course entre lectures et POST, voire après les contrôles finaux, reste possible. Le scan postflight détecte les collisions observables, pas toute histoire concurrente. Après unknown/partial, lectures de réconciliation et nouvelle décision avant toute mutation ; aucune boucle de recalcul/apply automatique.

## Erreurs

Validation/préconditions : not-attempted. Rejet HTTP 4xx hors 408 : rejected avant succès précédent. Timeout, 408/5xx, réponse illisible/receipt absent après écriture : unknown. Après écriture confirmée puis divergence/rejet suivant : partial (unknown si dernière tentative incertaine). Aucun retry, rollback, rétablissement ready ou création sous une autre clé automatique. Relire GET ciblé/markers et labels, rapporter confirmé/inconnu, obtenir nouvelle décision si une écriture reste nécessaire.

Aucune assignation, fermeture, dépendance, changement du repo, migration globale ou mutation GitHub dans ce helper. Scénarios positifs réels et collisions API restent en #136, pas sur le backlog réel pour tester.
