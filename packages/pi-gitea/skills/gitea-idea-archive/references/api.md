# Surface API vérifiée

Schéma primaire de l’instance lu au début T07 : `https://host.tailnet.example/swagger.v1.json`, Gitea **1.26.0**. Garder cette version/périmètre dans les preuves ; relire le schéma primaire lors de changement de forge/version. Pas de suppositions sur les URLs wiki ni endpoint de Git push wiki.

- `GET /repos/{owner}/{repo}` : identité `full_name`, `has_wiki`, `archived`, `permissions.push`.
- `GET /repos/{owner}/{repo}/wiki/pages` : pagination `page`/`limit`, `WikiPageMetaData` (title/sub_url/html_url/last_commit).
- `GET /repos/{owner}/{repo}/wiki/page/{pageName}` : `WikiPage`, `content_base64`, `last_commit`, `commit_count`.
- `POST /repos/{owner}/{repo}/wiki/new`, `PATCH /repos/{owner}/{repo}/wiki/page/{pageName}` : `CreateWikiPageOptions` avec `title`, `content_base64` UTF-8, `message`. Pas de paramètre de commit/CAS dans ce schéma.
- `GET /repos/{owner}/{repo}/issues/{index}` et `/comments` ; commentaires non paginés selon le schéma. GET du receipt `/repos/{owner}/{repo}/issues/comments/{id}`, `issue_url` web **ou** API scoped seulement.
- `GET /repos/{owner}/{repo}/issues/{index}/timeline`, `/dependencies`, `/blocks` : lectures paginées et refus en présence d’association d’exécution. Timeline inclut `pull_request_url`, `ref_issue`, `ref_commit_sha`, `review_id`, `type` ; pas un scan textuel suffisant pour prouver l’absence de PR externe.
- `POST .../issues/{index}/comments`, `DELETE .../issues/{index}/labels/{id}`, `PATCH .../issues/{index}` avec `state:closed` seulement. Aucune création de label ni mutation de titre/body/assignees.

Le 404 **initial** de `wiki/pages` ne signifie vide qu’après lecture d’un repo exact, wiki enabled/non archivé et permission push vérifiée. Un 404 d’une autre page/détail, lecture tronquée ou catalogue inaccessible ne devient jamais silencieusement vide. Ce garde ne remplace pas une preuve de permissions serveur ; les écritures peuvent encore être refusées, et source/commentaires restent alors intacts tant que le wiki n’est pas vérifié.

Profil API explicite `createArchive({auth,repo,wikiDisplayAlias:"https://ALIAS_EXACT",transport})` : alias **documentaire** unique HTTPS/origin-only, lié aux empreintes archive/promotion. `html_url` doit rester exactement forge ou alias + repo déclaré + `/wiki/` + slug vérifié ; userinfo, query, fragment, autre repo/chemin/hôte refusés. Aucun endpoint, token ou redirect n'est choisi depuis cette URL : les requêtes restent exclusivement sur `auth.origin`. Sans option, le garde forge-only reste strict ; CLI sans option d'alias implicite. Un profil d'alias ne donne pas le droit de modifier AppURL côté serveur ni d'adopter une page conflictuelle. Le runner T09 déclare uniquement l'alias documentaire fixe `https://host.tailnet.example` du sandbox déjà vérifié.

Base64 strict/canonical UTF-8 et tailles bornées, pas de réponse malformée convertie en liste vide. Auth commune : credential uniquement via curl stdin ; zéro redirect, erreurs redacted. Aucun endpoint n’est choisi depuis `html_url`/`issue_url` d’un receipt.
