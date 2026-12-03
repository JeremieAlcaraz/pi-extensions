import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { headingLine, isMarkdown, nodeFs, parseTarget, resolvePath, type ResolveOptions } from "./links.ts";

// Deliberately only unambiguous inline Markdown links. Skip images, escaped
// syntax, comments and code spans. Keep the label, title and delimiters intact.
const INLINE = /<!--[\s\S]*?(?:-->|$)|(?<![\\`])(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|(?<![!\\])\[((?:[^\[\]\\\r\n`]|`[^`\r\n]+`)+)\]\([ \t]*(?:<([^<>\\\r\n]+)>|([^\s()<>\\]+))([ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?[ \t]*\)/gu;
const FENCE = /^( {0,3})(`{3,}|~{3,})([^\r\n]*)/u;

/** Rewrite destinations, not Markdown labels, and only for existing relative files. */
export function rewriteRelativeLinks(markdown: string, opts: ResolveOptions): string {
	if (!markdown.includes("](") || markdown.length > 256_000) return markdown;
	const fs = opts.fs ?? nodeFs;
	const cache = new Map<string, string>();
	const headings = new Map<string, string | null>();
	let remaining = 100;
	function destination(raw: string): string {
		const cached = cache.get(raw);
		if (cached !== undefined) return cached;
		if (remaining-- <= 0) return raw;
		const result = convert(raw);
		cache.set(raw, result);
		return result;
	}
	function convert(raw: string): string {
		if (raw.startsWith("#") || raw.startsWith("~") || isAbsolute(raw) || /[?\p{Cc}]/u.test(raw)) return raw;
		// A dotted bare filename with a numeric line suffix is not a URI scheme.
		if (/^[a-z][a-z\d+.-]*:/iu.test(raw) && !/^[\w.-]+\.[\w-]+:\d+(?::\d+)?(?:#.*)?$/u.test(raw)) return raw;
		const target = parseTarget(raw);
		if (!target || target.type !== "path" || isAbsolute(target.path) || target.path.startsWith("~")) return raw;
		const hit = resolvePath(target.path, opts);
		if (!hit || hit.kind !== "file") return raw;
		let line = target.line;
		if (target.anchor) {
			if (!isMarkdown(hit.abs)) return raw;
			if (!headings.has(hit.abs)) headings.set(hit.abs, fs.read(hit.abs));
			const doc = headings.get(hit.abs);
			line = doc ? headingLine(doc, target.anchor) : undefined;
			if (line === undefined) return raw;
		}
		if (line !== undefined && (!Number.isSafeInteger(line) || line < 1)) return raw;
		const url = pathToFileURL(hit.abs).href.replace(/[()]/g, (c) => c === "(" ? "%28" : "%29");
		return line === undefined ? url : `${url}#L${line}`;
	}

	const output: string[] = [];
	let prose = "";
	let fence: string | undefined;
	let comment = false;
	const flush = () => {
		output.push(prose.replace(INLINE, (whole, ticks, label, angle, bare) => {
			if (ticks || label === undefined) return whole;
			const raw = angle ?? bare;
			const start = label.length + 3 + (whole.slice(label.length + 3).match(/^[ \t]*/u)?.[0].length ?? 0) + (angle !== undefined ? 1 : 0);
			return whole.slice(0, start) + destination(raw) + whole.slice(start + raw.length);
		}));
		prose = "";
	};
	for (const line of markdown.match(/[^\n]*\n|[^\n]+$/gu) ?? []) {
		// Strip common quote/list containers only for recognizing fences.
		const body = line.replace(/^(?: {0,3}>[ \t]?)+/u, "").replace(/^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+/u, "");
		const marker = !comment ? body.match(FENCE) : null;
		if (fence || (marker && (marker[2][0] === "~" || !marker[3].includes("`")))) {
			flush();
			output.push(line);
			if (!fence) fence = marker![2];
			else if (marker && marker[2][0] === fence[0] && marker[2].length >= fence.length && !marker[3].trim()) fence = undefined;
		} else if (!comment && /^(?: {4}|\t)/u.test(body)) {
			flush();
			output.push(line);
		} else {
			prose += line;
			// Keep comment spans together, including fence-looking text inside them.
			for (const marker of line.matchAll(/<!--|-->/gu)) comment = marker[0] === "<!--";
		}
	}
	flush();
	return output.join("");
}
