import assert from "node:assert/strict";
import test from "node:test";
import {
	buildCommand,
	collectLinks,
	copyText,
	defaultTool,
	extractCandidates,
	type Fs,
	headingLine,
	type LinkItem,
	parseTarget,
	slugify,
	toolChoices,
	trimTrailing,
} from "./links.ts";

const HOME = "/home/j";
const CWD = "/repo";
const BR = `# Règles

## Arbre de décision

texte

## Arbre de décision

\`\`\`md
## Pas un titre
\`\`\`

### Cas « spécial » : l'été 2026
`;

const files: Record<string, string> = {
	"/repo/_factory/epic/business-rules.md": BR,
	"/repo/src/foo.go": "package foo\n",
	"/repo/README.md": "# Hello\n",
	"/repo/docs/guide v2.md": "# Guide\n",
	"/home/j/notes/todo.txt": "x",
	"/other/abs.ts": "x",
};
const dirs = new Set(["/repo", "/repo/src", "/repo/_factory", "/repo/_factory/epic", "/home/j", "/home/j/notes", "/other", "/repo/docs"]);
const fs: Fs = {
	kind: (p) => (p in files ? "file" : dirs.has(p) ? "dir" : null),
	read: (p) => files[p] ?? null,
};
const opts = { cwd: CWD, bases: [CWD], home: HOME, fs };
const collect = (...replies: string[]) => collectLinks(replies, opts);

test("trimTrailing retire la ponctuation mais garde les parenthèses équilibrées", () => {
	assert.equal(trimTrailing("src/foo.go."), "src/foo.go");
	assert.equal(trimTrailing("https://x.dev/a_(b))."), "https://x.dev/a_(b)");
	assert.equal(trimTrailing("a.md`**"), "a.md");
});

test("extractCandidates : liens markdown, URLs, chemins, mots ignorés", () => {
	const c = extractCandidates(
		"Voir [règles](_factory/epic/business-rules.md#arbre-de-décision), `src/foo.go:42` et https://example.com/a?b=1. Version 1.2.3, mot.isolé non ; fichier README.md.",
	);
	assert.deepEqual(c, ["_factory/epic/business-rules.md#arbre-de-décision", "src/foo.go:42", "https://example.com/a?b=1", "mot.isolé", "README.md"]);
	// "mot.isolé" est un candidat ; collectLinks l'écarte car il n'existe pas sur disque.
});

test("extractCandidates : lien markdown avec espaces entre chevrons", () => {
	assert.deepEqual(extractCandidates("[g](<docs/guide v2.md>)"), ["docs/guide v2.md"]);
});

test("parseTarget : ligne, colonne, #L, ancre encodée, file://", () => {
	assert.deepEqual(parseTarget("src/foo.go:42"), { type: "path", path: "src/foo.go", line: 42, col: undefined, anchor: undefined });
	assert.deepEqual(parseTarget("src/foo.go:42:7"), { type: "path", path: "src/foo.go", line: 42, col: 7, anchor: undefined });
	assert.deepEqual(parseTarget("src/foo.go#L87"), { type: "path", path: "src/foo.go", line: 87, col: undefined, anchor: undefined });
	assert.deepEqual(parseTarget("a.md#arbre-de-d%C3%A9cision"), { type: "path", path: "a.md", line: undefined, col: undefined, anchor: "arbre-de-décision" });
	assert.deepEqual(parseTarget("file:///repo/docs/guide%20v2.md#L3"), { type: "path", path: "/repo/docs/guide v2.md", line: 3, col: undefined, anchor: undefined });
	assert.deepEqual(parseTarget("https://x.dev"), { type: "url", url: "https://x.dev" });
	assert.equal(parseTarget("mailto:a@b.c"), null);
	assert.equal(parseTarget("#section"), null);
	assert.equal(parseTarget("ssh://host/x"), null);
});

test("slugify et headingLine : accents, doublons, blocs de code ignorés", () => {
	assert.equal(slugify("Arbre de décision"), "arbre-de-décision");
	assert.equal(slugify("Cas « spécial » : l'été 2026"), "cas--spécial---lété-2026");
	assert.equal(headingLine(BR, "arbre-de-décision"), 3);
	assert.equal(headingLine(BR, "arbre-de-décision-1"), 7);
	assert.equal(headingLine(BR, "arbre-de-d%C3%A9cision"), 3);
	assert.equal(headingLine(BR, "pas-un-titre"), undefined);
	assert.equal(headingLine(BR, "cas--spécial---lété-2026"), 13);
	assert.equal(headingLine(BR, "inconnu"), undefined);
});

test("collectLinks : cas de la capture (relatif + ancre accentuée) → ligne du titre", () => {
	const [item] = collect("| règle | [business-rules.md](_factory/epic/business-rules.md#arbre-de-décision) |");
	assert.equal(item.kind, "file");
	assert.equal(item.target, "/repo/_factory/epic/business-rules.md");
	assert.equal(item.line, 3);
	assert.equal(item.anchorFound, true);
	assert.equal(item.label, "_factory/epic/business-rules.md › arbre-de-décision");
});

test("collectLinks : réponse la plus récente d'abord, doublons fusionnés, inexistants ignorés", () => {
	const items = collect(
		"Récent : src/foo.go:42 et https://example.com",
		"Ancien : src/foo.go:42, missing/nope.ts, ~/notes/todo.txt, /other/abs.ts, src/ et https://example.com",
	);
	assert.deepEqual(
		items.map((i) => [i.label, i.reply]),
		[
			["src/foo.go:42", 0],
			["https://example.com", 0],
			["~/notes/todo.txt", 1],
			["/other/abs.ts", 1],
			["src/", 1],
		],
	);
	assert.equal(items.find((i) => i.label === "src/")?.kind, "dir");
});

test("collectLinks : ancre introuvable gardée sans ligne", () => {
	const [item] = collect("README.md#nope");
	assert.equal(item.line, undefined);
	assert.equal(item.anchorFound, false);
});

test("collectLinks : bloc de code et texte inline sont lus (texte brut)", () => {
	const items = collect("```\ncat src/foo.go\n```");
	assert.deepEqual(items.map((i) => i.target), ["/repo/src/foo.go"]);
});

test("outils : défaut et « Ouvrir avec »", () => {
	const md = { kind: "file", target: "/repo/README.md" } as const;
	assert.equal(defaultTool(md), "plannotator");
	assert.equal(defaultTool({ kind: "file", target: "/repo/src/foo.go" }), "nvim");
	assert.equal(defaultTool({ kind: "url", target: "https://x" }), "browser");
	assert.equal(defaultTool({ kind: "dir", target: "/repo/src" }), "superfile");
	assert.equal(defaultTool({ kind: "file", target: "/repo/a.pdf" }), "system");
	assert.deepEqual(toolChoices(md), ["plannotator", "plannotator-new-pane", "nvim", "typora", "system", "finder", "copy"]);
	assert.deepEqual(toolChoices({ kind: "url", target: "https://example.test/README.md" }), ["browser", "copy"]);
	assert.ok(!toolChoices({ kind: "file", target: "/repo/main.ts" }).includes("plannotator-new-pane"));
});

test("Plannotator : l’option nouveau panneau passe par le lanceur existant", () => {
	const item: LinkItem = { key: "k", kind: "file", target: "/repo/Mon document.md", label: "", reply: 0 };
	assert.deepEqual(buildCommand(item, "plannotator-new-pane", { tuiosSession: "s" }), {
		cmd: "sf-plannotator",
		args: ["/repo/Mon document.md"],
	});
});

test("buildCommand : nvim à la ligne dans un nouveau panneau TUIOS", () => {
	const item: LinkItem = { key: "k", kind: "file", target: "/repo/src/foo.go", line: 42, label: "", reply: 0 };
	assert.deepEqual(buildCommand(item, "nvim", { tuiosSession: "s" }), {
		cmd: "tuios",
		args: ["new-window", "--cwd", "/repo/src", "foo.go", "--", "nvim", "+42", "+normal! zz", "/repo/src/foo.go"],
	});
	assert.deepEqual(buildCommand({ ...item, kind: "url", target: "https://x" }, "browser", {}), { cmd: "open", args: ["https://x"] });
});

test("copyText : file:// encodé avec #L", () => {
	const item: LinkItem = { key: "k", kind: "file", target: "/repo/docs/guide v2.md", line: 3, label: "", reply: 0 };
	assert.equal(copyText(item), "file:///repo/docs/guide%20v2.md#L3");
});
