# Mesures de chargement Work Graph — T01 / agents#143

> Baseline historique préservée. La [validation T05/#147](performance-validation.md)
> documente désormais les 70 observations, la comparaison au loader épinglé sur le
> graphe actuel et les objectifs disque/froid manqués. Ne pas confondre ce runner
> historique de lecture complète avec le parcours de cache actuel.

## Périmètre et frontières

Cette section décrit la baseline historique T01 : instrumentation uniquement, sans cache ni optimisation. L'ordonnancement T02 actuel est décrit en fin de document. Les modifications multi-repos déjà présentes dans le workspace sont conservées ; les empreintes des sources runtime sont consignées avant/après la campagne. Ce document n'autorise ni infrastructure, ni publication, ni fermeture d'issue.

`LoadMetrics` ne reçoit que des noms de phases fermés, une horloge et des booléens. Rapports bornés de nombres/statuts : aucune URL, identité de compte, corps d'issue, credential, réponse serveur ou exception brute. Les objets ne sont pas insérés dans les snapshots métier ni les entrées de session.

Dans Pi, activer explicitement avant de lancer un processus de test :

```sh
GITEA_LOGIN=Pi-Issues PI_WORK_GRAPH_METRICS=1 pi
```

À la fermeture du panneau, une notification donne les métriques du dernier chargement. Désactivées par défaut ; refresh antérieur remplacé n'est pas un historique durable. `elapsedMs` se fige au premier rendu utilisable ou à l'échec/annulation. Sur annulation pendant des requêtes, `activeRequests` est un instantané et peut rester positif tant que les requêtes n'ont pas toutes terminé. Aucune modification d'une configuration Pi n'est nécessaire. La source chargée doit être celle de ce checkout ; aucune activation/reload implicite dans T01.

## Métriques

- Départ : avant git/config ; imports de modules et startup de Pi exclus.
- `preparation` : git remote/root et lecture de config.
- `repositories` : listes des issues, pagination comprise.
- `relations` : parents, dependencies et blocks, pagination comprise.
- `validation` : validation locale des relations.
- `freshSnapshotMs` : snapshot relu disponible (sa complétude reste un champ métier indépendant).
- `firstUsableRenderMs` : retour de `panel.render` après réception du nouveau snapshot ; ne prétend pas mesurer le paint physique du terminal.
- Requêtes : GET effectivement lancés, erreurs HTTP/transport/JSON, concurrence maximale et requêtes actives. Une erreur de validation de pagination peut exister sans erreur HTTP ; conserver la complétude à côté des métriques.
- `requestDurationMs` : somme des durées par requête, lecture JSON incluse. Avec concurrence elle dépasse le temps écoulé ; ne pas l'interpréter comme durée totale.
- Médiane : moyenne des deux valeurs centrales pour dix passages. p90 : nearest rank, neuvième valeur triée pour dix passages.

## Campagne live reproductible

Depuis le dépôt agents, avec le seul compte Tea Pi-Issues existant et sans overrides GITEA_URL/GITEA_TOKEN :

```sh
GITEA_LOGIN=Pi-Issues node --experimental-strip-types extensions/pi-work-graph/scripts/benchmark-loading.ts \
  --output _factory/epic-work-graph-performance/evidence/t01-NOUVELLE-campagne.json
```

Le runner refuse un autre périmètre que jeremiealcaraz/agents sur https://host.tailnet.example. Ne pas l'exécuter automatiquement dans les tests ou au démarrage. Chaque invocation envoie potentiellement des milliers de GET ; pas de writes. Choisir des fichiers neufs, jamais écraser une preuve. Rapports/JSONL privés (0600), checkpoint fsync après chaque passage. Budget réseau de 30 secondes par passage pour cette campagne, distinct des timeouts HTTP applicatifs ; conserver les échecs, ne pas les substituer silencieusement.

Scénarios, dix passages chacun :

1. `cold-process` : nouveau processus Node et nouvelles connexions ; pas de cache applicatif. Ne purge ni DNS, ni caches OS/Gitea ; ce n'est pas dix démarrages complets de Pi.
2. `warm-reopen` : même processus, nouveau panneau à chaque passage, même parcours de lecture complète que la réouverture actuelle. Connexions potentiellement réutilisées, pas de cache de données.
3. `forced-refresh` : même processus/panneau retenu, snapshot précédent présent ; relecture complète identique à R, puis rendu du nouveau snapshot. Ce n'est pas un nouveau clic physique mesuré dix fois.

Le runner reprend le chemin préparation/loadSnapshot/panel.render avec thème neutre. La recette PTY ci-dessous vérifie séparément ce raccordement dans Pi réel. Cache mémoire/disque et cache périmé sont **non disponibles** avant T03/T04 : aucune baseline inventée. Aucun nettoyage de cache nécessaire ni suppression de données utilisateur dans T01.

Consigner taille/périmètre, versions, sourceDigest, HEAD et environnement marigold/macOS via Tailscale, sans modification d'infrastructure. Les digests métier sont canoniques (items/relations/warnings triés) pour ne pas confondre ordre d'arrivée concurrent et dérive. Une source ou des données changeantes invalident la comparabilité stricte (exit 2), sans supprimer les observations. Les résumés excluent les échecs et snapshots incomplets et exposent le nombre de passages exploitables ; si moins de dix, ne pas annoncer une campagne complète.

## Recette TUI réelle séparée

```sh
python3 extensions/pi-work-graph/scripts/verify-tui-loading.py \
  _factory/epic-work-graph-performance/evidence/t01-NOUVELLE-pty.json
```

Lance un Pi éphémère dans un PTY 110x40, découverte extensions/MCP/skills désactivée, seule extension Work Graph explicite. Aucun prompt modèle ni mutation. Ouvre /work-graph, détecte le périmètre chargé, ferme par Échap, vérifie la notification métrique et détruit uniquement son processus. Le rapport ne conserve pas les titres/corps ou transcript terminal brut. Temps d'observation PTY indépendant avec polling : ne pas assimiler cette valeur aux distributions du runner ou à l'acceptation visuelle propriétaire.

## Tests et preuves

```sh
cd extensions/pi-work-graph
npm test
npm run typecheck
```

Horloge contrôlée, compteurs/idempotence/concurrence, p90/médiane, absence de secrets, égalité exacte des requêtes et snapshots avec/sans instrumentation, JSON/HTTP invalides, annulation et premier rendu unique. Pannes testées par transport injecté, pas par arrêt du vrai Gitea. Pas de gain chiffré de vitesse revendiqué pour T01 ; faible instrumentation opt-in et aucune lecture supplémentaire. L'overhead CPU absolu n'est pas encore quantifié indépendamment du bruit réseau.

Résultats réels et incidents : `_factory/epic-work-graph-performance/t01-validation.md` et `evidence/`. T05 rejouera ce protocole après optimisation, avec les mêmes conditions et les nouveaux scénarios cache, et demandera l'acceptation propriétaire.

## T02 / agents#144 — ordonnancement, sans cache

Le loader utilise un FIFO privé par chargement, plafonné à six lectures HTTP/JSON au total (dépôts, parents et deux directions de relations). Les lectures indépendantes et une page suivante sont préchargées ; l'application reste ordonnée pour préserver l'admission à la borne globale et les avertissements. Un endpoint n'est pas préchargé intégralement : une page d'avance seulement. Une continuation encore en file est évitée si la borne est déjà atteinte ; une lecture spéculative lancée peut néanmoins ajouter un GET par rapport au parcours strictement séquentiel. Les parents en cours sont dédupliqués par identité qualifiée, sans cache inter-chargements.

Annulation/erreur fatale : la file non lancée est rejetée, les transports actifs sont signalés, leurs résultats ne sont plus appliqués, puis le loader attend leur fin. Le compteur actif vaut zéro à la résolution/rejection de `loadSnapshot`. Une notification UI prise avant cette fin peut toujours observer des requêtes en cours. Les transports natifs respectent les signaux ; une injection qui les ignore indéfiniment ne peut pas être arrêtée de force.

71 tests et typecheck passent. Les 36 comparaisons synthétiques initiales avant/après donnent le même graphe canonique ; après audit, 16 comparaisons supplémentaires prouvent la conservation du snapshot partiel quand une page admet une issue puis rencontre un enregistrement malformé. Le loader planifie ces issues avant d'accéder à leur plan, sans accepter les enregistrements invalides ni masquer l'avertissement. Timing contrôlé : médiane 84,6 → 65,9 ms (140 → 139 GET). Deux paires live donnent le même snapshot (145 éléments, 71 relations, 296 GET) mais des temps variables : 5705,8 → 5788,4 ms puis 7173,8 → 5260,6 ms en ordre inversé. **Pas de gain global certifié**, ni de cible T05 déclarée atteinte. Aucun cache mémoire/disque ; T03/T04 restent distincts.

Recette PTY : `?` ouvre maintenant les détails où apparaît « Périmètre chargé » depuis #141. Rapport complet, échecs initiaux et limites : `_factory/epic-work-graph-performance/t02-validation.md`. Aucun reload de session propriétaire n'est impliqué.
