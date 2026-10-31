# Pi Work Graph

Extension d’exploration pour Pi **1.1.0**, issue de la maquette validée. Petit panneau temporaire, fermé par défaut, sans widget, statut permanent ni remplacement de Powerline. Gitea reste la source des issues.

## Essayer

Pour essayer l’extension dans le dépôt `agents` sur cette machine :

```sh
cd ~/code/agents
pi -e ~/code/agents/harness/pi/extensions/pi-work-graph/index.ts
```

Le chemin de l’extension est absolu : il reste valable depuis un autre dossier. Le dossier depuis lequel Pi est lancé détermine le dépôt consulté ; pour travailler sur un autre projet, se placer dans son dépôt Git puis utiliser la même commande `pi -e`. Depuis `Downloads`, le chemin relatif `./extensions/pi-work-graph/index.ts` désigne un fichier absent de ce dossier.

Les dépendances sont déjà installées dans ce checkout. Pour un nouveau checkout, exécuter `npm ci --ignore-scripts` dans `extensions/pi-work-graph` avant de lancer Pi.

Dans Pi : `/work-graph` ouvre par défaut le **projet** du remote `origin` avec ses branches externes réellement liées. `/work-graph all` demande explicitement tous les backlogs configurés (mode fédéré). `/work-graph demo` ouvre un scénario multi-repos fictif, sans réseau. **Ctrl+Shift+W** ouvre ou ferme le panneau ; ce raccourci dépend du support clavier du terminal. La commande reste disponible dans tous les terminaux interactifs.

L’extension est chargée explicitement : la configuration du harness et les extensions existantes ne sont pas modifiées.

## Lire le panneau

- En-tête : icône dossier et nom du dépôt en gras. Le détail du périmètre (dépôts déclarés, éléments chargés, borne globale) se consulte sous `?` ; « Projet · branches liées » distingue le défaut de « Multi-repos · fédéré », qui est une demande explicite d'agrégation complète. Un périmètre partiel reste explicite, même si certains enfants ont été retrouvés. Le terminal ne permet pas de modifier la taille des caractères ligne par ligne.
- Vue agrandie : largeur de 94 colonnes (+31 %), hauteur plafonnée à 32 lignes (+33 %), adaptée aux petits terminaux. Les titres passent sur deux lignes si nécessaire ; les regroupements racines sont en gras avec un chevron et un compteur aligné à droite. Les sous-niveaux ont un retrait de trois caractères et un titre moins gras ; leurs badges de dépôt restent accentués. La référence Gitea, le type et le statut restent sous le titre ; les espaces séparent les blocs racines, pas chaque descendant. Les issues indépendantes sont dans une section séparée. Les préfixes tels que `[EPIC]` sont remplacés visuellement par l’icône, sans modifier les titres dans Gitea.
- Les umbrellas/epics portent un badge **[repo]** ; `↗` et un accent discret distinguent un dépôt externe. Deux propriétaires ayant le même nom de dépôt affichent **[owner/repo]**. Les références repo#numéro et statuts restent sous le titre ; aucune couleur de dépôt n'écrase une couleur de statut. Rechercher une epic enfant conserve ses ancêtres, même si aucune tâche ne correspond au texte recherché.
- Vue par défaut : éléments ouverts, avec ou sans label de statut, y compris prêts, bloqués, en pause et en revue. Les éléments fermés, terminés ou annulés sont masqués. Un parent fermé reste uniquement lorsqu’il structure une issue ouverte, avec son statut « Fermée » explicite. `H` affiche ou masque l’historique ; les prérequis terminés restent consultables comme références lorsque les liens sont affichés.
- Sous `?`, les informations distinguent la session Pi (pas encore reliée au travail pris en charge) et les labels Gitea « en cours ». Une activité réelle reste visible dans l’en-tête ; les messages d’absence sont masqués par défaut. La sélection d’une ligne ne devient jamais le travail courant de l’agent ni son dernier épique.
- `A` : contexte / tout le dépôt. Le panneau ouvre toujours le périmètre du dépôt et le filtre « Ouverts » ; la recherche et la nature peuvent être mémorisées. Le contexte se choisit explicitement à partir de la sélection et inclut son regroupement et ses dépendances. À défaut de sélection ouverte mémorisée, une issue explicitement en cours est sélectionnée, sinon un regroupement non terminé, sinon une issue non terminée. Ce choix ne représente pas encore le dernier plan de l’agent. Les recherches respectent les filtres ; `H` permet de retrouver les éléments de l’historique.
- `↑↓` : parcourir les éléments et les références. `Espace` ou `Entrée` : déplier un regroupement, ouvrir les détails sous l’issue, ou suivre une référence. `→` déplie puis entre dans le premier enfant ; `←` replie puis remonte au parent. Sur une référence, `→` suit le lien et `←` retrouve l’issue d’origine.
- `D` : afficher les liens `←` prérequis / `→` suites, sans déplacer les issues. `B` : revenir après avoir suivi un lien.
- `U` : masquer / afficher les issues indépendantes dans l’arbre (visibles par défaut). Leur nombre et le masquage restent indiqués dans l’en-tête. La recherche inclut les indépendantes masquées ; suivre une référence les réaffiche si nécessaire. Ce basculement est local au panneau et n’affecte ni les compteurs ni les données Gitea.
- `G` : arbre / graphe. Dans le graphe, `L` : dépendances / organisation ; `Entrée` retrouve le nœud dans l’arbre. Les flèches continues représentent les dépendances ; les liens d’organisation sont pointillés. Les titres complets restent visibles pour le nœud sélectionné.
- `/` : recherche de titre ou d’identifiant, y compris recherche approximative. `F` fait défiler les filtres de statut, `T` ceux de nature. `I` ouvre le titre original complet et la description d’une issue ou d’un regroupement ; `Pg↑` / `Pg↓` permettent de lire une description longue.
- `O` : ouvrir l’élément sélectionné dans le navigateur sur la forge configurée, y compris une référence de dépendance. `C` : proposer sa fermeture ; le panneau montre la référence et le titre, `Entrée` confirme et `Échap` annule. Une épique avec des enfants ouverts affiche un avertissement. La sélection est figée pendant la confirmation et une requête en cours ne peut pas être doublée. Les actions sont désactivées en démonstration.
- `P` : préparer dans l’éditeur Pi le prompt de rappel pour l’élément sélectionné (issue, epic, umbrella ou référence de dépendance). Le panneau se ferme ; le texte complet contient `owner/repo#numéro` et reste **modifiable, sans envoi**. Aucun claim, appel modèle ou appel Gitea supplémentaire. Un brouillon même composé d’espaces est conservé : l’action est refusée avec un message, sans confirmation. En recherche, `P` reste une lettre ; pendant une confirmation de fermeture, il ne prépare rien. Action indisponible en démonstration.
- `R` : relire Gitea. `?` : afficher les raccourcis supplémentaires et les avertissements. `Pg↑` / `Pg↓` : parcourir une vue longue ; `←→` déplacent un graphe trop large.
- `Échap` : sortir de la recherche, effacer les filtres, replier le détail, revenir à l’arbre puis fermer.

Symboles de statut : `○` prête, `▶` en cours, `⊘` bloquée, `✓` terminée, `Ⅱ` pause, `◇` review, `×` annulée, `?` fermeture ou disponibilité incertaine. Les types restent distincts : `☂` umbrella, `◈` épique, sinon une icône de nature ; un type inconnu utilise `□`.

Les compteurs indiquent explicitement « 7/8 terminées » : sept issues terminées parmi huit rattachées. Ils comptent les issues descendantes une seule fois, excluent les annulations et n’ajoutent pas les références de dépendance. Le filtre « Ouverts » ne retire pas les issues terminées de ce calcul. À la place de « 0/0 », le panneau indique « Aucune issue liée » : aucun rattachement n’a été retrouvé, sans prétendre que l’épique est terminé ou réellement vide. Un `+` signifie que le périmètre n’a pas été entièrement chargé. « Sans statut » distingue une issue sans label de statut d’une issue déclarée prête. Une sélection visuelle n’attribue jamais le travail à un agent.

Quand toutes les issues d’un regroupement ouvert, entièrement chargé et non vide sont réussies (`done`), il affiche « Épique ouvert · À valider » (ou « Umbrella ouvert · À valider »). Calcul local, sans IA ni tokens, sans modification de label.

`C` envoie uniquement `state: closed` via [l’API officielle Gitea](https://docs.gitea.com/api/operations/issue-edit-issue/). Une fermeture sans label `done` reste « Fermée », sans preuve de réussite pour les compteurs ou dépendances. Après une panne ou un délai dépassé, `R` vérifie l’état distant avant un nouvel essai.

## Prompt de rappel (#152)

La source unique est [`harness/pi/prompts/issue.md`](../../prompts/issue.md) dans le dépôt personnel `agents`, résolue depuis le module et non depuis le projet consulté. Le harness charge déjà ce dossier : `/issue owner/repo#152` utilise le même template natif (développé à l’envoi), tandis que **P** dans WorkGraph montre le texte développé avant envoi. Le renderer WorkGraph remplace uniquement `$1` par la référence qualifiée ; ce n’est pas un moteur de snippets. Un template absent, invalide ou une référence incohérente est refusé sans écraser l’éditeur. La distribution autonome du seul package nécessite aussi cette source du harness ; aucun texte de secours divergent n’est embarqué.

Le curseur n’a pas besoin de placement spécial puisque la référence est préremplie. Aucune soumission n’est appelée. Le brouillon et le mode de l’éditeur sont contrôlés avant et après lecture du template, puis après destruction de l’overlay, avant insertion. Fermer par **Ctrl+C** pendant la préparation annule l’insertion tardive.

L’éditeur Pi standard est compatible. Contrat local de capacité v1 pour les éditeurs personnalisés : la factory retournée par `ctx.ui.getEditorComponent()` expose une méthode synchrone `canInsertPrompt(): boolean`, sans effet de bord. WorkGraph refuse un éditeur sans cette capacité, une réponse autre que `true` ou une exception. Powerline atteste uniquement lorsque son mode Bash est désactivé et qu’aucune commande shell n’est en cours ; l’action ne bascule jamais le mode et ne remplace pas sa factory. **pi-vim** expose également cette capacité sur sa factory et propage le refus dynamique de la factory précédente, notamment Powerline en mode Bash. Il reste compatible sans Powerline ; un prédécesseur inconnu n’est pas attesté. Les actions **O/C** restent inchangées.

Après chargement des sources modifiées et du nouveau template, une session déjà ouverte nécessite un rechargement Pi. Pas de changement de dépendance ni de configuration.

## Connexion et plusieurs dépôts

Les identifiants restent dans l’environnement ou dans le fichier tea existant, jamais dans la configuration du projet. L’extension lit `GITEA_URL` / `GITEA_TOKEN`, ou `~/.config/tea/config.yml` (`GITEA_LOGIN` sélectionne le compte, `GITEA_CONFIG_PATH` remplace le chemin). La lecture reste automatique ; seule la fermeture explicitement confirmée appelle un endpoint d’écriture. La forge doit être HTTPS ; `GITEA_URL` et `GITEA_TOKEN` sont exigés ensemble. Le compte doit pouvoir lire `/user` pour vérifier son identité et avoir les droits d’écriture sur les issues à fermer.

La revue d'une umbrella par le [skill Epic Plan](../../packages/pi-gitea/skills/gitea-epic-plan/references/umbrella.md#proposition-work-graph-à-la-revue) propose systématiquement les seuls dépôts du lot et un diff préservant les réglages existants. La proposition n'écrit rien ; l'écriture locale requiert l'accord exact, ne passe pas par le `--writeback` Factory et n'active pas Pi.

Une configuration facultative `.pi/work-graph.json` au sommet du dépôt autorise la consultation ciblée des repos de **la même instance Gitea** et adapte les noms de labels. `repositories` n'est plus une demande implicite d'inventorier ces backlogs. `mode` vaut `project` par défaut ; `mode: "federated"` est un opt-in persistant équivalent à `/work-graph all`. Aucun fichier existant n'est migré ni réécrit à la lecture :

```json
{
  "repositories": ["jeremiealcaraz/api", "jeremiealcaraz/infra"],
  "maxItems": 250,
  "mapping": {
    "kinds": {"umbrella": ["mon-label-umbrella"]},
    "natures": {"bug": ["type/bug"]},
    "statuses": {"cancelled": ["status/cancelled"]}
  }
}
```

Cet exemple n’affirme pas l’existence de ces repos ou labels. Les correspondances par défaut prennent en compte `type:epic`, `type/epic`, les statuts `status/*` et leurs variantes `:`. Une umbrella canonique porte `type:epic` + `role:umbrella` ; les alias `role/umbrella`, `type/umbrella` et `type:umbrella` restent lus. Un mapping personnalisé remplace la famille concernée : conserver explicitement les alias souhaités. Aucune lecture ne crée ni ne renomme un label. `type/story` et `type/task` restent des issues ordinaires de nature inconnue, sans nouvelle entité Task.

Les rattachements repris sont des déclarations exactes déjà présentes dans les descriptions : `Parent epic: #87`, `Parent umbrella: #100`, ou une référence explicite `Parent epic: owner/repo#87`. Les exemples dans les blocs de code sont ignorés. Un autre mécanisme nécessite un adaptateur explicite ; aucune parenté n’est déduite du titre ou d’un dossier Factory. `Umbrella: <URL>` n’est pas interprété ; des liens secondaires `Related umbrella: <URL>` restent du contexte, sans second parent. Deux parents principaux distincts sont signalés comme ambigus, sans rattachement implicite.

En mode projet, le loader n'inventorie que le dépôt courant. Il découvre les branches via les seules lignes canoniques `- [owner/repo#N](URL exacte same-forge)` de la section « Liens retour » d'un unique bloc `pi-gitea-plan:start/end` hors fence. Ces liens sont uniquement des candidats : une cible configurée est lue individuellement et son parent déclaré/type doivent confirmer le rattachement avant admission. Un dépôt enfant absent de la configuration déclenche un avertissement **sans GET vers cet enfant**, sans découverte du dépôt et sans edge contains inféré. Des mentions libres, exemples ou URLs d'une autre forge ne servent pas à ce diagnostic. Le lecteur ne peut pas deviner des enfants externes invisibles : les umbrellas multi-repos et descendants externes sont marqués non exhaustifs (`+`, détails sous `?`), même si tous les liens déclarés ont été lus. Aucun total complet n'est certifié depuis des backlinks seuls.

Le [contrat partagé v1 des skills et du panneau](../../packages/pi-gitea/references/work-graph-contract.md) précise les sources de vérité et les frontières Lifecycle. Le dépôt porteur de l’objectif héberge l’umbrella, sans imposer `agents`. Configurer tous les repos concernés : suivre un parent hors scope ne découvre pas automatiquement tous ses enfants. Le lecteur reste mono-forge et qualifie ses IDs `owner/repo#N` par la forge configurée ; ne pas fusionner ces IDs entre forges sans cette qualification.

Les dépendances viennent des endpoints natifs `/dependencies` (prérequis) et `/blocks` (suites). En mode projet, les dépendances externes sont des références ciblées, avec leurs prérequis et parents utiles, pas une autorisation d'importer leurs fratries ou de lire leurs suites. Les GET externes nécessitent un dépôt configuré ; un DTO de référence hors configuration peut rester visible mais incomplet, sans GET vers sa cible. Les parents de référence n'expansent pas leurs backlinks. Le mode fédéré conserve l'exploration historique complète, explicitement demandée. Tous les prérequis doivent porter un statut de réussite pour rendre une issue prête ; `closed` sans label `done`, une annulation ou une lecture incomplète ne suffisent pas.

La ligne d'identification des epics et issues affiche aussi `Création : JJ/MM/AAAA`, issue du champ Gitea `created_at` (date UTC), sans requête supplémentaire. Une date absente ou invalide est omise ; ni la date de mise à jour ni celle du chargement ne la remplacent.

## Cache privé et actualisation (#145–#146)

Le module `src/snapshot-cache.ts` fournit le stockage mémoire/disque versionné dans `~/.cache/pi-work-graph/` : dossier `0700`, fichiers `0600`, publication atomique locale, validation et checksum, séparation forge/compte/révision d'authentification/configuration. Défauts : 20 snapshots de 4 Mio maximum, âge d'acquisition accepté de sept jours et nettoyage opportuniste à l'écriture. Les contenus privés des issues sont stockés en clair ; aucun credential technique n'est sérialisé. Les snapshots incomplets restent incomplets.

Le panneau utilise désormais ce stockage. **Fraîcheur : moins de 60 secondes depuis `loadedAt`**, avec preuve d'identité récente ; les sept jours restent une conservation, pas un TTL UI. Une réouverture mémoire fraîche dans un contexte inchangé n'envoie aucun GET. Après redémarrage, un GET `/user` vérifie le compte avant la lecture du disque ; un nouveau processus hors ligne ne lit pas un cache privé sans identité établie. Un cache ancien s'affiche comme ancien/partiel, puis s'actualise en arrière-plan. `R` force identité et graphe, même avec un cache frais. En cas de panne, l'âge n'est pas remis à zéro. L'en-tête indique source, date UTC, âge et actualisation. Un panneau resté ouvert passe en ancien à expiration, sans polling automatique : rouvrir ou `R` actualise.

Une source Tea privée et stable fournit une révision de métadonnées non secrète. Sans révision fiable (environnement seul, source partagée/symlink), **mémoire uniquement**, indiqué dans le panneau. Les changements de compte/source/configuration/mode isolent le cache. Avant `C`, configuration/identité courantes et état natif sont revérifiés ; un résultat incertain n'est jamais rejoué automatiquement. Le cache courant et les variantes déjà connues de ce runtime sont invalidés ; les autres processus n'ont pas de bus d'invalidation global. Aucune donnée cachée ne permet de contourner les contrôles natifs.

Aucun dossier n'est créé au chargement de l'extension. L'utilisation effective du panneau peut écrire des contenus privés en clair sous le chemin indiqué. Voir le [contrat de stockage](docs/private-snapshot-cache.md) et le [comportement, les limites d'identité/invalidation et les preuves #146](docs/cached-loading.md). La validation #147 a mesuré dix passages par scénario : mémoire médiane **29 ms / zéro GET**, disque **301 ms / un GET d'identité**, gain froid médian observé **16,3 %** par rapport au loader pré-ordonnanceur sur le même graphe actuel. **Les cibles disque ≤ 200 ms et gain froid ≥ 30 % ne sont pas atteintes** ; aucun SLA universel n'est revendiqué. Voir le [protocole, les résultats, la recette Pi réelle et le dépannage](docs/performance-validation.md).

## Concurrence réseau : option bornée (#153)

Le plafond reste **six par chargement par défaut**, partagé entre inventaires,
parents, pagination et relations, corps/JSON compris. Une option locale
`"readConcurrency": 8` peut être ajoutée à `.pi/work-graph.json` **après validation**,
en préservant ses autres clés. Seuls les nombres `6` et `8` sont acceptés ; aucune
coercition de chaîne ou valeur arbitraire. Aucun fichier personnel n'a été changé
par la livraison de ce candidat et aucun reload n'est effectué automatiquement.

L'essai live sur une source figée a donné dix paires équivalentes sans erreur :
snapshot frais médian **11,68 → 9,55 s** (gain18,3%), p90 **12,46 → 9,92 s**.
Même graphe151éléments/71relations,310GET par passage. Ce n'est ni une garantie
universelle ni une comparaison au30% de la baseline historique. Voir le
[protocole et les preuves](docs/live-concurrency-experiment.md).

L'option règle uniquement le débit des futures lectures réseau : elle n'accélère
pas le GET d'identité obligatoire au redémarrage, ne change pas le TTL et ne
force pas une lecture sur cache frais. `R` applique le paramétrage courant.
Le namespace du cache reste inchangé : forge/compte/auth/configuration de données
gardent leurs gardes ; une préférence de concurrence seule ne change pas le graphe.
Ce plafond n'est pas un verrou distribué entre plusieurs processus Pi.

## État et limites de cette première livraison

La vue, l’expansion, la recherche, la nature et la sélection sont mémorisés dans la branche de session Pi à la fermeture. Le périmètre repart sur le dépôt et le statut sur « Ouverts » à chaque ouverture pour éviter de masquer involontairement les autres épiques. Les descriptions restent repliées à la réouverture et lorsqu’on suit une référence ; `Espace` ouvre un aperçu, `I` ouvre le détail complet. Les issues et relations sont relues à froid, sur cache périmé ou sur `R` ; une réouverture fraîche peut réutiliser le cache. Le graphe est limité à 40 nœuds ; au-delà de 20 éléments, il utilise la composante liée à la sélection et signale sa limite éventuelle. Il n’impose aucun ordre entre branches indépendantes.

Si une liste de dépôt échoue (permissions, pagination, réseau), les autres lectures continuent et un snapshot **partiel** avec `+`, avertissement technique et nombre chargé est présenté, jamais un total certifié. La borne atteinte est signalée explicitement. Les erreurs fatales de relations/cycles restent des erreurs ; après un `R` échoué, les anciennes données conservées sont marquées partielles/périmées, pas présentées comme un nouveau snapshot complet. `?` détaille les dépôts hors configuration ou en échec. Aucun corps d'erreur serveur ni credential n'est utilisé comme diagnostic.

La version actuelle consulte Gitea et permet d’explorer le travail. Elle ne crée ni ne réorganise d’issue ; elle permet une fermeture manuelle confirmée avec `C`. Elle ne retrouve pas encore automatiquement le dernier plan proposé, ne suit pas les sessions d’agents et ne reçoit pas encore les événements de `/claim` ou de Plannotator. Ces intégrations sont les prochaines étapes ; le label « en cours » n’est pas une preuve d’agent actuellement connecté.

Les créations, changements de labels et réorganisations restent effectués par l’agent avec ses outils Gitea habituels, ou directement dans Gitea. `R` reflète ces changements par une vraie relecture ; une réouverture peut encore réutiliser un snapshot frais de moins de 60 secondes. La fermeture manuelle depuis le panneau est une action ciblée distincte du workflow `/close` de l’agent : elle ne produit pas de résumé, ne libère pas de claim et ne ferme aucun enfant.

Voir [l’audit et la suite](docs/audit-and-next.md) et la [validation locale #141](docs/141-readability-validation.md) (badges, recherche, scope partiel, tests et TUI isolée ; sans publication/activation propriétaire). Les APIs `ctx.ui.custom` sont réservées au mode TUI ; RPC et print reçoivent une indication d’indisponibilité sans démarrer de chargement ou attendre un panneau.

## Vérifications

```sh
npm run typecheck
npm test
npm pack --dry-run
# Recette isolée de P avec le vrai Pi et Powerline (sortie neuve obligatoire) :
python3 scripts/verify-issue-prompt.py /tmp/work-graph-issue-prompt-pty.json
# Combinaison réellement configurée dans le harness (Powerline puis pi-vim) :
python3 scripts/verify-issue-prompt.py /tmp/work-graph-issue-prompt-vim-pty.json --vim
```

La [validation #152](docs/152-issue-prompt-validation.md) couvre la préparation du prompt, ses gardes et le vrai cycle Pi/Powerline en PTY avec acquisition synthétique, sans réseau ni modèle.

Tests du fan-in, des cycles, des identités multi-repos, des compteurs, de la pagination, des erreurs de dépendance, du sens des endpoints, de la navigation, de l’absence de surface permanente et des dimensions du terminal. Les listes vont jusqu'à une page vide, même si Gitea plafonne `limit` sous50 ; borne de lecture et page répétée refusée/incomplétude signalée, jamais une synthèse tronquée déclarée complète.

La [recette T11](../../_factory/epic-gitea-skills-consolidation/t11-validation.md) apporte la preuve API **multi-repos et TUI réelle en PTY isolé** sous Pi1.1.0 : umbrella/deux epics, edge natif, refresh après mutation synthétique, scope partiel+, exploration auditée65GET/0writes. Ce n'est pas une preuve de TUI propriétaire ni de bus Lifecycle/auto-attach. 38 tests Work Graph et typecheck verts ; échecs de pagination avant correction et collecteurs non probants conservés. Vérifications antérieures du chargement/lecture Gitea documentées dans l’audit.
