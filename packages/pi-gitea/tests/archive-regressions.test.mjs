import test from "node:test";
import assert from "node:assert/strict";
import {
  createArchive,
  decode,
  updateIndex,
  validateArchive,
} from "../scripts/idea-archive.mjs";
import {
  archiveServer,
  issue,
  input,
  repo,
  forge,
  auth,
  page,
} from "./fixtures/archive/server.mjs";
const setup = (opts) => {
  const s = archiveServer(opts),
    a = createArchive({ auth, repo, transport: s.transport });
  return { s, a };
};
const root = (s) => s.records.get(repo + "#1");
const reject = (p, code, outcome) =>
  assert.rejects(
    p,
    (e) => e.code === code && (!outcome || e.outcome === outcome),
  );
const apply = async (a, d = input()) => {
  const p = await a.archive(d);
  return a.archive(d, { apply: true, expectedFingerprint: p.fingerprint });
};
for (const name of ["type:epic", "Type/EPIC", "role:umbrella", "type/umbrella"])
  test("archive never closes container " + name, async () => {
    const i = issue();
    i.labels.push({ id: 100, name });
    const { s, a } = setup({ issues: [i] });
    await reject(a.archive(input()), "ARCHIVE_CONTAINER_REFUSED");
    assert.equal(s.writes.length, 0);
  });
test("incomplete comments cannot make an approved-looking plan", async () => {
  const { s, a } = setup({ issues: [issue(1, { comments: 3 })] });
  await reject(a.archive(input()), "ARCHIVE_COMMENTS_INCOMPLETE");
  assert.equal(s.writes.length, 0);
});
for (const body of [
  "<!-- factory:TASK-X -->",
  "<!-- pi-gitea-plan:start:TASK-X -->",
  "Parent epic: owner/project#3",
  "Parent umbrella: owner/project#4",
])
  test("committed frame or principal parent excluded " + body, async () => {
    const { s, a } = setup({ issues: [issue(1, { body })] });
    await reject(a.archive(input()), "COMMITTED_PLAN_ISSUE");
    assert.equal(s.writes.length, 0);
  });
test("documentary parent inside fenced code is not an actual principal parent", async () => {
  const { a } = setup({
    issues: [issue(1, { body: "```md\nParent epic: owner/project#3\n```" })],
  });
  assert((await a.archive(input())).fingerprint);
});
for (const event of [
  { id: 1, type: "pull_ref" },
  {
    id: 1,
    type: "issue_ref",
    ref_issue: { html_url: forge + "/" + repo + "/pulls/2" },
  },
])
  test(
    "partial native PR reference is never considered safe " +
      JSON.stringify(event),
    async () => {
      const { s, a } = setup({ timeline: [event] });
      await reject(a.archive(input()), "LINKED_IMPLEMENTATION");
      assert.equal(s.writes.length, 0);
    },
  );
test("root divergence observed after dependency traversal aborts before first write", async () => {
  let race = false;
  const { s, a } = setup({
    on: (q, c) => {
      if (
        race &&
        q.method === "GET" &&
        new URL(q.url).pathname.endsWith("/blocks")
      )
        root(c).body = "Concurrent rewrite";
    },
  });
  const p = await a.archive(input());
  race = true;
  await reject(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    "ARCHIVE_SOURCE_CHANGED",
  );
  assert.equal(s.writes.length, 0);
});
test("root divergence after wiki write becomes partial, never verified closure", async () => {
  const { s, a } = setup({
    on: (q, c) => {
      if (
        c.writes.length &&
        q.method === "GET" &&
        new URL(q.url).pathname.endsWith("/blocks")
      )
        root(c).body = "Concurrent rewrite";
    },
  });
  const p = await a.archive(input());
  await reject(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    "ARCHIVE_SOURCE_CHANGED",
    "partial",
  );
  assert.equal(root(s).state, "open");
  assert.equal((s.comments.get(repo + "#1") ?? []).length, 0);
});
test("archived source subsequently reopened cannot consume historical comment", async () => {
  const { s, a } = setup();
  await apply(a);
  root(s).state = "open";
  const a2 = createArchive({
    auth,
    repo,
    transport: async (q) =>
      q.url.includes("/timeline")
        ? s.reply(
            new URL(q.url).searchParams.get("page") === "1"
              ? [{ id: 991, type: "reopen" }]
              : [],
          )
        : s.transport(q),
  });
  await reject(a2.archive(input()), "ARCHIVE_ALREADY_REOPENED");
});
test("legacy index row with exact source and current wiki page is preserved without duplication", () => {
  const e = {
      repo,
      number: 1,
      title: "Future",
      url: forge + "/" + repo + "/wiki/Future",
      source: forge + "/" + repo + "/issues/1",
    },
    old =
      "Custom\n| [Future](" +
      e.url +
      ") | p3 | [#1](" +
      e.source +
      ") | <!-- issue:1 -->\n";
  assert.equal(updateIndex(old, [e]), old);
});
test("legacy index pointing to different page is not silently extended", () => {
  const e = {
    repo,
    number: 1,
    title: "Future",
    url: forge + "/" + repo + "/wiki/Future",
    source: forge + "/" + repo + "/issues/1",
  };
  assert.throws(
    () =>
      updateIndex(
        "[wrong](" + forge + "/" + repo + "/wiki/Wrong) [#1](" + e.source + ")",
        [e],
      ),
    (e) => e.code === "INDEX_LEGACY_LINK_REQUIRES_REVIEW",
  );
});
test("managed index entry outside a frame cannot be used as receipt", () => {
  const e = {
    repo,
    number: 1,
    title: "Future",
    url: forge + "/" + repo + "/wiki/Future",
    source: forge + "/" + repo + "/issues/1",
  };
  assert.throws(
    () => updateIndex("<!-- pi-gitea-archive:entry:" + repo + "#1 -->", [e]),
    (e) => e.code === "INDEX_ENTRY_OUTSIDE_FRAME",
  );
});
test("ambiguous index is rejected at planning before creating any page", async () => {
  const { s, a } = setup({
    pages: [page("Ideas", "<!-- pi-gitea-archive:index:start -->")],
  });
  await reject(a.archive(input()), "AMBIGUOUS_INDEX_FRAME");
  assert.equal(s.writes.length, 0);
});
test("404 on later wiki listing page is not an empty initial wiki", async () => {
  const { s, a } = setup({
    pages: [page("Manual", "Retain")],
    on: (q, c) =>
      new URL(q.url).pathname.endsWith("/wiki/pages") &&
      new URL(q.url).searchParams.get("page") === "2"
        ? c.reply({}, 404)
        : null,
  });
  await reject(a.archive(input()), "HTTP_ERROR");
  assert.equal(s.writes.length, 0);
});
for (const val of [
  { has_wiki: false },
  { archived: true },
  { permissions: { push: false } },
])
  test("repository wiki not writable " + JSON.stringify(val), async () => {
    const { s, a } = setup({
      on: (q, c) => {
        if (new URL(q.url).pathname.endsWith("/" + repo))
          Object.assign(c.meta, val);
      },
    });
    await reject(a.archive(input()), "WIKI_NOT_WRITABLE");
    assert.equal(s.writes.length, 0);
  });
for (const s of ["../escape", "A/B", "Ideas\n# fake"])
  test("unsafe custom page title rejected before remote planning " + s, () => {
    assert.throws(
      () =>
        validateArchive({
          numbers: [1],
          proposals: { 1: { reason: "Explicit", title: s } },
        }),
      (e) => e.code === "INVALID_ARCHIVE_TITLE",
    );
  });
test("invalid status label ID cannot reach DELETE", async () => {
  const i = issue();
  i.labels[1].id = "99";
  const { s, a } = setup({ issues: [i] });
  await reject(a.archive(input()), "INVALID_ISSUE");
  assert.equal(s.writes.length, 0);
});
test("credential in preserved metadata rejected before encoding snapshot", async () => {
  const i = issue();
  i.user = { email: auth.token };
  const { s, a } = setup({ issues: [i] });
  await reject(a.archive(input()), "CREDENTIAL_IN_ARCHIVE");
  assert.equal(s.writes.length, 0);
});
for (const uri of [
  "https://other.example/" + repo + "/wiki/Future",
  forge + "/other/repo/wiki/Future",
])
  test("wiki receipt URL scope enforced " + uri, async () => {
    const p = page("Future", "Manual");
    p.html_url = uri;
    const { s, a } = setup({ pages: [p] });
    await reject(a.archive(input()), "WIKI_URL_OUT_OF_SCOPE");
    assert.equal(s.writes.length, 0);
  });
for (const body of [
  "```md\nIdea source: URL\n```",
  "Mention URL in example only",
])
  test(
    "promotion requires reciprocal qualified line outside fences " + body,
    async () => {
      const { s, a } = setup({ issues: [issue(), issue(2)] });
      const r = await apply(a),
        url = r.archived[0].url;
      s.records.get(repo + "#2").body = body.replace("URL", url);
      await reject(
        a.promote({
          number: 1,
          page: url.split("/wiki/")[1],
          newIssue: 2,
          reason: "Fresh approval",
        }),
        "PROMOTION_NOT_READY",
      );
    },
  );
test("promotion refuses two readiness labels without global normalization", async () => {
  const { s, a } = setup({ issues: [issue(), issue(2)] });
  const r = await apply(a),
    url = r.archived[0].url;
  s.records.get(repo + "#2").body = "Idea source: " + url;
  s.records.get(repo + "#2").labels.push({ id: 91, name: "Status/Ready" });
  await reject(
    a.promote({
      number: 1,
      page: url.split("/wiki/")[1],
      newIssue: 2,
      reason: "Approved",
    }),
    "PROMOTION_NOT_READY",
  );
});
test("title collision with an existing separator spelling cannot overwrite its slug", async () => {
  const { s, a } = setup({
    issues: [issue(1, { title: "Foo bar" })],
    pages: [page("Foo-bar", "Preserve original")],
  });
  const p = await a.archive(input());
  assert.equal(p.issues[0].title, "Foo bar issue 1");
  await a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint });
  assert.equal(
    decode(s.wiki.get("Foo-bar").content_base64),
    "Preserve original",
  );
});
test("promotion detects page change after approval, no overwrite", async () => {
  const { s, a } = setup({ issues: [issue(), issue(2)] });
  const r = await apply(a),
    url = r.archived[0].url,
    slug = url.split("/wiki/")[1];
  s.records.get(repo + "#2").body = "Idea source: " + url;
  const d = { number: 1, page: slug, newIssue: 2, reason: "Approved" },
    p = await a.promote(d);
  s.wiki.get(slug).content_base64 = Buffer.from(
    decode(s.wiki.get(slug).content_base64) + "\nCustom change",
  ).toString("base64");
  const before = s.writes.length;
  await reject(
    a.promote(d, { apply: true, expectedFingerprint: p.fingerprint }),
    "ARCHIVE_PAGE_CONFLICT",
  );
  assert.equal(s.writes.length, before);
});
