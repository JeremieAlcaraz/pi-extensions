// Plan synthétique du parcours Joby : une epic ready et six enfants, aucun vrai dépôt.
export function input(){
 const keys=['ONE','TWO','THREE','FOUR','FIVE','SIX'];
 const tasks=keys.map((k,n)=>`- [ ] T0${n+1} Verify synthetic module ${n+1}\n  Depends on: ${n===1?'T01':'-'}\n  Changes: modules/${n+1}.mjs\n  Benefits: Isolated synthetic module\n  Tests: node --test\n  Commit: test: verify module ${n+1}`).join('\n\n');
 const rows=keys.map((k,n)=>`| TASK-${k} | T0${n+1} | task | [TASK] Verify synthetic module ${n+1} | type:task,priority:p2,complexity:c1,status:ready | | EPIC-ROOT | | | open |`).join('\n');
 return{slug:'epic-batch-example',repo:'owner/main',files:{
  'spec.md':'# Synthetic toolkit\n\n## Objectif\n\nVérifier un lot approuvé sans données réelles.\n\n## Scope\n\nSix modules synthétiques.\n\n## Non-objectifs\n\nAucun claim/développement.\n\n## Critères globaux\n\nParent, enfants et backlinks vérifiés.\n',
  'tasks-plan.md':'# Tasks Plan — Synthetic toolkit\n\n## Objectif\n\nUn seul accord.\n\n## Phases\n\nSix fixtures.\n\n## Détail des tâches\n\n'+tasks+'\n',
  'lot-issues.md':'| key | task_ref | type | title | labels | assignee | parent_key | issue_id | url | state |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n| EPIC-ROOT | - | epic | [EPIC] Verify the synthetic toolkit | type:epic,priority:p2,complexity:c2,status:ready | | | | | open |\n'+rows+'\n',
  'ai-resume.txt':'Epic: epic-batch-example\nCurrent status: ready\nLast sync: unavailable\nToken usage: unavailable\nResume command: unavailable\nResume id stable for epic: unavailable\nPrevious resume ids: -\nWhat changed: Plan synthétique de test.\nBlockers: -\nNext 3 actions:\n- Lire le plan.\n- Approuver le lot.\n- Vérifier les faits.\n'
 }};
}
export const labelSpecs=['type:epic','type:task','priority:p2','complexity:c1','complexity:c2','status:ready'].map(name=>({repo:'owner/main',name,color:'7057ff',description:'Synthetic batch fixture'}));
