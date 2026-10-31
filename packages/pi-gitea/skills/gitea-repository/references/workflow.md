# Parcours dépôt : lire, proposer, autoriser, vérifier

## Sources vérifiées — 11 octobre 2026

- [Tea officiel](https://about.gitea.com/products/tea/) ; [référence upstream](https://gitea.com/gitea/tea/src/branch/main/docs/CLI.md) (redirigeait vers login au moment de cette lecture).
- Aide **du binaire installé** : lien Homebrew vers Tea **0.11.1** ; `tea --version` indique `development`, Go 1.25.3 (ne pas confondre avec la dernière version upstream). `tea repos create --help` expose `--name`, `--owner`, `--private`, `--login`, `--init` et `--branch` (branche personnalisée liée à init). Sans `--private`, la valeur par défaut est false.
- `tea repos --help` confirme la consultation par `tea repos owner/repo --login Pi-Issues --output json`. `tea repos details` n’existe pas dans cette installation ; `whoami` ne propose pas de flag login. Ne pas inventer ces commandes ni changer le login par défaut pour les faire marcher.
- [Swagger de l’instance](https://host.tailnet.example/swagger.v1.json), Gitea 1.26.0, relu : `GET /api/v1/user` (Get the authenticated user), `GET /api/v1/repos/{owner}/{repo}` et champs Repository `private`, `empty`, `full_name`, `default_branch`, `ssh_url`, `clone_url`, `permissions` confirmés. Les mutations de dépôt utilisent Tea/Git, pas les endpoints d’issues.
- [Git push officiel](https://git-scm.com/docs/git-push) et [Git branch officiel](https://git-scm.com/docs/git-branch), relus pour la correction P2 : la source d’un refspec peut être un OID ; le tracking concerne une branche locale et `branch --set-upstream-to` permet sa configuration séparée avec nom de branche explicite.
- Pi : docs locales `skills.md` et `packages.md`, runtime 1.1.0 ; T08 (#135) déclare six fichiers SKILL précis dans le manifeste, sans extension ni hook.

## Collecter les faits, pas des suppositions

Utiliser l’auth du login **Pi-Issues** pour la même origine attendue que Tea. Ne pas substituer une paire d’environnement différente à la config Tea. Un `GITEA_CONFIG_PATH` alternatif utilisé par le client API n’est pas automatiquement utilisé par Tea : vérifier la même config effective, sinon arrêter. Pour le dépôt personnel, vérifier que `/user.login` égale l’owner attendu, puis omettre `--owner` à la création ; ce n’est pas un fallback après échec. Le flag owner est réservé à une organisation dont la procédure de droits serait validée séparément. Les primitives `loadAuth` et `curlTransport` sont dans `../../../scripts/api.mjs` depuis cette référence : résoudre l’auth avec `loadAuth({expectedOrigin, login: 'Pi-Issues', env: {}, configPath: cheminTeaEffectifVerifie})` pour ne pas lire une paire d’environnement différente. Le chemin est celui dont la lecture par Tea a été vérifiée, pas un nouveau défaut arbitraire. Token en mémoire/stdin, jamais argv, sorties ou snapshot. Un read API `/user` avec cette auth établit `loginUser` ; le seul nom du login Tea n’établit pas l’identité. Lire les champs nécessaires, pas la configuration ni une réponse personnelle entière dans les preuves.

Lire le dépôt avec `createClient({auth,repo}).request('GET', client.base)` ; mapper seulement une lecture 404 du dépôt ciblé, après vérification de l’identité et des droits attendus, à `absent`. Si l’absence reste ambiguë (permissions), arrêter. Pour un dépôt présent : vérifier `full_name`, `private`, `empty`, `default_branch`, URL clone approuvée et permissions ; ne jamais transformer un dépôt public existant en privé implicitement.

Dans le dossier local choisi, commandes **de lecture** :

```sh
git rev-parse --show-toplevel
git rev-parse --is-bare-repository
git status --porcelain=v1 --untracked-files=all
git symbolic-ref --quiet --short HEAD
git rev-parse HEAD
git config --get-all remote.origin.url
git remote get-url --all --push origin
```

Une sortie non nulle de `symbolic-ref` signifie branche détachée ou état à clarifier, pas « main par défaut ». Distinguer origin absent de lecture échouée. Refuser plusieurs URLs de fetch/push, les secrets en URL et les rewrite `url.*.insteadOf` / `pushInsteadOf` applicables : le helper ne les découvre pas. Vérifier aussi `remote.origin.push`/mirror et les réglages/alias SSH inhabituels ; aucun endpoint effectif différent de celui approuvé. Ne pas modifier des réglages globaux pour contourner le refus.

`git ls-remote --heads <URL approuvée> refs/heads/<branche>` lit la branche exacte. Un exit non nul n’est pas un dépôt vide ; le champ `branchHead` doit provenir d’une lecture réussie. Vérifier les autres branches pour établir l’absence d’historique avant une première publication. Pour une URL SSH, vérifier l’hôte/port/user renvoyés par la forge et la configuration SSH locale ; le hostname seul n’est pas une preuve de forge.

## Snapshot du planificateur

Exemple **synthétique**, remplacer les faits par des lectures réelles et ne pas utiliser ces valeurs pour une écriture :

```json
{
  "forge": "https://forge.example",
  "repo": "owner/sample",
  "loginUser": "owner",
  "targetRemote": "git@forge.example:owner/sample.git",
  "local": {
    "initialized": true,
    "bare": false,
    "dirty": false,
    "branch": "main",
    "head": "1111111111111111111111111111111111111111",
    "fetchUrl": null,
    "pushUrls": []
  },
  "remote": { "state": "absent" }
}
```

Pour `present`, remplacer le seul objet `remote` par les champs `state`, `fullName`, `private`, `empty`, `defaultBranch`, `branchHead` (null si réellement vide, sinon OID). Aucun secret ni body API. Le helper accepte HTTPS ou SSH sur le hostname de la forge ; les hôtes SSH alternatifs/alias exigent un adaptateur validé, pas un changement silencieux d’origine. Les URLs locales doivent être identiques à la cible approuvée : même des écritures équivalentes ne sont pas réconciliées automatiquement.

Le JSON est une **déclaration de faits**, pas une preuve d’authentification ni de permission. L’empreinte lie ces faits, pas l’approbation humaine ; elle change avec HEAD ou le scope. Pas de commandes d’écriture exécutées par le helper, pas de garantie atomique inter-agents. Conserver le plan approuvé, notamment `approvedCommit` (OID intégral) et `branch`, et relire les faits avant chaque action manuelle. Le refspec source reste cet OID même si HEAD change après la dernière lecture ; ne jamais reconstruire la commande avec HEAD. Cette protection n’est pas une garantie atomique sur les réglages d’origin ou l’état distant.

## Étapes et postflight

| Stage | Unique action proposée | Vérification / suite |
|---|---|---|
| `create` | `tea repos create --login=Pi-Issues --name=<nom> --private` après correspondance owner = identité authentifiée ; sans init distant | Relire full_name/private/droits/URL/default_branch ; refaire un snapshot `present`. Si branche divergente : arrêter, pas de renommage implicite |
| `attach` | `git remote add origin <URL exacte>` ; jamais remove/set-url | Relire URL unique fetch/push ; HEAD/worktree inchangés ; replanifier |
| `first-push` | `git push --porcelain origin <approvedCommit>:refs/heads/<branch>` ; jamais force, ni `-u` implicite | Re-vérifier branche distante vide et endpoint juste avant ; après push comparer OID distant de la branche exacte au `approvedCommit` conservé, origine, visibilité et default_branch ; ne pas comparer au HEAD courant |
| `already-published` | Aucune | Identité/visibilité/origin/branche/OID tous déjà vérifiés |

### Tracking séparé, après publication vérifiée

Le push d’un OID ne doit pas promettre le tracking automatique d’une branche locale via `-u`. Après postflight réussi, proposer séparément `git branch --set-upstream-to=origin/<branch> <branch>` avec accord explicite : utiliser le nom de branche du plan, jamais la branche courante implicite. Relire la branche locale (OID toujours égal à `approvedCommit`), la cible distante et `refs/remotes/origin/<branch>` (OID égal au commit approuvé), ainsi que tout upstream existant. S’il existe déjà un upstream différent, ou si HEAD/branche/config a changé, arrêter et demander une décision, sans écraser son travail. Si la ref de tracking manque, ne pas prétendre que le tracking est prêt : une récupération ciblée demande sa propre validation, sans fetch implicite. Après configuration, relire `branch.<branch>.remote` et `branch.<branch>.merge` ; ils doivent désigner origin et `refs/heads/<branch>`. Cette étape n’est pas une action supplémentaire automatique du helper.

Le premier commit local est une étape séparée : initialiser un nouveau dossier avec la branche **approuvée**, examiner la liste des fichiers et le diff staged, puis commiter seulement les fichiers validés. Ni la création du dépôt ni le helper n’autorise automatiquement ce commit/push. Un dépôt non vide dont la branche diffère de HEAD exige le workflow Git ordinaire validé, pas ce helper de première publication.

En cas de résultat inconnu : lire la forge et la branche exacte, rapporter confirmé/inconnu, attendre une décision si des écritures restent nécessaires. Ne pas rejouer la création, pousser en force, changer l’owner ou supprimer un dépôt pour retrouver un état supposé initial.
