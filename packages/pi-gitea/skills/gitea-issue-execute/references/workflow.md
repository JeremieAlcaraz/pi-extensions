# Workflow API/curl, une opération à la fois

Le [helper](../../../scripts/issue-execute.mjs) réutilise `api.mjs` (auth Pi-Issues, curl sans shell, secret/payload stdin, réponses bornées). Syntaxe commune :

```sh
node scripts/issue-execute.mjs pick --origin https://forge.example --repo owner/repo
node scripts/issue-execute.mjs context --origin https://forge.example --repo owner/repo --issue 42
node scripts/issue-execute.mjs claim --origin https://forge.example --repo owner/repo --issue 42 --file operation.json
```

Les commandes se lancent depuis la racine du package ; les noms et numéros sont des exemples, pas des cibles préautorisées. Adapter `operation.json` selon le [modèle claim](../assets/claim.json). Vérifier l’acteur autorisé et le login, sans montrer de secret. Aucun défaut de dépôt/origine. Scopes cross-repo et mapping legacy explicitement validés sont transmis identiquement au plan et à l’apply.

Le dry-run affiche forge/dépôt/issue, opérations exactes et fingerprint. Pour `claim`, `review`, `blocked` et `resume` dans le périmètre d’un travail autorisé, vérifier ce plan puis ajouter **la même** `--apply --expected-fingerprint <SHA256>` à la même invocation, sans demander une approbation supplémentaire. Le commentaire requis est limité au suivi de l’issue. La clôture exige une acceptation explicite distincte selon le skill. En cas de conflit, relire les faits avant tout nouveau plan ; ne pas fabriquer de fingerprint ni rejouer une opération uncertain.

| Action | Précondition | Effet |
|---|---|---|
| claim | ouverte, unique ready, aucune assignation, qualifications connues et prérequis réussis | assignation explicite, status:in-progress, commentaire /prendre |
| report | ouverte, in-progress/review/blocked/paused, acteur seul assigné | commentaire /rapport uniquement |
| review | ouverte/in-progress, acteur seul assigné, prérequis réussis, preuves | status:review et commentaire |
| blocked | ouverte/in-progress ou review, acteur seul assigné, raison | status:blocked et commentaire |
| resume | ouverte/blocked ou paused, acteur seul assigné, résolution/prérequis réussis | status:in-progress et commentaire |
| close | ouverte/review, acteur seul assigné, acceptation/preuves/politique PR/prérequis réussis | status:done, commentaire, closed |

### Références du propre commentaire vers les prérequis

Le dry-run annonce `dependencyReferenceEffects` uniquement pour les prérequis natifs effectivement cités dans le commentaire rendu, dans les dépôts déjà autorisés. Baselines de timeline liées à l'empreinte ; une dérive avant apply refuse sans écrire. Après le commentaire relu exactement, seul `updated_at` du prérequis peut changer : preuve d'un unique `comment_ref` exact (acteur, source, cible, ID/URL du commentaire, action none, dates), aucun autre champ métier changé, aucune régression temporelle. Les anciennes lignes restent intactes ; seule la projection actuelle title/body/updated_at/content_version de notre source vérifiée peut être actualisée. Même seconde : preuve d'événement toujours exigée. Aucun élargissement de scope, suppression globale de timestamps ni rejeu d'une opération partial. Les reçus `dependencyReferenceReceipts` ne sont retournés qu'après postflight complet.

Les erreurs Execute exposent aussi `diagnostic.stage` et `diagnostic.component` : identifiants statiques bornés, jamais données/valeurs/messages serveur. La correction ne requalifie pas rétroactivement un ancien reçu partial.

Toutes les transitions vérifient les faits natifs. report/blocked peuvent documenter un prérequis désormais non réussi ; leurs lectures doivent toutefois être complètes et sans cycle. Si la forge ne permet plus ces lectures, arrêter le helper et demander une décision de réconciliation, sans contournement implicite.

Avant le dry-run, créer et relire sans nouvelle confirmation les labels nécessaires manquants du catalogue fermé des [conventions communes](../../../references/conventions.md#labels-manquants--autorisation-permanente-du-propriétaire). C'est une préparation distincte ; le helper exige toujours que les labels cibles canoniques existent. Aucun label inventé ni bootstrap à la lecture. Ajouter puis retirer les anciens statuts un par un ; tous les labels métier, titre/body/assignees non visés restent conservés. Avant **chaque** écriture : relire issue, dépendances, labels, commentaires et PR éventuelle, puis GET immédiat de l’issue. Après chaque écriture : relire et comparer l’effet exact, métadonnées serveur admises explicitement ; après l’ensemble, relecture finale indépendante. Chaque GET de l’issue racine effectué pendant les parcours de dépendances doit correspondre au snapshot attendu ; refaire également un dernier GET après les vérifications finales. Une divergence observée ne peut pas être ignorée au motif qu’une lecture antérieure était conforme. Le helper refuse un delta serveur inattendu, même avec HTTP 2xx. Labels/focus ne sont pas proclamés depuis un texte de sortie.

Les clés `<!-- pi-gitea-execute:key -->` sont durables et scoped par issue. Une répétition avec corps exact et état final confirmé retourne no-op, sans nouveau commentaire. Une clé déjà consommée dont l’état final n’est plus confirmé est refusée par `OPERATION_ALREADY_USED` avant toute écriture : nouveau cycle de claim/reprise/clôture = nouvelle clé et nouveau reçu, pas réutilisation d’un commentaire historique. Clés/corps divergents ou doubles refusés. Après étape partielle, **aucun repair/retry automatique**, même si le commentaire manque. Un commentaire existant n’autorise ni de récupérer une issue assignée à autrui, ni de sauter une transition.

La garde busy est locale à une instance : aucune atomicité serveur, verrou inter-agents ou unicité globale des commentaires n’est garantie. Un autre écrivain peut agir entre le dernier GET et la requête ; le postflight détecte les divergences observables, pas toute histoire concurrente. Ne pas promettre CAS d’assignation, compensation ou reprise magique. Une transition peut rester partielle (assignation seule, deux labels, commentaire sans fermeture) : expliciter le reçu/faits et obtenir une nouvelle décision.
