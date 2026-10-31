// Fixtures T11 uniquement. Aucun dépôt métier, aucun fichier/commit Git à publier.
export const FORGE='https://host.tailnet.example';
export const PRIMARY='jeremiealcaraz/gitea-skills-sandbox';
export const SECONDARY='jeremiealcaraz/gitea-skills-sandbox-secondary';
export const ACTOR='jeremiealcaraz';
export const REPOS=Object.freeze([PRIMARY,SECONDARY]);
export const KEYS=Object.freeze(['T11-ROOT','T11-LOCAL-A','T11-LOCAL-B','T11-TASK-A','T11-TASK-B']);
export const CONTEXT_KEY='T11-CONTEXT';
export const SECONDARY_DESCRIPTION='Synthetic T11 private cross-repository umbrella fixtures; retained after acceptance.';
export const labelSpec=(repo,name)=>({repo,name,color:'7057ff',description:'Synthetic T11 fixture'});
export function factory(contextNumber,{related=true}={}){
 if(!Number.isSafeInteger(contextNumber)||contextNumber<1)throw Error('T11_CONTEXT_REQUIRED');
 const rows=[
  ['T11-ROOT','-',PRIMARY,'epic','[EPIC] T11 coordinate the synthetic umbrella','type:epic,role:umbrella','',''],
  ['T11-LOCAL-A','-',PRIMARY,'epic','[EPIC] T11 validate the producer','type:epic','T11-ROOT',''],
  ['T11-LOCAL-B','-',SECONDARY,'epic','[EPIC] T11 validate the consumer','type:epic','T11-ROOT',related?PRIMARY+'#'+contextNumber:''],
  ['T11-TASK-A','T01',PRIMARY,'task','[TASK] T11 verify the fictional producer','type:task','T11-LOCAL-A',''],
  ['T11-TASK-B','T02',SECONDARY,'task','[TASK] T11 verify the fictional consumer','type:task','T11-LOCAL-B',''],
 ];
 const tasks=['producer','consumer'].map((x,n)=>`- [ ] T0${n+1} Verify the fictional ${x}\n  Depends on: ${n?'T01':'-'}\n  Changes: fixtures/${x}.mjs\n  Benefits: Synthetic cross-repository validation only\n  Tests: API graph, pick, guarded close and real Work Graph refresh\n  Commit: test(gitea-skills): validate fictional ${x}`).join('\n\n');
 return{slug:'epic-t11-umbrella',repo:PRIMARY,files:{
 'spec.md':'# T11 synthetic umbrella\n\n## Objectif\n\nQualifier une coordination multi-repos sur deux sandboxes privés. Aucun objectif métier réel.\n\n## Scope\n\nDeux epics locales, deux tâches et une dépendance native. Le contexte secondaire ne crée pas de parent.\n\n## Non-objectifs\n\nPas de publication Git, déploiement, faux bus Lifecycle ou clôture automatique.\n\n## Critères globaux\n\nLes preuves API et TUI doivent être distinctes. Les containers restent ouverts et leur objectif non accepté.\n',
 'tasks-plan.md':'# Tasks Plan — T11 synthetic umbrella\n\n## Objectif\n\nRecette multi-repos isolée.\n\n## Phases\n\nProduction puis consommation fictives.\n\n## Détail des tâches\n\n'+tasks+'\n',
 'lot-issues.md':'| key | task_ref | repo | type | title | labels | assignee | parent_key | issue_id | url | state | related_umbrellas |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n'+rows.map(([key,task,repo,type,title,labels,parent,related])=>`| ${key} | ${task} | ${repo} | ${type} | ${title} | ${labels},priority:p2,complexity:c1,status:ready | | ${parent} | | | open | ${related} |`).join('\n')+'\n',
 'ai-resume.txt':'Epic: epic-t11-umbrella\nCurrent status: ready\nLast sync: unavailable\nToken usage: unavailable\nResume command: unavailable\nResume id stable for epic: unavailable\nPrevious resume ids: -\nWhat changed: Recette T11 autorisée, données fictives uniquement.\nBlockers: Objectif global non accepté ; tâche consommateur laissée ouverte.\nNext 3 actions:\n- Vérifier les identités.\n- Tester les dépendances.\n- Prouver le refresh réel.\n',
 }};
}
