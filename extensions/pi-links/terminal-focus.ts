import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
type Run = (command: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string>;
const runCommand: Run = async (command, args, env) => (await exec(command, args, { env, timeout: 2000 })).stdout;

function terminalBundle(processes: string, pid: number): string | undefined {
	const table = new Map<number, { parent: number; command: string }>();
	for (const line of processes.split("\n")) {
		const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
		if (match) table.set(Number(match[1]), { parent: Number(match[2]), command: match[3].trim() });
	}
	const seen = new Set<number>();
	while (pid > 1 && !seen.has(pid)) {
		seen.add(pid);
		const proc = table.get(pid);
		if (!proc) return;
		if (proc.command.endsWith("/kitty.app/Contents/MacOS/kitty")) return "net.kovidgoyal.kitty";
		if (proc.command.endsWith("/Ghostty.app/Contents/MacOS/ghostty")) return "com.mitchellh.ghostty";
		pid = proc.parent;
	}
}

/** A pane's TERM_PROGRAM can be inherited from an older attachment. Follow the live client instead. */
export async function returnToTerminal(env: NodeJS.ProcessEnv, run = runCommand, platform = process.platform): Promise<void> {
	const { TUIOS_PANE_ID: pane, TUIOS_SESSION: session } = env;
	if (platform !== "darwin" || !pane || !session) return;
	try {
		const clients: { session?: string; pid?: number }[] = JSON.parse(await run("tuios", ["list-clients", "--json"], env));
		const attached = clients.filter((c) => c.session && Number.isSafeInteger(c.pid) && c.pid! > 1);
		const matching = attached.filter((c) => c.session === session);
		// A renamed session may leave its previous name in the pane's environment.
		// In that case, only infer a client if the daemon has a single attachment.
		const pids = new Set((matching.length ? matching : attached.length === 1 ? attached : []).map((c) => c.pid!));
		if (pids.size !== 1) return;
		const [pid] = pids;
		const bundle = terminalBundle(await run("/bin/ps", ["-axo", "pid=,ppid=,comm="], env), pid);
		if (!bundle) return;
		await run("tuios", ["focus-window", "-s", session, "--", pane], env);
		await run("/usr/bin/open", ["-b", bundle], env);
	} catch { /* Focus is best effort; never interfere with feedback delivery. */ }
}
