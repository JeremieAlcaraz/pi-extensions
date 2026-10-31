import { FORGE, REPO, ACTOR, DESCRIPTION } from './scenarios.mjs';
// Backend en mémoire. Aucun socket, secret réel, accès forge ou retry.
export function sandboxServer() {
  const state = { actor: ACTOR, issues: [], labels: [], pages: [], prs: [], comments: {}, dependencies: {}, calls: [], writes: [], hook: null, tick: 0,
    meta: { id: 9109, full_name: REPO, owner: { login: ACTOR }, private: true, archived: false, fork: false, mirror: false,
      description: DESCRIPTION, has_issues: true, has_wiki: true, has_pull_requests: true, permissions: { push: true }, default_branch: 'main' } };
  const reply = (v, status = 200) => ({ status, body: JSON.stringify(v) });
  const stamp = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++state.tick)).toISOString();
  function newIssue(data) {
    const n = state.issues.length + 1;
    const i = { id: n, number: n, title: data.title, body: data.body, state: 'open', labels: (data.labels ?? []).map(id => structuredClone(state.labels.find(l => l.id === id))),
      assignee: null, assignees: [], comments: 0, is_locked: false, content_version: 0, created_at: stamp(), updated_at: '2026-01-01T00:00:00Z', closed_at: null,
      html_url: FORGE + '/' + REPO + '/issues/' + n, repository: { full_name: REPO } };
    state.issues.push(i); state.comments[n] = []; state.dependencies[n] = []; return i;
  }
  const transport = async req => {
    const u = new URL(req.url), prefix = '/api/v1/repos/' + REPO;
    if (u.origin === FORGE && u.pathname === '/api/v1/user' && req.method === 'GET') return reply({ login: state.actor });
    if (u.origin !== FORGE || !(u.pathname === prefix || u.pathname.startsWith(prefix + '/'))) throw Error('Unexpected target');
    const p = u.pathname.slice(prefix.length), m = req.method;
    const call = { method: m, path: p, data: structuredClone(req.data) }; state.calls.push(call); if (m !== 'GET') state.writes.push(call);
    const forced = await state.hook?.(call, state); if (forced) return forced;
    const page = xs => { const size = Number(u.searchParams.get('limit') ?? 50), offset = (Number(u.searchParams.get('page') ?? 1) - 1) * size; return xs.slice(offset, offset + size); };
    if (m === 'GET') {
      if (p === '') return reply(state.meta);
      if (p === '/labels') return reply(page(state.labels));
      if (p === '/issues') return reply(page(state.issues.filter(i => u.searchParams.get('state') !== 'open' || i.state === 'open')));
      if (p === '/pulls') return reply(page(state.prs));
      if (p === '/wiki/pages') return reply(page(state.pages.map(({ content_base64, ...v }) => v)));
      if (p.startsWith('/wiki/page/')) { const v = state.pages.find(v => v.sub_url === decodeURIComponent(p.slice(11))); return reply(v ?? {}, v ? 200 : 404); }
      let x = /^\/issues\/comments\/(\d+)$/.exec(p); if (x) return reply(Object.values(state.comments).flat().find(c => c.id === +x[1]) ?? {});
      x = /^\/pulls\/(\d+)$/.exec(p); if (x) return reply(state.prs.find(v => v.number === +x[1]));
      x = /^\/issues\/(\d+)(.*)$/.exec(p); if (x) {
        const i = state.issues.find(i => i.number === +x[1]);
        if (!i && x[2] === '/timeline' && state.prs.some(v=>v.number===+x[1])) return reply([]);
        if (!i) return reply({}, 404);
        if (!x[2]) return reply(i);
        if (x[2] === '/comments') return reply(state.comments[i.number]);
        if (x[2] === '/dependencies') return reply(page(state.dependencies[i.number].map(n => state.issues.find(i => i.number === n))));
        if (x[2] === '/blocks') return reply(page(state.issues.filter(v => state.dependencies[v.number].includes(i.number))));
        if (x[2] === '/timeline') return reply(page(state.comments[i.number].map(c => ({ ...c, type: 'comment' }))));
      }
      return reply({}, 404);
    }
    if (m === 'POST' && p === '/labels') { const l = { id: state.labels.length + 1, ...req.data }; state.labels.push(l); return reply(l, 201); }
    if (m === 'POST' && p === '/issues') return reply(newIssue(req.data), 201);
    if ((m === 'POST' && p === '/wiki/new') || (m === 'PATCH' && p.startsWith('/wiki/page/'))) {
      const slug = m === 'POST' ? req.data.title.replaceAll(' ', '-') : decodeURIComponent(p.slice(11));
      let page = state.pages.find(v => v.sub_url === slug); if (!page) { page = {}; state.pages.push(page); }
      Object.assign(page, { title: req.data.title, sub_url: slug, html_url: FORGE + '/' + REPO + '/wiki/' + slug,
        content_base64: req.data.content_base64, last_commit: { sha: String(++state.tick) }, commit_count: state.tick }); return reply(page);
    }
    const x = /^\/issues\/(\d+)(.*)$/.exec(p), i = x && state.issues.find(i => i.number === +x[1]); if (!i) return reply({}, 404);
    i.updated_at = stamp();
    if (m === 'PATCH' && !x[2]) {
      if (req.data.content_version !== undefined && req.data.content_version !== i.content_version) return reply({}, 409);
      for (const k of ['title', 'body', 'state']) if (req.data[k] !== undefined) i[k] = req.data[k];
      if (req.data.assignees) { i.assignees = req.data.assignees.map(login => ({ login })); i.assignee = i.assignees[0] ?? null; }
      if (i.state === 'closed') i.closed_at = i.updated_at; i.content_version++; return reply(i);
    }
    if (m === 'POST' && x[2] === '/labels') { for (const id of req.data.labels) if (!i.labels.some(l => l.id === id)) i.labels.push(structuredClone(state.labels.find(l => l.id === id))); return reply(i.labels); }
    if (m === 'DELETE' && /^\/labels\/\d+$/.test(x[2])) { i.labels = i.labels.filter(l => l.id !== Number(x[2].split('/').at(-1))); return reply(null); }
    if (m === 'POST' && x[2] === '/dependencies') { state.dependencies[i.number].push(req.data.index); return reply(state.issues.find(i => i.number === req.data.index), 201); }
    if (m === 'POST' && x[2] === '/comments') {
      const c = { id: 10000 + state.tick, body: req.data.body, issue_url: i.html_url, user: { login: ACTOR }, created_at: i.updated_at };
      state.comments[i.number].push(c); i.comments++; return reply(c, 201);
    }
    return reply({}, 400);
  };
  return { state, transport, newIssue };
}
