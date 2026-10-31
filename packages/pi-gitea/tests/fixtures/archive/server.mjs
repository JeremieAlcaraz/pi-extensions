import { server, issue, repo, forge, auth, clone } from "../execute/server.mjs";
export { issue, repo, forge, auth, clone };
export const input = (numbers = [1]) => ({
  numbers,
  proposals: Object.fromEntries(
    numbers.map((n) => [
      n,
      {
        reason: "Explicitly approved uncommitted idea",
        summary: "Retain a future proposal",
      },
    ]),
  ),
});
export function archiveServer({
  issues = [issue()],
  pages = [],
  on = () => {},
  timeline = [],
  cap = 50,
  empty404 = false,
  ...opts
} = {}) {
  const wiki = new Map(pages.map((p) => [p.sub_url, clone(p)]));
  let commits = 0;
  const s = server({
    issues,
    cap,
    ...opts,
    on: async (q, c) => {
      const path = new URL(q.url).pathname.split("/" + repo)[1];
      c.wiki = wiki;
      c.meta ??= {
        full_name: repo,
        has_wiki: true,
        archived: false,
        permissions: { push: true },
      };
      // Repo metadata also reflects issue/wiki activity, like the real API.
      if (q.method === "GET" && path === "") {
        c.meta.open_issues_count = [...c.records.values()].filter(
          (i) => i.repository.full_name === repo && i.state === "open",
        ).length;
        c.meta.updated_at = new Date(
          Date.UTC(2026, 0, 1, 0, 0, c.writes.length),
        ).toISOString();
      }
      const custom = await on(q, c);
      if (custom) return custom;
      const pageList = (xs) => {
        const u = new URL(q.url),
          size = Math.min(cap, Number(u.searchParams.get("limit") ?? 50)),
          start = (Number(u.searchParams.get("page") ?? 1) - 1) * size;
        return xs.slice(start, start + size);
      };
      if (path === "") return c.reply(c.meta);
      if (path === "/wiki/pages") {
        if (empty404 && !wiki.size) return c.reply({}, 404);
        return c.reply(
          pageList([...wiki.values()].map(({ content_base64, ...p }) => p)),
        );
      }
      if (path.startsWith("/wiki/page/") && q.method === "GET") {
        const slug = decodeURIComponent(path.slice("/wiki/page/".length));
        const p = wiki.get(slug) ?? wiki.get(encodeURIComponent(slug));
        return c.reply(p ?? {}, p ? 200 : 404);
      }
      if (
        (q.method === "POST" && path === "/wiki/new") ||
        (q.method === "PATCH" && path.startsWith("/wiki/page/"))
      ) {
        const slug =
          q.method === "POST"
            ? encodeURIComponent(q.data.title.replaceAll(" ", "-"))
            : decodeURIComponent(path.slice("/wiki/page/".length));
        const p = {
          title: q.data.title,
          sub_url: slug,
          html_url: forge + "/" + repo + "/wiki/" + slug,
          content_base64: q.data.content_base64,
          last_commit: { sha: String(++commits) },
          commit_count: commits,
        };
        wiki.set(slug, p);
        return c.reply(p);
      }
      if (q.method === "POST" && path.endsWith("/comments")) {
        const n = Number(path.match(/issues\/(\d+)/)[1]),
          i = c.records.get(repo + "#" + n),
          xs = c.comments.get(repo + "#" + n) ?? [],
          x = {
            id: 300 + c.calls.length,
            body: q.data.body,
            issue_url: forge + "/" + repo + "/issues/" + n,
            user: { login: "synthetic-agent" },
            created_at: "2026-02-01T00:00:00Z",
          };
        xs.push(x);
        c.comments.set(repo + "#" + n, xs);
        i.comments++;
        i.updated_at = x.created_at;
        return c.reply(x);
      }
      if (path.endsWith("/timeline")) {
        const n = Number(path.match(/issues\/(\d+)/)[1]),
          cs = c.comments.get(repo + "#" + n) ?? [];
        return c.reply(
          pageList([
            ...timeline,
            ...cs.map((x) => ({ ...x, type: "comment" })),
          ]),
        );
      }
      if (path.endsWith("/blocks")) return c.reply([]);
    },
  });
  s.wiki = wiki;
  return s;
}
export function page(title, body) {
  const sub_url = encodeURIComponent(title.replaceAll(" ", "-"));
  return {
    title,
    sub_url,
    html_url: forge + "/" + repo + "/wiki/" + sub_url,
    content_base64: Buffer.from(body).toString("base64"),
    last_commit: { sha: "initial" },
    commit_count: 1,
  };
}
