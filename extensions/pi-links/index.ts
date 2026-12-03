// pi-links — liste filtrable des liens et fichiers cités dans les dernières
// réponses de Pi, pour les ouvrir au bon endroit (agents#168).
//
//   ctrl+shift+o  ou  /links
//   ⏎ ouvrir avec l'outil par défaut · → « Ouvrir avec… » · y (ou ctrl+y) copier · esc fermer
//
// La logique (extraction, résolution, choix de l'outil) vit dans links.ts.

import { spawn, spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { returnToTerminal } from "./terminal-focus.ts";
import { FEEDBACK_TYPE, pendingFeedback, ReviewQueue } from "./feedback.ts";
import { rewriteRelativeLinks } from "./rewrite.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { copyToClipboard, DynamicBorder } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter, Key, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { buildCommand, collectLinks, copyText, defaultTool, type LinkItem, type Tool, TOOL_LABELS, toolChoices } from "./links.ts";

const MAX_REPLIES = 10;
const VISIBLE = 12;

type Action = { item: LinkItem; tool: Tool | "choose" } | undefined;

/** Texte brut des N dernières réponses de l'assistant, la plus récente d'abord. */
function recentReplies(ctx: ExtensionContext): string[] {
	const out: string[] = [];
	const branch = ctx.sessionManager.getBranch();
	for (let i = branch.length - 1; i >= 0 && out.length < MAX_REPLIES; i--) {
		const e = branch[i] as { type: string; message?: { role?: string; content?: unknown } };
		if (e.type !== "message" || e.message?.role !== "assistant" || !Array.isArray(e.message.content)) continue;
		const text = (e.message.content as { type?: string; text?: string }[])
			.filter((c) => c?.type === "text")
			.map((c) => c.text ?? "")
			.join("\n");
		if (text.trim()) out.push(text);
	}
	return out;
}

function gitRoot(cwd: string): string | undefined {
	const r = spawnSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { encoding: "utf8", timeout: 2000 });
	return r.status === 0 ? r.stdout.trim() || undefined : undefined;
}

function itemLine(item: LinkItem): string {
	const icon = item.kind === "url" ? "🌐" : item.kind === "dir" ? "📁" : "📄";
	const miss = item.anchor && item.anchorFound === false ? " (titre introuvable)" : "";
	return `${icon} ${item.label}${miss}`;
}

function shortTool(t: Tool): string {
	return TOOL_LABELS[t].replace(/ \(.*\)$/u, "");
}

async function pickLink(ctx: ExtensionContext, items: LinkItem[]): Promise<Action> {
	return ctx.ui.custom<Action>((tui, theme, keybindings, done) => {
		let query = "";
		let filtered = items;
		let sel = 0;
		const refilter = () => {
			filtered = query ? fuzzyFilter(items, query, (i) => i.label) : items;
			sel = 0;
		};
		const border = new DynamicBorder((s: string) => theme.fg("accent", s));
		return {
			render(width: number): string[] {
				const lines: string[] = [...border.render(width)];
				lines.push(theme.fg("accent", theme.bold("Liens des dernières réponses")) + theme.fg("dim", `  (${filtered.length}/${items.length})`));
				lines.push(`${theme.fg("dim", "filtre ›")} ${query}${theme.fg("accent", "▏")}`);
				if (!filtered.length) lines.push(theme.fg("warning", "  Aucun lien ne correspond"));
				const start = Math.max(0, Math.min(sel - Math.floor(VISIBLE / 2), filtered.length - VISIBLE));
				for (let i = start; i < Math.min(filtered.length, start + VISIBLE); i++) {
					const it = filtered[i];
					if (i === sel) {
						const tool = theme.fg("dim", `  → ${shortTool(defaultTool(it))}`);
						const text = truncateToWidth(itemLine(it), Math.max(10, width - 2 - visibleWidth(tool)));
						lines.push(theme.fg("accent", `› ${text}`) + tool);
					} else {
						lines.push(`  ${itemLine(it)}`);
					}
				}
				if (filtered.length > VISIBLE) lines.push(theme.fg("dim", `  ${filtered.length} liens, ↑↓ pour défiler`));
				lines.push(theme.fg("dim", "⏎ ouvrir · → ouvrir avec… · y copier · ↑↓ choisir · tape pour filtrer · esc fermer"));
				lines.push(...border.render(width));
				return lines.map((l) => truncateToWidth(l, width));
			},
			invalidate() {
				border.invalidate();
			},
			handleInput(data: string) {
				const cur = filtered[sel];
				if (keybindings.matches(data, "tui.select.cancel")) return done(undefined);
				if (keybindings.matches(data, "tui.select.confirm")) return cur ? done({ item: cur, tool: defaultTool(cur) }) : undefined;
				if (matchesKey(data, Key.right) || matchesKey(data, Key.tab)) return cur ? done({ item: cur, tool: "choose" }) : undefined;
				// "y" copie tant que le filtre est vide ; ctrl+y copie toujours.
				if (matchesKey(data, Key.ctrl("y")) || (data === "y" && !query)) return cur ? done({ item: cur, tool: "copy" }) : undefined;
				if (keybindings.matches(data, "tui.select.up")) sel = filtered.length ? (sel - 1 + filtered.length) % filtered.length : 0;
				else if (keybindings.matches(data, "tui.select.down")) sel = filtered.length ? (sel + 1) % filtered.length : 0;
				else if (matchesKey(data, Key.backspace)) {
					query = query.slice(0, -1);
					refilter();
				} else if (!data.startsWith("\x1b") && [...data].length === 1 && data >= " " && data !== "\x7f") {
					query += data; // un caractère imprimable, accents compris
					refilter();
				} else return;
				tui.requestRender();
			},
		};
	});
}

function openerEnv() {
	return { ...process.env, PATH: `${homedir()}/.local/bin:/opt/homebrew/bin:${process.env.PATH ?? ""}` };
}

function run(ctx: ExtensionContext, item: LinkItem, tool: Exclude<Tool, "copy" | "plannotator">): void {
	const c = buildCommand(item, tool, { tuiosSession: process.env.TUIOS_SESSION });
	const env = openerEnv();
	try {
		const child = spawn(c.cmd, c.args, { detached: true, stdio: "ignore", env });
		child.on("error", (err) => ctx.ui.notify(`pi-links : impossible de lancer ${c.cmd} (${err.message})`, "error"));
		child.unref();
	} catch (err) {
		ctx.ui.notify(`pi-links : impossible de lancer ${c.cmd} (${(err as Error).message})`, "error");
		return;
	}
	const where = item.line && !item.anchor ? ` ligne ${item.line}` : "";
	const miss = item.anchor && item.anchorFound === false;
	ctx.ui.notify(`${shortTool(tool)} : ${item.label}${where}${miss ? " (titre introuvable, ouvert en haut)" : ""}`, miss ? "warning" : "info");
}

async function openLinks(ctx: ExtensionContext, annotate: (target: string) => void): Promise<void> {
	if (ctx.mode !== "tui") {
		ctx.ui.notify("pi-links : nécessite le mode interactif", "error");
		return;
	}
	const cwd = ctx.cwd;
	const bases = [...new Set([cwd, gitRoot(cwd)].filter((b): b is string => !!b))];
	const items = collectLinks(recentReplies(ctx), { cwd, bases });
	if (!items.length) {
		ctx.ui.notify(`pi-links : aucun lien ni fichier existant dans les ${MAX_REPLIES} dernières réponses`, "info");
		return;
	}
	const action = await pickLink(ctx, items);
	if (!action) return;
	let tool = action.tool;
	if (tool === "choose") {
		const choices = toolChoices(action.item);
		const labels = choices.map((t) => TOOL_LABELS[t]);
		const picked = await ctx.ui.select(`Ouvrir avec… ${action.item.label}`, labels);
		if (!picked) return;
		tool = choices[labels.indexOf(picked)];
	}
	if (tool === "copy") {
		const text = copyText(action.item);
		await copyToClipboard(text);
		ctx.ui.notify(`Copié : ${text}`, "info");
		return;
	}
	if (tool === "plannotator") annotate(action.item.target);
	else run(ctx, action.item, tool);
}

export default function piLinks(pi: ExtensionAPI) {
	const root = join(homedir(), ".plannotator", "feedback", "pi-links");
	let queue: ReviewQueue | undefined;
	pi.on("message_end", ({ message }, ctx) => {
		if (ctx.mode !== "tui" || process.env.PI_LINKS_REWRITE === "0" || message.role !== "assistant") return;
		let changed = false;
		const content = message.content.map((block) => {
			if (block.type !== "text") return block;
			const text = rewriteRelativeLinks(block.text, { bases: [ctx.sessionManager.getCwd()] });
			if (text === block.text) return block;
			changed = true;
			return { ...block, text };
		});
		if (changed) return { message: { ...message, content } };
	});
	pi.on("session_start", (_event, ctx) => {
		queue?.stop();
		queue = undefined;
		if (ctx.mode !== "tui") return;
		queue = new ReviewQueue(root, {
			idle: () => ctx.isIdle() && !ctx.hasPendingMessages(),
			onFeedback: () => { void returnToTerminal(openerEnv()); },
			post: (id, target, feedback) => {
				pi.sendMessage({
					customType: FEEDBACK_TYPE,
					content: `Annotations sur ${basename(target)}\n\nDocument : ${target}\n\nRéponds aux annotations ci-dessous sans modifier le fichier. Attends une demande explicite dans le chat avant toute modification.\n\nAnnotations :\n${feedback}`,
					display: true,
					details: { id },
				}, { triggerTurn: true, deliverAs: "followUp" });
			},
			confirmed: (id) => ctx.sessionManager.getEntries().some((entry) =>
				entry.type === "custom_message" && entry.customType === FEEDBACK_TYPE &&
				(entry.details as { id?: string } | undefined)?.id === id),
			status: (count) => ctx.ui.setStatus("pi-links", count ? `📝 ${count} revue${count > 1 ? "s" : ""} en cours` : undefined),
			warn: (message) => ctx.ui.notify(message, "warning"),
		}, (target, result, done) => {
			const child = spawn("plannotator", ["annotate", target, "--gate", "--json", "--result-file", result], {
				cwd: ctx.cwd, env: openerEnv(), detached: true, stdio: "ignore",
			});
			child.once("error", () => done(false));
			child.once("exit", (code) => done(code === 0));
			child.unref();
		});
		const pending = pendingFeedback(root);
		if (pending.length) ctx.ui.notify(`pi-links : ${pending.length} retour(s) conservé(s) dans ${root}. Aucun renvoi automatique.`, "info");
	});
	pi.on("session_shutdown", () => {
		queue?.stop();
		queue = undefined;
	});
	const open = (ctx: ExtensionContext) => {
		const owner = queue;
		return openLinks(ctx, (target) => {
			if (owner && owner === queue) owner.start(target);
			else ctx.ui.notify("pi-links : session d’annotation indisponible.", "warning");
		});
	};
	// Hyperkey = ctrl+alt+shift+super. Cela évite les raccourcis natifs de Pi
	// et les combinaisons Ctrl+Shift que le clavier AZERTY remappe.
	pi.registerShortcut("ctrl+alt+shift+super+b", {
		description: "Ouvrir un lien des dernières réponses (pi-links)",
		handler: open,
	});
	pi.registerCommand("links", {
		description: "Ouvrir un lien ou fichier cité dans les dernières réponses",
		handler: (_args, ctx) => open(ctx),
	});
}
