# Conventions Gitea communes

## Portée et responsabilités

Ce package rassemble les conventions, primitives et six skills Gitea. Le socle T02 ne fournit aucune extension ni hook et ne modifie pas la configuration Pi. Il ne remplace pas les décisions humaines par des scripts.

- `gitea-repository` : créer/publier un dépôt ; Tea et Git.
- `gitea-backlog-audit` : analyser/proposer ; déléguer les créations validées à Author.
- `gitea-issue-author` : rédiger, créer et qualifier une issue ; API.
- `gitea-epic-plan` : planifier/synchroniser epics locales et umbrellas ; API.
- `gitea-issue-execute` : traiter une issue existante jusqu’à review/blocage/clôture ; API.
- `gitea-idea-archive` : conserver dans le wiki après approbation ; API.

Aucun septième skill orchestrateur. Annoncer le skill choisi et chaque passage de relais. Un package regroupe les ressources ; il ne garantit pas la sélection du modèle. T08 (#135) expose les six noms et exclut les huit anciens dans le harness, sans supprimer les dossiers historiques. Lire [les frontières et relais](routing.md) pour une intention mixte ou ambiguë ; aucune ancienne commande en fallback.

## Titres et types

Écrire les titres en anglais, sentence case, avec préfixe explicite et scope précis. Impératif pour les actions ; symptôme observable pour les bugs.

| Préfixe | Label de type principal |
|---|---|
| `[EPIC]` | `type:epic` |
| `[STORY]` | `type:story` |
| `[TASK]` | `type:task` |
| `[BUG]` | `type:bug` |

Pour les issues non hiérarchiques, `type:feature` / `type:refactor` peuvent être utilisés si la convention du repo le nécessite ; expliciter la correspondance de titre avant création. Ne pas inventer un champ « issue type » GitHub sur Gitea. Utiliser les labels API réellement disponibles.

## Labels

Seule notation admise : **deux-points** (`famille:valeur`). Les helpers refusent tout nom de label contenant `/` dans un brouillon, un plan Factory ou un bootstrap (`SLASH_LABEL_REFUSED`).

- Un type principal cohérent avec le titre.
- Une priorité : `priority:p0` critique, `p1` haute, `p2` normale, `p3` faible.
- Une complexité : `complexity:c1` isolé/petit, `c2` plusieurs fichiers/risque modéré, `c3` transverse/migration/fort risque.
- Un statut parmi `status:ready`, `status:in-progress`, `status:blocked`, `status:review`, `status:done`, `status:paused`, `status:cancelled`.
- `role:umbrella` uniquement en complément de `type:epic`.
- `area:*` facultatif ; ne pas retirer de labels métier non liés à la transition demandée.

Une issue nouvelle insuffisamment décrite reste sans statut ready. `status:ready` exige scope, non-goals, critères, priorité et complexité ; la disponibilité d’exécution exige en plus prérequis satisfaits et absence de collision d’assignation. Le helper de statut ne réalise pas ces validations métier : elles appartiennent aux skills Author/Execute.

### Labels manquants : autorisation permanente du propriétaire

Lors d'une action Gitea déjà autorisée, créer sans question ni confirmation supplémentaire les seuls labels nécessaires qui manquent dans le dépôt et appartiennent au catalogue fermé suivant :

- `type:epic`, `type:story`, `type:task`, `type:bug` ;
- `priority:p0`, `priority:p1`, `priority:p2`, `priority:p3` ;
- `complexity:c1`, `complexity:c2`, `complexity:c3` ;
- `status:ready`, `status:in-progress`, `status:blocked`, `status:review`, `status:done`, `status:paused`, `status:cancelled` ;
- `role:umbrella`.

Ces noms sont déjà définis par le workflow, même s'ils n'existent pas encore dans le dépôt. Ne pas inventer d'autres labels, variantes ou valeurs : `area:*` n'est pas une autorisation ouverte, ni les types optionnels ou aliases historiques. Toute extension du catalogue reste une décision distincte du propriétaire.

Relire le catalogue paginé du dépôt ciblé, préserver les labels existants sans les renommer ni changer leur couleur/description. Pour un nom absent, utiliser Tea avec le login `Pi-Issues` et le dépôt explicites (ou la primitive API partagée) ; reprendre les métadonnées d'une définition versionnée disponible, sinon couleur `ededed` et description `Label canonique du workflow Gitea`. Relire après création : nom exact unique et ID serveur confirmé avant utilisation. Ambiguïté, conflit ou résultat incertain : arrêt et réconciliation en lecture seule, sans rejeu automatique.

Cette préparation explicite précède le dry-run métier : les helpers peuvent toujours exiger les labels préexistants. Ne pas contourner leurs gardes ni rejouer un apply partiel/incertain. Aucun bootstrap pendant une lecture, un refresh Work Graph ou une sélection ; ne pas créer tout le catalogue par anticipation. La permission porte sur les labels, pas sur une nouvelle issue, un claim, une clôture ou un déploiement.

Historique : les anciens labels à barre oblique (`type/epic`, `prio/high`, `status/hold`…) sont migrés par agents#163 avec la correspondance approuvée `prio|priority/high|medium|low` → `priority:p1|p2|p3`, `status/hold` → `status:paused`, `area/x` → `area:x`, les autres valeurs à l'identique. Les dépôts archivés les conservent. Leur lecture de compatibilité reste tolérée jusqu'à la fin de cette migration, sans réécriture au simple chargement/rafraîchissement. En cas de multiples statuts, signaler le conflit ou le réparer dans une mutation expressément autorisée. Aucune migration globale implicite.

## Epics et umbrellas

Umbrella : `[EPIC] ...`, `type:epic`, `role:umbrella`. Le placer dans le dépôt qui porte l’objectif principal, pas nécessairement `agents`. Un umbrella principal par epic locale ; les liens secondaires restent du contexte.

Déclarer les parents dans le corps sur une ligne exacte :

```text
Parent epic: owner/repo#123
Parent umbrella: owner/repo#456
```

Une issue concrète déclare son epic ; une epic locale déclare son umbrella. Ne pas écrire les deux lignes comme deux parents d’une même entrée. Les exemples en code blocks ne constituent pas une déclaration active. Ajouter des liens retour explicites depuis les parents. Une mention informelle, un titre ou un dossier Factory ne suffit pas à inventer une parenté.

Une appartenance n’est pas une dépendance d’exécution. Gitea `/dependencies` fournit les prérequis et `/blocks` les suites ; vérifier leur sens et identité forge + owner/repo + numéro. Des liens secondaires ne créent pas un second parent.

Le plan commun est versionné dans le dépôt porteur. Le HUD en présente les faits supportés, jamais une deuxième vérité métier. Le [contrat partagé v1](work-graph-contract.md) précise identités, lecture canonique/legacy, périmètre multi-repos et contrat de raccordement Lifecycle implémenté en T06. T12 ajoute la lecture de `role:umbrella` ; l’auto-attachement et la lecture d’un plan JSON restent non livrés. Fermer les enfants ne ferme pas automatiquement le parent : critères globaux et acceptation explicite requis.

## Authentification et secrets

- Sélectionner le login `Pi-Issues`, pas le premier/default arbitraire.
- Fournir l’origine HTTPS attendue et un `owner/repo` explicite ; arrêter en cas de désaccord.
- Alternative : paire complète `GITEA_URL` + `GITEA_TOKEN` autorisée par l’utilisateur. Refuser une paire partielle ; ne pas mélanger sources/logins.
- Config Tea existante uniquement, ou chemin explicitement fourni via `GITEA_CONFIG_PATH`. La source durable/récupération des secrets reste 1Password ; aucun accès 1Password ni stockage nouveau dans ce package.
- Ne jamais imprimer auth, token, lignes YAML, exceptions brutes ou bodies HTTP d’erreur.
- Transport : `/usr/bin/curl`, sans shell ni redirection suivie ; Authorization et payload via stdin/config, jamais secret en argv. Le secret existe nécessairement en mémoire du processus ; ceci n’est pas une isolation de sécurité du système.
- Dépendances runtime du package déclarées localement ; ne pas emprunter `yaml` au node_modules du panneau.

## Mutations : plan, exécution, vérification

1. Résoudre le dépôt et vérifier le scope de l’intention humaine.
2. Lire les faits distants, vérifier les préconditions métier.
3. Proposer le plan exact ; un dry-run ne produit aucun appel d’écriture.
4. Exécuter uniquement l’action autorisée. `--apply` est une garde technique, **pas une preuve de consentement humain**.
5. Relire et vérifier l’effet attendu avant d’annoncer le succès métier.

Le helper générique `request` effectue une requête : un HTTP 2xx seul ne vaut pas vérification métier. Les workflows doivent fournir leurs assertions. Le helper `setIssueStatus` fournit son propre postflight ; aucun autre workflow complet n’est implémenté dans T02.

### Consentement groupé Epic Plan

Granularité technique ≠ nombre de confirmations. Le [helper de lot](../skills/gitea-epic-plan/references/batch.md) permet un accord unique sur epic + outline complet, contenu/labels/dépôts/parenté/backlinks/writeback exacts. Les créations de labels manquants et liens retour explicitement annoncées ne nécessitent pas de questions supplémentaires. IDs et empreintes internes sont dérivés seulement des effets attendus vérifiés, pas d'une replanification silencieuse après drift. Le mode une clé et ses accords isolés restent disponibles.

Un lot n'autorise ni claim, développement, renommage, merge, close, dépendance native ou déploiement. Aucun Git exécuté par ce helper : suivi final et commit/push doivent être couverts par une autorisation humaine explicite, éventuellement annoncée dans la même présentation. Sur conflit/erreur/incertitude : journal conservé, arrêt sans replay ni rollback ; réconciliation read-only puis nouveau plan/accord pour toute reprise.

### Transition de statut

- Avant le dry-run, préparer le label canonique cible manquant selon l'autorisation permanente ci-dessus, sans nouvelle confirmation. Le helper de transition exige toujours sa présence et son ID vérifié. Pas de bootstrap à la lecture.
- Lire issue et labels du repo avec pagination.
- En dry-run, présenter ajout/retraits et l’empreinte du snapshot complet (origine, repo, issue, cible, opérations), sans rien écrire.
- Pour apply, exiger `expectedFingerprint` / `--expected-fingerprint` obtenu du plan vérifié. Refuser avant écriture si ce snapshot a changé, même entre deux invocations CLI. Le consentement suit le workflow concerné : les transitions de suivi d’une issue déjà autorisée suivent `gitea-issue-execute`, sans confirmation supplémentaire ; les autres opérations conservent leurs propres exigences. Ne pas recalculer automatiquement après refus.
- Relire encore avant la première écriture ; si le snapshot change pendant l’apply, arrêter avant mutation.
- Ajouter le label cible via POST (ne jamais supposer le remplacement de la liste).
- Vérifier sa présence avant de retirer chaque ancien statut via DELETE, y compris legacy `/`.
- Relire : exactement un statut canonique et conservation des labels non statut présents avant.
- Un deuxième passage vérifié ne produit aucun nouvel appel d’écriture.

Ce parcours n’est **pas atomique côté Gitea**. La garde de concurrence est locale à une instance du client ; aucune garantie distribuée et aucun lock inter-agents. L’assignation gardée, les dépendances et l’acceptation d’une clôture relèvent désormais du [parcours Execute T06](../skills/gitea-issue-execute/SKILL.md), pas de ce helper de statut générique.

### Erreurs et résultats incertains

- Validation locale : `not-attempted`.
- Rejet HTTP 4xx de l’écriture (hors 408) : `rejected` ; pas de retry automatique.
- Timeout, rupture transport, redirect, 5xx, réponse illisible après écriture : `unknown`.
- Une partie du label swap a réussi puis la suite échoue ou le postflight diverge, y compris réponse malformée/label null : `partial` (ou `unknown` si dernière mutation incertaine). Les réponses sont validées avant utilisation ; aucune exception brute ne doit masquer une écriture partielle.
- Succès de la transition : `verified` après relecture.

**Ne jamais rejouer automatiquement une écriture incertaine.** Relire l’état pour réconcilier, expliquer ce qui est confirmé/inconnu et obtenir une nouvelle décision si une mutation supplémentaire est nécessaire. Aucune rollback automatique, fermeture compensatoire ni restauration de labels supposés anciens.

Ne pas confondre la réussite d’un test mock, une fin de tour, un commit ou une PR en review avec une issue réalisée. La clôture exige preuve d’acceptation et merge lorsque la PR fait partie du workflow.

## Pagination et bornes

Lire les pages jusqu’à une page vide : la forge peut plafonner `limit` sous la valeur demandée. Le helper refuse une pagination stagnante ou dépassant la borne au lieu de retourner un succès tronqué. Les snapshots peuvent évoluer pendant la lecture ; absence de garantie transactionnelle. Augmenter `maxPages` explicitement pour un dépôt plus grand.

Timeout transport et taille de réponse bornés ; aucun chargement réseau dans le render du panneau. HTTP autorisé uniquement sur loopback pour les tests, HTTPS exigé ailleurs.
