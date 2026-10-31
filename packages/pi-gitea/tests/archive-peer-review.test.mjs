import test from "node:test";
import assert from "node:assert/strict";
import { createArchive } from "../scripts/idea-archive.mjs";
import {
  archiveServer,
  issue,
  input,
  repo,
  forge,
  auth,
  page,
} from "./fixtures/archive/server.mjs";
const setup = (opts = {}) => {
  const s = archiveServer(opts),
    a = createArchive({ auth, repo, transport: s.transport });
  return { s, a };
};
const apply = async (a, d = input()) => {
  const p = await a.archive(d);
  return a.archive(d, { apply: true, expectedFingerprint: p.fingerprint });
};
for (const numbers of [[1], [1, 2]])
  test(
    "own closures update repo counters/timestamps without making the approved lot partial " +
      numbers,
    async () => {
      const { s, a } = setup({
        issues: numbers.map((n) => issue(n)),
        on: (q, c) => {
          if (new URL(q.url).pathname === "/api/v1/repos/" + repo) {
            c.meta.open_issues_count = [...c.records.values()].filter(
              (i) => i.state === "open",
            ).length;
            c.meta.updated_at = "activity-" + c.writes.length;
          }
        },
      });
      const result = await apply(a, input(numbers));
      assert.equal(result.outcome, "verified");
      assert(
        numbers.every((n) => s.records.get(repo + "#" + n).state === "closed"),
      );
      const writes = s.writes.length;
      assert.equal((await apply(a, input(numbers))).changed, false);
      assert.equal(s.writes.length, writes);
    },
  );
test("full repo metadata remains bound to the approval fingerprint before any write", async () => {
  const { s, a } = setup({ issues: [issue(), issue(2)] });
  const p = await a.archive(input());
  s.records.get(repo + "#2").state = "closed";
  await assert.rejects(
    a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
    (e) => e.code === "APPROVED_PLAN_CHANGED",
  );
  assert.equal(s.writes.length, 0);
});
for (const [field, value] of [
  ["id", 88],
  ["private", true],
  ["owner", { id: 9, login: "changed-owner" }],
  ["permissions", { push: true, admin: false }],
])
  test(
    "runtime wiki guard still detects changed authorization/identity " + field,
    async () => {
      const { s, a } = setup({
        on: (q, c) => {
          if (
            c.writes.length &&
            new URL(q.url).pathname === "/api/v1/repos/" + repo
          )
            c.meta[field] = value;
        },
      });
      const p = await a.archive(input());
      await assert.rejects(
        a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
        (e) => e.code === "WIKI_NOT_VERIFIED" && e.outcome === "partial",
      );
      assert.equal(s.records.get(repo + "#1").state, "open");
      assert.equal((s.comments.get(repo + "#1") ?? []).length, 0);
    },
  );
for (const update of [
  { has_wiki: false },
  { archived: true },
  { permissions: { push: false } },
])
  test(
    "writability loss remains blocking after the volatile-metadata correction " +
      JSON.stringify(update),
    async () => {
      const { s, a } = setup({
        on: (q, c) => {
          if (
            c.writes.length &&
            new URL(q.url).pathname === "/api/v1/repos/" + repo
          )
            Object.assign(c.meta, update);
        },
      });
      const p = await a.archive(input());
      await assert.rejects(
        a.archive(input(), { apply: true, expectedFingerprint: p.fingerprint }),
        (e) => e.code === "WIKI_NOT_WRITABLE" && e.outcome === "partial",
      );
      assert.equal(s.records.get(repo + "#1").state, "open");
    },
  );
for (const tail of ["10", "100", "1-other", "1/other"])
  test(
    "unrelated wiki reference has exact issue identity, not a prefix " + tail,
    async () => {
      const { s, a } = setup({
        pages: [
          page(
            "Other idea",
            "[Other source](" + forge + "/" + repo + "/issues/" + tail + ")",
          ),
        ],
      });
      const p = await a.archive(input());
      assert.equal(p.issues[0].existingPage, null);
      assert.equal(s.writes.length, 0);
    },
  );
for (const tail of ["1", "1#issuecomment-44", "1?from=index"])
  test(
    "exact source links including query/fragment retain unmanaged-page refusal " +
      tail,
    async () => {
      const { s, a } = setup({
        pages: [
          page(
            "Manual",
            "[Source](" + forge + "/" + repo + "/issues/" + tail + ")",
          ),
        ],
      });
      await assert.rejects(
        a.archive(input()),
        (e) => e.code === "UNMANAGED_ARCHIVE_PAGE",
      );
      assert.equal(s.writes.length, 0);
    },
  );
for (const suffix of [".", ",", ";"])
  test(
    "bare source auto-link keeps identity despite trailing sentence punctuation " +
      suffix,
    async () => {
      const { s, a } = setup({
        pages: [
          page(
            "Manual",
            "Source: " + forge + "/" + repo + "/issues/1" + suffix,
          ),
        ],
      });
      await assert.rejects(
        a.archive(input()),
        (e) => e.code === "UNMANAGED_ARCHIVE_PAGE",
      );
      assert.equal(s.writes.length, 0);
    },
  );
for (const divergence of ["title", "sub_url", "html_url"])
  test(
    "promotion rejects observed " +
      divergence +
      " drift during postflight even with approved content",
    async () => {
      let diverge = false;
      const { s, a } = setup({
        issues: [issue(), issue(2)],
        on: (q, c) => {
          const u = new URL(q.url);
          if (
            diverge &&
            q.method === "GET" &&
            u.pathname.includes("/wiki/page/")
          ) {
            const p = c.wiki.get(
              decodeURIComponent(u.pathname.split("/wiki/page/")[1]),
            );
            if (
              p &&
              Buffer.from(p.content_base64, "base64")
                .toString()
                .includes("Promoted to issue")
            ) {
              const actual = { ...p };
              if (divergence === "title") actual.title = "Unapproved title";
              else {
                actual.sub_url = "Other-page";
                actual.html_url = forge + "/" + repo + "/wiki/Other-page";
                if (divergence === "html_url")
                  actual.html_url = "https://foreign.example/wiki/Other-page";
              }
              return c.reply(actual);
            }
          }
        },
      });
      const r = await apply(a),
        url = r.archived[0].url;
      s.records.get(repo + "#2").body = "Idea source: " + url;
      const d = {
          number: 1,
          page: url.split("/wiki/")[1],
          newIssue: 2,
          reason: "Approved current issue",
        },
        p = await a.promote(d);
      diverge = true;
      await assert.rejects(
        a.promote(d, { apply: true, expectedFingerprint: p.fingerprint }),
        (e) =>
          e.outcome === "partial" &&
          (divergence === "html_url"
            ? e.code === "WIKI_URL_OUT_OF_SCOPE"
            : e.code === "PROMOTION_NOT_VERIFIED"),
      );
      assert.equal(s.records.get(repo + "#1").state, "closed");
      assert.equal(s.records.get(repo + "#2").state, "open");
    },
  );
