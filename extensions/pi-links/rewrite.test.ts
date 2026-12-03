import assert from "node:assert/strict";
import test from "node:test";
import type { Fs } from "./links.ts";
import { rewriteRelativeLinks } from "./rewrite.ts";

const files = new Map([
	["/repo/README.md", "# Titre\n\n## Arbre de décision\n"],
	["/repo/src/main.ts", ""],
	["/repo/docs/Guide (été).md", "# Guide\n"],
]);
const fs: Fs = {
	kind: (path) => files.has(path) ? "file" : path === "/repo/docs" ? "dir" : null,
	read: (path) => files.get(path) ?? null,
};
const rewrite = (text: string) => rewriteRelativeLinks(text, { bases: ["/repo"], fs });

test("rewrites only the destination, including in a Markdown table", () => {
	assert.equal(rewrite('| **Doc** | [Mon `README`](  ./README.md "Titre") |'),
		'| **Doc** | [Mon `README`](  file:///repo/README.md "Titre") |');
	assert.equal(rewrite("[Guide](<docs/Guide (été).md>)"), "[Guide](<file:///repo/docs/Guide%20%28%C3%A9t%C3%A9%29.md>)");
});

test("retains line numbers and resolves Markdown headings", () => {
	assert.equal(rewrite("[Code](src/main.ts:20:3) [Intro](README.md:1) [Code](src/main.ts#L42)"),
		"[Code](file:///repo/src/main.ts#L20) [Intro](file:///repo/README.md#L1) [Code](file:///repo/src/main.ts#L42)");
	assert.equal(rewrite("[Arbre](README.md#arbre-de-décision) [Arbre](README.md#arbre-de-d%C3%A9cision)"),
		"[Arbre](file:///repo/README.md#L3) [Arbre](file:///repo/README.md#L3)");
});

test("preserves web URLs, absolute URLs, missing files, unresolved anchors and non-links", () => {
	const text = "[Web](https://example.test/README.md) [Mail](mailto:x@y.test) [Other](//example.test/README.md) [File](file:///repo/README.md) [Absolute](/repo/README.md) [Missing](absent.md) [Heading](README.md#absent) [Local](#titre) [Folder](docs) README.md ![Image](README.md) \\[Escaped](README.md)";
	assert.equal(rewrite(text), text);
});

test("preserves fenced, quoted fenced, indented and inline code, plus comments", () => {
	const link = "[Doc](README.md)";
	const protectedText = ["````md", link, "```", link, "````", "", "> ~~~md", `> ${link}`, "> ~~~", "", `    ${link}`, "", `\`${link}\``, `<!-- ${link} -->`, ""].join("\n");
	assert.equal(rewrite(protectedText + link), protectedText + "[Doc](file:///repo/README.md)");
	assert.equal(rewrite(`~~~\n${link}`), `~~~\n${link}`);
});

test("is idempotent and keeps literal line endings", () => {
	const once = rewrite("[Doc](README.md)\r\n\r\n[Code](src/main.ts#L42)\r\n");
	assert.equal(once, "[Doc](file:///repo/README.md)\r\n\r\n[Code](file:///repo/src/main.ts#L42)\r\n");
	assert.equal(rewrite(once), once);
});
