# Validation de performances — T05 / agents#147

## Verdict de la campagne du 16 octobre 2026

**Mesures terminées ; objectifs globaux non tous atteints.** Dix passages par
scénario, 70 observations et 20 amorçages explicitement séparés. Les erreurs de
panne injectée restent des erreurs, pas des succès déguisés. Aucun changement du
runtime, d'infrastructure ou de seuil pour améliorer le résultat.

| Scénario | Premier rendu médian / p90 | Snapshot réseau médian / p90 | GET par passage |
|---|---:|---:|---:|
| Référence froide avant ordonnanceur | 7 696 / 9 924 ms | 7 687 / 9 915 ms | 302 |
| Froid actuel, nouveau processus | 6 457 / 11 106 ms | 6 435 / 11 085 ms | 303 |
| Mémoire fraîche, même runtime | 29 / 51 ms | non relu | 0 |
| Disque, nouveau processus | 301 / 675 ms | non relu | 1 identité |
| R forcé, ancien panneau conservé | 83 / 245 ms | 7 942 / 9 995 ms | 303 |
| Cache périmé + refresh | 29 / 31 ms | 6 273 / 9 394 ms | 303 |
| Cache périmé + panne injectée | 28 / 32 ms | indisponible | 1 tentative échouée |

- **Mémoire ≤ 200 ms : atteinte sur 10/10**, maximum 183 ms ; zéro GET.
- **Disque ≤ 200 ms : manquée sur 10/10**, maximum 814 ms. Le GET d'identité
  reste obligatoire, il n'est pas supprimé pour atteindre la cible.
- **Gain froid médian ≥ 30 % : non atteint**. Gain observé **16,3 %** sur la
  disponibilité du snapshot ; le p90 froid est moins bon. Pas de garantie
  statistique/universelle ni d'extrapolation à d'autres réseaux.
- 60 observations réussies, toutes complètes ; dix erreurs de panne attendues,
  avec même graphe/date conservés, ancien/échec visible et aucune donnée fraîche
  certifiée. Aucun échange HTTP n'est envoyé pendant la panne injectée.
- 148 éléments, 71 relations, zéro warning sur le dépôt `agents`. Projection
  métier commune identique dans les dix paires et stable pendant la campagne.
  Concurrence réseau maximale six ; zéro requête encore active en fin de passage.

Les résultats bruts exacts, phases, erreurs, sources et tailles sont dans
`_factory/epic-work-graph-performance/evidence/t05-campaign-01.json`, avec journal
JSONL fsync. Les dix résultats disque défavorables ne sont pas retirés.

## Comparaison : ce qui est et n'est pas prouvé

La baseline historique T01 avait 145 éléments, 71 relations, 296 GET, sur un
workspace mesuré incluant des changements concurrents. Elle reste conservée,
mais **n'est plus strictement comparable** au backlog actuel. On ne lui attribue
pas un gain causal en divisant deux temps de journées différentes.

Une référence supplémentaire est extraite exclusivement depuis les objets Git
`2b79d34598b3af6df33cfa12ed14c043e27b397e` (`gitea.ts`, `model.ts`, `metrics.ts`),
avant l'ordonnanceur T02. Aucun checkout, branche ou fichier suivi n'est déplacé.
Le loader historique reçoit la même configuration actuelle ; son appel utilise
le panneau actuel, sans cache. Le parcours froid actuel inclut identité et cache.
L'ordre des dix paires est alterné ; chaque chargement froid utilise un nouveau
processus Node. Même forge/dépôt, maxItems=250, mêmes données observées, mêmes
conditions locales non réservées. Les connexions/DNS/serveur ne sont pas purgés.

La comparaison de correction ignore uniquement `loadedAt`, `createdAt` ajouté
après la baseline, et les nouveaux champs de scope `mode/inventoried/members`.
Titres/corps/labels/statuts, relations, warnings, complétude et anciens champs de
scope sont comparés par empreinte canonique sans être écrits dans les résultats.
Le retrait de ces champs est explicite et testé, pas une égalité complète de
contrats de scope historiques. Les tests projet/multi-repos vérifient séparément
les champs actuels et la préservation de l'incomplétude.

Frontière : après imports, avant `git remote`, `git rev-parse` et configuration.
Premier rendu = retour de `panel.render`, pas paint physique. Temps snapshot =
`freshSnapshotMs`, pas une certification de complétude sans le champ `complete`.
Les imports et le démarrage de Pi sont exclus. Médiane : moyenne des deux valeurs
centrales ; p90 : nearest rank, neuvième valeur sur dix.

Pour les scénarios périmés, une horloge injectée avance de 61 secondes ; la date
acquise par le loader d'essai utilise la même horloge. La durée reste mesurée par
`performance.now`, sans accélération du transport. La panne est injectée localement
avant `fetch`, jamais par arrêt de Gitea/Tailscale. Ce sont des essais contrôlés,
pas une distribution de vraies pannes ou une attente réelle du TTL dans Pi.
La campagne contrôle les flags/snapshots du contrôleur ; le panneau utilise
l'horloge réelle pour ses libellés. Son badge final après acquisition synthétique
future **n'est donc pas une preuve UI de fraîcheur**. Les tests
`performance-correctness.test.ts` vérifient dix cycles complets et partiels avec
horloge unique explicite ; les deux vraies PTY ci-dessous n'injectent aucune date.

## Reproduire, explicitement et sans modifier le profil personnel

Depuis `~/code/agents`, Node compatible strip-types, dépendances déjà présentes :

```sh
GITEA_LOGIN=Pi-Issues node --experimental-strip-types \
  extensions/pi-work-graph/scripts/benchmark-cached-loading.ts \
  --output /tmp/work-graph-NOUVELLE-campagne.json

python3 extensions/pi-work-graph/scripts/verify-cached-loading.py \
  /tmp/work-graph-NOUVELLE-pty-agents.json --agents

# Régression de raccordement : branches liées et périmètre partiel du SDK.
python3 extensions/pi-work-graph/scripts/verify-cached-loading.py \
  /tmp/work-graph-NOUVELLE-pty-sdk.json

cd extensions/pi-work-graph
npm test
npm run typecheck
```

Les sorties doivent être neuves ; ne pas écraser une preuve. Le runner refuse
une autre forge, un autre dépôt/configuration, un compte autre que Pi-Issues,
les overrides GITEA_URL/GITEA_TOKEN et une source Tea sans révision privée fiable.
Le budget nominal mesuré a été **12 150 tentatives GET**, amorçages inclus ;
chaque chargement est borné à 30 s (enfant : watchdog 45 s). La campagne dure
plusieurs minutes et ne doit jamais tourner automatiquement dans `npm test` ou
au démarrage. Une coupure laisse un journal incrémental ; inspecter d'abord le
rapport/journal, ne pas relancer aveuglément ni compléter silencieusement les
lignes manquantes.

Cache dans un nouveau répertoire temporaire privé, suppression de ce seul cache
après chaque cycle, puis suppression du workspace de référence. Aucun secret
technique, corps d'issue, titre ou transcript terminal brut dans les rapports.
Permissions des artefacts 0600 ; cache personnel non utilisé. Aucun token copié
sur disque par le runner ; le fichier Tea existant est lu selon le contrat runtime.

## Raccordement réel Pi et limites restantes

Deux recettes PTY réelles, Pi officiel 1.1.0, chacune isolée (HOME/agent sans auth
modèle, no-session/no-context-files, seule extension explicitement chargée,
aucun prompt modèle, aucune touche C, aucun reload propriétaire). Chaque recette
ouvre à froid, rouvre en mémoire, force R, puis redémarre un vrai second Pi pour
le disque. Configuration projet inchangée, fichier cache 0600, HOME supprimé.

| Projet | Froid rendu / frais | Mémoire rendu | R rendu / frais | Disque rendu | GET froid / mémoire / R / disque |
|---|---:|---:|---:|---:|---|
| agents | 6 100 / 6 076 ms | 40 ms | 102 / 5 278 ms | 406 ms | 303 / 0 / 303 / 1 |
| SDK | 4 571 / 4 524 ms | 34 ms | 88 / 2 835 ms | 345 ms | 135 / 0 / 135 / 1 |

Ces valeurs viennent des métriques de composant ; les temps d'observation PTY
avec polling sont conservés séparément. **Un smoke par projet**, pas dix paints
physiques ni une acceptation visuelle propriétaire. Terminal 420×60 ; pas de
certification de tous les terminaux/thèmes. Les largeurs/états sont aussi testés
synthétiquement. Les tests de fermeture/invalidation utilisent des transports
synthétiques, sans fermeture d'issue de recette.

La décision sur les cibles disque/froid manquées et la recette dans l'usage
habituel de Jérémie restent humaines. Cette tâche ne ferme pas automatiquement
l'epic, ne lance aucune optimisation supplémentaire, ne fait pas de commit/push,
ni reload/déploiement. Node minimum 22 et CI ne sont pas exécutés/certifiés par
cette campagne locale Node26.7.0/macOS. L'incident de jeton de T04 reste distinct :
isolation de fixture corrigée, rotation non effectuée par ce travail.

## Cache au quotidien et dépannage

Le TTL est 60 secondes depuis acquisition, pas depuis la sauvegarde ; la
conservation disque de sept jours n'est pas une preuve de fraîcheur. `R` force
identité et graphe ; un nouveau processus exige `/user` avant disque. Une source
auth non révisionnable reste mémoire seulement. Une panne conserve des données
anciennes explicitement marquées ; elle ne renouvelle pas leur date.

Si le panneau est ancien : `R`. Si l'identité est refusée : vérifier le compte
Tea et ses droits avant de réessayer, sans partager le token dans un diagnostic.
Si le disque est désactivé : vérifier les permissions privées et le type de source,
consulter le [contrat](cached-loading.md) ; ne pas desserrer les permissions pour
contourner un refus. Ne jamais supprimer tout `~/.cache` : isoler uniquement les
snapshots Work Graph si un nettoyage manuel est décidé. Une fermeture incertaine
se réconcilie par GET avec `R`, pas par rejeu automatique.
