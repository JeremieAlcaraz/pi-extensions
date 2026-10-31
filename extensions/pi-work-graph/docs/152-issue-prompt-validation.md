# Validation #152 — prompt de rappel depuis WorkGraph

Date : 16 octobre 2026. Issue : `jeremiealcaraz/agents#152`.

## Livraison locale

- Source unique : `prompts/issue.md`, texte exact fourni par Jérémie, variable `$1`.
- **P** résout la vraie référence qualifiée, lit le template, ferme/dispose l’overlay puis remplit l’éditeur sans envoi.
- Contrôles avant/après lecture et après fermeture : brouillon préservé, aucun écrasement tardif, mode shell/custom editor non attesté refusé.
- Powerline expose seulement une capacité synchrone `canInsertPrompt()` sur sa factory existante. Aucune lecture de champ privé, remplacement d’éditeur, bascule automatique du mode Bash, nouvelle dépendance ou modification de configuration.
- O/C et les contrôles de fermeture restent inchangés. La recherche et la confirmation consomment P sans préparer de prompt. Ctrl+C annule une préparation encore en attente.
- Le renderer est volontairement borné à `$1` ; template absent/invalide refusé, sans fallback divergent.

## Vérifications

Depuis la racine `agents` :

```sh
npm --prefix extensions/pi-work-graph run typecheck
npm --prefix extensions/pi-work-graph test
npm --prefix extensions/pi-powerline-footer test
(cd extensions/pi-work-graph && npm pack --dry-run)
python3 extensions/pi-work-graph/scripts/verify-issue-prompt.py /tmp/preuve-152-neuve.json
git diff --check
```

Résultats : **164/164 tests WorkGraph**, **5/5 tests Powerline**, typecheck et pack dry-run réussis. Les sept tests ajoutés couvrent le texte exact, les références multi-repos et invalides, les brouillons y compris espaces, les modes shell/éditeur inconnu/garde en erreur, la sélection arbre/dépendance/graphe, le single-flight, recherche/confirmation, annulation, disposition avant insertion et changements de brouillon/mode à la fermeture.

## Recette du vrai Pi et du vrai Powerline

Pi installé **1.1.0**, PTY 110×40. Collecteur reproductible : `scripts/verify-issue-prompt.py`. Preuve bornée : [152-issue-prompt-pty.json](152-issue-prompt-pty.json). Aucun transcript terminal brut sauvegardé.

**Toutes les assertions passent :**

1. `/issue` découvert par Pi comme template natif depuis le vrai fichier.
2. Factory Powerline présente et mode prompt attesté.
3. Ouverture du panneau, P, puis texte complet dans l’éditeur.
4. Saisie « ajout » à la suite : focus revenu et texte éditable.
5. Réouverture au-dessus d’un brouillon : P refuse et conserve le brouillon.
6. Activation réelle du mode Bash sans exécuter de commande métier ; P refuse et laisse l’éditeur vide en mode shell.
7. Sortie explicite du mode Bash, réouverture et deuxième insertion réussie.
8. Aucun démarrage de modèle observé, aucune requête Gitea dans ce collecteur.

L’acquisition du graphe est **synthétique** et les lectures Git du WorkGraph testé refusées avant réseau ; le panneau, les touches, le cycle overlay, Powerline et le template sont réels. Ce test ne certifie ni une API Gitea distante, ni un claim, ni le rechargement de la session propriétaire actuelle. Les tests de chargement existants restent indépendants.

Premier passage PTY `/tmp/work-graph-152-real-pi-pty-01.json` réussi sur insertion/édition/brouillon/shell/réouverture ; second passage ajoute la découverte native du template et est la preuve conservée. Une première version du test unitaire d’annulation utilisait Échap pendant une action busy ; corrigée pour employer Ctrl+C, chemin d’annulation réellement offert, sans affaiblir la garde des écritures C.

## Isolation et statut

Modifications de performance/latence déjà présentes préservées ; le README partagé n’est modifié que par ajouts ciblés. Aucun commit, push, clôture ou rechargement de la session propriétaire. Livraison locale pour revue ; acceptance explicite requise avant clôture.

Empreintes SHA-256 de la livraison initiale (avant le correctif pi-vim ci-dessous) :

```text
7f21dadbc457e696007d3718663e526b74ee3a38d61b622cb0b2f8f19e9fbb03  prompts/issue.md
2ca8ea595f5b6d051a8d13497996c5c94a5bc6c4fe2445c41786843ad2015f66  extensions/pi-work-graph/index.ts
95cc9171a4891f779695b91f88facda43c8742596f67d5fcad845d7a92b07489  extensions/pi-work-graph/src/panel.ts
13cd012e62bf2e45b69abf062046496e4a46cdedec19f024e60ac610f4719c86  extensions/pi-work-graph/src/issue-prompt.ts
6235aff870f9d12f23d43c2494832950370a6136fcea8d690eb8b934bd1e272b  extensions/pi-powerline-footer/index.ts
1eaf1f9a282b301a9240e0bde3b91c87aa1ca6add240ba327e32ff099e1010f2  extensions/pi-work-graph/tests/issue-prompt.test.ts
5e61ff4b2898b16a72afa00c70e9bd62d39ee9a8f1ca5a8b95a503dc44075555  extensions/pi-work-graph/scripts/verify-issue-prompt.py
```

## Correctif après retour propriétaire — compatibilité pi-vim

Le premier test isolait Powerline alors que le harness déclare également `packages/pi-vim`. pi-vim installe sa propre factory au démarrage : si elle succède à Powerline, elle ne portait pas la capacité `canInsertPrompt` et WorkGraph refusait le mode prompt comme un éditeur inconnu. Le message initial confondait ce cas avec le mode shell. La validation initiale était donc insuffisante pour cette combinaison d’extensions.

Correctif : la factory pi-vim atteste son éditeur de prompt et propage la capacité dynamique de la factory précédente. Sans prédécesseur, elle est compatible ; un prédécesseur inconnu reste refusé. Un mode Bash Powerline actif reste refusé, sans écrasement, changement de mode ou lecture privée. Un accès optionnel typé conserve la compatibilité avec les anciens peer types de pi-vim. Le message WorkGraph distingue maintenant absence de capacité et refus du mode shell.

Trois tests ajoutés à pi-vim : attestation sans Powerline, propagation du passage prompt → shell → prompt, et refus du prédécesseur inconnu. **505/505 tests pi-vim**, **164/164 tests WorkGraph**, typechecks des deux packages et `git diff --check` réussis. Un contrôle Biome ciblé signale aussi des problèmes de format/imports préexistants dans pi-vim ; aucun reformatage global hors scope effectué.

Le collecteur accepte désormais `--vim` et installe les deux vraies extensions. Recettes finales :

- [152-issue-prompt-vim-pty.json](152-issue-prompt-vim-pty.json) : vrai Pi, Powerline puis pi-vim, dix assertions réussies.
- [152-issue-prompt-powerline-pty-fix.json](152-issue-prompt-powerline-pty-fix.json) : non-régression Powerline seul, dix assertions réussies.

Les deux recettes vérifient texte intégral éditable, brouillon conservé, refus en mode Bash et réouverture. Toujours graphe synthétique, zéro requête Gitea et zéro démarrage de modèle. Elles ne constituent pas un rechargement de la session propriétaire. Les preuves initiales restent conservées.
