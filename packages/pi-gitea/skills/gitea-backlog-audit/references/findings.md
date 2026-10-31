# Constats, score et relais Author

## Entrée du classeur

Tableau JSON de 0 à 20 constats, sans extrait de code, body HTTP, secret ou credential. Exemple synthétique :

```json
[
  {
    "id": "pagination",
    "title": "[BUG] Preserve the second page of results",
    "category": "performance",
    "evidence": [{"path": "src/list.mjs", "line": 3}],
    "verification": {"status": "verified", "reason": "Reproduction locale isolée : page attendue non vide, résultat vide."},
    "scores": {"impact": 7, "confidence": 9, "ease": 8},
    "aligned": true,
    "alignmentReason": "Le parcours paginé est le focus confirmé."
  }
]
```

Catégories : `debt`, `architecture`, `performance`, `security`, `product`. Statut de vérification : `verified`, `hypothesis`, `dismissed`. Le classeur ne prouve pas ces statuts : il exige une déclaration de vérification justifiée et trie seulement les `verified`. Une valeur falsifiée dans un JSON n’est pas une preuve. Les chemins sont relatifs au repo et les lignes positives ; revalider leur existence/contenu lors de la restitution.

Scores entiers 1–10. ICE = Impact × Confidence × Ease ; bonus d’alignement +2 sur Impact, plafonné à 10. À égalité, ID lexical stable. Top 10 maximum ; candidats non vérifiés listés comme exclus du classement, non effacés de l’investigation. `canCreate: false` et `nextAction: human-review` sont toujours retournés, même pour un ICE de 1000.

## Présentation et sélection

Présenter un tableau `ID | titre | fichier:ligne | preuve/limite | ICE | pourquoi maintenant`, avec raisons des trois scores dans le détail. Poser les questions de priorité avant de finaliser les scores ; une limite de temps/équipe peut réduire Ease. Dédupliquer les symptômes d’une même cause et noter la couverture partielle du scan.

Demander une sélection humaine explicite d’IDs. Avant relais, vérifier que chaque ID choisi existe et est vérifié ; une sélection contenant un ID hypothétique, absent ou ambigu doit être clarifiée. Une approbation du rapport n’est pas forcément une autorisation de créer toutes ses lignes.

## Paquet de relais, pas une mutation

Transmettre à `gitea-issue-author` : forge attendue et `owner/repo`, IDs exactement approuvés, trace du consentement, titres anglais proposés, preuves redigées, scénario, impact, scope/non-goals, critères proposés et priorité/complexité à qualifier. Author contrôle doublons et faits à jour avant ses propres écritures API/curl. Ne pas passer des titres à `tea issues create` depuis Audit ; ne pas prendre une issue existante pour commencer à travailler dessus.

Author n’est livré qu’en T04 (#131). Tant qu’il n’est pas disponible, conserver la proposition approuvée comme livrable et expliquer le relais en attente, sans prétendre qu’une issue distante a été créée. Ne pas créer un septième orchestrateur pour remplacer ce relais.
