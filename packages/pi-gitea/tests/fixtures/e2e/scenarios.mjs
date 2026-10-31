// Données exclusivement synthétiques ; aucune identité issue du vrai backlog.
export const FORGE = 'https://host.tailnet.example';
export const REPO = 'jeremiealcaraz/gitea-skills-sandbox';
export const ACTOR = 'jeremiealcaraz';
export const DESCRIPTION = 'pi-gitea T09 — synthetic E2E sandbox, retained';
export const LABELS = ['type:task', 'type:epic', 'priority:p2', 'complexity:c1',
  'status:ready', 'status:in-progress', 'status:blocked', 'status:review', 'status:done'];
export const AUTHOR_KEYS = ['t09-task', 't09-idea', 't09-vague', 't09-promotion'];
export const FACTORY_KEYS = ['T09-EPIC', 'T09-CHILD'];
export const STEPS = ['labels', 'author-task', 'author-idea', 'author-vague', 'author-triage',
  'epic-batch', 'epic-update', 'dependency-add',
  'execute-claim', 'execute-blocked', 'execute-resume', 'execute-report', 'execute-review',
  'execute-close', 'child-claim', 'child-review', 'child-close', 'epic-accept',
  'archive', 'promotion-author', 'promotion'];
// Legacy single-key steps remain available, but are not chained under batch consent.
export const SUPPORTED_STEPS = [...STEPS, 'epic-create', 'epic-child', 'epic-backlinks'];
export function draft(key, { ready = true, context = '' } = {}) {
  const titles = { 't09-task': 'Reject oversized synthetic input', 't09-idea': 'Explore a synthetic future parser',
    't09-vague': 'Clarify a synthetic parser proposal', 't09-promotion': 'Implement the promoted synthetic parser' };
  return { key, type: 'task', title: '[TASK] T09 ' + titles[key], description: 'Fixture synthétique T09, sans données métier.',
    scope: 'Limiter exclusivement la fixture de parser du sandbox.', nonGoals: ['Aucune donnée ni issue réelle.'],
    criteria: ['Le scénario synthétique est vérifié indépendamment.'], priority: 'p2', complexity: 'c1', ready, context };
}
export function factory(issues, { updated = false, done = false } = {}) {
  const binding = key => issues.find(i => i.body.split(/\r?\n/).includes('<!-- factory:' + key + ' -->'));
  const row = (key, task, type, title, parent, ready) => {
    const i = binding(key);
    return '| ' + [key, task, type, title, ['type:' + type, 'priority:p2', 'complexity:c1', ...(ready ? ['status:ready'] : [])].join(','),
      '', parent, i?.number ?? '', i ? FORGE + '/' + REPO + '/issues/' + i.number : '', i?.state ?? 'open'].join(' | ') + ' |';
  };
  return { slug: 'epic-t09-synthetic', repo: REPO, files: {
    'spec.md': '# T09 synthetic parser\n\n## Objectif\n\nVérifier une recette sans données réelles.\n\n## Scope\n\nParser synthétique uniquement.' + (updated ? '\nPréserver explicitement les données synthétiques.' : '') + '\n\n## Non-objectifs\n\nAucun backlog réel.\n\n## Critères globaux\n\nVérifications indépendantes de toutes les fixtures.\n',
    'tasks-plan.md': '# Tasks Plan — T09 synthetic parser\n\n## Objectif\n\nRecette isolée.\n\n## Phases\n\nUne tâche synthétique.\n\n## Détail des tâches\n\n- [ ] T01 Verify the synthetic parser\n  Depends on: -\n  Changes: parser.mjs\n  Benefits: Bounded input\n  Tests: node --test\n  Commit: test: verify synthetic parser\n',
    'lot-issues.md': '| key | task_ref | type | title | labels | assignee | parent_key | issue_id | url | state |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n' +
      row('T09-EPIC', '-', 'epic', '[EPIC] T09 verify a synthetic parser', '', false) + '\n' +
      row('T09-CHILD', 'T01', 'task', '[TASK] T09 verify a synthetic child', 'T09-EPIC', true) + '\n',
    'ai-resume.txt': 'Epic: epic-t09-synthetic\nCurrent status: ' + (done ? 'done' : 'ready') + '\nLast sync: unavailable\nToken usage: unavailable\nResume command: unavailable\nResume id stable for epic: unavailable\nPrevious resume ids: -\nWhat changed: Fixture synthétique locale.\nBlockers: -\nNext 3 actions:\n- Relire les faits.\n- Revoir la recette.\n- Demander un accord.\n',
  } };
}
