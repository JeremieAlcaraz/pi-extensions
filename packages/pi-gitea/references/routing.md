# Frontières et passages de relais

Cette référence décrit les six responsabilités ; ce n’est ni un septième skill, ni un routeur exécutable, ni une autorisation d’écriture. Pi annonce nom/description/chemin, le modèle choisit puis lit le SKILL. Annoncer son **nom exact** et chaque relais. Vérifier la disponibilité du destinataire dans la session ; sinon transmettre le contexte et arrêter.

## Choisir selon l’intention

| Intention principale | Skill | Limite/relais |
|---|---|---|
| Créer un dépôt privé, initialiser Git, vérifier origin ou première publication | `gitea-repository` | Tea/Git ; Author pour une issue, Execute pour son travail. |
| Examiner le code, vérifier des constats, décider quoi améliorer | `gitea-backlog-audit` | Aucune mutation d’issue ; Author seulement pour les constats sélectionnés. |
| Rédiger/créer/qualifier une issue simple, triage de texte/labels | `gitea-issue-author` | Pas de Factory obligatoire ; pas de claim/implémentation. |
| Planifier/synchroniser une epic, umbrella multi-repos, sources Factory et liens | `gitea-epic-plan` | Parenté ≠ dépendance ; Execute uniquement pour les enfants explicitement choisis. |
| Sélectionner/prendre une issue concrète existante, rapporter/review/blocked/reprendre, close du travail accepté | `gitea-issue-execute` | Prérequis/assignation/acceptation vérifiés ; aucun parent fermé automatiquement. |
| Préserver une idée non engagée dans Ideas, clôturer sa source sans done, réconcilier/promouvoir | `gitea-idea-archive` | Promotion : Author crée une nouvelle issue sous accord distinct, puis Archive propose son lien wiki. |

## Intentions mixtes ou ambiguës

- « Audite puis crée ce que je validerai » : commencer par Audit, annoncer le relais futur Author. Ne pas lire cela comme une approbation des constats encore inconnus ni commencer Execute.
- « Publie le projet puis écris une issue » : commencer par Repository, annoncer Author ensuite ; scopes/approbations des étapes restent distincts.
- « Une issue simple, sans epic » : Author, pas Epic Plan ni scaffold Factory.
- « Ferme #N » sans nature/acceptation : demander s’il s’agit de travail livré, d’une idée retirée ou d’un parent. Ne choisir ni procédure de close ni lot d’archive à l’aveugle.
- « Gitea », « occupe-toi de Gitea », « nettoie le backlog » : clarifier l’objectif avant de choisir un parcours. Le mot Gitea, l’ancienneté, un score ICE, un statut ready ou un compteur ne sont pas des permissions.
- Un handoff fournit intention, forge/repo, numéros/IDs, faits/preuves, exclusions et consentements exacts. Il ne propage pas une permission générale de mutation, commit/push, tâche suivante, installation/reload ou déploiement.

## Hors périmètre

Suppression de repo/issues/pages, force-push, migration globale, rotation de credentials, activation du harness : pas de parcours automatique dans ces six skills. Expliquer la limite/demander une décision, sans contourner un refus.

Pour écrire directement sur GitHub, aucun adaptateur d’exécution n’est livré. La [frontière GitHub d’Author](../skills/gitea-issue-author/references/github.md) est documentaire : ne pas appeler les helpers Gitea sur une cible GitHub. Les demandes non-Gitea restent aux autres skills ; ne pas forcer un routage Gitea.

## Noms historiques

| Nom retiré de la découverte du harness | Remplacement |
|---|---|
| `gitea-tea-repo` | `gitea-repository` |
| `codebase-issue-finder` | `gitea-backlog-audit` |
| `write-issue`, `gitea-issue-triage` | `gitea-issue-author` |
| `write-issue-factory` | `gitea-epic-plan` |
| `gitea-workflow`, `gitea-issue-golden-path` | `gitea-issue-execute` |
| `gitea-idea-incubator` | `gitea-idea-archive` |

Les anciens dossiers/scripts et copies hors dépôt restent historiques. Une demande citant un ancien nom doit annoncer son remplacement et lire le nouveau SKILL ; ne pas lancer les anciens scripts en fallback. Cette exclusion concerne le harness Pi versionné, pas tous les clients : une inclusion explicite en projet/CLI peut encore réintroduire un ancien fichier. Le diagnostic doit alors signaler la régression, jamais revendiquer une exclusion universelle.
