/**
 * Dollar Skill Invoker
 *
 * - Autocomplete: type $ to get skill suggestions in the native picker.
 * - Fallback transform: submitted "$skill" becomes "/skill:skill".
 *
 * This version does NOT replace the editor component, so it can coexist
 * with extensions like pi-powerline-footer that own the editor UI.
 */
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import type {
	AutocompleteItem,
	AutocompleteProvider,
	AutocompleteSuggestions,
} from "@mariozechner/pi-tui";

interface SkillItem {
	name: string;
	description: string;
}

function truncateDesc(desc: string, maxWords = 10): string {
	if (!desc) return "";
	const words = desc.split(/\s+/);
	if (words.length <= maxWords) return desc;
	return words.slice(0, maxWords).join(" ") + "…";
}

function extractDollarToken(textBeforeCursor: string): string | undefined {
	const match = textBeforeCursor.match(/(?:^|[ \t])\$([a-z0-9-]*)$/i);
	return match?.[1] ?? undefined;
}

function getSkills(pi: ExtensionAPI): SkillItem[] {
	return pi
		.getCommands()
		.filter((c) => c.source === "skill")
		.map((s) => ({
			name: s.name.replace(/^skill:/, ""),
			description: s.description ?? "",
		}));
}

function buildSkillSuggestions(skills: SkillItem[], query: string): AutocompleteItem[] {
	const lower = query.toLowerCase();
	return skills
		.filter((s) => s.name.toLowerCase().includes(lower))
		.slice(0, 12)
		.map((s) => ({
			value: `/skill:${s.name} `,
			label: `$${s.name}`,
			description: s.description ? `[Skill] ${truncateDesc(s.description)}` : "[Skill]",
		}));
}

function createDollarSkillProvider(current: AutocompleteProvider, pi: ExtensionAPI): AutocompleteProvider {
	return {
		async getSuggestions(lines, cursorLine, cursorCol, options): Promise<AutocompleteSuggestions | null> {
			const line = lines[cursorLine] ?? "";
			const textBeforeCursor = line.slice(0, cursorCol);
			const token = extractDollarToken(textBeforeCursor);
			if (token === undefined) {
				return current.getSuggestions(lines, cursorLine, cursorCol, options);
			}

			const suggestions = buildSkillSuggestions(getSkills(pi), token);
			if (suggestions.length === 0) {
				return current.getSuggestions(lines, cursorLine, cursorCol, options);
			}

			return {
				items: suggestions,
				prefix: `$${token}`,
			};
		},

		applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
			return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
		},

		shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
			return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true;
		},
	};
}

export default function dollarSkillInvoker(pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		ctx.ui.addAutocompleteProvider((current) => createDollarSkillProvider(current, pi));
	});

	// Fallback: if user submits $skill-name directly, transform input.
	pi.on("input", async (event, _ctx) => {
		if (event.source === "extension") return { action: "continue" };

		// Full-line: $skill-name [args]
		const full = event.text.match(/^\$([a-z0-9][a-z0-9-]*[a-z0-9])(?:\s+(.*))?$/);
		if (full) {
			const args = full[2] ?? "";
			return {
				action: "transform",
				text: args ? `/skill:${full[1]} ${args}` : `/skill:${full[1]}`,
			};
		}

		// Inline: replace all $skill-name occurrences
		const transformed = event.text.replace(/\$([a-z0-9][a-z0-9-]*[a-z0-9])/g, (_, name) => `/skill:${name}`);
		if (transformed !== event.text) {
			return { action: "transform", text: transformed };
		}

		return { action: "continue" };
	});
}
