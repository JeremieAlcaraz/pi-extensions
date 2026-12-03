// Logique pure de pi-links : trouver les liens dans le texte brut des réponses,
// les résoudre en fichiers ou URLs, et choisir l'outil d'ouverture.
// Aucune dépendance à Pi : tout est testable avec node:test (links.test.ts).

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, normalize, relative } from "node:path";

/** Accès disque injectable (tests). */
export interface Fs {
	kind(path: string): "file" | "dir" | null;
	read(path: string): string | null;
}

export const nodeFs: Fs = {
	kind(path) {
		try {
			const s = statSync(path);
			return s.isDirectory() ? "dir" : s.isFile() ? "file" : null;
		} catch {
			return null;
		}
	},
	read(path) {
		try {
			return readFileSync(path, "utf8");
		} catch {
			return null;
		}
	},
};

/** Cible brute après analyse, avant résolution sur disque. */
export type Target =
	| { type: "url"; url: string }
	| { type: "path"; path: string; line?: number; col?: number; anchor?: string };

export interface LinkItem {
	/** Clé de déduplication. */
	key: string;
	kind: "url" | "file" | "dir";
	/** URL (kind=url) ou chemin absolu. */
	target: string;
	line?: number;
	col?: number;
	/** Ancre #titre demandée (décodée). */
	anchor?: string;
	/** true si l'ancre a été trouvée et convertie en ligne. */
	anchorFound?: boolean;
	/** Texte affiché dans la liste. */
	label: string;
	/** Réponse d'origine : 0 = la plus récente. */
	reply: number;
}

const PUNCT = new Set([".", ",", ";", ":", "!", "?", "*", "'", '"', "`", "»", ">"]);
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** Retire la ponctuation de fin de phrase et les fermants non ouverts. */
export function trimTrailing(token: string): string {
	let t = token;
	while (t.length) {
		const last = t[t.length - 1];
		const body = t.slice(0, -1);
		if (PUNCT.has(last)) t = body;
		else if (CLOSERS[last] && count(body, CLOSERS[last]) <= count(body, last)) t = body;
		else break;
	}
	return t;
}

function count(s: string, c: string): number {
	let n = 0;
	for (const ch of s) if (ch === c) n++;
	return n;
}

function safeDecode(s: string): string {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

// Caractères d'un segment de chemin : lettres Unicode (accents), chiffres et
// quelques symboles courants. Les espaces ne sont pris en charge que via les
// liens Markdown <...> ou l'encodage %20.
const SEG = String.raw`[\p{L}\p{N}\p{M}_.@+%~\-]+`;
const PATH_RE = new RegExp(
	String.raw`(?<![\p{L}\p{N}_/.~:@-])` + // pas au milieu d'un mot ou d'une URL
		String.raw`(?:~|\.{1,2})?/?${SEG}(?:/${SEG})*/?` +
		String.raw`(?:(?::\d+(?::\d+)?)|(?:#[^\s<>()\[\]{}"'|` + "`]+))?",
	"gu",
);
const URL_RE = /\b(?:https?|file):\/\/[^\s<>"'`|]+/gu;
const MD_LINK_RE = /\]\(\s*(<[^>\n]+>|[^)\s]+(?:\([^)\s]*\)[^)\s]*)*)(?:\s+"[^"]*")?\s*\)/gu;

/** Tokens candidats dans l'ordre d'apparition (liens Markdown, URLs, chemins). */
export function extractCandidates(text: string): string[] {
	const found: { at: number; raw: string }[] = [];
	const taken: [number, number][] = [];
	const overlaps = (a: number, b: number) => taken.some(([x, y]) => a < y && b > x);
	const take = (at: number, len: number, raw: string) => {
		taken.push([at, at + len]);
		found.push({ at, raw });
	};

	for (const m of text.matchAll(MD_LINK_RE)) {
		let raw = m[1];
		if (raw.startsWith("<")) raw = raw.slice(1, -1);
		take(m.index!, m[0].length, raw.trim());
	}
	for (const m of text.matchAll(URL_RE)) {
		if (overlaps(m.index!, m.index! + m[0].length)) continue;
		take(m.index!, m[0].length, trimTrailing(m[0]));
	}
	for (const m of text.matchAll(PATH_RE)) {
		const raw = trimTrailing(m[0]);
		if (!raw || overlaps(m.index!, m.index! + raw.length)) continue;
		if (!looksLikePath(raw)) continue;
		take(m.index!, raw.length, raw);
	}
	return found.sort((a, b) => a.at - b.at).map((f) => f.raw);
}

/** Écarte les mots isolés : il faut un "/" ou une extension de fichier. */
function looksLikePath(raw: string): boolean {
	const bare = raw.replace(/(?::\d+(?::\d+)?|#.*)$/u, "");
	if (bare.length < 2) return false;
	if (/^\d+([.,]\d+)*$/u.test(bare)) return false; // nombres, versions
	if (bare.includes("/")) return !/^\/+$/.test(bare);
	return /^[^.].*\.[\p{L}\p{N}]{1,8}$/u.test(bare) && /\p{L}/u.test(extname(bare));
}

/** Analyse un token en URL ou chemin + ligne/colonne/ancre. */
export function parseTarget(raw: string): Target | null {
	const token = raw.trim();
	if (!token) return null;
	if (/^https?:\/\//iu.test(token)) return { type: "url", url: token };
	if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(token) && !/^file:\/\//iu.test(token)) return null;
	if (/^(mailto|tel|data|javascript):/iu.test(token)) return null;

	let rest = token;
	if (/^file:\/\//iu.test(rest)) {
		rest = rest.replace(/^file:\/\/(localhost)?/iu, "");
		if (!rest.startsWith("/")) return null;
	}
	if (rest.startsWith("#")) return null; // ancre de la même page

	let anchor: string | undefined;
	let line: number | undefined;
	let col: number | undefined;
	const hash = rest.indexOf("#");
	if (hash >= 0) {
		const frag = safeDecode(rest.slice(hash + 1));
		rest = rest.slice(0, hash);
		const l = frag.match(/^L(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?$/u);
		if (l) {
			line = Number(l[1]);
			if (l[2]) col = Number(l[2]);
		} else if (frag) {
			anchor = frag;
		}
	}
	const q = rest.indexOf("?");
	if (q >= 0) rest = rest.slice(0, q);
	const lc = rest.match(/^(.*?):(\d+)(?::(\d+))?$/u);
	if (lc && lc[1]) {
		rest = lc[1];
		line ??= Number(lc[2]);
		if (lc[3]) col ??= Number(lc[3]);
	}
	const path = safeDecode(rest);
	if (!path) return null;
	return { type: "path", path, line, col, anchor };
}

/** Slug d'un titre façon GitHub (accents conservés). */
export function slugify(heading: string): string {
	return heading
		.normalize("NFC")
		.trim()
		.toLowerCase()
		.replace(/<[^>]+>/gu, "")
		.replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
		.replace(/\s/gu, "-");
}

/** Numéro de ligne (1-based) du titre Markdown dont le slug vaut anchor. */
export function headingLine(markdown: string, anchor: string): number | undefined {
	const wanted = slugify(safeDecode(anchor)).replace(/^-+|-+$/gu, "");
	const wantedRaw = safeDecode(anchor).normalize("NFC").toLowerCase();
	const seen = new Map<string, number>();
	let fence: string | null = null;
	const lines = markdown.split(/\r?\n/u);
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		const f = l.match(/^\s{0,3}(`{3,}|~{3,})/u);
		if (f) {
			if (!fence) fence = f[1][0];
			else if (f[1][0] === fence) fence = null;
			continue;
		}
		if (fence) continue;
		const h = l.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/u);
		if (!h) continue;
		const base = slugify(h[1].replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1"));
		const n = seen.get(base) ?? 0;
		seen.set(base, n + 1);
		const slug = n ? `${base}-${n}` : base;
		if (slug === wanted || slug === wantedRaw) return i + 1;
	}
	return undefined;
}

export interface ResolveOptions {
	/** Dossiers de base pour les chemins relatifs, dans l'ordre d'essai. */
	bases: string[];
	home?: string;
	fs?: Fs;
}

/** Chemin absolu existant, ou null. */
export function resolvePath(path: string, opts: ResolveOptions): { abs: string; kind: "file" | "dir" } | null {
	const fs = opts.fs ?? nodeFs;
	const home = opts.home ?? homedir();
	let p = path;
	if (p === "~" || p.startsWith("~/")) p = join(home, p.slice(1));
	const tries = isAbsolute(p) ? [p] : opts.bases.map((b) => join(b, p));
	for (const t of tries) {
		const abs = normalize(t).replace(/(.)\/+$/u, "$1");
		const kind = fs.kind(abs);
		if (kind) return { abs, kind };
	}
	return null;
}

export interface CollectOptions extends ResolveOptions {
	/** Dossier courant, pour afficher des chemins courts. */
	cwd: string;
	/** Nombre max de candidats examinés (protection). */
	maxCandidates?: number;
}

/**
 * Liens des réponses, la plus récente d'abord (replies[0] = plus récente),
 * dans l'ordre de lecture à l'intérieur d'une réponse. Sans doublon ; les
 * chemins inexistants sont ignorés.
 */
export function collectLinks(replies: string[], opts: CollectOptions): LinkItem[] {
	const fs = opts.fs ?? nodeFs;
	const home = opts.home ?? homedir();
	const out: LinkItem[] = [];
	const seen = new Set<string>();
	const misses = new Set<string>();
	const max = opts.maxCandidates ?? 400;
	let examined = 0;
	const mdCache = new Map<string, string | null>();

	for (let r = 0; r < replies.length; r++) {
		for (const raw of extractCandidates(replies[r])) {
			if (examined++ >= max) return out;
			const t = parseTarget(raw);
			if (!t) continue;
			if (t.type === "url") {
				const key = `url:${t.url}`;
				if (seen.has(key)) continue;
				seen.add(key);
				out.push({ key, kind: "url", target: t.url, label: t.url, reply: r });
				continue;
			}
			if (misses.has(t.path)) continue;
			const hit = resolvePath(t.path, { ...opts, fs, home });
			if (!hit) {
				misses.add(t.path);
				continue;
			}
			let { line } = t;
			let anchorFound: boolean | undefined;
			if (t.anchor && hit.kind === "file" && line === undefined) {
				if (!mdCache.has(hit.abs)) mdCache.set(hit.abs, isMarkdown(hit.abs) ? fs.read(hit.abs) : null);
				const md = mdCache.get(hit.abs);
				line = md ? headingLine(md, t.anchor) : undefined;
				anchorFound = line !== undefined;
			}
			const key = `${hit.kind}:${hit.abs}${line ? `:${line}` : ""}${t.anchor && !anchorFound ? `#${t.anchor}` : ""}`;
			if (seen.has(key)) continue;
			seen.add(key);
			out.push({
				key,
				kind: hit.kind,
				target: hit.abs,
				line,
				col: t.col,
				anchor: t.anchor,
				anchorFound,
				label: label(hit.abs, hit.kind, line, t.anchor, opts.cwd, home),
				reply: r,
			});
		}
	}
	return out;
}

export function shortPath(abs: string, cwd: string, home: string): string {
	const rel = relative(cwd, abs);
	if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return rel;
	if (abs === cwd) return ".";
	if (abs === home) return "~";
	if (abs.startsWith(`${home}/`)) return `~${abs.slice(home.length)}`;
	return abs;
}

function label(abs: string, kind: "file" | "dir", line: number | undefined, anchor: string | undefined, cwd: string, home: string): string {
	let s = shortPath(abs, cwd, home);
	if (kind === "dir" && !s.endsWith("/")) s += "/";
	if (anchor) s += ` › ${anchor}`;
	else if (line) s += `:${line}`;
	return s;
}

const MARKDOWN = new Set([".md", ".markdown", ".mdx"]);
const SYSTEM = new Set([".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".svg", ".mp4", ".mov", ".mp3", ".m4a", ".wav", ".zip", ".docx", ".xlsx", ".pptx", ".key", ".pages", ".numbers"]);

export function isMarkdown(path: string): boolean {
	return MARKDOWN.has(extname(path).toLowerCase());
}

export type Tool = "plannotator" | "plannotator-new-pane" | "nvim" | "browser" | "superfile" | "finder" | "system" | "typora" | "copy";

export const TOOL_LABELS: Record<Tool, string> = {
	plannotator: "Plannotator — annotations ici",
	"plannotator-new-pane": "Plannotator — annotations dans un nouveau panneau Pi",
	nvim: "Neovim (nouveau panneau TUIOS)",
	browser: "Navigateur",
	superfile: "superfile (nouveau panneau TUIOS)",
	finder: "Finder",
	system: "App par défaut de macOS",
	typora: "Typora",
	copy: "Copier le lien",
};

/** Outil lancé par ⏎. */
export function defaultTool(item: Pick<LinkItem, "kind" | "target">): Tool {
	if (item.kind === "url") return "browser";
	if (item.kind === "dir") return "superfile";
	if (isMarkdown(item.target)) return "plannotator";
	if (SYSTEM.has(extname(item.target).toLowerCase())) return "system";
	return "nvim";
}

/** Outils proposés par « Ouvrir avec… », l'outil par défaut en premier. */
export function toolChoices(item: Pick<LinkItem, "kind" | "target">): Tool[] {
	const list: Tool[] =
		item.kind === "url"
			? ["browser", "copy"]
			: item.kind === "dir"
				? ["superfile", "finder", "nvim", "copy"]
				: isMarkdown(item.target)
					? ["plannotator", "plannotator-new-pane", "nvim", "typora", "system", "finder", "copy"]
					: ["nvim", "system", "finder", "copy"];
	const d = defaultTool(item);
	return [d, ...list.filter((t) => t !== d)];
}

/** Texte copié : file:// cliquable pour les fichiers, avec #L<ligne>. */
export function copyText(item: LinkItem): string {
	if (item.kind === "url") return item.target;
	const enc = item.target.split("/").map(encodeURIComponent).join("/");
	return `file://${enc}${item.line ? `#L${item.line}` : ""}`;
}

export interface Command {
	cmd: string;
	args: string[];
}

export interface Env {
	/** Session TUIOS courante (TUIOS_SESSION) ; absent hors TUIOS. */
	tuiosSession?: string;
}

/** Commande d’ouverture hors presse-papiers et revue dans le Pi courant. */
export function buildCommand(item: LinkItem, tool: Exclude<Tool, "copy" | "plannotator">, env: Env): Command {
	const p = item.target;
	const dir = item.kind === "dir" ? p : dirname(p);
	const name = basename(p).slice(0, 24) || "pi-links";
	const inTuios = (argv: string[]): Command =>
		env.tuiosSession
			? { cmd: "tuios", args: ["new-window", "--cwd", dir, name, "--", ...argv] }
			: { cmd: "open", args: ["-a", "kitty", "--args", ...argv] };
	switch (tool) {
		case "plannotator-new-pane":
			return { cmd: "sf-plannotator", args: [p] };
		case "browser":
			return { cmd: "open", args: [p] };
		case "nvim": {
			const pos = item.line ? [item.col ? `+call cursor(${item.line},${item.col})` : `+${item.line}`, "+normal! zz"] : [];
			return inTuios(["nvim", ...pos, p]);
		}
		case "superfile":
			return env.tuiosSession ? inTuios(["spf", p]) : { cmd: "open", args: [p] };
		case "finder":
			return item.kind === "dir" ? { cmd: "open", args: [p] } : { cmd: "open", args: ["-R", p] };
		case "typora":
			return { cmd: "open", args: ["-a", "Typora", p] };
		case "system":
			return { cmd: "open", args: [p] };
	}
}
