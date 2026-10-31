# Expérience live six/huit — agents#153

## Protocole approuvé, consigné avant les sondes

L'issue153 a été créée puis claim après accord explicite sur création, claim et
exécution. Aucun changement de concurrence de production n'est autorisé par un
simple résultat favorable. Six reste le défaut ; une option6/8 ne sera préparée
pour revue que si les preuves satisfont les critères ci-dessous.

### Périmètre et isolation

- Forge unique : `https://host.tailnet.example`, compte Tea Pi-Issues existant,
  dépôt `jeremiealcaraz/agents`, mode projet, max250. Refus des overrides auth et
  des sources Tea sans révision privée fiable. Aucun secret1Password consulté.
- Tous les fichiers runtime courants (y compris les prompts d'issue déjà livrés),
  package/lock et les seuls helpers utilisés sont lus et hashés, copiés dans deux
  exports privés. Pas de branche/worktree, checkout, stash ou modification du
  workspace pour exécuter une variante.
- Lors de la campagne initiale, les exports sont identiques sauf le remplacement
  **unique et vérifié** de `new ReadScheduler(6, signal)` par huit dans le loader
  temporaire. Le candidat ultérieur utilise un résolveur borné ; ce second format
  est accepté explicitement par le gel, pas par recherche approximative. Chaque enfant
  vérifie les hashes avant/après et importe exclusivement son runtime gelé.
  Les dépendances déjà installées sont partagées par symlink, versions/lock
  consignés ; aucune installation ou certification intégrale des node_modules.
- Nouveau processus et HOME temporaire pour chaque observation, cache mémoire-only
  injecté (aucun cache personnel/disque), pas de session Pi ou appel modèle.
  La configuration projet n'est jamais écrite. Le token est résolu en mémoire
  depuis la source Tea existante, jamais copié dans le manifeste ou les argv.
- Deux enfants en fixture vérifient d'abord réellement six/huit sur données
  synthétiques, sans réseau ni lecture Tea. Leurs mesures portent `synthetic:true`
  et sont **inacceptables** pour une décision live. Elles ne comptent pas comme
  paires ni comme GET réels.

### Fenêtre, scénarios et budget

Dix paires live, un chargement froid complet par enfant : ordre6/8 aux runs impairs,
8/6 aux pairs. Les imports, la vérification diagnostique des sources et le startup
Node sont hors fenêtre ; mesure dès avant git/config jusqu'au snapshot frais et
au retour de rendu du composant. Ce n'est pas un paint physique de terminal.

- Plafond total **8200 tentatives GET applicatives**, **400 par chargement**,
  30s par chargement, watchdog parent45s. Un enfant manquant laisse une borne
  haute de400 requêtes inconnues et arrête l'essai, jamais un retry.
- Transport allowlist GET-only, redirects refusés, aucune mutation métier.
  Au plus six ou huit lectures actives, corps/JSON inclus. L'erreur initiale
  annule les autres transports ; le loader attend leur drainage.
- Journaux privés0600, fsync après protocole, fixture, début de chargement,
  chaque résultat et chaque arrêt. UTC des observations/erreurs et codes bornés
  (timeout/aborted/network, whitelist de codes natifs) ; aucun message brut,
  header, titre/corps, URL de requête ou transcript sauvegardé.
- Le principal numérique circule seulement dans le pipe enfant→parent en RAM pour
  comparer les identités. Il est retiré avant tout journal/rapport. Les digests
  de configuration excluent le token ; aucune empreinte de credential utilisée.

### Arrêt strict et décision

**Arrêter toute la campagne, sans remplacement,** dès le premier cas :
HTTP/réseau/JSON/time budget, source/config/identité différente, snapshot partiel,
graphe différent au sein d'une paire ou d'un run précédent, compteur/concurrence
non conforme, données fraîches absentes ou erreur du diagnostic. Un `success`
de métrique ne suffit jamais si `complete:false`.

Garder les échantillons échoués et ce qui était déjà acquis. Ne pas compléter
silencieusement les dix paires. Un arrêt donne **non concluant**, pas une adoption
sur les quelques observations restantes. Tout nouvel essai demande une décision
explicite ; ne pas rappeler le runner après une coupure sans lire les artefacts.

Pour proposer huit :vingt observations valides, dix paires de même graphe/source/
configuration/identité, zéro erreur, mêmes GET dans chaque paire, plafond réellement
exercé, médiane fraîche huit inférieure et p90 frais huit non supérieur à six.
Publier aussi premier rendu, dispersion et toutes les limites statistiques.
Cela reste une proposition locale pour revue, pas une garantie universelle,
ni un gain30% par rapport à une ancienne baseline de données différentes.

Si ces conditions ne sont pas établies, **garder six** et livrer abandon/non
concluant. Pas d'option runtime, modification de TTL/identité/cache, optimisation
annexe, nouvelle issue ou action serveur pour sauver le résultat.

## Exécution explicite

```sh
GITEA_LOGIN=Pi-Issues node --experimental-strip-types \
  extensions/pi-work-graph/scripts/compare-live-concurrency.ts \
  --output /tmp/NOUVELLE-comparaison-six-huit.json
```

Sortie et journal doivent être neufs. Le rapport final est écrit même après un
arrêt contrôlé ; lire `result.complete`, `result.stop`, les tentatives brutes et
le journal, pas seulement l'exit code du processus. Workspace temporaire supprimé.
Aucun commit/push, reload ou activation propriétaire implicite.

## Phase candidate après résultat concluant

La première campagne a été terminée intégralement sans erreur : option6/8 locale
préparée pour revue, six toujours par défaut. Le gel accepte désormais deux formes
fermées du loader (ancienne constante ou résolveur borné), jamais un remplacement
approximatif ; les sources exactes de la campagne initiale sont archivées.

Avant une recette TUI, réserver au plus **801GET supplémentaires** : froid≤400,
R≤400, disque1, réouvertures mémoire0, puis arrêt. Avec6200GET de campagne,
le maximum reste7001, inférieur à8200. Pas de nouvelle campagne comparative.

```sh
python3 extensions/pi-work-graph/scripts/verify-cached-loading.py \
  /tmp/NOUVELLE-pty-option-huit.json --agents-eight
```

Ce mode copie le candidat courant et sa configuration de données dans un profil
privé, puis ajoute `readConcurrency:8` **seulement dans ce profil**. Il utilise une
vraie Pi et une vraie API ; les deux réponses Git remote/root sont explicitement
simulées en lecture seule, sans nouveau dépôt, branche ou worktree. Le démarrage
est vérifié par un marqueur de fixture avant de taper toute commande. Source et
configuration propriétaire sont relues inchangées ; aucun modèle appelé.

Le fetch de fixture n'autorise que les GET attendus,400 par chargement, et annule
à30s (observation TUI31s pour laisser l'annulation se terminer). Les erreurs,
périmètres partiels ou plafonds non exercés refusent la recette sans poursuite.
Vérifier m.maxConcurrency=8 à froid et sur R, mémoire0GET, disque1GET, cache complet
0600 et suppression du profil. Ce smoke du candidat **n'est pas** une activation
propriétaire, un nouveau benchmark dix passages ou la preuve du vrai Git dans
le projet habituel.

## Résultats de la campagne unique et candidat

Source initiale Git `3259788a4c1476c52b630e81f1fdef89f0c9fd7e`, export manifesté
avec helpers exacts, Node26.7.0/Undici8.9.0/macOS. Du2026-10-16T21:28:56Z au
21:32:38Z :**vingt observations, dix paires**, sans erreur, partiel, dérive ou
identité différente.310GET par passage,6200GET réels ; les deux fixtures39 appels
chacune restent synthétiques et exclues de ce compte.

| Mesure | Six | Huit |
|---|---:|---:|
| Snapshot frais médian |11 684ms|9 551ms|
| Snapshot frais p90 (nearest rank) |12 463ms|9 924ms|
| Premier rendu médian |11 699ms|9 567ms|
| Premier rendu p90 |12 483ms|9 941ms|
| Erreurs / requêtes encore actives à la fin |0 /0|0 /0|
| Pic mesuré (corps/JSON inclus) |6|8|

**Gain des médianes18,3%, p90 amélioré20,4%.** Huit est plus rapide dans10/10
paires ; gains appariés de2,7% à25,5%, médiane appariée19,4% (autre statistique
que le ratio des médianes). Graphe et projection strictement stables :151éléments,
71relations, un seul digest, configuration et principal comparés identiques.
Aucun échantillon remplacé, rejeté ou répété. Aucun p99/significativité/garantie
universelle déduit de dix paires.

Ces conditions diffèrent des anciennes campagnes : ne pas comparer directement
les9,55s à une baseline d'un autre jour pour revendiquer30%. Cet essai concerne le
froid complet ; l'objectif disque200ms n'est pas résolu par la concurrence.

Le candidat ajoute `readConcurrency?:6|8`, six par défaut, validation fermée dans
le lecteur de configuration et à l'entrée du loader (avant tout GET du loader).
Aucune modification de l'algorithme du FIFO, de la sélection des endpoints, des
permissions, TTL, clés de cache ou fonctions de prompt. Le cache peut être réutilisé
quand seul le débit change ; `R` relit et emploie la nouvelle valeur.

### Recette réelle du candidat, pas une seconde campagne

Une Pi1.1.0 isolée puis un vrai second processus ont lu la configuration privée
huit via l'adaptateur Git en lecture seule décrit plus haut. Les sources du
candidat sont copiées/hashées avant lancement et relues inchangées. Au total
**621GET supplémentaires**, soit **6821 sondes** sur8200 autorisées :

- froid :rendu10 313ms, frais10 279ms,310GET, pic8 ;
- réouverture mémoire :rendu18ms,0GET ;
- R :rendu79ms, frais9 808ms,310GET, pic8 ;
- nouveau processus/disque :rendu345ms,1GET identité, sans relecture de graphe.

Zéro erreur/transport actif final ; cache complet151items/71relations privé0600,
config propriétaire octets inchangés et profil supprimé. Métadonnées Git simulées,
comme annoncé :ce n'est pas une certification du vrai Git personnel ni une
activation propriétaire, ni une comparaison statistique de ces quatre smokes.

Preuves sous `_factory/work-graph-live-concurrency/evidence/` :rapport/journal
`live-01.json` et `live-01.jsonl`, `measured-source.tar.gz` pour
les octets exacts d'avant option, reçus create/claim, puis recette `pty-eight.json`.
Le gel après candidat connaît explicitement les deux formes de source (constante
initiale ou résolveur) ; les helpers ont évolué après mesure, capsule initiale
préservée. Ne pas prétendre avoir testé le nouveau résolveur sur vingt nouveaux
chargements :même choix de plafond, comparaisons synthétiques et une vraie TUI.

**Six demeure le défaut.** Pas de modification de `.pi/work-graph.json` personnel,
commit/push, reload, déploiement ou fermeture. L'option est livrée pour revue.

## Tests préalables et limites

Les tests purs couvrent arrêt persistant, p90 régressé, gains négatifs, source/
config/graphe/identité/compteurs, dix paires, refus des fixtures et séparation du
principal. Deux vrais enfants temporaires en fixture vérifient la chaîne de copie,
patch unique, import, mesure et refus d'une source altérée, avec HOME privé et
source Tea absente. Tests/typecheck exécutés avant toute sonde live.

Aucune nouvelle API externe ou dépendance ajoutée. Contrats locaux utilisés :
GraphSession/GraphRuntime, ReadScheduler, LoadMetrics, cache privé et panneau ;
les confirmations métier et les fonctions de prompt d'issue restent intactes.
Les sondes peuvent subir la charge de Gitea ou du réseau ; l'ordre alterné ne
prouve pas une capacité serveur universelle. Pas d'accès serveur ou de panne
provoquée pour cette expérimentation.
