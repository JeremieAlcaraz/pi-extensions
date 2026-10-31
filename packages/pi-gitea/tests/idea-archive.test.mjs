import test from "node:test";
import assert from "node:assert/strict";
import {
  createArchive,
  cleanTitle,
  updateIndex,
  decode,
  validateArchive,
  cli,
} from "../scripts/idea-archive.mjs";
import {
  archiveServer,
  issue,
  input,
  repo,
  forge,
  auth,
  page,
  clone,
} from "./fixtures/archive/server.mjs";
const setup = (opts = {}) => {
  const s = archiveServer(opts),
    a = createArchive({ auth, repo, transport: s.transport });
  return { s, a };
};
const reject = (p, code, outcome) =>
  assert.rejects(
    p,
    (e) => e.code === code && (!outcome || e.outcome === outcome),
  );
const current = (s) => s.records.get(repo + "#1");
async function apply(a, d = input()) {
  const p = await a.archive(d);
  return a.archive(d, { apply: true, expectedFingerprint: p.fingerprint });
}
const comments = (s) => s.comments.get(repo + "#1") ?? [];

test("title cleans prefixes/unicode/separators without a guessed wiki URL", () => {
  assert.equal(
    cleanTitle("[FEATURE] Multi-note: sync_daemon", 12),
    "Multi note sync daemon",
  );
});
test("custom index preserved verbatim, append then noop", () => {
  const source = "# Ideas\r\n\r\nCustom introduction.\r\n",
    entry = {
      repo,
      number: 7,
      title: "Parser",
      url: forge + "/" + repo + "/wiki/Parser",
      source: forge + "/" + repo + "/issues/7",
    };
  const out = updateIndex(source, [entry]);
  assert(out.startsWith(source));
  assert.equal(updateIndex(out, [entry]), out);
});
for (const content of [
  "<!-- pi-gitea-archive:index:start -->",
  "<!-- pi-gitea-archive:index:end --><!-- pi-gitea-archive:index:start -->",
  "<!-- pi-gitea-archive:index:start --><!-- pi-gitea-archive:index:start --><!-- pi-gitea-archive:index:end -->",
])
  test("ambiguous index markers refused " + content, () =>
    assert.throws(
      () => updateIndex(content, []),
      (e) => e.code === "AMBIGUOUS_INDEX_FRAME",
    ),
  );
for (const d of [
  {},
  { numbers: [] },
  { ...input(), numbers: [1, 1] },
  { ...input(), numbers: [0] },
  { ...input(), proposals: {} },
  { ...input(), proposals: { 1: { reason: "" } } },
  { ...input(), extra: true },
])
  test("invalid lot/proposal rejected " + JSON.stringify(d), () =>
    assert.throws(() => validateArchive(d)),
  );
test("plan is read-only and contains preserved description, comments, labels and exact source", async () => {
  const { s, a } = setup({
    issues: [issue(1, { body: "Original body\n\n- criterion" })],
  });
  s.comments.set(repo + "#1", [
    {
      id: 10,
      body: "Original plan comment",
      user: { login: "alice" },
      created_at: "2026-01-01T00:00:00Z",
      issue_url: forge + "/" + repo + "/issues/1",
    },
  ]);
  current(s).comments = 1;
  const p = await a.archive(input());
  assert.equal(s.writes.length, 0);
  assert(p.issues[0].content.includes("Original body\n\n- criterion"));
  assert(p.issues[0].content.includes("Original plan comment"));
  assert(p.issues[0].content.includes("@alice"));
  assert(p.issues[0].content.includes("area:api"));
  assert(!JSON.stringify(p).includes(auth.token));
});
test("archive verifies all wiki before source closure and returns noop on reviewed complete plan", async () => {
  const { s, a } = setup();
  const result = await apply(a);
  assert.equal(result.outcome, "verified");
  assert.equal(current(s).state, "closed");
  assert(!current(s).labels.some((l) => /^status[/:]/i.test(l.name)));
  assert(current(s).labels.some((l) => l.name === "area:api"));
  assert.equal(comments(s).length, 1);
  assert(
    s.writes.findIndex((x) => x.path === "/wiki/new") <
      s.writes.findIndex((x) => x.path === "/issues/1/comments"),
  );
  const writes = s.writes.length,
    second = await apply(a);
  assert.equal(second.changed, false);
  assert.equal(s.writes.length, writes);
});
test("whole lot wiki verified before any comment, source links to another idea do not conflict on resume", async () => {
  const { s, a } = setup({
    issues: [
      issue(1, { body: "Related " + forge + "/" + repo + "/issues/2" }),
      issue(2),
    ],
  });
  await apply(a, input([1, 2]));
  assert.equal(s.writes.filter((x) => x.path === "/wiki/new").length, 3);
  const firstComment = s.writes.findIndex((x) => x.path.endsWith("/comments"));
  assert.equal(
    s.writes.slice(0, firstComment).filter((x) => x.path === "/wiki/new")
      .length,
    3,
  );
  assert.equal((await apply(a, input([1, 2]))).changed, false);
});
test("uninitialized wiki 404 treated empty only after writable enabled repository read", async () => {
  const { a } = setup({ empty404: true });
  assert.equal((await apply(a)).outcome, "verified");
});
for (const [name, change, code] of [
  [
    "assigned",
    (i) => {
      i.assignee = { login: "alice" };
      i.assignees = [{ login: "alice" }];
    },
    "ISSUE_NOT_ARCHIVABLE",
  ],
  ["locked", (i) => (i.is_locked = true), "ISSUE_NOT_ARCHIVABLE"],
  ["PR record", (i) => (i.pull_request = {}), "ISSUE_NOT_ARCHIVABLE"],
  [
    "scheduled milestone",
    (i) => (i.milestone = { id: 1 }),
    "ISSUE_NOT_ARCHIVABLE",
  ],
  ["due date", (i) => (i.due_date = "2027-01-01"), "ISSUE_NOT_ARCHIVABLE"],
  [
    "in progress",
    (i) => (i.labels[1] = { id: 90, name: "Status/In-Progress" }),
    "ARCHIVE_STATUS_CONFLICT",
  ],
  [
    "review",
    (i) => (i.labels[1] = { id: 90, name: "status:review" }),
    "ARCHIVE_STATUS_CONFLICT",
  ],
  [
    "done",
    (i) => (i.labels[1] = { id: 90, name: "status:done" }),
    "ARCHIVE_STATUS_CONFLICT",
  ],
  [
    "ambiguous statuses",
    (i) => i.labels.push({ id: 90, name: "status/ready" }),
    "ARCHIVE_STATUS_CONFLICT",
  ],
  [
    "PR reference in body",
    (i) => (i.body += " https://forge.test/owner/project/pulls/8"),
    "LINKED_IMPLEMENTATION",
  ],
  [
    "already closed unmanaged",
    (i) => (i.state = "closed"),
    "UNMANAGED_ARCHIVE_STATE",
  ],
])
  test("refuses " + name, async () => {
    const i = issue();
    change(i);
    const { s, a } = setup({ issues: [i] });
    await reject(a.archive(input()), code);
    assert.equal(s.writes.length, 0);
  });
for (const status of ["Status/READY", "status/paused"])
  test(
    "legacy case/status read and removed only in approved archive " + status,
    async () => {
      const i = issue();
      i.labels[1].name = status;
      const { s, a } = setup({ issues: [i] });
      await apply(a);
      assert(!current(s).labels.some((l) => /^status[/:]/i.test(l.name)));
      assert(!s.writes.some((x) => x.data?.labels));
    },
  );
for (const event of [
  {
    id: 1,
    type: "pull_ref",
    pull_request_url: forge + "/" + repo + "/pulls/5",
  },
  { id: 1, type: "commit_ref", ref_commit_sha: "a".repeat(40) },
  { id: 1, type: "review", review_id: 1 },
])
  test("timeline implementation links blocked " + event.type, async () => {
    const { s, a } = setup({ timeline: [event] });
    await reject(a.archive(input()), "LINKED_IMPLEMENTATION");
    assert.equal(s.writes.length, 0);
  });
test("dependency or blocks guard prevents archiving related executable graph", async () => {
  const { s, a } = setup({
    issues: [issue(), issue(2)],
    deps: { [repo + "#1"]: [repo + "#2"] },
  });
  await reject(a.archive(input()), "ISSUE_NOT_ARCHIVABLE");
  assert.equal(s.writes.length, 0);
});
test("changed after approval cannot reuse fingerprint", async () => {
  const { s, a } = setup();
  const p = await a.archive(input());
  current(s).updated_at = "2026-03-01T00:00:00Z";
  await reject(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    "APPROVED_PLAN_CHANGED",
  );
  assert.equal(s.writes.length, 0);
});
test("changed comments after approval cannot be lost", async () => {
  const { s, a } = setup();
  const p = await a.archive(input());
  s.comments.set(repo + "#1", [
    {
      id: 1,
      user: { login: "bob" },
      body: "new discussion",
      created_at: "2026-02-01",
      issue_url: forge + "/" + repo + "/issues/1",
    },
  ]);
  current(s).comments++;
  await reject(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    "APPROVED_PLAN_CHANGED",
  );
  assert.equal(s.writes.length, 0);
});
test("existing unmanaged linked page blocks closure", async () => {
  const { s, a } = setup({
    pages: [page("Manual", "Source " + forge + "/" + repo + "/issues/1")],
  });
  await reject(a.archive(input()), "UNMANAGED_ARCHIVE_PAGE");
  assert.equal(s.writes.length, 0);
});
test("legacy managed page requires explicit verified import, not silent closure", async () => {
  const { s, a } = setup({
    pages: [page("Legacy", "<!-- gitea-idea-incubator:issue=1 -->")],
  });
  await reject(a.archive(input()), "UNMANAGED_ARCHIVE_PAGE");
  assert.equal(s.writes.length, 0);
});
test("custom Ideas index preserved and updated; unrelated wiki page untouched", async () => {
  const original = "# Ideas\n\nCustom operator prose.\n",
    manual = page("Other", "Do not rewrite.");
  const { s, a } = setup({ pages: [page("Ideas", original), manual] });
  await apply(a);
  assert(decode(s.wiki.get("Ideas").content_base64).startsWith(original));
  assert.deepEqual(s.wiki.get("Other"), manual);
});
test("title collision allocates distinct issue suffix, no unrelated page overwritten", async () => {
  const { s, a } = setup({
    pages: [page("Execute guarded work", "Manual unrelated")],
  });
  const p = await a.archive(input());
  assert(p.issues[0].title.endsWith("issue 1"));
  await a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint });
  assert.equal(
    decode(s.wiki.get("Execute-guarded-work").content_base64),
    "Manual unrelated",
  );
});
test("unicode slug request is encoded once", async () => {
  const { a } = setup({
    issues: [issue(1, { title: "[TASK] Écriture future" })],
  });
  await apply(a);
  assert.equal((await apply(a)).changed, false);
});
for (const [status, outcome] of [
  [403, "rejected"],
  [500, "unknown"],
  [408, "unknown"],
])
  test(
    "first wiki HTTP " + status + " never comments/closes/retries",
    async () => {
      const { s, a } = setup({
        on: (q, c) =>
          q.method === "POST" && q.url.endsWith("/wiki/new")
            ? c.reply({}, status)
            : null,
      });
      const p = await a.archive(input());
      await reject(
        a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
        "HTTP_ERROR",
        outcome,
      );
      assert.equal(s.writes.length, 1);
      assert.equal(current(s).state, "open");
    },
  );
test("wiki false 2xx stops before source mutation", async () => {
  const { s, a } = setup({
    on: (q, c) =>
      q.method === "POST" && q.url.endsWith("/wiki/new")
        ? c.reply(page("Execute guarded work", "Wrong content"))
        : null,
  });
  const p = await a.archive(input());
  await assert.rejects(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    (e) => e.outcome === "partial",
  );
  assert.equal(current(s).state, "open");
  assert.equal(comments(s).length, 0);
});
test("partial page creation allows new approved plan to reuse page and finish", async () => {
  let rejectIndex = true;
  const { s, a } = setup({
    on: (q, c) =>
      rejectIndex && q.method === "POST" && q.data?.title === "Ideas"
        ? c.reply({}, 403)
        : null,
  });
  const p = await a.archive(input());
  await reject(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    "HTTP_ERROR",
    "partial",
  );
  assert.equal(s.wiki.size, 1);
  assert.equal(current(s).state, "open");
  rejectIndex = false;
  await apply(a);
  assert.equal(s.wiki.size, 2);
});
test("comment failure leaves verified wiki, new plan resumes without duplicated page", async () => {
  let blocked = true;
  const { s, a } = setup({
    on: (q, c) =>
      blocked && q.method === "POST" && q.url.endsWith("/comments")
        ? c.reply({}, 403)
        : null,
  });
  const p = await a.archive(input());
  await reject(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    "HTTP_ERROR",
    "partial",
  );
  assert.equal(s.wiki.size, 2);
  blocked = false;
  await apply(a);
  assert.equal(s.wiki.size, 2);
  assert.equal(comments(s).length, 1);
});
test("partial close after verified comment resumes using exact receipt, never duplicates it", async () => {
  let blocked = true;
  const { s, a } = setup({
    on: (q, c) =>
      blocked && q.method === "PATCH" && q.data?.state === "closed"
        ? c.reply({}, 403)
        : null,
  });
  const p = await a.archive(input());
  await reject(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    "HTTP_ERROR",
    "partial",
  );
  assert.equal(comments(s).length, 1);
  blocked = false;
  const r = await apply(a);
  assert.equal(r.changed, true);
  assert.equal(comments(s).length, 1);
});
test("changed source after wiki creation stops rather than overwriting archive or closing", async () => {
  const { s, a } = setup({
    on: (q, c) => {
      if (
        q.method === "GET" &&
        c.writes.length &&
        new URL(q.url).pathname.endsWith("/issues/1")
      )
        current(c).body = "Changed concurrently";
    },
  });
  const p = await a.archive(input());
  await reject(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    "ARCHIVE_SOURCE_CHANGED",
    "partial",
  );
  assert.equal(current(s).state, "open");
  assert.equal(comments(s).length, 0);
});
test("closed managed source with extra discussion cannot noop past preservation check", async () => {
  const { s, a } = setup();
  await apply(a);
  s.comments
    .get(repo + "#1")
    .push({
      id: 999,
      body: "New discussion",
      user: { login: "bob" },
      created_at: "2026-04-01",
      issue_url: forge + "/" + repo + "/issues/1",
    });
  current(s).comments++;
  await reject(a.archive(input()), "ARCHIVE_SOURCE_CHANGED");
});
test("promotion links new issue/page, leaves original closed and noops safely", async () => {
  const { s, a } = setup({ issues: [issue(), issue(2, { body: "" })] });
  const archived = await apply(a),
    url = archived.archived[0].url;
  const next = s.records.get(repo + "#2");
  next.body = "Idea source: " + url;
  const d = {
      number: 1,
      page: url.split("/wiki/")[1],
      newIssue: 2,
      reason: "New scope and criteria explicitly accepted",
    },
    p = await a.promote(d),
    old = clone(current(s));
  const r = await a.promote(d, {
    apply: true,
    expectedFingerprint: p.fingerprint,
  });
  assert.equal(r.outcome, "verified");
  assert.deepEqual(current(s), old);
  const body = decode(s.wiki.get(d.page).content_base64);
  assert(body.includes("Promoted to issue"));
  assert(body.includes(forge + "/" + repo + "/issues/2"));
  const q = await a.promote(d);
  assert.equal(
    (await a.promote(d, { apply: true, expectedFingerprint: q.fingerprint }))
      .changed,
    false,
  );
});
test("promotion without reciprocal new issue link refused", async () => {
  const { s, a } = setup({ issues: [issue(), issue(2)] });
  const r = await apply(a);
  await reject(
    a.promote({
      number: 1,
      page: r.archived[0].url.split("/wiki/")[1],
      newIssue: 2,
      reason: "Approved",
    }),
    "PROMOTION_NOT_READY",
  );
});
test("suggest requires explicit clock/stale period and never archives candidates", async () => {
  const { s, a } = setup({
    issues: [
      issue(1, { updated_at: "2020-01-01T00:00:00Z" }),
      issue(2, { actor: "bob" }),
    ],
  });
  assert.deepEqual(
    (
      await a.suggest({ now: "2026-01-01T00:00:00Z", staleDays: 90 })
    ).candidates.map((x) => x.number),
    [1],
  );
  assert.equal(s.writes.length, 0);
});
for (const args of [
  [],
  ["archive"],
  ["suggest", "--origin", forge, "--repo", repo, "--file", "x", "--apply"],
  ["archive", "--origin", forge, "--repo", repo, "--file", "x", "--apply"],
])
  test("CLI rejects unsafe syntax " + JSON.stringify(args), async () => {
    let authCalls = 0;
    assert.equal(
      await cli(args, {
        out: () => {},
        authLoader: async () => {
          authCalls++;
          return auth;
        },
      }),
      1,
    );
    assert.equal(authCalls, 0);
  });
test("CLI auth selects Pi-Issues; unexpected failures redacted", async () => {
  let selected;
  const out = [];
  await cli(["archive", "--origin", forge, "--repo", repo, "--file", "x"], {
    reader: async () => JSON.stringify(input()),
    out: (x) => out.push(x),
    authLoader: async (o) => {
      selected = o;
      throw Error(auth.token);
    },
  });
  assert.equal(selected.login, "Pi-Issues");
  assert(!out.join().includes(auth.token));
});
