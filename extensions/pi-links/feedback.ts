import { closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const MAX_RESULT_BYTES = 1024 * 1024;
const JOB_PREFIX = "review-";
export const FEEDBACK_TYPE = "pi-links-annotations";

/** undefined = missing, null = deliberately silent, string = submitted feedback. */
function readResult(file: string): string | null | undefined {
	let fd: number;
	try {
		fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile() || stat.size > MAX_RESULT_BYTES) throw new Error("Invalid annotation result size or type");
		const bytes = Buffer.alloc(stat.size);
		let offset = 0;
		while (offset < bytes.length) {
			const read = readSync(fd, bytes, offset, bytes.length - offset, null);
			if (!read) throw new Error("Incomplete annotation result");
			offset += read;
		}
		const result = JSON.parse(bytes.toString("utf8"));
		if (result?.decision === "dismissed") return null;
		if (result?.decision !== "annotated" && result?.decision !== "approved") throw new Error("Unknown annotation decision");
		if (result.feedback === undefined && result.decision === "approved") return null;
		if (typeof result.feedback !== "string") throw new Error("Invalid annotation feedback");
		return result.feedback.trim() || null;
	} finally {
		closeSync(fd);
	}
}

interface Job {
	dir: string;
	file: string;
	target: string;
	ended?: { ok: boolean };
	sentAt?: number;
	feedback?: string;
}

interface Host {
	idle(): boolean;
	onFeedback?(): void;
	post(id: string, target: string, feedback: string): void;
	confirmed(id: string): boolean;
	status(count: number): void;
	warn(text: string): void;
}

type Launch = (target: string, result: string, done: (ok: boolean) => void) => void;

/** Owns reviews for one loaded Pi session. Children can publish after stop(). */
export class ReviewQueue {
	private jobs = new Set<Job>();
	private timer?: ReturnType<typeof setInterval>;
	private stopped = false;

	private readonly root: string;
	private readonly host: Host;
	private readonly launch: Launch;
	private readonly intervalMs: number;

	constructor(root: string, host: Host, launch: Launch, intervalMs = 1000) {
		this.root = root;
		this.host = host;
		this.launch = launch;
		this.intervalMs = intervalMs;
	}

	start(target: string): void {
		if (this.stopped) return;
		try {
			mkdirSync(this.root, { recursive: true, mode: 0o700 });
			const root = lstatSync(this.root);
			if (!root.isDirectory() || (root.mode & 0o077) !== 0 || root.uid !== process.getuid?.()) {
				throw new Error("Le dossier de retours doit être privé (0700)");
			}
			const dir = mkdtempSync(join(this.root, JOB_PREFIX));
			try {
				writeFileSync(join(dir, "source.json"), JSON.stringify({ target }), { mode: 0o600, flag: "wx" });
			} catch (error) {
				rmdirSync(dir);
				throw error;
			}
			const job: Job = { dir, file: join(dir, "result.json"), target };
			this.jobs.add(job);
			try {
				this.launch(target, job.file, (ok) => this.onExit(job, ok));
			} catch {
				this.onExit(job, false);
			}
		} catch {
			this.host.warn("pi-links : impossible de préparer le dossier privé des annotations.");
			return;
		}
		this.host.status(this.jobs.size);
		if (!this.timer) {
			this.timer = setInterval(() => this.tick(), this.intervalMs);
			this.timer.unref();
		}
	}

	private onExit(job: Job, ok: boolean): void {
		if (job.ended || !this.jobs.has(job)) return;
		job.ended = { ok };
		// The CLI publishes its result before exiting. Don't wait for polling.
		// Defer to allow start() to finish registering even a synchronous failure.
		queueMicrotask(() => { if (this.jobs.has(job)) this.tick(); });
	}

	/** Only send when idle. Keep the disk copy until Pi records the message. */
	tick(now = Date.now()): void {
		if (this.stopped) return;
		const count = this.jobs.size;
		for (const job of this.jobs) {
			try {
				const id = basename(job.dir);
				if (job.sentAt !== undefined) {
					if (this.host.confirmed(id)) this.finish(job);
					else if (now - job.sentAt >= 30_000) throw new Error("Feedback not confirmed");
					continue;
				}
				const feedback = job.feedback ?? readResult(job.file);
				if (feedback === undefined) {
					if (job.ended) {
						this.finish(job, false);
						if (!job.ended.ok) this.host.warn("pi-links : Plannotator s’est arrêté avant de produire un résultat.");
					}
					continue;
				}
				if (feedback === null) {
					this.finish(job);
					continue;
				}
				if (job.feedback === undefined) {
					job.feedback = feedback;
					try { this.host.onFeedback?.(); } catch { /* Focus is best effort. */ }
				}
				if (this.host.idle()) {
					job.sentAt = now;
					this.host.post(id, job.target, feedback);
					// Do not start two Pi turns on the same tick.
					break;
				}
			} catch {
				this.jobs.delete(job);
				this.host.warn(`pi-links : retour non confirmé. Fichier à vérifier : ${job.file}`);
			}
		}
		if (count !== this.jobs.size) this.host.status(this.jobs.size);
		if (!this.jobs.size) this.clearTimer();
	}

	private finish(job: Job, hasResult = true): void {
		if (hasResult) unlinkSync(job.file);
		unlinkSync(join(job.dir, "source.json"));
		rmdirSync(job.dir);
		this.jobs.delete(job);
	}

	private clearTimer(): void {
		clearInterval(this.timer);
		this.timer = undefined;
	}

	stop(): void {
		this.stopped = true;
		this.clearTimer();
		this.jobs.clear();
	}
}

/** Report recoverable files, never inject old feedback into a different session. */
export function pendingFeedback(root: string): string[] {
	const files: string[] = [];
	try {
		if (!lstatSync(root).isDirectory()) return files;
		for (const entry of readdirSync(root, { withFileTypes: true })) {
			if (!entry.isDirectory() || !entry.name.startsWith(JOB_PREFIX)) continue;
			const file = join(root, entry.name, "result.json");
			try {
				if (typeof readResult(file) === "string") files.push(file);
			} catch { /* Leave unreadable results intact. */ }
		}
	} catch { /* No private spool yet, or not readable. */ }
	return files;
}
