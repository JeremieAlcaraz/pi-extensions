# Helper Epic Plan : lot approuvé ou opération isolée

Pour créer/synchroniser une epic et ses enfants, préférer [le lot approuvé](batch.md) : une présentation epic + outline et un accord exact couvrant les labels manquants, les créations, backlinks et writeback annoncés. Le helper batch résout parent/enfants séquentiellement et garde les contrôles du mode une clé ; il ne demande pas une approbation humaine par appel interne. Une boucle ad hoc de fingerprints n'est pas son équivalent.

## Mode une clé — compatibilité conservée

Depuis le package root, ou en résolvant scripts/epic-plan.mjs en absolu :

```sh
node scripts/epic-plan.mjs validate --dir _factory/epic-example --repo owner/main
node scripts/epic-plan.mjs sync --dir _factory/epic-example --repo owner/main --origin https://gitea.example.com --key EPIC-ROOT --writeback
# Uniquement après accord exact sur ce plan, dont writeback local :
node scripts/epic-plan.mjs sync --dir _factory/epic-example --repo owner/main --origin https://gitea.example.com --key EPIC-ROOT --writeback --apply --expected-fingerprint <SHA256-approuvé>
```

Exemples sans permission implicite. validate ne charge ni auth ni réseau ; source absente/symlink/trop grosse = refus. sync dry-run lit **tous les dépôts déclarés**, catalogues et issues open/closed paginées, puis GET précis des cibles déjà existantes. Origine/login Pi-Issues attendus ; credentials stdin via client API/curl partagé, jamais shell ni redirects. Aucun bootstrap, check de sandbox ou publication Git.

## Approbation et postflight

Empreinte liée à forge, dépôt porteur, quatre sources, clé, faits de tous les dépôts lus, opérations et **intention de writeback local**, y compris le dossier physique canonique et le fichier cible. Relecture double avant écriture ; toute divergence invalide l’accord. Dans **ce mode une clé**, un seul row par apply ; ne pas transformer cet accord isolé en chaîne ad hoc. Pour un lot déjà approuvé, `epic-batch.mjs` porte le consentement global et un ledger des effets vérifiés : seuls les IDs et effets prévus sont résolus, sans nouveau consentement par clé. Il arrête sur tout drift externe.

Clé recherchée même si issue_id vide ; ambiguïté/clé étrangère/conflit ID/titre = arrêt. ID déjà présent : jamais POST, même après 404. Clé trouvée sans ID local : reprise sans création uniquement si contenu/frame/types sont cohérents, sinon décision. GET indépendants vérifient corps/titre/labels/open/non assigné d’une création. PATCH limité titre/bloc géré avec content_version et comparaison des autres metadata. Aucun state/assignee/status/label remplacé dans une mise à jour. Exception limitée : epic ouverte, non assignée, statut unique ready (alias/casse en lecture conservés), titre/spec/parent/contexte/Related umbrella inchangés. updateScope=backlinks-only annonce uniquement le remplacement de la liste générée sous « Liens retour », patch body/content_version sans title, sans changer statut/labels. Sections ambiguës ou contenu manuel dans la liste : refus, pas d’effacement. Préfixe/suffixe du corps conservés byte-for-byte, CRLF compris. GET juste avant PATCH et postflight complet ; changement concurrent = arrêt avant écriture ou partial après mutation, jamais replay/rollback. Une révision documentaire explicite d'une issue ready ouverte/non assignée est disponible en mode une clé avec `sync --revise-ready` au dry-run et à l'apply ; l'option est liée à l'empreinte. Le titre, le parent et les lignes Related umbrella doivent rester inchangés. Seul le bloc géré est remplacé, sans déqualification ni changement de labels ; une relecture immédiatement avant PATCH et le postflight complet vérifient les autres champs. Une modification concurrente arrête l'opération, un résultat partiel ou incertain se réconcilie sans rejeu. Sans option la garde historique demeure ; les issues actives/assignées/fermées restent refusées. Pour plusieurs issues d'un même plan, utiliser le mode batch `--revise-keys` documenté dans batch.md ; il ne crée ni issue ni label et n'effectue pas de writeback.

Les retours parents sont de préférence complétés avant qualification ; leur maintenance ultérieure sur une epic ready passe par l’exception backlinks-only, sans déqualifier. Si elle est déjà annoncée dans le lot approuvé, aucune nouvelle question ; hors de ce lot, nouvelle approbation. Adoption de corps legacy sans cadre ou changement de labels existants : opération distincte, non automatisée. Le helper expose qualificationDrift et ne certifie pas une qualification produit ni la langue du texte.

## Proposition de configuration Work Graph

Lire [la procédure umbrella](umbrella.md#proposition-work-graph-à-la-revue) avant la revue d'un lot multi-repos. Présenter les seuls dépôts du lot et le diff de `.pi/work-graph.json`, préserver les réglages existants et obtenir l'accord exact sur cette écriture locale. Aucune écriture au chargement, validate ou sync dry-run. L'option `--writeback` des helpers reste limitée aux bindings Factory ; la configuration est une étape locale explicitement approuvée, relue avant/après, sans replay Gitea ni activation Pi.

## Writeback local

Sans --writeback : résultat verified inclut la proposition de table, **pas d’écriture disque**. Avec --writeback au dry-run ET apply : seulement issue_id/url/state de la clé confirmée ; mode ordinaire conservé, autres lignes/fichiers intactes. Receipt genuine du même processus, lié à l’empreinte, relu par GET précis avant écriture locale ; destination canonique liée au plan, pas interchangeable avec un autre dossier identique.  JSON sauvegardé/forgé ou receipt modifié ne vaut pas preuve pour applyWriteback.

Lock coopératif créé exclusivement, quatre sources relues, temporaire local écrit/fsync puis rename et GET fichier. Source concurrente/symlink/lock existant = refus ; ne jamais effacer le lock d’un autre acteur ; identité/nonce du lock relus avant rename et cleanup. Pas de transaction avec la forge, de verrou d’éditeur distribué, de garantie CAS absolue contre un acteur non coopérant entre dernier check et rename, ni de promesse de durabilité du répertoire/NFS. Node documente les limites du flag exclusif sur certains FS réseau ; utiliser un checkout local.

Writeback échoué après remote verified : résultat partial indique remoteOutcome, binding et reconcileOnly, code de sortie 1. Ne pas rejouer POST. Demander nouvelle réconciliation/dry-run et approbation ; index/reprise restent des éditions humaines séparées, pas des side effects cachés.

## Archive

```sh
node scripts/epic-plan.mjs archive-check --dir _factory/epic-example --repo owner/main --origin https://gitea.example.com --global-criteria-accepted
```

Seulement après acceptation humaine des critères globaux et statut local done. Toutes les issues **déclarées** doivent être liées, scoped, avec clé/types/parent cohérents, closed et unique done. closed seul ne prouve pas succès. archive-check est uniquement un garde/plan : ne ferme pas un parent, ne déplace rien, n’écrit pas archived/index. Un move vers _factory/_archive et l’entrée historique demandent accord séparé après relecture des faits/empreinte. La complétude des enfants hors plan/repos déclarés n’est pas prouvée par ce garde ; contrôler le périmètre humainement.

## Résultats et preuves

HTTP 4xx hors 408 avant succès : rejected ; timeout/408/5xx/receipt absent après mutation : unknown ; succès suivi d’un conflit/rejet/GET divergent : partial. Aucun retry/rollback. Les limites de pagination/permission bloquent le plan, pas une permission de supposer absence d’issue.

Sources consultées : Swagger réel Gitea 1.26.0 (CreateIssueOption labels/closed/assignees, EditIssueOption content_version), contrat Work Graph v1 et [Node 22 fs](https://nodejs.org/docs/latest-v22.x/api/fs.html) (open wx, writeFile, sync, rename). Tests mocks/fixtures locaux ; ni smoke legacy path-hardcodé ni commande sandbox réelle. Les recettes API/TUI réelles restent en #136/#138.
