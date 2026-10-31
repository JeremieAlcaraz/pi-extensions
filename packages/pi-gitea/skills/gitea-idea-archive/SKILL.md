---
name: gitea-idea-archive
description: Préserve des propositions Gitea non engagées dans un wiki Ideas, puis ferme les sources sans les déclarer implémentées. À utiliser pour proposer un lot d’idées à archiver, appliquer un lot précisément approuvé, réconcilier une archive partielle ou promouvoir une idée vers une nouvelle issue liée. Ne pas utiliser pour exécuter une tâche, fermer du travail livré, archiver une epic Factory, nettoyer un backlog sans sélection humaine, rouvrir un plan obsolète ou migrer globalement des labels.
---

# Idea Archive — conserver sans prétendre livrer

Source T07 du package `pi-gitea`, exposée par le manifeste depuis T08 (#135). L’ancien incubateur reste conservé hors découverte ; aucun archivage ni install/reload au chargement. Pour une intention mixte/ambiguë, lire [les frontières et relais](../../references/routing.md).

## Déclenchement et frontières

1. Annoncer le skill retenu : « gitea-idea-archive : proposer un lot, préserver les idées, puis fermer uniquement les sources explicitement approuvées. »
2. Identifier l’origine et le dépôt explicites. Si seul un remote Git est fourni, vérifier son origine/owner et l’absence d’ambiguïté avec Repository, puis faire confirmer `owner/repo` ; le helper n’infère jamais un dépôt ni un login.
3. Lire les [conventions communes](../../references/conventions.md), la [préservation](references/preservation.md) et le [workflow](references/workflow.md).
4. Séparer les intentions : **Audit** pour découvrir/prioriser, **Author** pour créer/qualifier, **Execute** pour claim/close du travail accepté, **Epic Plan** pour une epic terminée/Factory. Une idée archivée n’est jamais `status:done`.
5. Réserver l’âge à la proposition de candidats, jamais à une permission d’archiver. Faire confirmer que chaque numéro exact est non engagé/non planifié/non implémenté. Un bug à impact actuel exige d’abord une décision produit explicite. Un ancien `ready` ne vaut pas retrait du planning : vérifier ce retrait humainement ; le motif par issue est obligatoire.

## Parcours

- **Suggestion read-only** : fournir une date d’évaluation et un délai explicites selon le [modèle suggestion](assets/suggest.json). Vérifier les exclusions, proposer une sélection humaine ; ne pas passer directement en apply.
- **Lot précis** : remplir le [modèle archive](assets/archive.json), expliquer pourquoi chaque idée est non engagée, synthèse/questions/conditions de promotion sans réécrire la source. Maximum 20 numéros dans un dépôt.
- **Plan** : utiliser le [helper commun](../../scripts/idea-archive.mjs) via `archive --origin … --repo … --file …` sans apply. Examiner le contenu conservé, nombre de commentaires, pages existantes/créées, index custom, statuts supprimés, commentaire et fermeture prévus.
- **Approbation** : demander l’accord explicite sur **ce lot et cette fingerprint**, jamais seulement sur « nettoyer ». Ne pas recalculer une empreinte pour contourner un changement.
- **Apply** : même entrée/origine/repo, `--apply --expected-fingerprint <empreinte approuvée>`. Wiki entier du lot et index vérifiés avant tout commentaire/close ; relectures immédiates des sources et postflight. Les labels métier restent sur la source et tous les labels initiaux sont conservés dans la page. Aucun ajout done, aucune suppression d’issue/page/repo.
- **Échec/partiel/inconnu** : arrêter, lire la [reprise](references/reprise.md), réconcilier sans retry/rollback ni réexécution du plan précédent. Obtenir un nouveau plan/accord si une reprise admissible est proposée. Pages legacy/modifiées sans snapshot vérifiable : revue manuelle, pas adoption silencieuse.
- **Promotion** : lire la [promotion](references/promotion.md), requalifier la pertinence, déléguer à Author la création séparément approuvée d’une nouvelle issue avec critères actuels et ligne `Idea source:`. Puis proposer/approuver séparément le lien et le statut wiki via le [modèle promotion](assets/promote.json). Conserver la source historique fermée.

## Limites et preuve de livraison

Lire la [surface API](references/api.md) pour un changement de version/serveur. Le helper sait lire/préserver/refuser, pas prouver le consentement, l’absence de planning externe, la qualité d’une synthèse ou la pertinence produit. Aucun CAS serveur, transaction multi-issues ou verrou distribué ; une course après dernier GET reste possible. Les receipts/marqueurs sont des faits relus, pas des signatures de confiance.

Tests unitaires/transport synthétique ici ; recettes Gitea/wiki réelles uniquement #136/#138 sur sandboxes explicitement allowlistés. Pas de nettoyage automatique, sandbox métier réel, commit/push, clôture administrative, tâche suivante, activation/reload/install/déploiement dérivé de ce skill.
