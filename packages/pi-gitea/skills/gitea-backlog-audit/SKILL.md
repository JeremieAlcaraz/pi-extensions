---
name: gitea-backlog-audit
description: Analyse un codebase, vérifie les constats et propose un backlog priorisé par ICE contextualisé. À utiliser pour auditer le code ou choisir quoi améliorer. Ne pas utiliser pour rédiger/créer des issues, exécuter une tâche, créer un dépôt ou archiver des idées.
---

# Audit et propositions de backlog

Annoncer le skill retenu : **gitea-backlog-audit**. Lire [les conventions communes](../../references/conventions.md) et [les pistes de scan](references/scan-patterns.md). Ne jamais créer, modifier, claim ou fermer une issue dans ce skill. Source T03, exposée depuis T08 (#135). Pour une intention mixte/ambiguë, lire [les frontières et relais](../../references/routing.md).

## Parcours

1. Clarifier le dépôt, le scope d’analyse et les exclusions. Vérifier les instructions du repo, son état Git et ses tests existants, sans modifier le checkout. Demande d’implémentation d’une issue existante : passer à Execute, pas lancer un audit opportuniste.
2. Examiner dette, architecture, performance, sécurité et besoins produit. Limiter à 20 candidats, signaler un scan partiel. Une occurrence grep, TODO, `any`, fichier long ou faible nombre de catch est une **hypothèse**, jamais un bug validé automatiquement. Ne pas installer des outils, lancer des migrations ou des probes destructifs. Exclure secrets, binaires, générés et dépendances ; en sécurité restituer chemins/risques, pas valeurs de secrets.
3. Vérifier chaque candidat : emplacement `fichier:ligne`, chemin réellement appelé, scénario et impact. Lire le contexte ; tenter une reproduction locale isolée seulement si sûre et autorisée. Vérifier si une protection/test couvre déjà le cas. Classer `verified`, `hypothesis` ou `dismissed` avec raison ; conserver les incertitudes visibles. Lire [le format des constats](references/findings.md).
4. Poser 3–5 questions contextualisées (focus, risque, délai, capacité, besoin utilisateur), en réutilisant les réponses déjà connues et en évitant les questions inutiles. Un objectif produit manquant n’est un défaut qu’avec contexte utilisateur, pas une déduction depuis l’absence d’un mot dans le code.
5. Attribuer Impact, Confidence et Ease entiers de 1 à 10, avec justifications. Si alignment bonus +2 est retenu après échanges, justifier cet alignement et plafonner Impact à 10. Sans données suffisantes : laisser le constat hypothétique, pas inventer un score probant. Utiliser `node scripts/rank-findings.mjs <constats.json>` pour le classement déterministe des déclarations vérifiées, pas pour vérifier le code lui-même.
6. Présenter jusqu’à 10 propositions : titre anglais préfixé, preuves, scénario, ICE, raison « pourquoi maintenant », exclusions et limites de scan. Le score n’est jamais une permission de création, même à 1000. Demander quels IDs exacts sont approuvés ; silence, « intéressant » ou classement ne vaut pas validation.
7. Après sélection explicite, transmettre seulement les IDs approuvés à **gitea-issue-author**, avec scope du dépôt/forge, sources, non-goals, critères de validation proposés et contexte humain. Author revalidera scope, doublons, titres/labels et garde de mutation ; Audit ne choisit pas un statut ready à sa place. Si Author n’est pas découvert dans la session, remettre la proposition validée et arrêter : aucune commande Tea/API improvisée pour créer. L’accord de création n’autorise pas l’exécution de l’issue.

## Erreurs et limites

- Scan interrompu, tests indisponibles, preuve insuffisante : signaler `blocked`/`hypothesis` dans le **rapport**, pas modifier un label Gitea.
- Plusieurs repos possibles : demander le dépôt cible avant handoff, pas inférer depuis le cwd seul.
- Valeur secrète trouvée : ne pas l’imprimer dans un extrait, fichier de preuve ou futur body d’issue ; aucune rotation automatique.
- Relecture montrant protection existante : écarter avec raison, même si le pattern semblait critique. Ne pas créer un faux positif pour remplir dix lignes.
- Créations réelles : recette T09 (#136). La découverte/routage relève de T08 (#135) ; des fixtures seules ne prouvent pas les choix d’un modèle dans une session Pi contrôlée.
