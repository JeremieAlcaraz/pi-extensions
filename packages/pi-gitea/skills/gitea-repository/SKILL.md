---
name: gitea-repository
description: Prépare la création privée et la première publication d’un dépôt Gitea avec Tea/Git, propriétaire et remote vérifiés. À utiliser pour créer un dépôt, initialiser Git ou publier un projet. Ne pas utiliser pour rédiger/traiter des issues, auditer un backlog, supprimer un dépôt ou forcer un push.
---

# Dépôt Gitea

Annoncer le skill retenu : **gitea-repository**. Lire [les conventions communes](../../references/conventions.md), puis [le parcours dépôt](references/workflow.md). Ce skill prépare et conduit une création/publication explicitement autorisée ; il ne traite pas les issues. Source T03, exposée par le manifeste depuis T08 (#135), sans hook ni écriture au chargement. Pour une intention mixte/ambiguë, lire [les frontières et relais](../../references/routing.md).

## Parcours

1. Clarifier l’origine Gitea, le propriétaire, le nom, la visibilité privée, le chemin local et la branche actuelle. Vérifier le login **Pi-Issues**, sans modifier le défaut Tea ni afficher les secrets. Distinguer consentement de lecture, initialisation locale, création distante, ajout du remote et push. Une demande d’analyse n’autorise aucune écriture.
2. Relever les faits selon la référence : identité authentifiée, dépôt distant existant/absent/inconnu, visibilité, branche par défaut, état Git local et URLs de lecture/**push** d’origin. Une erreur réseau, 403 ou liste tronquée ne prouve pas l’absence. Ne pas changer de propriétaire après une erreur Tea.
3. Si Git n’est pas initialisé, présenter séparément l’initialisation et les fichiers exacts du premier commit. Attendre approbation ; vérifier leur diff et l’absence de secrets. Ne pas créer une branche dans un dépôt existant, renommer une branche ou faire `git add .` aveuglément. Le planificateur exige ensuite un dépôt non bare, propre, avec un commit.
4. Construire le snapshot vérifié et lancer `node ../../scripts/repository.mjs plan <snapshot.json>` depuis ce dossier (ou résoudre le chemin absolu). Le helper ne lit ni Git ni Gitea et n’exécute aucune commande : les assertions du snapshot appartiennent au workflow, pas au JSON lui-même. Présenter stage, arguments, origine, propriétaire, visibilité, `branch`, OID immuable `approvedCommit` et empreinte. Le push doit garder cet OID comme source, jamais le remplacer par HEAD.
5. Attendre l’accord explicite sur **l’étape exacte**. Relire les préconditions ; si elles changent, refaire le plan et redemander l’accord, sans réutiliser un consentement périmé. Exécuter avec Tea/Git, arguments séparés, sans shell interpolé ni `--debug`. Le helper n’a pas de mode apply.
6. Effectuer le postflight de cette étape avant la suivante. Après création : relire identité complète et visibilité privée. Après ajout d’origin : relire toutes les URLs de push et le commit. Après push : comparer l’OID distant de `branch` au `approvedCommit` du plan approuvé, pas au HEAD courant ; vérifier origin et la branche par défaut. Un HEAD ayant changé doit être signalé et ne vaut pas nouvelle approbation. Le tracking n’est pas configuré par ce push : le proposer séparément après postflight, selon la référence. HTTP 2xx ou exit 0 seuls ne suffisent pas.
7. Rapporter URL, propriétaire, visibilité, branche, commit, vérifications et limites. Ne pas installer/reload Pi ni supprimer un sandbox. Pour authoring ou exécution d’issues, passer explicitement au skill correspondant, sans créer/claim par effet de bord.

## Erreurs et frontières

- Origin existant inattendu, URL de push distincte/multiple, HEAD détachée, worktree sale, branche par défaut divergente ou historique distant différent : arrêter, expliquer, proposer une décision séparée. Ne jamais retirer origin, merger ou forcer un push pour faire passer la recette.
- Propriétaire invalide/non authentifié : arrêter. Le helper T03 couvre les **dépôts personnels** du compte vérifié. Une organisation nécessite une procédure de droits/owner explicitement validée ; ne pas contourner le refus du helper ni utiliser le compte personnel en fallback.
- Timeout/connexion interrompue après création ou push : résultat inconnu ; relire avant toute décision, aucun replay automatique ni suppression compensatoire.
- Même dépôt déjà privé et même commit publié : vérifier puis rapporter l’absence d’écriture nécessaire, sans création dupliquée.
- Tests locaux : commandes planifiées et fixtures uniquement. Création, origin/push et reprise réels sont réservés aux sandboxes de T09 (#136), pas au backlog ou dépôt réel pour tester.
