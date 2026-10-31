import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  archiveServer,
  auth,
  repo,
  forge,
  input,
  issue,
} from "./fixtures/archive/server.mjs";
const exec = promisify(execFile),
  helper = fileURLToPath(
    new URL("../scripts/idea-archive.mjs", import.meta.url),
  );
test("real Archive CLI/shared curl on synthetic loopback: lot plan/archive/noop then linked promotion", async () => {
  const s = archiveServer({ issues: [issue(), issue(2)] }),
    dir = await mkdtemp(join(tmpdir(), "gitea-archive-")),
    connections = new Set();
  let endpoint;
  const http = createServer(async (req, res) => {
    try {
      assert.equal(req.headers.authorization, "token " + auth.token);
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const reply = await s.transport({
        method: req.method,
        url: endpoint + req.url,
        data: raw ? JSON.parse(raw) : undefined,
      });
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(reply.body.replaceAll(forge, endpoint));
    } catch {
      res.writeHead(500);
      res.end("{}");
    }
  });
  http.on("connection", (socket) => {
    connections.add(socket);
    socket.on("close", () => connections.delete(socket));
  });
  await new Promise((r) => http.listen(0, "127.0.0.1", r));
  endpoint = "http://127.0.0.1:" + http.address().port;
  try {
    async function run(action, d, fp) {
      const file = join(dir, "operation.json");
      await writeFile(file, JSON.stringify(d));
      const args = [
        helper,
        action,
        "--origin",
        endpoint,
        "--repo",
        repo,
        "--file",
        file,
        ...(fp ? ["--apply", "--expected-fingerprint", fp] : []),
      ];
      const result = await exec(process.execPath, args, {
        env: { ...process.env, GITEA_URL: endpoint, GITEA_TOKEN: auth.token },
        timeout: 60000,
        maxBuffer: 262144,
      });
      assert(!result.stdout.includes(auth.token));
      return JSON.parse(result.stdout);
    }
    const d = input(),
      p = await run("archive", d);
    assert.equal(s.writes.length, 0);
    const r = await run("archive", d, p.fingerprint);
    assert.equal(r.outcome, "verified");
    assert.equal(s.records.get(repo + "#1").state, "closed");
    assert(
      !s.records
        .get(repo + "#1")
        .labels.some((l) => /^status[/:]/i.test(l.name)),
    );
    const count = s.writes.length,
      q = await run("archive", d);
    const noop = await run("archive", d, q.fingerprint);
    assert.equal(noop.changed, false);
    assert.equal(s.writes.length, count);
    assert.equal(s.comments.get(repo + "#1").length, 1);
    s.records.get(repo + "#2").body = "Idea source: " + r.archived[0].url;
    const promotion = {
        number: 1,
        page: r.archived[0].url.split("/wiki/")[1],
        newIssue: 2,
        reason: "New synthetic issue with separately accepted current criteria",
      },
      pp = await run("promote", promotion);
    assert.equal(
      (await run("promote", promotion, pp.fingerprint)).outcome,
      "verified",
    );
    assert.equal(s.records.get(repo + "#1").state, "closed");
    assert.equal(s.records.get(repo + "#2").state, "open");
  } finally {
    for (const socket of connections) socket.destroy();
    await new Promise((r) => http.close(r));
    await rm(dir, { recursive: true, force: true });
  }
});
