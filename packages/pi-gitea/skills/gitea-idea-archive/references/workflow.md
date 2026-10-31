# Lot, consentement et parcours API/curl

`../../../scripts/idea-archive.mjs` expose `createArchive({auth,repo,transport,...pagination})`, puis `suggest`, `archive`, `promote`. La CLI impose origine/repo/fichier, auth `Pi-Issues` avec le socle partagé ; aucune interpolation shell, token en argv/stdout, changement du défaut Tea, Git wiki clone/push ou mode legacy de repli.

Depuis `packages/pi-gitea` :

```sh
node scripts/idea-archive.mjs suggest --origin https://forge.example --repo owner/repo --file suggestion.json
node scripts/idea-archive.mjs archive --origin https://forge.example --repo owner/repo --file lot.json
# Seulement après approbation explicite du plan exact :
node scripts/idea-archive.mjs archive --origin https://forge.example --repo owner/repo --file lot.json --apply --expected-fingerprint <SHA256>
```

Exemples, pas commandes à exécuter sur un backlog réel. `suggest` n’accepte jamais apply. `archive` et `promote` sont read-only par défaut. L’empreinte garde les métadonnées complètes du dépôt avant apply ; pendant l’opération, la garde wiki compare les pages et la politique stable (ID/dépôt/owner, confidentialité, wiki, archivage et permissions), pas les compteurs/activity timestamps modifiés par nos propres écritures. Un changement d’identité ou de droits reste bloquant.

Le fichier contient des intentions, pas des snapshots d’issues à éditer : modifier synthèse/motif/questions/critères requiert un nouveau plan et accord. L’empreinte lie intentions, origine/repo, contenu préservé, faits distants et catalogue wiki. Si un fait change : `APPROVED_PLAN_CHANGED`/`FACTS_CHANGED`, sans mutation.

## Ordre d’application

1. Lire repo writable/wiki enabled non archivé, catalogue paginé et chaque détail wiki, sources/commentaires/timeline/dépendances/blocages complets. Évaluer chaque numéro ; un refus bloque le lot entier.
2. Relire les mêmes faits avant apply ; avant chaque mutation relire le catalogue et les faits de toutes les sources, puis la racine directement avant écriture d’issue.
3. Créer les pages manquantes seulement ; GET indépendant de contenu/title/URL et relecture de catalogue, conservation des autres pages.
4. Ajouter/vérifier les liens scoped dans Ideas sans modifier les bytes custom, puis vérifier **toutes les pages du lot et l’index**.
5. Créer le commentaire scoped s’il manque, GET par ID/body/URL et liste recontrôlée ; retirer uniquement les labels `status:`/`status/` approuvés de cette source, sans ajouter done ; PATCH `state:closed` seulement, puis GET des champs/business labels/discussion.
6. Relire sources/catalogue, vérifier closed sans status ; retour `outcome:verified`. Une source déjà fermée ne donne noop que si la conservation et le commentaire exact sont cohérents.

Le plan affiche la page complète avec snapshot, labels à retirer, action de commentaire/fermeture, page existante et index initial. Une nouvelle URL wiki n’est pas devinée : le serveur fournit le slug, validé strictement dans ce dépôt, puis le lien d’index/commentaire est dérivé de ce receipt relu. Il n’y a pas d’approbation recalculée entre étapes.

Limites : 20 issues, entrée JSON 64 KiB, 200 pages wiki, 1 Mo par page décodée, 1000 commentaires par source, 2000 événements timeline ; pagination/limites supplémentaires du client commun. Toute lecture trop grande/incomplète/malformée bloque, elle n’est pas tronquée puis comptée réussie. La sortie contient les données privées du repo : conserver le plan localement avec permissions adaptées, ne pas le publier hors scope.
