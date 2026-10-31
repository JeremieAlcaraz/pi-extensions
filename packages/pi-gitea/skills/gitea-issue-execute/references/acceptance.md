# Preuve, livraison et reprise

## Preuves et acceptation

review/close exigent une liste non vide `evidence` (commandes/résultats, chemins de rapports, commit/références vérifiées selon le workflow). La revue n’est pas l’acceptation. La clôture requiert `acceptance.by` et `acceptance.reference` documentant une **demande réelle distincte** de la livraison pour revue. Le helper valide la structure et lie les déclarations au plan ; il ne peut prouver l’auteur d’un message humain, la pertinence des tests ou le consentement par cryptographie. Le skill doit relire/vérifier ces preuves ; ne pas recopier les valeurs d’un [template](../assets/close.json) comme faits.

Lorsqu’une publication est prévue : commit scoped, push puis vérification de l’OID distant avant fermeture ; suivi Factory de clôture publié séparément après confirmed closed/done. Ces commandes Git ne font pas partie du helper Execute et ne sont jamais automatiquement autorisées par un claim/review/close. Publication déléguée à Repository selon son scope.

Politique PR **explicite**, jamais déduite de l’absence de lien : `pr.required=true` exige numéro positif dans le dépôt de l’issue, GET `/pulls/N`, exact URL/numéro/base repo, closed, merged=true, draft=false et merge_commit_sha sous forme de chaîne hexadécimale complète (40 ou 64 caractères, sans blancs), relus avant chaque étape. Objet/tableau/nombre, chaîne vide/blanche/non hexadécimale ou SHA abrégé sont refusés avant écriture. `pr.required=false` exige un motif réellement approuvé par le propriétaire (ex. livraison directe main acceptée). Le helper ne déduit pas toutes les règles externes du dépôt, n’infère pas une association PR depuis une mention libre et ne merge rien. Vérifier la PR effectivement acceptée pour cette issue avant approval du diff.

Gitea 1.26 peut mettre à jour la PR à cause de la mention `PR : #N` du **propre commentaire de clôture**. Les plans PR-required non-noop lient une baseline timeline et annoncent `prReferenceEffects` (acteur, ownCommentOnly, timestampsOnly, preuve timeline obligatoire). Après relecture exacte du reçu/commentaire, seule la date PR peut être reconnue : unique nouvel `comment_ref`, acteur déclaré, source issue/repo/ID/URL exacts, ID et URL du commentaire vérifié, action none, dates de l'événement égales à la date PR, anciennes lignes préservées. Le receiver `issue_url` vide de Gitea 1.26 n'est accepté que dans la timeline du numéro de PR déjà validé ; sinon URL receiver exacte obligatoire. SHA/state/base/head/autres champs, autre événement ou source refusent et restent partial, avant state closed. Une date identique au précédent snapshot est possible (résolution temporelle) mais jamais antérieure. La timeline initiale vide n'admet que HTTP200/littéral JSONnull sur cette PR merged/scoped validée ; erreurs/204/body vide/malformé refusés. Aucun retry/normalisation générale des timestamps et aucun replay des anciennes tentatives partial.

Fermer un enfant ne ferme pas une epic/umbrella. Execute refuse les containers ; Epic Plan gère les décisions globales séparément. Aucun compte de tâches ou fin de tour/commit/push n’est une acceptation.

## Résultats et arrêt

- verified : étape complète relue, statut unique/assignation/contenu attendu conservés, commentaire scoped exact confirmé ; noop possible seulement avec marqueur exact et état final déjà confirmé.
- not-attempted/rejected : mutation non tentée ou rejet explicite ; refaire l’analyse, pas retry automatique.
- unknown : transport/5xx/timeout/réponse de mutation invalide, reçu de commentaire inconnu ; ne pas supposer succès/échec.
- partial : au moins une écriture accusée puis lecture/rejet/postflight divergent ; ne pas rollback.

Reprendre par **lectures seulement** : issue, labels, assignees, commentaires et IDs exacts, dépendances, PR. Un plan de mutation qui manque encore doit être expliqué et nouvellement approuvé ; les états mixtes sont volontairement refusés par Execute, à réconcilier avec les primitives dédiées après décision, pas par re-claim aveugle. Les clés ne constituent pas un verrou : inspecter les doublons plutôt que les supprimer automatiquement.

Ne pas déclencher install/reload/déploiement, migration globale, sandbox métier ou tâche suivante. Les recettes natives API/TUI #136/#138 restent séparées ; des mocks verts ne prouvent pas un workflow distant certifié.
