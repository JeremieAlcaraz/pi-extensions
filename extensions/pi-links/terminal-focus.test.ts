import assert from "node:assert/strict";
import test from "node:test";
import { returnToTerminal } from "./terminal-focus.ts";

const env = { TERM_PROGRAM: "ghostty", TUIOS_SESSION: "session-0", TUIOS_PANE_ID: "origin" };
const attached = [{ session: "local-marigold", pid: 98700 }, { session: "", pid: 98700 }];
const kittyTree = `98700 98469 /usr/local/bin/tuios
98469 4389 /bin/zsh
4389 1 /Applications/kitty.app/Contents/MacOS/kitty`;

function setup(clients: typeof attached, focusFails = false) {
	const calls: string[][] = [];
	return {
		calls,
		run: async (command: string, args: string[]) => {
			calls.push([command, ...args]);
			if (args[0] === "list-clients") return JSON.stringify(clients);
			if (command === "/bin/ps") return kittyTree;
			if (args[0] === "focus-window" && focusFails) throw new Error("Pane not found");
			return "";
		},
	};
}

test("returns to the originating pane in Kitty despite stale Ghostty metadata", async () => {
	const { calls, run } = setup(attached);
	await returnToTerminal(env, run, "darwin");
	assert.deepEqual(calls.slice(-2), [
		["tuios", "focus-window", "-s", "session-0", "--", "origin"],
		["/usr/bin/open", "-b", "net.kovidgoyal.kitty"],
	]);
});

test("does not raise the terminal when pane selection fails", async () => {
	const { calls, run } = setup(attached, true);
	await returnToTerminal(env, run, "darwin");
	assert.equal(calls.at(-1)?.[1], "focus-window");
});

test("does not guess between unmatched live clients", async () => {
	const { calls, run } = setup([...attached, { session: "other", pid: 42 }]);
	await returnToTerminal(env, run, "darwin");
	assert.deepEqual(calls, [["tuios", "list-clients", "--json"]]);
});
