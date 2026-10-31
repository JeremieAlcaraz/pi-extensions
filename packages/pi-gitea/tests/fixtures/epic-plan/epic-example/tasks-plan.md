# Tasks Plan — Coordinate parser reliability

## Objectif
Livrer le parseur et ses tests.

## Phases
- Phase 1 — Parseur
- Phase 2 — Validation

## Détail des tâches
- [ ] T01 Add bounded parsing
  Depends on: -
  Changes: src/parser.mjs
  Benefits: Entrées bornées.
  Tests: node --test
  Commit: feat(parser): bound input

- [ ] T02 Verify interrupted parsing
  Depends on: T01
  Changes: tests/parser.test.mjs
  Benefits: Reprise vérifiée.
  Tests: node --test
  Commit: test(parser): cover interruption
