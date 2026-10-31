# Contrat Gitea ↔ skills ↔ Pi Work Graph

Version documentaire **1**, 11 octobre 2026, T12 / agents#139. Référence commune pour Author, Epic Plan et Execute ; aucun nouveau protocole runtime n'est installé par ce document. Les règles de [conventions.md](conventions.md) restent applicables aux mutations.

## Identité et autorités

- Une référence complète contient la forge configurée (URL de base HTTPS, éventuel chemin d'installation compris), `owner/repo` et un numéro positif. Pas de rapprochement par titre, dossier, URL libre ou numéro seul.
- Work Graph charge une seule forge par configuration : son ID interne `owner/repo#N` est qualifié implicitement par cette forge. Ne pas fusionner ces IDs dans un registre multi-forges sans ajouter la forge. L'URL d'action est construite depuis la configuration ; un `html_url` ne choisit jamais la destination authentifiée.
- Le plan commun versionné dans le dépôt porteur est la référence autoritative du **plan accepté** (objectif, lots, clés stables, ordre proposé/accepté, sources). Gitea fait autorité pour les **faits distants** (issue, labels, état, déclarations explicites et dépendances natives). Un désaccord plan/forge nécessite une proposition de réconciliation, pas une correction silencieuse ni une parenté inférée.
- Work Graph est une projection des faits qu'il sait lire, pas un second plan métier. Son cache de vue dans la session Pi n'est ni un claim, ni un attachement du plan accepté.

## Labels : écriture canonique, lecture compatible

| Intention | Écriture des skills | Lecture Work Graph livrée |
|---|---|---|
| Epic locale | `[EPIC]`, `type:epic` | `type:epic`, `type/epic` |
| Coordination umbrella | `[EPIC]`, `type:epic` + `role:umbrella` | `role:umbrella`, `role/umbrella`, `type/umbrella`, `type:umbrella` ; rôle prioritaire sur epic |
| Issue de réalisation | Type et titre selon conventions | `type:story` / `type:task` restent des issues ordinaires, pas de nouvelle entité Task |
| Statut | Une seule famille `status:*` canonique | Alias `status/*` et `status:*` ; `done` libère un prérequis, `closed` seul et `cancelled` ne le libèrent pas |
| Priorité / complexité | `priority:p0..p3`, `complexity:c1..c3` | Ne pas présumer un tri d'exécution du panneau ; appartient à Execute |

Un mapping projet remplace la famille configurée : si `mapping.kinds.umbrella` est personnalisé, y inclure les alias voulus. La lecture ne crée, ne renomme ni ne migre aucun label. La normalisation du panneau n'est pas un validateur de qualification métier : un statut visuel ou une disponibilité calculée ne vaut pas permission de claim. Les conflits de statut ne sont pas réparés par le lecteur.

## Parent principal et liens secondaires

Pour les nouvelles écritures, utiliser exactement une ligne **hors bloc de code** :

```text
Parent epic: owner/repo#123
```

pour une issue concrète, ou :

```text
Parent umbrella: owner/repo#456
```

pour une epic locale. Ce sont des alternatives, pas deux parents à écrire sur la même issue. Le lecteur accepte aussi `#123` dans le dépôt de l'enfant et les anciennes organisations compatibles ; les producteurs préfèrent les références qualifiées, notamment en multi-repos. Un umbrella principal par epic locale, dans le dépôt qui porte l'objectif : `agents` n'est pas imposé.

Ajouter sur le parent les liens retour explicites vers ses enfants, sans dupliquer leurs issues. Des liens de contexte peuvent être présentés sous `Related umbrella: <URL>` ; ce libellé est documentaire, **non interprété** par le panneau et ne crée ni parent secondaire ni dépendance. `Umbrella: <URL>`, une mention `#N`, un préfixe `[EPIC]` et un dossier Factory ne sont pas des déclarations de parent reconnues.

Deux parents distincts sont ambigus : le loader signale l'ambiguïté et n'attache pas l'enfant. Le modèle refuse deux liens `contains` principaux ou des types incompatibles ; les cycles ne deviennent jamais un parcours valide. Deux déclarations identiques sont dédupliquées par le loader. Ne pas transformer une relation secondaire en parent pour contourner ce contrôle.

## Dépendances et périmètre

Gitea `/dependencies` fournit les prérequis de la cible, `/blocks` les suites de la source : une seule relation canonique `A blocks B`, dédupliquée si retrouvée des deux côtés. Une parenté `contains`, un ordre du plan ou une dépendance décrite en prose ne créent pas cette relation native. Execute devra vérifier les préconditions avant claim indépendamment de la sélection visuelle.

Configurer les dépôts concernés via `.pi/work-graph.json` autorise leurs références ciblées, pas l'importation implicite de tous leurs backlogs. Le défaut `mode: project` inventorie le dépôt courant et découvre les branches déclarées par les liens retour canoniques d'un bloc géré ; chaque enfant doit confirmer sa parenté par sa propre déclaration exacte et ses types. Mentions libres, exemples et backlinks ne créent jamais de parenté. Les parents de référence/dépendances ne donnent pas accès à toutes leurs fratries. Dépôt externe non configuré : avertissement, pas de GET cible. La liste Factory locale n'est pas lue.

Les enfants externes non déclarés ne sont pas devinables sans inventaire : couverture non certifiée et compteurs `+` sur ces branches/umbrellas, même lorsque les candidats déclarés ont été résolus. Erreurs, pagination, bornes et liens non confirmés restent explicites. `/work-graph all` ou le réglage explicite `mode: federated` conserve l'agrégation historique complète des dépôts configurés ; ce n'est pas le défaut proposé par les skills. La recherche, le bandeau actif et les filtres ne doivent pas réintroduire des backlogs masqués hors du périmètre chargé.

## Livré, non livré et actions distinctes

| Capacité | État observé |
|---|---|
| Lecture Gitea automatique, parents explicites, dépendances natives, refresh `R` | Livré dans l'extension existante |
| Labels umbrella canoniques et legacy | Livré par T12, tests locaux |
| Ouverture navigateur `O`, fermeture manuelle `C` puis confirmation | Déjà présent avant T12 ; fermeture ciblée `state: closed` uniquement, pas de label, enfant, résumé ou libération de claim |
| Auto-attachement au dernier plan, lecture `workflow-plan.json`, registre durable | Non livré ; aucun fichier de ce format ne doit être annoncé comme consommé |
| Snapshot public Lifecycle, événements de claim/close, activité réelle de session | Non livré ; ne pas lire une variable privée ni déduire un agent vivant de `status:in-progress` |
| Réconciliation automatique Factory ↔ Gitea, écriture depuis un refresh | Non livré et non autorisé |

Le clic/la navigation ne claim ni ne ferme rien. `C` est une action utilisateur séparée du workflow Execute : `closed` n'atteste pas de réussite. La clôture d'un enfant ou un compteur terminé ne ferme pas son parent. Le panneau ne dispense pas Execute de l'acceptation explicite et des preuves requises.

Les skills utilisent le login `Pi-Issues`. Work Graph accepte actuellement ses variables ou le login Tea sélectionné (sinon son fallback existant). Choisir explicitement `GITEA_LOGIN=Pi-Issues` et vérifier la même forge pour une recette cohérente ; ce document ne modifie pas l'authentification de l'extension. Aucun secret dans plan, événement, snapshot de session ou preuve.

## Raccordement Lifecycle : backlog séparé, pas une intégration active

Audit historique T12, avant refonte T06 : `core.ts` contient `claimedIssue` privé, labels slash/high-medium-low, bootstrap de labels dans le parcours de candidats, scripts shell dupliqués, token transitant par stdout interne/commande shell, succès déduit de l'absence de `ERROR` plutôt que d'un exit code et d'un postflight. Startup désactivé sauf `GITEA_LIFECYCLE_STARTUP=1` ; ce réglage ne rend pas les commandes manuelles sûres ou compatibles. L'adaptateur garde les imports historiques `@mariozechner` ; ne pas certifier sa compatibilité avec Pi 1.1.0 depuis les tests de Work Graph.

**T06 / agents#133** porte la décision d'intégration et la refonte opérationnelle :

1. Un seul producteur des mutations d'exécution : primitives `pi-gitea` partagées, plus validations métier Execute (assignation, dépendances, statut unique, acceptation). Garder Work Graph comme consommateur indépendant ; ne pas copier une troisième série de scripts.
2. Arbitrer explicitement adaptateur Lifecycle conservé ou retrait du routage actif ; vérifier tous ses consommateurs avant retrait. Préserver les changements concurrents, ne pas déclencher une migration globale ou un bootstrap en lecture.
3. Remplacer le succès textuel par sortie structurée + code de sortie + relecture indépendante. `unknown`/`partial` ne produisent ni focus réussi ni retry automatique ; réconciliation explicite.
4. Avant tout bus, convenir du contrat public versionné et tester sa livraison des deux côtés : forge/dépôt/numéro, session, origine, date de vérification, résultat confirmé, identifiant d'opération pour déduplication, snapshot/reprise. Ne publier un succès qu'après postflight ; pick/list n'est pas un claim. Ne transporter ni token ni config authentifiée. Ce sont des exigences, **pas des noms d'événements/outils déjà disponibles**.
5. Sans bus réellement livré, les mutations des skills sont visibles par `R` ou réouverture. Ne pas enregistrer un faux événement Lifecycle dans la session pour simuler l'intégration.

### Livraison source T06 — sans bus public

T06 conserve les points d’entrée Lifecycle mais remplace le routage historique par `adapter.mjs` → CLI `issue-execute.mjs` → client API/curl partagé. Lecture sans bootstrap ; claim/transition/close avec opérations/empreinte approuvées, préconditions et relectures ; plus de token stdout/argv, shell ou succès textuel. Le registre privé claimedIssue est supprimé, pas transformé en bus fictif. Les deux entrées Pi sont diagnostiquées isolément via le SDK installé ; OMP runtime et recettes API/TUI réelles restent non certifiés. Aucun import partagé depuis une session/un état privé Work Graph, aucune action O/C ni configuration de découverte changée. Le point 4 ci-dessus décrit toujours les exigences d’une **future** livraison publique, pas un bus actuellement enregistré. Mutations confirmées visibles par R/réouverture comme au point 5.

T05 / agents#132 produit le plan commun et les déclarations exactes ; un stockage JSON ou l'attachement automatique requiert une intégration Work Graph distincte avec son propre cycle de revue. T11 / agents#138 apporte la recette API/TUI multi-repos réelle en sandboxes. Les tests locaux T12 n'en tiennent pas lieu.
