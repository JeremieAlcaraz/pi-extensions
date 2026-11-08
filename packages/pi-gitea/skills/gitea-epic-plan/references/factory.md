# Contrat Factory version documentaire 1

Le plan accepté versionné appartient au dépôt porteur. Gitea fait autorité pour les faits distants, Work Graph en est une projection : lire [le contrat partagé](../../../references/work-graph-contract.md). Aucun JSON de plan consommé par le panneau n’est livré.

## Sources

`_factory/<epic-slug>/` contient spec.md, tasks-plan.md, lot-issues.md, ai-resume.txt. Un fichier optionnel [epic-specs.json](epic-specs.md) fournit des descriptions propres aux epics ; en son absence, le rendu historique avec spec.md partagé reste inchangé. Ce fichier, lorsqu'il existe, est inclus dans les empreintes, journaux et relectures de sources ; il ne change aucune garde de qualification ou d'autorisation. Nom `epic-` suivi de segments kebab-case. L’index global et `_archive` sont entretenus après accord, pas créés/modifiés par le helper. Fichier manquant = arrêt, pas texte rempli fictivement.

- spec : titre, Objectif/Objectifs, scope/non-objectifs et Critères globaux/d’acceptation ; contexte/risques/décisions utiles conservés.
- tasks-plan : titre `# Tasks Plan — ...`, sections Objectif, Phases, Détail des tâches dans cet ordre. Chaque tâche TXX est unique, avec Depends on, Changes, Benefits, Tests, Commit non vides. Dépendances TXX existantes/acycliques ; aucun edge Gitea créé. Pour un bug, ajouter Reproduction, Expected, Actual non vides dans le bloc de tâche.
- lot-issues : une table key avec les dix colonnes historiques, plus `repo` et `related_umbrellas` optionnels. Le parser ignore les fences, refuse cellules avec pipes, doublons/IDs invalides et incohérences, limite 200 lignes/16 dépôts. Colonnes dix sans repo = dépôt porteur, pas inférence depuis une URL.
- reprise : voir [reprise.md](reprise.md). Les quatre fichiers sont liés à l’empreinte du plan et au contrôle de writeback.

## Table

`key | task_ref | repo | type | title | labels | assignee | parent_key | issue_id | url | state | related_umbrellas`

Clés immuables `[A-Z][A-Z0-9-]{1,79}`, uniques dans le plan. Types epic/story/task/bug ; titres anglais préfixés et spécifiques. Epic : task_ref `-`, autres : exactement un TXX par ligne, chaque tâche mappée. Assignee est le responsable **proposé**, jamais une permission de claim ni une assignation effectuée par sync.

Labels du plan canoniques type/priority/complexity avec `:` ; statut facultatif unique, area/role autorisés. Type/priorité/complexité obligatoires. Une nouvelle issue est open, sans statut ou status:ready explicitement approuvé ; les autres phases ne sont pas créées. Les labels legacy de faits existants se lisent en compatibilité, sans migration ; le plan legacy slash/prio/* demande une adaptation humaine explicite, pas une conversion implicite.

issue_id et URL vides ensemble avant création ; un ID connu est un entier positif avec URL canonique construite depuis la forge/dépôt. Identité = forge + repo + numéro ; #1 dans deux dépôts n’est pas un doublon. Ne jamais effacer un ID pour contourner 404/conflit, changer une clé ou réinventer des mappings après interruption. L’historique Git permet la revue de cette immutabilité ; le helper ne prouve pas à lui seul l’historique de fichiers externes.

state reflète le GET au moment du writeback, pas une commande de fermeture/réouverture. Les labels du plan restent des intentions ; `qualificationDrift` signale un écart aux faits sans l’écraser. Réconciliation explicite nécessaire.

## Lot approuvé, sans nouveau format Factory

Les mêmes quatre sources/colonnes restent autoritatives. [Batch v1](batch.md) ajoute une enveloppe d'exécution/consentement, pas un plan consommé par Work Graph. Un accord porte sur l'epic, tous les corps derrière l'outline, les labels/dépôts, backlinks et writeback exacts. Les numéros inconnus sont affichés `{{issue:KEY}}`, résolus uniquement depuis les GET vérifiés ; cette syntaxe est réservée à la présentation, refusée dans les sources utilisateur. Le batch est borné à 50 lignes/16 dépôts (mode une clé : limites historiques conservées).

Un ledger distingue nos créations/patches vérifiés d'une modification externe, laquelle arrête l'opération. Le writeback batch annoncé patchera en une fois uniquement issue_id/url/state des clés vérifiées, sous lock/source-check, sans éditeur ou publication Git implicite. Labels/états/assignations existants sont affichés et préservés, pas mis en conformité silencieusement.

## Corps géré

Une création contient `<!-- factory:KEY -->` seul hors fence et un cadre `<!-- pi-gitea-plan:start:KEY -->` / `<!-- pi-gitea-plan:end:KEY -->`. Sans statut, seuls le cadre et le titre peuvent être mis à jour ; sur une epic ready ouverte/non assignée, le mode ordinaire ne modifie que les liens retour générés. Le mode une clé explicite `--revise-ready` permet une révision du cadre d'une issue ready ouverte/non assignée, avec titre, parent, contexte Related umbrella et qualification inchangés ; aperçu, empreinte et contrôles de concurrence restent obligatoires. Le batch permet aussi une sélection explicite de clés existantes avec `--revise-keys`, sans création ni writeback ; voir batch.md. Prose externe, metadata, labels et état préservés. Parent/fences/markers contradictoires refusés. Copier un marker dans une citation n’attribue pas une clé.

Les anciens corps Factory sans cadre ne sont **pas** adoptés/réécrits automatiquement. Proposer l’import/revue du contexte et des liens dans une opération séparée ; ne pas appeler un helper de remplacement complet avec un marqueur réservé, ni modifier les anciennes sources. Ce garde est une limite volontaire de migration, pas une promesse de synchronisation automatique de tout l’historique.
