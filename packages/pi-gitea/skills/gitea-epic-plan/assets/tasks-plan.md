# Tasks Plan — Improve parser reliability

## Objectif
Décomposer le besoin accepté en unités vérifiables ; exemple à remplacer.

## Phases
- Phase 1 — Parseur et validation

## Détail des tâches
- [ ] T01 Add bounded parsing
  Depends on: -
  Changes: src/parser.mjs et tests/parser.test.mjs
  Benefits: Refus explicite des entrées hors limite.
  Tests: node --test tests/parser.test.mjs (à adapter au dépôt).
  Commit: feat(parser): bound input
