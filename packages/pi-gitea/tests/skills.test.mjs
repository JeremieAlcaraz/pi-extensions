import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {parseDocument} from 'yaml';
const root=new URL('../',import.meta.url);
for(const name of ['gitea-repository','gitea-backlog-audit','gitea-issue-author','gitea-epic-plan','gitea-issue-execute','gitea-idea-archive'])test(name+' metadata, instructions and bundled links are valid for discovery',async()=>{
 const url=new URL(`skills/${name}/SKILL.md`,root),content=await readFile(url,'utf8');
 const match=/^---\n([\s\S]*?)\n---\n/.exec(content);assert(match);
 const doc=parseDocument(match[1]);assert.equal(doc.errors.length,0);const m=doc.toJS();
 assert.equal(m.name,name);assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(m.name));assert(m.description.length<=1024);assert(m.description.includes('À utiliser'));assert(m.description.includes('Ne pas utiliser'));
 assert(content.split('\n').length<500);assert(content.includes(name==='gitea-idea-archive'?'T07':name==='gitea-issue-execute'?'T06':name==='gitea-epic-plan'?'T05':name==='gitea-issue-author'?'T04':'T03'));assert(content.includes('#135'));assert(content.includes('Annoncer le skill'));
 const references=[url,...[...content.matchAll(/\]\(([^)]+)\)/g)].map(x=>new URL(x[1],url))];
 for(const ref of references){assert((await stat(ref)).isFile());if(!ref.pathname.endsWith('.md'))continue;const body=await readFile(ref,'utf8');for(const link of body.matchAll(/\]\(([^)]+)\)/g)){if(!link[1].includes('://'))assert((await stat(new URL(link[1],ref))).isFile());}}
 const manifest=JSON.parse(await readFile(new URL('package.json',root),'utf8'));assert(manifest.pi.skills.includes(`skills/${name}/SKILL.md`));assert.deepEqual(manifest.pi.extensions,[]);assert(content.includes('../../references/routing.md'));
});
test('audit/author and repository/issue boundaries are explicit, not a regex routing benchmark',async()=>{
 const audit=await readFile(new URL('skills/gitea-backlog-audit/SKILL.md',root),'utf8');
 assert(audit.includes('Ne jamais créer, modifier, claim ou fermer'));assert(audit.includes('Si Author n’est pas découvert dans la session'));assert(audit.includes('score n’est jamais une permission'));
 const repo=await readFile(new URL('skills/gitea-repository/SKILL.md',root),'utf8');assert(repo.includes('il ne traite pas les issues'));assert(repo.includes('aucun replay automatique'));assert(repo.includes('sans modifier le défaut Tea'));
 assert(repo.includes('`approvedCommit` du plan approuvé, pas au HEAD courant'));
 const workflow=await readFile(new URL('skills/gitea-repository/references/workflow.md',root),'utf8');
 assert(workflow.includes('<approvedCommit>:refs/heads/<branch>'));
 assert(!workflow.includes('origin HEAD:refs/heads/'));
 assert(workflow.includes('git branch --set-upstream-to=origin/<branch> <branch>'));
 assert(workflow.includes('accord explicite'));
});
