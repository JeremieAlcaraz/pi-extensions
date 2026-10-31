import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  GiteaError,
  createClient,
  loadAuth,
  origin,
  repository,
} from "./api.mjs";
import { outsideFences } from "./epic-plan.mjs";
const fail = (code) => {
  throw new GiteaError(code);
};
const stable = (v) =>
  Array.isArray(v)
    ? "[" + v.map(stable).join(",") + "]"
    : v && typeof v === "object"
      ? "{" +
        Object.keys(v)
          .sort()
          .map((k) => JSON.stringify(k) + ":" + stable(v[k]))
          .join(",") +
        "}"
      : JSON.stringify(v);
const hash = (v) => createHash("sha256").update(stable(v)).digest("hex");
const encode = (s) => Buffer.from(s, "utf8").toString("base64");
export function decode(s) {
  if (
    typeof s !== "string" ||
    s.length > 1400000 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s)
  )
    fail("INVALID_WIKI_CONTENT");
  const b = Buffer.from(s, "base64"),
    t = b.toString("utf8");
  if (encode(t) !== s) fail("INVALID_WIKI_CONTENT");
  return t;
}
const START = "<!-- pi-gitea-archive:index:start -->",
  END = "<!-- pi-gitea-archive:index:end -->";
const txt = (s, max = 8000) => {
  if (
    typeof s !== "string" ||
    !s.trim() ||
    s.length > max ||
    /[\x00-\x09\x0b-\x1f\x7f]/.test(s) ||
    s.includes("<!-- pi-gitea-archive:")
  )
    fail("INVALID_ARCHIVE_INPUT");
  return s.trim();
};
export function cleanTitle(s, n) {
  return (
    s
      .normalize("NFKC")
      .replace(/^\[[\w -]+\]\s*/, "")
      .replace(/^(feature|bug|task|story|epic)\s*:\s*/i, "")
      .replace(/[-–—_:]+/g, " ")
      .replace(/[^\p{L}\p{N} .()]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+|\.+$/g, "")
      .slice(0, 85)
      .trim() || "Idée " + n
  );
}
export function validateArchive(d) {
  if (
    !d ||
    Array.isArray(d) ||
    Object.keys(d).some((k) => !["numbers", "proposals"].includes(k)) ||
    !Array.isArray(d.numbers) ||
    !d.numbers.length ||
    d.numbers.length > 20 ||
    d.numbers.some((n) => !Number.isSafeInteger(n) || n < 1) ||
    new Set(d.numbers).size !== d.numbers.length ||
    !d.proposals ||
    Array.isArray(d.proposals) ||
    typeof d.proposals !== "object" ||
    Object.keys(d.proposals).some(
      (k) => !d.numbers.includes(Number(k)) || String(Number(k)) !== k,
    )
  )
    fail("INVALID_ARCHIVE_INPUT");
  const r = { numbers: [...d.numbers].sort((a, b) => a - b), proposals: {} };
  for (const n of r.numbers) {
    const p = d.proposals[n];
    if (
      !p ||
      Array.isArray(p) ||
      Object.keys(p).some(
        (k) =>
          !["reason", "summary", "title", "questions", "criteria"].includes(k),
      )
    )
      fail("UNCOMMITTED_DECLARATION_REQUIRED");
    const v = {
      reason: txt(p.reason),
      ...(p.summary !== undefined ? { summary: txt(p.summary) } : {}),
      ...(p.title !== undefined ? { title: txt(p.title, 85) } : {}),
    };
    if (v.title !== undefined && cleanTitle(v.title, n) !== v.title)
      fail("INVALID_ARCHIVE_TITLE");
    for (const k of ["questions", "criteria"])
      if (p[k] !== undefined) {
        if (!Array.isArray(p[k]) || !p[k].length || p[k].length > 20)
          fail("INVALID_ARCHIVE_INPUT");
        v[k] = p[k].map((x) => txt(x, 2000));
      }
    r.proposals[n] = v;
  }
  return r;
}
export function updateIndex(content, entries) {
  const starts = [
      ...content.matchAll(/<!-- pi-gitea-archive:index:start -->/g),
    ],
    ends = [...content.matchAll(/<!-- pi-gitea-archive:index:end -->/g)];
  if (
    starts.length > 1 ||
    ends.length > 1 ||
    starts.length !== ends.length ||
    (starts.length && starts[0].index >= ends[0].index)
  )
    fail("AMBIGUOUS_INDEX_FRAME");
  entries = entries.filter((e) => {
    const marker =
      "<!-- pi-gitea-archive:entry:" + e.repo + "#" + e.number + " -->";
    const legacy = content
      .split(/\r?\n/)
      .filter((l) => l.includes("(" + e.source + ")") && !l.includes(marker));
    if (
      legacy.length > 1 ||
      (legacy.length === 1 && !legacy[0].includes("(" + e.url + ")"))
    )
      fail("INDEX_LEGACY_LINK_REQUIRES_REVIEW");
    if (
      content.includes(marker) &&
      (!starts.length ||
        !content.slice(starts[0].index, ends[0].index).includes(marker))
    )
      fail("INDEX_ENTRY_OUTSIDE_FRAME");
    return legacy.length === 0;
  });
  const rows = entries.map(
    (e) =>
      "- [" +
      e.repo +
      "#" +
      e.number +
      "](" +
      e.source +
      ") — [" +
      e.title +
      "](" +
      e.url +
      ") <!-- pi-gitea-archive:entry:" +
      e.repo +
      "#" +
      e.number +
      " -->",
  );
  if (!rows.length) return content;
  if (!starts.length)
    return (
      content +
      "\n\n## Idées archivées\n\n" +
      START +
      "\n" +
      rows.join("\n") +
      "\n" +
      END +
      "\n"
    );
  const begin = starts[0].index + START.length,
    end = ends[0].index,
    inside = content.slice(begin, end);
  let body = inside;
  for (let k = 0; k < entries.length; k++) {
    const marker =
        "<!-- pi-gitea-archive:entry:" +
        entries[k].repo +
        "#" +
        entries[k].number +
        " -->",
      hits = body.split("\n").filter((l) => l.includes(marker));
    if (hits.length > 1 || (hits.length === 1 && hits[0] !== rows[k]))
      fail("INDEX_ENTRY_CONFLICT");
    if (!hits.length)
      body = body + (body.endsWith("\n") ? "" : "\n") + rows[k] + "\n";
  }
  return content.slice(0, begin) + body + content.slice(end);
}
export function createArchive({ auth, repo, transport, wikiDisplayAlias = null, ...pagination } = {}) {
  if (wikiDisplayAlias !== null && (typeof wikiDisplayAlias !== 'string' || !wikiDisplayAlias.startsWith('https://') || origin(wikiDisplayAlias) !== wikiDisplayAlias)) fail('INVALID_WIKI_DISPLAY_ALIAS');
  const forge = origin(auth?.origin),
    r = repository(repo),
    c = createClient({ auth, repo: r, transport, ...pagination }),
    token = auth.token.trim();
  let busy = false;
  const source = (n) => forge + "/" + r + "/issues/" + n,
    mark = (n) => "<!-- pi-gitea-archive:source:" + r + "#" + n + " -->",
    commentMark = (n) => "<!-- pi-gitea-archive:closed:" + r + "#" + n + " -->";
  const safe = (v) => {
    if (typeof v === "string" && v.includes(token))
      fail("CREDENTIAL_IN_ARCHIVE");
    if (v && typeof v === "object") for (const x of Object.values(v)) safe(x);
  };
  function slug(s) {
    if (
      typeof s !== "string" ||
      !s ||
      s.length > 180 ||
      /[\x00-\x20/#?\\]/.test(s) ||
      s === "." ||
      s === ".." ||
      /%(?:2e|2f|5c)/i.test(s)
    )
      fail("INVALID_WIKI_SLUG");
    return s;
  }
  function page(p, detail = true) {
    if (!p || typeof p.title !== "string" || !p.title || p.title.length > 200)
      fail("INVALID_WIKI_PAGE");
    slug(p.sub_url);
    if (p.html_url !== forge + "/" + r + "/wiki/" + p.sub_url &&
        (wikiDisplayAlias === null || p.html_url !== wikiDisplayAlias + "/" + r + "/wiki/" + p.sub_url))
      fail("WIKI_URL_OUT_OF_SCOPE");
    if (detail) decode(p.content_base64);
    return p;
  }
  const wikiPath = (s) =>
    c.base + "/wiki/page/" + encodeURIComponent(decodeURIComponent(slug(s)));
  const getPage = async (s) => {
    const p = page(await c.request("GET", wikiPath(s)));
    safe(p);
    safe(decode(p.content_base64));
    return p;
  };
  function issue(i, n) {
    if (
      i?.number !== n ||
      i.html_url !== source(n) ||
      typeof i.title !== "string" ||
      typeof i.body !== "string" ||
      !["open", "closed"].includes(i.state) ||
      !Array.isArray(i.labels) ||
      i.labels.some(
        (l) =>
          !Number.isSafeInteger(l?.id) ||
          l.id < 1 ||
          typeof l.name !== "string" ||
          !l.name,
      ) ||
      new Set(i.labels.map((l) => l.id)).size !== i.labels.length ||
      !Object.hasOwn(i, "assignees") ||
      (i.assignees !== null && !Array.isArray(i.assignees)) ||
      typeof i.updated_at !== "string" ||
      !Number.isFinite(Date.parse(i.updated_at)) ||
      typeof i.is_locked !== "boolean" ||
      !Number.isSafeInteger(i.comments)
    )
      fail("INVALID_ARCHIVE_ISSUE");
    return i;
  }
  const getIssue = async (n) => issue(await c.getIssue(n), n);
  async function comments(n) {
    const xs = await c.request("GET", c.base + "/issues/" + n + "/comments");
    if (
      !Array.isArray(xs) ||
      xs.length > 1000 ||
      xs.some(
        (x) =>
          !Number.isSafeInteger(x?.id) ||
          x.id < 1 ||
          typeof x.body !== "string" ||
          typeof x.user?.login !== "string" ||
          typeof x.created_at !== "string" ||
          ![source(n), forge + "/api/v1" + c.base + "/issues/" + n].includes(
            x.issue_url,
          ),
      ) ||
      new Set(xs.map((x) => x.id)).size !== xs.length
    )
      fail("INVALID_ARCHIVE_COMMENTS");
    return xs;
  }
  // Compare identity/authorization, not counters/activity changed by our own writes.
  // The full metadata still participates in approval fingerprints.
  const wikiPolicy = (meta) => ({
    id: meta.id,
    full_name: meta.full_name,
    owner: { id: meta.owner?.id, login: meta.owner?.login },
    private: meta.private,
    has_wiki: meta.has_wiki,
    archived: meta.archived,
    permissions: meta.permissions,
  });
  const wikiState = (w) => ({ policy: wikiPolicy(w.meta), pages: w.pages });
  function referencesSource(body, n) {
    for (const token of body.matchAll(/https?:\/\/[^\s<>"'()[\]`]+/g)) {
      let url;
      try {
        // Markdown auto-links omit ordinary trailing sentence punctuation.
        url = new URL(token[0].replace(/[.,;:!]+$/, ""));
      } catch {
        continue;
      }
      if (
        !url.username &&
        !url.password &&
        url.origin === forge &&
        url.pathname === "/" + r + "/issues/" + n
      )
        return true;
    }
    return false;
  }
  async function wiki() {
    const meta = await c.request("GET", c.base);
    if (
      meta?.full_name !== r ||
      meta.has_wiki !== true ||
      meta.archived !== false ||
      meta.permissions?.push !== true
    )
      fail("WIKI_NOT_WRITABLE");
    let first;
    try {
      first = await c.request("GET", c.base + "/wiki/pages?page=1&limit=100");
    } catch (e) {
      if (!(e instanceof GiteaError) || e.status !== 404) throw e;
      first = [];
    }
    if (!Array.isArray(first)) fail("INVALID_WIKI_LIST");
    const list = first.length ? await c.list(c.base + "/wiki/pages") : [];
    if (
      list.length > 200 ||
      new Set(list.map((p) => p.sub_url)).size !== list.length ||
      new Set(list.map((p) => p.title?.toLowerCase())).size !== list.length
    )
      fail("AMBIGUOUS_WIKI");
    const pages = [];
    for (const p of list) {
      page(p, false);
      const full = await getPage(p.sub_url);
      if (full.title !== p.title || full.sub_url !== p.sub_url)
        fail("WIKI_CHANGED");
      pages.push(full);
    }
    return {
      meta,
      pages: pages.sort((a, b) => a.sub_url.localeCompare(b.sub_url)),
    };
  }
  function eligibility(i, cs, timeline, deps, blocks) {
    if (
      i.labels.some((l) =>
        /^(?:type[/:](?:epic|umbrella)|role[/:]umbrella)$/i.test(l.name),
      )
    )
      fail("ARCHIVE_CONTAINER_REFUSED");
    if (
      /<!--\s*(?:factory:|pi-gitea-plan:start:)/i.test(i.body) ||
      /^Parent (?:epic|umbrella):[ \t]*\S+/im.test(outsideFences(i.body))
    )
      fail("COMMITTED_PLAN_ISSUE");
    if (
      i.is_locked ||
      i.assignee ||
      (i.assignees ?? []).length ||
      i.pull_request ||
      i.milestone ||
      i.due_date ||
      deps.length ||
      blocks.length
    )
      fail("ISSUE_NOT_ARCHIVABLE");
    const s = i.labels.filter((l) => /^status[/:]/i.test(l.name));
    if (
      s.length > 1 ||
      s.some((l) => !/^status[/:](ready|paused)$/i.test(l.name))
    )
      fail("ARCHIVE_STATUS_CONFLICT");
    if (
      /https?:\/\/[^\s)]+\/(?:pulls|pull)\/\d+/i.test(
        i.body + "\n" + cs.map((x) => x.body).join("\n"),
      ) ||
      timeline.some(
        (x) =>
          x.pull_request_url ||
          x.ref_issue?.pull_request ||
          /\/(?:pulls|pull)\/\d+/.test(x.ref_issue?.html_url ?? "") ||
          x.ref_commit_sha ||
          x.review_id ||
          /pull|review|commit/i.test(x.type),
      )
    )
      fail("LINKED_IMPLEMENTATION");
  }
  async function facts(n) {
    const i = await getIssue(n),
      cs = await comments(n),
      timeline = await c.list(c.base + "/issues/" + n + "/timeline"),
      deps = await c.list(c.base + "/issues/" + n + "/dependencies"),
      blocks = await c.list(c.base + "/issues/" + n + "/blocks");
    if (
      timeline.length > 2000 ||
      timeline.some(
        (x) => !Number.isSafeInteger(x?.id) || typeof x.type !== "string",
      ) ||
      new Set(timeline.map((x) => x.id)).size !== timeline.length
    )
      fail("INVALID_ARCHIVE_TIMELINE");
    if (cs.length !== i.comments) fail("ARCHIVE_COMMENTS_INCOMPLETE");
    if (stable(await getIssue(n)) !== stable(i)) fail("ARCHIVE_SOURCE_CHANGED");
    return { i, cs, timeline, deps, blocks };
  }
  function snapshot(content, n) {
    const matches = [
      ...content.matchAll(
        /<!-- pi-gitea-archive:snapshot:([A-Za-z0-9+/=]+) -->/g,
      ),
    ];
    if (content.split(mark(n)).length !== 2 || matches.length !== 1)
      fail("UNMANAGED_ARCHIVE_PAGE");
    let s;
    try {
      s = JSON.parse(decode(matches[0][1]));
    } catch {
      fail("INVALID_ARCHIVE_SNAPSHOT");
    }
    issue(s.i, n);
    if (
      !Array.isArray(s.cs) ||
      !Array.isArray(s.timeline) ||
      !Array.isArray(s.deps) ||
      !Array.isArray(s.blocks)
    )
      fail("INVALID_ARCHIVE_SNAPSHOT");
    validateArchive({ numbers: [n], proposals: { [n]: s.proposal } });
    return s;
  }
  const norm = (i) => ({
    ...i,
    labels: i.labels
      .map((l) => ({ id: l.id, name: l.name }))
      .sort((a, b) => a.id - b.id),
  });
  function preserved(current, original, archival) {
    if (
      archival.length &&
      current.timeline.some(
        (e) =>
          e.type === "reopen" &&
          !original.timeline.some((old) => old.id === e.id),
      )
    )
      fail("ARCHIVE_ALREADY_REOPENED");
    const expected = {
      ...norm(original.i),
      updated_at: current.i.updated_at,
      content_version: current.i.content_version,
      comments: current.i.comments,
      closed_at: current.i.closed_at,
      state: current.i.state,
      labels: norm(current.i).labels,
    };
    if (
      stable(norm(current.i)) !== stable(expected) ||
      !original.i.labels
        .filter((l) => !/^status[/:]/i.test(l.name))
        .every((l) =>
          current.i.labels.some((x) => x.id === l.id && x.name === l.name),
        ) ||
      current.i.labels.some(
        (l) => !original.i.labels.some((x) => x.id === l.id),
      ) ||
      current.i.comments !== original.i.comments + archival.length ||
      stable(
        current.cs.filter(
          (x) => !x.body.includes(commentMark(current.i.number)),
        ),
      ) !== stable(original.cs)
    )
      fail("ARCHIVE_SOURCE_CHANGED");
  }
  function render(s, p, title, n) {
    const cs =
      s.cs
        .map(
          (x) =>
            "### @" + x.user.login + " — " + x.created_at + "\n\n" + x.body,
        )
        .join("\n\n") || "Aucun commentaire source.";
    const content =
      mark(n) +
      "\n<!-- pi-gitea-archive:snapshot:" +
      encode(stable(s)) +
      " -->\n# Idée — " +
      s.i.title +
      "\n\n> Statut : idée — non engagée\n> Source : " +
      source(n) +
      "\n> Index : " +
      forge +
      "/" +
      r +
      "/wiki/Ideas\n\n## Synthèse\n\n" +
      (p.summary ?? s.i.title) +
      "\n\n## Pourquoi conserver une idée\n\n" +
      p.reason +
      "\n\n## Questions ouvertes\n\n" +
      (p.questions ?? ["Cette proposition reste-t-elle pertinente ?"])
        .map((x) => "- " + x)
        .join("\n") +
      "\n\n## Conditions de promotion\n\n" +
      (
        p.criteria ?? [
          "Réévaluer le scope et les critères actuels.",
          "Créer une nouvelle issue liée, ne pas rouvrir l’ancien plan.",
        ]
      )
        .map((x) => "- [ ] " + x)
        .join("\n") +
      "\n\n## Labels historiques\n\n" +
      s.i.labels.map((x) => "- " + x.name).join("\n") +
      "\n\n## Description source conservée\n\n" +
      s.i.body +
      "\n\n## Discussion conservée\n\n" +
      cs +
      "\n";
    if (Buffer.byteLength(content) > 1000000) fail("ARCHIVE_PAGE_LIMIT");
    return content;
  }
  const commentBody = (n, p) =>
    commentMark(n) +
    "\nIdée non implémentée conservée dans [" +
    p.title +
    "](" +
    p.html_url +
    ") et [Ideas](" +
    forge +
    "/" +
    r +
    "/wiki/Ideas). Historique préservé ; promotion via nouvelle issue liée, pas réouverture automatique.";
  async function prepare(input) {
    const d = validateArchive(input);
    safe(d);
    const w = await wiki();
    safe(w);
    const titleKey = (s) =>
      s
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[-_\s]/g, "");
    const items = [],
      occupied = new Set(
        w.pages.flatMap((p) => [
          titleKey(p.title),
          titleKey(decodeURIComponent(p.sub_url)),
        ]),
      );
    const indexes = w.pages.filter((p) => p.title.toLowerCase() === "ideas");
    if (indexes.length > 1) fail("AMBIGUOUS_WIKI");
    const index = indexes[0] ?? null;
    if (index && index.sub_url !== "Ideas") fail("INDEX_SLUG_REQUIRES_REVIEW");
    if (index) updateIndex(decode(index.content_base64), []);
    for (const n of d.numbers) {
      const f = await facts(n);
      safe(f);
      const matches = w.pages
        .filter((p) => {
          const body = decode(p.content_base64);
          return (
            body.includes(mark(n)) ||
            body.includes("<!-- gitea-idea-incubator:issue=" + n + " -->") ||
            (!body.includes("<!-- pi-gitea-archive:source:") &&
              referencesSource(body, n))
          );
        })
        .filter((p) => p.sub_url !== index?.sub_url);
      if (matches.length > 1) fail("AMBIGUOUS_ARCHIVE_PAGE");
      const existing = matches[0] ?? null,
        archival = f.cs.filter((x) => x.body.includes(commentMark(n)));
      if (archival.length > 1) fail("AMBIGUOUS_ARCHIVE_COMMENT");
      let original = { ...f, proposal: d.proposals[n] },
        title;
      if (existing) {
        original = snapshot(decode(existing.content_base64), n);
        preserved(f, original, archival);
        title = existing.title;
      } else {
        if (archival.length || f.i.state !== "open")
          fail("UNMANAGED_ARCHIVE_STATE");
        title = d.proposals[n].title ?? cleanTitle(f.i.title, n);
        if (title.toLowerCase() === "ideas" || occupied.has(titleKey(title)))
          title += " issue " + n;
        if (occupied.has(titleKey(title))) fail("WIKI_TITLE_CONFLICT");
        occupied.add(titleKey(title));
      }
      eligibility(f.i, f.cs, f.timeline, f.deps, f.blocks);
      if (
        (existing && stable(f.deps) !== stable(original.deps)) ||
        (existing && stable(f.blocks) !== stable(original.blocks))
      )
        fail("ARCHIVE_SOURCE_CHANGED");
      safe(original);
      const content = render(original, d.proposals[n], title, n);
      snapshot(content, n);
      if (existing && decode(existing.content_base64) !== content)
        fail("ARCHIVE_PAGE_CONFLICT");
      if (
        archival.length &&
        (!existing || archival[0].body !== commentBody(n, existing))
      )
        fail("ARCHIVE_COMMENT_CONFLICT");
      if (
        f.i.state === "closed" &&
        (!existing ||
          archival.length !== 1 ||
          f.i.labels.some((l) => /^status[/:]/i.test(l.name)))
      )
        fail("UNMANAGED_ARCHIVE_STATE");
      items.push({
        number: n,
        title,
        original,
        current: f,
        existing,
        content,
        archival,
      });
    }
    const view = {
      version: 1,
      action: "archive",
      forge,
      repo: r,
      ...(wikiDisplayAlias === null ? {} : { wikiDisplayAlias }),
      issues: items.map((x) => ({
        number: x.number,
        title: x.title,
        comments: x.original.cs.length,
        existingPage: x.existing?.html_url ?? null,
        sourceState: x.current.i.state,
        content: x.content,
        pageAction: x.existing ? "verify-only" : "create",
        commentAction: x.archival.length ? "verify-only" : "create",
        removeStatuses: x.current.i.labels
          .filter((l) => /^status[/:]/i.test(l.name))
          .map((l) => ({ id: l.id, name: l.name })),
        close: x.current.i.state === "open",
      })),
      index: index?.html_url ?? null,
      indexContentBefore: index ? decode(index.content_base64) : null,
      indexAction: "append-or-verify-scoped-links-preserving-custom-content",
    };
    const fingerprint = hash({ view, input: d, w, items });
    safe(view);
    return { d, w, items, index, plan: { dryRun: true, ...view, fingerprint } };
  }
  async function guard(options, build, execute) {
    const { apply = false, expectedFingerprint } = options;
    if (typeof apply !== "boolean") fail("INVALID_APPLY");
    if (apply && !/^[a-f0-9]{64}$/.test(expectedFingerprint ?? ""))
      fail("APPROVED_PLAN_REQUIRED");
    if (busy) fail("LOCAL_OPERATION_IN_PROGRESS");
    busy = true;
    let ack = false;
    try {
      const p = await build();
      if (!apply) return p.plan;
      if (p.plan.fingerprint !== expectedFingerprint)
        fail("APPROVED_PLAN_CHANGED");
      const q = await build();
      if (q.plan.fingerprint !== p.plan.fingerprint) fail("FACTS_CHANGED");
      const write = async (m, path, data) => {
        const v = await c.request(m, path, data, { apply: true });
        ack = true;
        return v;
      };
      const result = await execute(q, write);
      return {
        ...q.plan,
        dryRun: false,
        outcome: "verified",
        ...result,
        changed: ack,
      };
    } catch (e) {
      if (!(e instanceof GiteaError))
        throw new GiteaError(
          "ARCHIVE_FAILED",
          ack ? "partial" : "not-attempted",
        );
      if (ack && e.outcome !== "unknown")
        throw new GiteaError(e.code, "partial", e.status);
      throw e;
    } finally {
      busy = false;
    }
  }
  async function archive(input, options = {}) {
    return guard(
      options,
      () => prepare(input),
      async (p, write) => {
        let expectedWiki = p.w;
        const checkWiki = async () => {
          if (
            stable(wikiState(await wiki())) !== stable(wikiState(expectedWiki))
          )
            fail("WIKI_CHANGED");
        };
        const checkSources = async () => {
          for (const x of p.items) {
            const f = await facts(x.number);
            if (stable(f) !== stable(x.current)) fail("ARCHIVE_SOURCE_CHANGED");
            eligibility(f.i, f.cs, f.timeline, f.deps, f.blocks);
            preserved(
              f,
              x.original,
              f.cs.filter((row) => row.body.includes(commentMark(x.number))),
            );
          }
        };
        async function wikiWrite(existing, title, content) {
          await checkWiki();
          await checkSources();
          const path = existing
            ? wikiPath(existing.sub_url)
            : c.base + "/wiki/new";
          const receipt = page(
            await write(existing ? "PATCH" : "POST", path, {
              title,
              content_base64: encode(content),
              message: "Conserver des idées non engagées",
            }),
          );
          if (
            (existing && receipt.sub_url !== existing.sub_url) ||
            receipt.title !== title
          )
            fail("WIKI_RECEIPT_CONFLICT");
          const actual = await getPage(receipt.sub_url);
          if (
            actual.title !== title ||
            actual.html_url !== receipt.html_url ||
            decode(actual.content_base64) !== content
          )
            fail("WIKI_NOT_VERIFIED");
          const latest = await wiki();
          const old = expectedWiki.pages.filter(
            (v) => v.sub_url !== existing?.sub_url,
          );
          if (
            stable(wikiPolicy(latest.meta)) !==
              stable(wikiPolicy(expectedWiki.meta)) ||
            latest.pages.length !== old.length + 1 ||
            !old.every((v) =>
              latest.pages.some((z) => stable(z) === stable(v)),
            ) ||
            !latest.pages.some((z) => stable(z) === stable(actual))
          )
            fail("WIKI_NOT_VERIFIED");
          expectedWiki = latest;
          return actual;
        }
        for (const x of p.items)
          x.page = x.existing ?? (await wikiWrite(null, x.title, x.content));
        const entries = p.items.map((x) => ({
          repo: r,
          number: x.number,
          title: x.page.title,
          url: x.page.html_url,
          source: source(x.number),
        }));
        let idx = p.index;
        const initial = idx
          ? decode(idx.content_base64)
          : "# Ideas\n\nIdées conservées sans engagement de réalisation.\n";
        const content = updateIndex(initial, entries);
        if (!idx || decode(idx.content_base64) !== content)
          idx = await wikiWrite(idx, "Ideas", content);
        await checkWiki();
        for (const x of p.items) {
          if (
            decode((await getPage(x.page.sub_url)).content_base64) !== x.content
          )
            fail("WIKI_NOT_VERIFIED");
        }
        if (decode((await getPage(idx.sub_url)).content_base64) !== content)
          fail("INDEX_NOT_VERIFIED");
        await checkSources();
        for (const x of p.items) {
          if (x.current.i.state === "closed") continue;
          const n = x.number,
            base = c.base + "/issues/" + n;
          const step = async (kind, method, path, data) => {
            await checkWiki();
            await checkSources();
            const before = await getIssue(n);
            if (stable(before) !== stable(x.current.i))
              fail("ARCHIVE_SOURCE_CHANGED");
            const receipt = await write(
              method,
              path,
              kind === "label" ? undefined : data,
            );
            let expected = { ...norm(before) };
            if (kind === "comment") {
              if (!Number.isSafeInteger(receipt?.id))
                throw new GiteaError("ARCHIVE_COMMENT_UNKNOWN", "unknown");
              const checked = await c.request(
                "GET",
                c.base + "/issues/comments/" + receipt.id,
              );
              if (
                checked?.id !== receipt.id ||
                checked.body !== data.body ||
                ![source(n), forge + "/api/v1" + base].includes(
                  checked.issue_url,
                )
              )
                fail("ARCHIVE_COMMENT_NOT_VERIFIED");
              expected.comments++;
            }
            if (kind === "label")
              expected.labels = expected.labels.filter((l) => l.id !== data.id);
            if (kind === "close") expected.state = "closed";
            const after = await facts(n);
            expected.updated_at = after.i.updated_at;
            expected.content_version = after.i.content_version;
            expected.closed_at = after.i.closed_at;
            if (stable(norm(after.i)) !== stable(expected))
              fail("ARCHIVE_STEP_NOT_VERIFIED");
            if (kind === "comment") {
              if (
                after.cs.length !== x.current.cs.length + 1 ||
                !x.current.cs.every((z) =>
                  after.cs.some((v) => stable(v) === stable(z)),
                ) ||
                after.cs.filter((z) => z.body === data.body).length !== 1
              )
                fail("ARCHIVE_COMMENT_NOT_VERIFIED");
            } else if (stable(after.cs) !== stable(x.current.cs))
              fail("ARCHIVE_SOURCE_CHANGED");
            if (
              stable(after.deps) !== stable(x.current.deps) ||
              stable(after.blocks) !== stable(x.current.blocks)
            )
              fail("ARCHIVE_SOURCE_CHANGED");
            x.current = after;
          };
          if (!x.archival.length)
            await step("comment", "POST", base + "/comments", {
              body: commentBody(n, x.page),
            });
          for (const l of x.current.i.labels.filter((l) =>
            /^status[/:]/i.test(l.name),
          ))
            await step("label", "DELETE", base + "/labels/" + l.id, {
              id: l.id,
            });
          await step("close", "PATCH", base, { state: "closed" });
        }
        await checkWiki();
        await checkSources();
        for (const x of p.items) {
          const i = await getIssue(x.number);
          if (
            stable(i) !== stable(x.current.i) ||
            i.state !== "closed" ||
            i.labels.some((l) => /^status[/:]/i.test(l.name))
          )
            fail("ARCHIVE_NOT_VERIFIED");
        }
        return {
          index: idx.html_url,
          archived: p.items.map((x) => ({
            number: x.number,
            url: x.page.html_url,
          })),
          changed: !!p.items.some(
            (x) => !x.existing || x.archival.length === 0,
          ),
        };
      },
    );
  }
  async function suggest({ staleDays = 90, now } = {}) {
    if (
      !Number.isInteger(staleDays) ||
      staleDays < 1 ||
      typeof now !== "string" ||
      !Number.isFinite(Date.parse(now))
    )
      fail("INVALID_SUGGESTION");
    const list = await c.list(c.base + "/issues?state=open&type=issues");
    if (list.length > 200) fail("ARCHIVE_LIST_LIMIT");
    const candidates = [];
    for (const raw of list) {
      const f = await facts(raw.number);
      try {
        eligibility(f.i, f.cs, f.timeline, f.deps, f.blocks);
      } catch (e) {
        if (
          [
            "ISSUE_NOT_ARCHIVABLE",
            "COMMITTED_PLAN_ISSUE",
            "ARCHIVE_CONTAINER_REFUSED",
            "LINKED_IMPLEMENTATION",
            "ARCHIVE_STATUS_CONFLICT",
          ].includes(e.code)
        )
          continue;
        throw e;
      }
      if (
        f.i.state === "open" &&
        Date.parse(f.i.updated_at) <= Date.parse(now) - staleDays * 86400000
      )
        candidates.push({
          number: f.i.number,
          title: f.i.title,
          updatedAt: f.i.updated_at,
        });
    }
    safe(candidates);
    return {
      dryRun: true,
      action: "suggest",
      forge,
      repo: r,
      candidates: candidates.sort(
        (a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.number - b.number,
      ),
    };
  }
  async function promote(input, options = {}) {
    if (
      !input ||
      Object.keys(input).some(
        (k) => !["number", "page", "newIssue", "reason"].includes(k),
      ) ||
      !Number.isSafeInteger(input.number) ||
      !Number.isSafeInteger(input.newIssue) ||
      input.number < 1 ||
      input.newIssue < 1 ||
      input.newIssue === input.number
    )
      fail("INVALID_PROMOTION");
    slug(input.page);
    const reason = txt(input.reason);
    safe(input);
    async function build() {
      const p = await getPage(input.page),
        body = decode(p.content_base64),
        old = await getIssue(input.number),
        newIssue = await getIssue(input.newIssue);
      const original = snapshot(body, input.number),
        oldFacts = await facts(input.number),
        archival = oldFacts.cs.filter((x) =>
          x.body.includes(commentMark(input.number)),
        );
      safe({ p, oldFacts, newIssue, original });
      preserved(oldFacts, original, archival);
      if (
        stable(oldFacts.i) !== stable(old) ||
        archival.length !== 1 ||
        archival[0].body !== commentBody(input.number, p)
      )
        fail("PROMOTION_SOURCE_NOT_ARCHIVED");
      if (
        old.state !== "closed" ||
        old.labels.some((l) => /^status[/:]/i.test(l.name)) ||
        newIssue.state !== "open" ||
        newIssue.pull_request ||
        newIssue.assignee ||
        (newIssue.assignees ?? []).length ||
        newIssue.labels.filter((l) => /^status[/:]/i.test(l.name)).length > 1 ||
        newIssue.labels.some(
          (l) =>
            /^status[/:]/i.test(l.name) && !/^status[/:]ready$/i.test(l.name),
        ) ||
        !outsideFences(newIssue.body)
          .split(/\r?\n/)
          .includes("Idea source: " + p.html_url)
      )
        fail("PROMOTION_NOT_READY");
      const marker =
          "<!-- pi-gitea-archive:promoted:" + r + "#" + input.newIssue + " -->",
        suffix =
          "\n\n" +
          marker +
          "\n## Promotion\n\n[Issue actuelle #" +
          input.newIssue +
          "](" +
          source(input.newIssue) +
          ")\n\n" +
          reason +
          "\n";
      if (
        body.includes("<!-- pi-gitea-archive:promoted:") &&
        !body.endsWith(suffix)
      )
        fail("PROMOTION_CONFLICT");
      const base = render(original, original.proposal, p.title, input.number);
      const content =
        base.replace(
          "> Statut : idée — non engagée",
          "> Statut : Promoted to issue",
        ) + suffix;
      if (body !== base && body !== content) fail("ARCHIVE_PAGE_CONFLICT");
      if (
        stable(await getPage(input.page)) !== stable(p) ||
        stable(await getIssue(input.newIssue)) !== stable(newIssue)
      )
        fail("PROMOTION_CHANGED");
      return {
        p,
        old,
        oldFacts,
        newIssue,
        content,
        plan: {
          dryRun: true,
          action: "promote",
          forge,
          repo: r,
          issue: input.number,
          newIssue: input.newIssue,
          page: p.html_url,
          content,
          ...(wikiDisplayAlias === null ? {} : { wikiDisplayAlias }),
          fingerprint: hash({ input, p, oldFacts, newIssue, content, wikiDisplayAlias }),
        },
      };
    }
    return guard(options, build, async (p, write) => {
      let changed = false;
      if (decode(p.p.content_base64) !== p.content) {
        const latest = await build();
        if (latest.plan.fingerprint !== p.plan.fingerprint)
          fail("PROMOTION_CHANGED");
        await write("PATCH", wikiPath(p.p.sub_url), {
          title: p.p.title,
          content_base64: encode(p.content),
          message: "Promotion vers une nouvelle issue liée",
        });
        changed = true;
      }
      const actual = await getPage(p.p.sub_url);
      if (
        actual.title !== p.p.title ||
        actual.sub_url !== p.p.sub_url ||
        actual.html_url !== p.p.html_url ||
        decode(actual.content_base64) !== p.content ||
        stable(await facts(input.number)) !== stable(p.oldFacts) ||
        stable(await getIssue(input.newIssue)) !== stable(p.newIssue)
      )
        fail("PROMOTION_NOT_VERIFIED");
      return { changed };
    });
  }
  return Object.freeze({ archive, suggest, promote });
}
export async function cli(
  args,
  {
    reader = readFile,
    out = console.log,
    authLoader = loadAuth,
    factory = createArchive,
  } = {},
) {
  try {
    const action = args[0];
    if (!["archive", "suggest", "promote"].includes(action))
      fail("USAGE_ARCHIVE");
    const o = {};
    for (let k = 1; k < args.length; k++) {
      const a = args[k];
      if (a === "--apply") {
        if (o.apply) fail("USAGE_ARCHIVE");
        o.apply = true;
        continue;
      }
      if (
        !["--origin", "--repo", "--file", "--expected-fingerprint"].includes(
          a,
        ) ||
        Object.hasOwn(o, a) ||
        !args[k + 1] ||
        args[k + 1].startsWith("--")
      )
        fail("USAGE_ARCHIVE");
      o[a] = args[++k];
    }
    if (
      !o["--origin"] ||
      !o["--repo"] ||
      !o["--file"] ||
      (action === "suggest" && (o.apply || o["--expected-fingerprint"]))
    )
      fail("USAGE_ARCHIVE");
    if (o.apply && !/^[a-f0-9]{64}$/.test(o["--expected-fingerprint"] ?? ""))
      fail("APPROVED_PLAN_REQUIRED");
    let d;
    try {
      const raw = await reader(o["--file"], "utf8");
      if (Buffer.byteLength(raw) > 65536) fail("ARCHIVE_INPUT_LIMIT");
      d = JSON.parse(raw);
    } catch (e) {
      if (e instanceof GiteaError) throw e;
      fail("INVALID_ARCHIVE_INPUT");
    }
    const a = factory({
      auth: await authLoader({
        expectedOrigin: o["--origin"],
        login: "Pi-Issues",
      }),
      repo: o["--repo"],
    });
    out(
      JSON.stringify(
        await a[action](d, {
          apply: !!o.apply,
          expectedFingerprint: o["--expected-fingerprint"],
        }),
        null,
        2,
      ),
    );
    return 0;
  } catch (e) {
    out(
      JSON.stringify({
        error: e instanceof GiteaError ? e.code : "ARCHIVE_FAILED",
        outcome: e instanceof GiteaError ? e.outcome : "not-attempted",
        ...(e instanceof GiteaError && e.status !== undefined
          ? { status: e.status }
          : {}),
      }),
    );
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await cli(process.argv.slice(2));
