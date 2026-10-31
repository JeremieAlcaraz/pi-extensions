# Audit de latence Work Graph — agents#151

> **Périmètre de preuve : source mesurée épinglée, pas tout le workspace final.**
> Après mesures/tests et premier contrôle d'intégrité, des changements concurrents
> sont apparus dans `index.ts`, `panel.ts` et un nouveau `issue-prompt.ts`.
> Ils sont préservés, non audités ici. Une exportation temporaire du runtime Git
> `5a3d64ca9c9630357487e368444b03ffa56dbe7e`, identique aux hashes mesurés, avec
> les diagnostics ciblés passe158tests/typecheck, sans branche ni nouveau GET.
> Voir `evidence/postflight-source-drift.json` et `scoped-export-checks.json` sous
> le dossier Factory d'audit. Ne pas extrapoler les mesures à ces nouvelles UI.

## Conclusion

**Le coût principal est l'attente du transport distant pour beaucoup de petites
lectures de relations, sous un plafond applicatif de six. Le cache disque, le
rendu et le JSON local ne sont pas les goulots dominants observés.**

Le démarrage disque paie aussi une nouvelle connexion authentifiée avant toute
lecture privée. Dans le contrôle apparié, le GET d'identité natif neuf prend
226ms de médiane contre54ms réutilisé ; à lui seul il dépasse200ms dans9/10 cas.
On ne peut donc pas garantir200ms en optimisant seulement la lecture du fichier.

La variabilité distante reste importante : cinq lectures simultanées échouent
avant headers vers10s dans un passage. **Aucune preuve ne permet ici de trancher
entre réseau, proxy/HTTP2, service Gitea ou un autre composant distant.** L'audit
ne les attribue ni à SQL ni à Tailscale par déduction. La charge des sondes et
l'activité concurrente sont aussi des facteurs non contrôlés.

Les mesures live ont connu une dérive métier et un snapshot partiel. Elles ne
constituent pas une nouvelle certification avant/après des objectifs T05.
Les replays contrôlés prouvent seulement un levier mécanique, pas une capacité
serveur à huit. **Aucune optimisation de production n'est livrée.**

## Preuves et méthode

Protocole : [latency-audit-protocol.md](latency-audit-protocol.md), consigné avant
les sondes. Node26.7.0, Undici8.9.0, macOS, profil Tea Pi-Issues, dépôt agents,
max250, runtime source stable. Campagne initiale du16octobre2026
18:38:54Z au18:44:15Z ; compléments d'identité ensuite.

- Dix processus de graphe : froid puis mémoire puis relecture réseau ; dix
  autres processus pour le disque ; dix processus d'identité neuve/réutilisée.
- 6 130GET initiaux, puis20GET ALPN,20GET HTTPS de contrôle et40GET appariés :
  **6 210GET au total**, sous le budget8 200. Aucun replay réseau de campagne,
  aucune écriture métier, cache personnel ou configuration personnelle touchée.
- Aucun changement du runtime sous `src/` ou `index.ts`. Le wrapper du FIFO et
  les abonnements diagnostics vivent dans des enfants, puis sont restaurés.
- Artefacts numériques bornés, zéro URL de requête/ID métier/header/erreur brute/
  titre/corps dans les traces. Les corps nécessaires au replay restent en RAM.
  Snapshots privés seulement dans le cache temporaire, supprimé à la fin.
- Deux loaders temporaires6/8 identiques sauf plafond local, sans aucun appel
  réseau pendant les replays. Réponses issues du même chargement froid de chaque
  cycle, mêmes délais de service figés. Graphe et compte des requêtes identiques
  pour les dix paires. Aucune variante installée dans le workspace.

Résultats bruts, journal, résumé recalculable, sources et reçus :
`_factory/work-graph-latency-audit/evidence/`. Les gros JSON/JSONL sont compressés
sans perte avec hashes des octets originaux, pas remplacés par un résumé.

## 1. Démarrage disque : connexion et identité, pas le disque

Dans les dix nouveaux processus disque de la campagne initiale : lecture locale
médiane **8,7ms**, config Tea8,2ms, git remote/root13,4/10,7ms, temps total des
callbacks de rendu11,3ms. Ces médianes indépendantes ne s'additionnent pas comme
un chemin critique. Le GET d'identité est médian787ms et très variable ; premier
rendu841ms/p90 5218ms. Aucune lecture de graphe, un seul GET par passage.

Cette série est plus lente que T05 (301ms) sous d'autres conditions ; ce n'est
pas une régression de code démontrée. Les sources runtime sont identiques.

Un contrôle supplémentaire **apparié et à ordre alterné**, dix paires de clients
dans des processus neufs, donne une période de réseau moins variable :

| Transport / état | Identité totale médiane / p90 | Connexion observée | Attente envoi→headers |
|---|---:|---:|---:|
| fetch natif neuf (HTTP/2 observé) |226 /242ms|143 /151ms|57 /64ms|
| fetch natif réutilisé |54 /60ms|aucune nouvelle|51 /58ms|
| Node HTTPS/1.1 neuf |193 /234ms|voir ci-dessous|49 /58ms|
| Node HTTPS/1.1 réutilisé |56 /66ms|socket réutilisée10/10|54 /66ms|

Dans le contrôle HTTPS/1.1, les événements du socket donnent DNS **2,4ms**,
TCP après lookup **49,9ms**, TLS après TCP **61,9ms** en médiane. Cela identifie
un coût réel d'établissement de connexion dans ce contrôle, **pas la décomposition
exacte de la connexion HTTP/2**. Pas de purge DNS/OS/TLS ; pas de temps serveur pur.

Les deux clients diffèrent aussi par leur implémentation et initialisation.
La différence appariée médiane est23ms en faveur du contrôle HTTPS/1.1, pas une
preuve que HTTP/2 seul coûte23ms. Le contrôle arrive déjà près de200ms avant
préparation du panneau/cache : remplacer fetch ne démontre pas l'objectif final.

**Conséquence :** ne pas réécrire le cache pour économiser quelques millisecondes,
ne pas supprimer `/user`, ne pas déplacer artificiellement le coût hors de la
fenêtre de mesure. Le bénéfice d'une connexion existante est établi ; la garantie
200ms pour une ouverture dans un processus réellement neuf ne l'est pas.

## 2. Froid : coût structurel des endpoints de relations

Sur le graphe courant :149éléments,71relations. Chaque chargement froid fait :

- 1GET d'identité ;
- 4GET d'inventaire (trois pages non vides, une fin vide) ;
- **300GET de relations** :278 premières pages pour139 issues×2 directions,
  puis22 pages terminales supplémentaires.

**256 premières pages de relations sont vides**, sur278. Ces lectures ne sont
pas des doublons : elles établissent l'absence de relations dans le contrat actuel.
Le reste des pages vides est la vérification de fin de pagination. Aucune répétition
d'URL exacte dans un chargement. Supprimer ces lectures sans preuve alternative
ferait perdre la garantie de complétude, pas seulement du temps inutile.

Le Swagger Gitea1.26 lu sur l'instance expose les endpoints individuels et aucun
champ de dépendances/compteur d'absence dans le DTO Issue examiné. **Aucun raccourci
bulk sûr n'est établi par cet audit.** Cela n'est pas une preuve qu'aucune extension
ou évolution d'API ne pourrait en fournir un.

Sur les3 000 lectures de relations à froid : durée médiane autour71–73ms,
majoritairement entre envoi et réception des headers. Body→fin JSON est autour
0,05ms ; la validation locale du graphe reste très courte. Ce dernier intervalle
inclut scheduling/décodage et ne mesure pas du CPU pur.

## 3. FIFO presque saturé : pas un ordonnancement qui oublie de travailler

Pendant la phase relations froide, les six slots sont occupés **98,6% du temps
en médiane**. Fenêtre médiane4 786ms ; borne de service à six slots4 736ms,
calculée depuis les intervalles de chaque essai, pas une somme de médianes de
phases. La borne suppose les mêmes durées de service ; elle n'est pas la durée
minimale universelle du serveur.

L'attente FIFO de certaines requêtes atteint plusieurs secondes parce que beaucoup
sont préparées au départ. **La somme de ces attentes concurrentes ne se rajoute
pas à la latence utilisateur.** Réordonner une file déjà presque constamment
occupée ne peut pas à lui seul retirer la seconde manquante à durée de service
et nombre de requêtes constants.

Dans cette version Node/Undici, une seule socket sert tous les GET de chaque
chargement froid ; aucune nouvelle connexion dans les relectures réseau du même
processus. Le suivi ALPN confirme HTTP/2 sur10/10 connexions supplémentaires,
puis sur10/10 connexions natives de la comparaison appariée. Create→send reste
très court après établissement. **Une pénurie de sockets HTTP/1.1 n'est donc pas
le problème démontré de ces graphes.** Ne pas extrapoler à Node22 non exécuté.

## 4. Huit slots : levier plausible, pas amélioration certifiée

Les dix replays à données/délais fixes donnent6→8 : réduction appariée médiane
**20,1%**, p90 des gains22,5%, plage12,7–23,3%. Tous les graphes et comptes de
requêtes sont identiques dans chaque paire. Ce résultat confirme l'effet de
capacité du plafond pour ce modèle.

Mais le replay ne simule ni contention serveur, ni congestion, ni flow control
HTTP/2, ni augmentation du temps de réponse quand huit requêtes sont actives.
Il ne prouve donc pas que huit amélioreraient le p90 ou préserveraient le taux
d'erreur en vrai. Les connexions sont déjà réutilisées. Une future comparaison
live doit être bornée, alternée et arrêter sur régression ; pas de changement
permanent du plafond dans cet audit.

## 5. Dispersion, incident et comparabilité

Froid actuel initial : frais médian5 846ms/p90 12 763ms, dix graphes complets.
Relecture réseau du même processus : neuf graphes complets, un partiel avec cinq
échecs avant headers autour10s. La valeur du passage partiel (~21,75s) est conservée,
pas remplacée. Une métrique `outcome:success` du composant ne signifie pas
`complete:true` ; le résumé expose les deux et les distributions all/complete-only.

Trois digests métier distincts sont observés : dérive dans un cycle et entre
cycles, plus le résultat partiel. **Pas de comparaison globale froid/chaud
strictement stable ni de nouveau gain30% certifié.** Les dix replays sont en
revanche appariés sur les mêmes réponses en RAM de chaque cycle.

Le code native timeout est10s, compatible avec les cinq attentes observées,
mais le collecteur n'a conservé ni nom/code natif d'erreur ni timestamp UTC par
requête : il ne peut prouver la cause basse couche ni corréler précisément avec
un log serveur. La fenêtre globale UTC est disponible. Ce sont des limites de
l'audit, pas des raisons d'inventer un diagnostic serveur.

**Écart au protocole :** l'annonce initiale disait arrêt sur erreur. Le runner
arrête les erreurs fatales/identité/périmètre, mais le loader peut rendre un
snapshot partiel après des erreurs de relations ; il a donc poursuivi après ce
passage. Toutes les erreurs et observations suivantes restent conservées, aucune
réexécution de remplacement. Les conclusions de performance globale sont refusées.
L'observabilité future devrait annoncer explicitement ce cas ou arrêter sur
`complete:false`, avant une nouvelle recette de comparaison de performances.

## Recommandations proposées — pas engagées

| Priorité | Proposition | Preuve / confiance | Gain attendu ou limite | Scope et tests avant livraison |
|---|---|---|---|---|
|1|Diagnostiquer les pauses distantes avec corrélation client/serveur en lecture seule, si accès autorisé|Cinq lectures sans headers vers10s, forte variabilité ; responsabilité précise inconnue|Gain non chiffrable avant attribution ; vise surtout p90/fiabilité|D'abord timestamps UTC et codes techniques bornés côté diagnostic ; puis logs/métriques existants de la chaîne d'accès/Gitea sur fenêtre précise, sans secrets ni changement de config. Autorisation distincte pour accès serveur non déjà accordé. Reproduction contrôlée, pas de panne provoquée.|
|2|Essayer un plafond6/8 borné et réversible, sans le généraliser d'emblée|FIFO occupé98,6%, replay fixe ~20% ; confiance moyenne pour le live|Potentiel mécanique, **pas20% promis au serveur**|`request-scheduler.ts`/point de configuration du loader et tests de budget global ; dix paires alternées au même graphe, médiane/p90, erreurs, annulation, complétude, charge serveur si observable. Refuser une meilleure médiane avec erreurs/p90 pires. Nouvelle décision avant implémentation.|
|3|Décider une cible disque réaliste distincte de la mémoire|Identité native neuve >200ms9/10 même dans le contrôle plus calme ; lecture disque ~9ms|Une micro-optimisation locale ne garantit pas200ms|Proposition d'objectif à valider, pas modification des critères de l'epic ; conserver contrôle d'identité, mesurer nouveau processus et connexions déjà disponibles séparément.|
|4|Premier rendu froid progressif explicitement partiel, si l'attente perçue reste gênante|Les données d'inventaire précèdent la longue phase relations|Améliore la perception, **pas le délai de graphe frais complet**|`loading-controller.ts`, `panel.ts`, loader si nécessaire. Tests interdisant disponibilité/compteurs complets tant que relations non prouvées ; navigation stable, panne/annulation et vraie TUI. Décision produit distincte.|
|5|Chercher une source de relations groupée seulement avec contrat/API complet vérifié|300GET dont beaucoup d'absences, mais aucun doublon ou compteur sûr identifié|Potentiel élevé seulement si une API prouve les mêmes absences/relations|Audit API ciblé puis fixtures différentielles et vrais scopes partiels ; pas de second index/service ou suppression d'une direction par défaut. Pas engagé.|

**À ne pas prioriser sur ces preuves :** réécriture du cache, cache DNS artisanal,
worker threads pour JSON, création de connexions supplémentaires, suppression du
GET d'identité ou remplacement de fetch par HTTPS/1.1 à partir de ce seul contrôle.
Le risque ou le coût dépasse le bénéfice local démontré.

Pour T05, la cible30% était5,381s depuis la référence7,687s ; il restait1,054s à
retirer des6,435s observées, soit16,4% supplémentaires du temps actuel de cette
campagne. **Ne pas combiner ce calcul avec20,1% synthétiques d'un autre graphe
pour annoncer que le résultat final serait atteint.**

## Reproduire et vérifier

```sh
# Choisir d'abord la source épinglée/manifestée ; le workspace peut avoir évolué.
# Coûte des milliers de GET : opt-in seulement, sortie neuve obligatoire.
GITEA_LOGIN=Pi-Issues node --experimental-strip-types \
  extensions/pi-work-graph/scripts/audit-loading-latency.ts --output /tmp/NOUVEL-audit.json

# Contrôles secondaires, 20 puis40GET ; sorties neuves.
GITEA_LOGIN=Pi-Issues node --experimental-strip-types \
  extensions/pi-work-graph/scripts/audit-identity-https.ts --output /tmp/NOUVEAU-https.json
GITEA_LOGIN=Pi-Issues node --experimental-strip-types \
  extensions/pi-work-graph/scripts/audit-identity-transports.ts --output /tmp/NOUVELLE-comparaison.json

cd extensions/pi-work-graph
npm test
npm run typecheck
```

Le suivi ALPN isolé appelle dix fois le mode `--sample identity` dans un répertoire
`wg151-` privé neuf ; le contrôle apparié collecte désormais le même enum ALPN.
Les événements n'exposent jamais les objets headers/request/socket dans le rapport.
Les sources du collecteur initial sont conservées ; l'enum ALPN et une garde
explicite de non-attribution des connexions parallèles ont été ajoutés ensuite,
sans rejouer la campagne initiale. Les identités mesurées étaient séquentielles ;
aucun appariement parallèle de connexion n'est utilisé dans les conclusions. Le contrôle HTTPS a ensuite reçu un
mode CLI `--sample`, sans changer sa fonction de sonde.

**158 tests et typecheck passent**, dont six nouveaux tests pour l'observateur,
les canaux natifs en HTTP loopback, les intervalles simultanés, la restauration,
la confidentialité, la dérive/partiel et les gains négatifs. Minimum Node22 et
CI non exécutés. Pas de nouvelle instrumentation TUI : les deux smokes T05 restent
antérieurs, pas une activation propriétaire de cet audit.

Autorités lues : [Undici diagnostics](https://undici.nodejs.org/api/DiagnosticsChannel),
[Node HTTPS](https://nodejs.org/api/https.html), types Node locaux et
[Swagger Gitea1.26 de l'instance](https://host.tailnet.example/swagger.v1.json).
L'incident de token T04 reste séparé ; aucune rotation réalisée par cet audit.
