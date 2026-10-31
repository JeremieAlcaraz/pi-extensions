# Protocole d'audit de latence — agents#151

## Périmètre autorisé et budget annoncé avant sondes

Audit local opt-in, non chargé par l'extension. Aucun changement du runtime,
plafond six en production, infrastructure ou cache personnel. Les changements
T05 non publiés sont conservés et ne font pas partie d'un nouveau claim.

- Dix cycles, chacun dans de nouveaux processus Node : graphe froid, réouverture
  mémoire, relecture réseau dans le même processus, lecture disque depuis un
  autre processus. Dix paires supplémentaires `/user` neuf/réutilisé isolent le
  contrôle d'identité sans le coût du graphe.
- Au plus **8 200 tentatives GET** au total, **400 par acquisition de graphe**,
  30 s par chargement ; watchdog par enfant120s. Arrêt sur erreur/identité
  refusée/périmètre inattendu, journal fsync, aucun remplacement silencieux.
  Le disque doit rester une lecture d'identité seule ; un miss est un échec
  diagnostique conservé, pas un chargement complet supplémentaire autorisé.
- Même forge `host.tailnet.example`, dépôt `jeremiealcaraz/agents`, compte
  Tea `Pi-Issues`, 250 items max. Aucun override auth. Les réponses d'API ne sont
  pas enregistrées dans les rapports. Les snapshots privés temporaires suivent
  le contrat de cache existant, puis sont supprimés.
- Ordre froid puis réseau réutilisé imposé par la précondition de réutilisation :
  ce n'est pas une expérience randomisée. Rapporter ce biais et les dix passages,
  la médiane/p90, les événements de connexions réellement observés et le graphe.
- Replays purement synthétiques du loader courant et d'une variante temporaire
  six/huit : réponses et délais capturés uniquement en RAM, pas de réseau ;
  comparaison sémantique et trace des endpoints en mémoire. La variante ne quitte
  pas le répertoire temporaire et ne constitue pas une optimisation livrée.
  Elle modélise des temps de service fixes, **pas la capacité de Gitea à huit**.

## Observabilité et attribution

Canaux Undici officiels lus avant implémentation :
https://undici.nodejs.org/api/DiagnosticsChannel . Utiliser l'identité d'objet
request pour corréler create/sendHeaders/headers/trailers, et AsyncLocalStorage
pour l'appel de transport. Jamais copier les objets request/headers/error/socket
ou le contenu des réponses dans les artefacts.

beforeConnect/connected ne sont pas liés à une requête précise. Le temps de
connexion n'est attribué qu'au cas séquentiel non ambigu ; pas d'appariement FIFO
inventé pour les connexions parallèles. Ce signal englobe connexion/TLS et peut
inclure DNS ; il ne sépare pas leurs coûts. Send→headers inclut réseau/proxy/
serveur, pas un temps SQL/serveur pur. Après headers, distinguer fin du body et
fin du JSON, sans appeler ce dernier intervalle du CPU pur.

Observer le FIFO dans le processus diagnostique avec un wrapper temporaire de
`ReadScheduler.run`, restauré en fin d'essai. Séparer instant de mise en file,
départ et fin. La somme des attentes de requêtes concurrentes n'est **pas** une
latence utilisateur. Calculer occupation/chemin temporel depuis les intervalles,
pas par somme de médianes. Distinguer endpoints nécessaires, pages vides terminales,
vrais doublons, JSON/body et rendu/cache local.

## Sondes complémentaires ciblées (même plafond global)

La campagne initiale utilise une seule socket pour le graphe. Pour ne pas supposer
HTTP/1.1 ou un manque de connexions, un suivi de dix paires d'identité lit uniquement
l'ALPN sous forme d'enum h2/http11/unknown :20GET, pas de rejeu du graphe.
Un contrôle secondaire Node HTTPS/1.1 neuf/réutilisé (20GET) décompose les événements
lookup/connect/secureConnect ; ne pas lui attribuer les durées du fetch natif HTTP/2.
Enfin dix paires alternées dans des processus neufs comparent les deux transports
(40GET, chacun identité neuve puis réutilisée). Budget total prévu après ces
compléments :6 210GET, toujours sous8 200. Aucun protocole de production modifié.
Les ordres, transports et conditions temporelles sont conservés ; comparaison de
clients/protocoles combinés, pas preuve isolée de l'effet causal de HTTP/2 seul.

## Contrôle final de source

Après la campagne et le premier contrôle, des edits concurrents index/panel et
un nouveau module issue-prompt sont apparus. Ne pas les annuler ou les incorporer
implicitement : constater les hashes divergents, garder les preuves du runtime
mesuré et vérifier une exportation temporaire de son OID avec les seuls diagnostics.
Cette exportation a passé158tests/typecheck, sans branche, worktree ou nouvelles
sondes réseau. Le flag positif de source-manifest.json décrit le contrôle initial,
pas le workspace après cette dérive ; voir postflight-source-drift.json.

## Validation et limites

Tests synthétiques/local HTTP pour compteurs, chronologie, annulation/restauration,
confidentialité et observabilité native. `npm test`, `npm run typecheck`. Aucune
instrumentation du raccordement Pi/TUI, donc les deux smokes T05 restent des
preuves antérieures explicitement séparées, pas une nouvelle activation.

Vérifier sources avant/après, hashes des graphes sur le contrat actuel, cardinalités,
complétude et comptes de requêtes. Conserver les sorties numériques brutes, erreurs
et conditions non maîtrisées. Aucun accès serveur ou token 1Password nécessaire.
Une cause côté serveur qui ne peut être observée reste **non attribuable**.

Livrable : rapport puis recommandations triées impact/confiance/effort/risque,
fichiers concernés, tests et gain plausible/bornes. Pas d'issue dérivée, claim
suivant, commit/push, reload ou fermeture de l'epic/T05 implicite.
