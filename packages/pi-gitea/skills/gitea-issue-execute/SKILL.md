---
name: gitea-issue-execute
description: >-
  Exécute une issue Gitea existante avec sélection par dépendances, claim vérifié,
  rapports, revue, blocage/reprise et clôture après acceptation. À utiliser pour
  choisir ou prendre une tâche autorisée, suivre son travail et préparer sa livraison.
  Ne pas utiliser pour créer/qualifier une issue, synchroniser Factory, archiver des idées,
  publier un dépôt ou fermer une epic/umbrella automatiquement.
---

# Issue Execute

Source T06 (#133), exposée par le manifeste depuis T08 (#135). Aucun hook ni claim au chargement. Pour une intention mixte/ambiguë, lire [les frontières et relais](../../references/routing.md).

1. **Annoncer le skill** : **gitea-issue-execute**, et la seule issue visée. Lire les [conventions du package](../../references/conventions.md) et le [contrat Work Graph](../../references/work-graph-contract.md). Expliquer pourquoi, fichiers/scope, isolation, bénéfices/tests avant claim. Ne jamais choisir la tâche suivante sur la seule fin d’un tour.
2. Pour sélectionner/prendre, lire [sélection et navigation](references/selection.md). `pick` est une lecture, pas une autorisation/claim ; montrer les refus et arrêter sur lecture incomplète. Exiger tâche concrète ouverte, unique ready, non assignée et prérequis natifs tous closed/unique done, sans cycle. Ne pas assimiler parent et dépendance, closed et réussi, ou assignation à soi et claim confirmé.
3. Pour une issue dont le travail est autorisé, lire le [workflow API gardé](references/workflow.md). Les transitions de suivi `claim`, `review`, `blocked` et `resume`, avec leur commentaire de suivi requis, sont autorisées dans le périmètre du travail demandé, sans approbation supplémentaire de chaque dry-run. Préparer les labels nécessaires du catalogue fermé, produire le dry-run exact via `scripts/issue-execute.mjs`, vérifier son contenu, appliquer son empreinte exacte et relire. Ne pas inventer de labels. Une clôture exige toujours l’acceptation explicite prévue à l’étape 5. Le login est `Pi-Issues`, origine/dépôt explicites ; acteurs et dépôts supplémentaires nécessitent une autorisation, pas une déduction depuis le premier login/remote.
4. Travailler seulement dans le scope accepté, préserver les modifications concurrentes. `report` n’est qu’un commentaire ; `blocked` exige raison ; `resume` résolution et prérequis de nouveau réussis ; `review` exige preuves. Les étapes ayant des contenus différents ont des clés distinctes. Aucun commit/push automatique.
5. Livrer **pour revue**, sans fermeture implicite. Clôturer uniquement sur nouvelle acceptation explicite vérifiée, après publication/vérification distante si prévue et merge si PR requise. Lire [preuve et reprise](references/acceptance.md). Ne pas employer un template de preuve comme preuve humaine réelle.
6. Sur `unknown`/`partial`, arrêter ; relire et expliquer les faits sans retry/rollback. Relayer création/qualification à Issue Author, plan/suivi multi-issues à Epic Plan, publication Git à Repository, archivage d’une idée non engagée à Idea Archive. Vérifier que le skill de relais est découvert dans la session ; sinon remettre le contexte et arrêter sans improviser un fallback legacy.

Aucun état privé ou événement fabriqué pour Work Graph : `R` ou réouverture reflète les mutations confirmées. Les parcours API/TUI réels sont réservés à #136/#138 ; les tests locaux ne les certifient pas.
