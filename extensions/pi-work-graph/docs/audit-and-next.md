# Audit et première livraison — 10 octobre 2026

Cette livraison suit le PRD `Pi_Work_Graph_specification_Gitea.md` et les corrections visuelles validées. Le plan historique `_factory/epic-pi-workflow-hud/tasks-plan.md` décrivait une campagne à racine épique obligatoire ; il ne constitue plus le modèle de données de cette extension. Les regroupements sont facultatifs et l’unité exécutée reste l’issue.

## Constats vérifiés

| Sujet | Preuve | Décision dans cette livraison |
|---|---|---|
| Pi local | `pi --version` : 1.1.0 ; types installés `@earendil-works/pi-coding-agent` | Primitives actuelles, pas anciens imports `@mariozechner` |
| Panneau | `packages/pi-mcp-adapter/commands.ts`, usage `ctx.ui.custom` avec `overlay: true` | Même primitive, focus restauré par Pi, aucun `setWidget`, `setStatus`, `setFooter` |
| Runtime non interactif | `ExtensionContext.mode`, contrat MCP local | Le panneau n’est invoqué qu’en TUI |
| Gitea réel | `/api/v1/version` : 1.26.0 ; Swagger de l’instance | GET natifs des issues et des dépendances ; aucun changement distant |
| Sens des liens | Swagger : `/dependencies` liste les issues qui bloquent la cible ; `/blocks` liste celles bloquées par la source | Un seul lien canonique `A blocks B` |
| Regroupements | Des descriptions, dont `agents#98`, contiennent `Parent epic: #87` | Lecture de ces déclarations exactes, sans inférence sur le titre |
| Factory | `_factory/epic-pi-ssh-remote-workflow/lot-issues.md` relie #48–#51 à #47 ; ces liens ne figurent pas tous dans les descriptions Gitea | Ne pas convertir silencieusement Factory en source d’autorité Gitea |
| Labels réels | Inventaire GET du repo `jeremiealcaraz/agents` | Conserver les labels existants ; correspondances configurables |
| Lifecycle | `extensions/gitea-lifecycle/core.ts` garde `claimedIssue` en mémoire, sans snapshot public | Aucun couplage à une variable privée ; intégration à ajouter |
| États finaux | `status/done` existe ; `closed` seul ne distingue pas réussite et abandon | `closed` incertain, ne libère pas un prérequis |

Inventaire observé sur `agents` : `type/epic`, `type/story`, `type/task` ; `status/ready`, `status/in-progress`, `status/review`, `status/done` ; priorités `prio/*` et `priority/p*`, complexité et labels d’aire. **Aucun label umbrella ni six natures normalisées dans cet inventaire.** Le panneau représente donc les types non identifiés avec une icône générique ; il ne migre pas les labels.

Lecture réelle avec le nouveau provider : **124 issues, 8 epics, 32 liens de regroupement explicites, 0 dépendance native**, périmètre entièrement chargé, aucun avertissement à cet instant. Ces nombres sont un constat daté, pas une configuration ni une garantie sur l’état futur du repo.

## Livré

- Extension indépendante `extensions/pi-work-graph`, chargeable explicitement.
- Petit panneau, en-tête du dépôt en gras, arbre repliable, compteurs et détails inline.
- Toggle global de dépendances, liens navigables et retour à l’origine.
- Recherche, filtres, rafraîchissement, avertissements et gestion des lectures incomplètes.
- Graphe Unicode avec branches et jonctions, et lecture séparée de l’organisation.
- Chargement des références inter-repos ; identités qualifiées `owner/repo#number`.
- Mémoire de vue dans la branche de session ; relecture des données canoniques à l’ouverture.
- Tests de modèle, transport et TUI ; chargement réel sous Pi 1.1.0.

## Ajustement après essai visuel

La première vue affichait tout le backlog et occupait presque toute la hauteur du terminal. Le panneau utilise maintenant 72 colonnes et au plus 24 lignes, avec titre et référence séparés, compteurs alignés et descriptions repliées à l’ouverture ou lors du suivi d’un lien. Les préfixes textuels de type sont retirés de l’affichage uniquement ; les titres Gitea restent intacts.

L’essai initial avait automatiquement réduit le contexte à `agents#126` parmi 124 issues. Ce comportement masquait trop de travail : le panneau ouvre désormais le dépôt et le contexte se choisit explicitement avec `A`. À défaut de sélection mémorisée, une issue explicitement en cours est sélectionnée, sinon un regroupement non terminé, sinon une issue non terminée. Cela ne prétend pas retrouver le dernier plan ni le travail réellement pris en charge par l’agent.

La référence visuelle suivante privilégie une hiérarchie aérée : titres de regroupement en gras, chevrons `▸` / `▾`, indentation de quatre colonnes, icônes colorées par nature, sous-ligne avec référence réelle et statut, section des issues indépendantes séparée. Les titres longs se lisent sur deux lignes et `I` donne accès au titre original complet, y compris pour une épique. Le défilement garde ensemble le titre et sa référence. `→` déplie puis entre dans un enfant ; `←` replie puis remonte au parent. Les aperçus sont produits par le composant de l’extension avec les données Gitea réelles, sans renommer les issues.

Typecheck et 13 tests passent, dont les identités multi-repos, la navigation hiérarchique, le grand backlog, les petits terminaux et la conservation du numéro sous chaque titre visible. Le chargement et les chevrons ont été essayés dans le TUI Pi 1.1.0.

## Contrat commun — T12 / agents#139

Le [contrat partagé v1](../../../packages/pi-gitea/references/work-graph-contract.md) fait référence pour labels, identités, parent principal et liens secondaires. La lecture de `type:epic` + `role:umbrella` est ajoutée ; les alias historiques restent compatibles. Un fichier de tests séparé `tests/gitea-contract.test.ts` couvre cette évolution sans modifier les tests du chantier visuel concurrent. Une régression a révélé des faux parents dans les blocs Markdown tilde ; le parseur ignore maintenant aussi les fences longues, indentées et non fermées. Après revue, la regex des parents est limitée aux espaces horizontaux : elle ne peut plus joindre un champ incomplet et une référence isolée après suppression d’un exemple. Compatibilité LF/CRLF et espaces/tabulations testée. Typecheck et **30 tests** passent (20 préexistants + 10 de contrat), avec 57/57 tests du socle et découverte Pi sans ressources exposées. Preuves : `_factory/epic-gitea-skills-consolidation/evidence/t12-*` dans le checkout agents.

Le plan commun appartient au dépôt porteur de l’objectif, pas obligatoirement `agents`. Le panneau ne lit encore ni ce plan ni un fichier `workflow-plan.json` : seuls parents explicites et dépendances natives sont projetés. La spec HUD historique est annotée pour distinguer livraison réelle et intentions. Les actions manuelles `O`/`C` déjà présentes restent inchangées : consultation automatique, fermeture uniquement sur confirmation, sans succès métier implicite.

Lifecycle reste inchangé dans T12. T06 / agents#133 doit arbitrer le raccordement ou retrait du routage legacy, mutualiser les mutations et leur postflight ; aucun bus public/snapshot de claim n’est déclaré livré. L’attachement du plan reste une intégration distincte ; la recette API/TUI réelle est réservée à agents#138. Aucun reload, installation ou déploiement n’est induit par cet alignement.

## Prochaines étapes

Mise à jour du 11 octobre : le filtre initial est « Ouverts » ; `H` donne accès à l’historique. Le statut Gitea brut est conservé pour masquer une issue fermée même en cas de label incohérent. Les parents fermés ne restent visibles que pour structurer des descendants ouverts. Les références de dépendance peuvent toujours mener à une issue terminée. Les comptes de progression utilisent toutes les issues rattachées, indépendamment du filtre : « 7/8 terminées » et « Aucune issue liée » remplacent les compteurs ambigus. Le statut des épiques est désormais affiché sous leur titre.

Le panneau mesure 94 colonnes sur 32 lignes lorsque le terminal le permet, contre 72 sur 24 précédemment ; son cadre conserve cette hauteur même avec peu d’éléments. L’en-tête distingue les labels Gitea du travail de session encore non relié. Une nouvelle lecture a retrouvé 11 éléments ouverts parmi 124 chargés, sans issue marquée en cours. Les 15 tests passent, avec un essai de l’affichage agrandi dans Pi. Aucun changement Gitea n’a été effectué.

1. **Rendre les rattachements complets et canoniques.** Comparer les déclarations Factory et Gitea ; proposer un aperçu de réconciliation, puis persister les liens manquants avec une convention approuvée. Préserver le texte existant, les identités et les dépendances. Aucun changement de stockage dans cette première livraison.
2. **Relier le dernier plan proposé.** Ajouter un contrat structuré de proposition lié à une issue, un épique ou une umbrella facultative. Distinguer proposition, plan suivi et état d’exécution ; ne pas sélectionner simplement la dernière issue modifiée. Brancher les chemins Plannotator après audit de leurs événements.
3. **Recevoir le travail réellement pris en charge.** Snapshot et événements de Gitea Lifecycle uniquement après succès de `/claim` et `/close`, avec dépôt et session ; le panneau reflète l’agent réel et se rafraîchit sans sélection perdue.
4. **Refléter les changements du parcours effectués par l’agent.** Les outils de l’agent prévisualisent regroupement/décomposition, dépendances et ordre recommandé, puis valident les cycles et les conflits avant toute écriture. Le panneau reste en consultation et se rafraîchit après ces changements. La découverte pendant A ne crée pas automatiquement `A blocks B`.
5. **Démontrer le multi-repos réel et la reprise.** Configurer les dépôts choisis, vérifier les autorisations et les liens natifs existants, tester un détour puis son retour, panne réseau, sessions concurrentes, reload et brouillon conservé pendant streaming.

La réussite de cette première version ne valide pas encore les critères du PRD portant sur création, réorganisation, attribution et clôture. La maquette reste plus riche que cette livraison de consultation.

## Actions manuelles du panneau — 11 octobre

À la demande de l’utilisateur, `O` ouvre la vraie référence dans le navigateur et `C` ajoute une fermeture manuelle confirmée. La vue organisation du graphe passe sur `L`. La référence est construite depuis la forge configurée, jamais depuis un lien fourni dans l’issue. Une fermeture envoie seulement `state: closed` et applique la réponse Gitea confirmée. Aucun enfant ni label n’est changé ; le workflow de clôture de l’agent et ses claims restent indépendants. La démonstration ne peut pas écrire. Une panne n’entraîne pas de nouvelle tentative automatique.

Le regroupement ouvert dont toutes les issues rattachées sont réussies affiche « À valider » au lieu de « Prête », uniquement si la lecture est complète et non vide. Ce calcul local n’appelle pas de modèle. Les tests couvrent confirmation, annulation, doublons, droits refusés, cible inter-repos, liens non fiables et distinction fermeture/réussite. Les essais d’écriture utilisent un transport simulé ; aucune issue réelle n’est fermée pour tester.

Typecheck et 20 tests passent, dont un essai complet de la commande Pi avec ouverture navigateur et fermeture simulées. Le TUI Pi 1.1.0 a chargé l’extension et affiché les nouveaux hints ; les actions sont bien bloquées dans la démonstration. La disponibilité réelle de l’écriture dépend des droits du compte Gitea utilisé.
