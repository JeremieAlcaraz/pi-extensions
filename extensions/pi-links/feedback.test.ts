import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { pendingFeedback, ReviewQueue } from "./feedback.ts";

function setup(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "pi-links-test-"));
	const root = join(dir, "results");
	const posts: { id: string; target: string; feedback: string }[] = [];
	const confirmed = new Set<string>();
	const children: { file: string; done(ok: boolean): void }[] = [];
	const statuses: number[] = [];
	const warnings: string[] = [];
	const state = { idle: true, focusRequests: 0 };
	const queue = new ReviewQueue(root, {
		idle: () => state.idle,
		onFeedback: () => { state.focusRequests++; },
		post: (id, target, feedback) => posts.push({ id, target, feedback }),
		confirmed: (id) => confirmed.has(id),
		status: (count) => statuses.push(count),
		warn: (message) => warnings.push(message),
	}, (_target, file, done) => children.push({ file, done }), 60_000);
	t.after(() => {
		queue.stop();
		rmSync(dir, { recursive: true, force: true });
	});
	const result = (i: number, decision: string, feedback?: string) => {
		writeFileSync(children[i].file, JSON.stringify({ decision, feedback }), { mode: 0o600 });
		children[i].done(true);
	};
	return { queue, root, posts, confirmed, children, statuses, warnings, state, result };
}

test("waits for Pi to be idle; deletes the private result only after transcript confirmation", (t) => {
	const h = setup(t);
	h.queue.start("/repo/Règles.md");
	const file = h.children[0].file;
	assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
	assert.equal(statSync(join(dirname(file), "source.json")).mode & 0o777, 0o600);
	h.state.idle = false;
	h.result(0, "annotated", "   Une remarque.  ");
	h.queue.tick();
	assert.equal(h.posts.length, 0);
	assert.equal(h.state.focusRequests, 1);
	assert.ok(existsSync(file));
	h.state.idle = true;
	h.queue.tick();
	h.queue.tick();
	assert.equal(h.posts.length, 1);
	assert.equal(h.state.focusRequests, 1);
	assert.equal(h.posts[0].target, "/repo/Règles.md");
	assert.equal(h.posts[0].feedback, "Une remarque.");
	h.confirmed.add(h.posts[0].id);
	h.queue.tick();
	assert.equal(existsSync(file), false);
	assert.deepEqual(h.statuses, [1, 0]);
});

test("requests focus on CLI exit without waiting for a polling tick or idle Pi", async (t) => {
	const h = setup(t);
	h.state.idle = false;
	h.queue.start("/repo/guide.md");
	h.result(0, "annotated", "Ready");
	await Promise.resolve();
	assert.equal(h.state.focusRequests, 1);
	assert.deepEqual(h.posts, []);
	assert.ok(existsSync(h.children[0].file));
});

test("dismissed, empty approval and empty annotations do not post anything", (t) => {
	const h = setup(t);
	for (const name of ["a", "b", "c"]) h.queue.start(`/repo/${name}.md`);
	h.result(0, "dismissed");
	h.result(1, "approved");
	h.result(2, "annotated", "  ");
	h.queue.tick();
	assert.deepEqual(h.posts, []);
	assert.deepEqual(h.warnings, []);
	assert.equal(h.state.focusRequests, 0);
	assert.equal(h.statuses.at(-1), 0);
	assert.deepEqual(pendingFeedback(h.root), []);
});

test("parallel reviews stay distinct, even with the same basename and reverse completion order", (t) => {
	const h = setup(t);
	h.queue.start("/first/README.md");
	h.queue.start("/second/README.md");
	h.result(1, "approved", "second");
	h.queue.tick();
	h.result(0, "annotated", "first");
	h.queue.tick();
	assert.deepEqual(h.posts.map(({ target, feedback }) => [target, feedback]), [
		["/second/README.md", "second"], ["/first/README.md", "first"],
	]);
	assert.notEqual(h.posts[0].id, h.posts[1].id);
});

test("a child finishing after Pi shutdown is discoverable on the next startup, without auto-posting", (t) => {
	const h = setup(t);
	h.queue.start("/repo/guide.md");
	h.queue.stop();
	h.result(0, "annotated", "recovered");
	h.queue.tick();
	assert.deepEqual(h.posts, []);
	assert.deepEqual(pendingFeedback(h.root), [h.children[0].file]);
});

test("unconfirmed delivery keeps the result without retrying", (t) => {
	const h = setup(t);
	h.queue.start("/repo/guide.md");
	h.result(0, "annotated", "keep me");
	h.queue.tick(1);
	h.queue.tick(30_001);
	h.queue.tick(60_001);
	assert.equal(h.posts.length, 1);
	assert.equal(h.warnings.length, 1);
	assert.deepEqual(pendingFeedback(h.root), [h.children[0].file]);
});

test("CLI failure without a result warns; a malformed result is preserved", (t) => {
	const h = setup(t);
	h.queue.start("/repo/missing.md");
	h.queue.start("/repo/invalid.md");
	h.children[0].done(false);
	writeFileSync(h.children[1].file, "not JSON", { mode: 0o600 });
	h.children[1].done(false);
	h.queue.tick();
	assert.deepEqual(h.posts, []);
	assert.equal(h.warnings.length, 2);
	assert.equal(existsSync(dirname(h.children[0].file)), false);
	assert.ok(existsSync(h.children[1].file));
});
