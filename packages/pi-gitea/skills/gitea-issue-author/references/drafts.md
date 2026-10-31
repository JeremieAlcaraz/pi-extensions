# Drafts : structure, contenu et qualification

Lire le dépôt et le besoin avant de remplir le schéma. Le helper ne peut pas déduire le bon impact/priorité ni prouver qu’un titre est anglais. Gitea utilise les labels, pas un champ type GitHub. Quatre types supportés par ce helper : epic/story/task/bug et préfixes EPIC/STORY/TASK/BUG ; une convention feature/refactor différente demande un adaptateur validé, pas un mapping silencieux.

## JSON synthétique

```json
{
  "key": "pagination-task",
  "type": "task",
  "title": "[TASK] Preserve the second page of results",
  "description": "La seconde page omet les éléments attendus.",
  "scope": "Corriger le calcul de l’offset du chargeur.",
  "nonGoals": ["Ne pas modifier le transport."],
  "criteria": ["La seconde page retourne les éléments attendus."],
  "priority": "p2",
  "complexity": "c1",
  "ready": true,
  "extraLabels": ["area:api"]
}
```

Clé stable 2–64 caractères, lettre minuscule initiale puis lettres/chiffres/tirets. Ne pas changer de clé pour contourner un doublon ou après résultat incertain. Titre max 200 caractères, champs texte bornés et sans caractères de contrôle hors sauts de ligne LF, listes max 30. `description`, `scope`, `nonGoals`, `criteria` peuvent manquer pour un **draft non ready** ; les manques sont restitués et le body affiche Informations manquantes. Priorité p0..p3 et complexité c1..c3 restent des choix explicites justifiés, pas des valeurs auto-déduites d’un grep.

Pour `bug`, ajouter `bug: {reproduction, expected, actual, environment}` ; reproduction/attendu/observé obligatoires pour ready, environnement à préciser si pertinent. Pour un besoin produit, décrire problème, utilisateurs, scénario, solution et alternatives dans description/contexte ; ne pas créer une feature simplement parce qu’un parcours est absent.

`context` conserve les décisions, sources, liens/parents du corps précédent et le contexte transmis par Audit. Relire le remplacement complet et éliminer uniquement le marqueur technique connu du corps copié, pas les faits/documents. Aucune synthèse destructrice ou parent inventé : lignes exactes selon conventions communes, pas de dépendance automatiquement créée.

`extraLabels` : area:* canonique ou role:umbrella pour epic ; jamais deuxième type/priorité/complexité/statut. Avant le dry-run, préparer sans nouvelle confirmation les labels nécessaires manquants du catalogue fermé des conventions communes ; aucun label inventé ni bootstrap à la lecture. Le catalogue relu doit contenir chaque cible exactement une fois ; le helper ne crée pas lui-même les labels. Les labels métier déjà présents restent sur une qualification.

## Conditions de ready et du relais

- Preuves/scénario réels, besoin et scope compris ; non-goals et critères exploitables.
- Un type cohérent avec préfixe, une priorité et une complexité justifiées.
- Aucune déclaration hypothétique transformée en fait pour satisfaire le schéma.
- Ready n’implique pas dépendances satisfaites ou issue claimable : Execute vérifiera ses propres conditions.

Un draft insuffisant peut être livré comme document ou, si sa création incomplète est explicitement demandée, créé sans status:ready. Ne pas bootstrapper More Info Needed automatiquement. Pour demande d’informations, proposer un commentaire séparé, par exemple :

```json
{"key":"pagination-clarification","body":"/triage\n\nInformations à préciser : scénario et critères de validation."}
```

La présence de marqueurs techniques internes `pi-gitea-author`/`pi-gitea-comment` sert à la réconciliation, pas à l’acceptation humaine, ni à une déclaration Generated with Claude Code. Ne pas injecter ces marqueurs dans les champs JSON : le helper les ajoute.
