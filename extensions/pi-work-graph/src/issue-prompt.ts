import { readFile } from "node:fs/promises";
import { stripFrontmatter } from "@earendil-works/pi-coding-agent";
import type { Item } from "./model.ts";

// Source canonique du harness personnel, indépendante du cwd du projet consulté.
export const ISSUE_TEMPLATE = new URL("../../../prompts/issue.md", import.meta.url);

export function renderIssuePrompt(template: string, item: Pick<Item, "repository" | "number" | "id">): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(item.repository) || item.repository.split("/").some(part => part === "." || part === "..") ||
      !Number.isSafeInteger(item.number) || item.number <= 0 || item.id !== `${item.repository}#${item.number}`) {
    throw new Error("Référence d’issue invalide.");
  }
  const body = stripFrontmatter(template).trim();
  // Ce renderer volontairement borné ne prétend pas être un moteur de snippets.
  if (!body.includes("$1") || /\$(?!1\b)/.test(body) || /\$1\d/.test(body) || /[\x00-\x08\x0b-\x1f\x7f]/.test(body)) {
    throw new Error("Le template issue.md doit utiliser uniquement la variable $1.");
  }
  return body.replace(/\$1\b/g, () => `${item.repository}#${item.number}`);
}

export async function loadIssuePrompt(item: Pick<Item, "repository" | "number" | "id">): Promise<string> {
  let template: string;
  try { template = await readFile(ISSUE_TEMPLATE, "utf8"); }
  catch { throw new Error("Template prompts/issue.md indisponible."); }
  return renderIssuePrompt(template, item);
}

/** Contrat local v1 : un éditeur personnalisé doit attester le mode prompt,
 * synchroniquement et sans modifier son état. Inconnu/erreur = refus, pas de
 * remplacement de l’éditeur ni de lecture de ses champs privés. */
export interface PromptInsertionUI {
  getEditorText(): string;
  getEditorComponent(): (Function & { canInsertPrompt?: () => boolean }) | undefined;
  setEditorText(text: string): void;
}

export function assertPromptInsertionAllowed(ui: PromptInsertionUI): void {
  if (ui.getEditorText() !== "") throw new Error("Brouillon conservé : vide l’éditeur avant de préparer le prompt.");
  const factory = ui.getEditorComponent();
  if (factory) {
    if (typeof factory.canInsertPrompt !== "function") {
      throw new Error("Éditeur personnalisé non compatible : recharge Pi après la mise à jour de l’éditeur.");
    }
    let allowed = false;
    try { allowed = factory.canInsertPrompt() === true; } catch { /* refus fermé */ }
    if (!allowed) throw new Error("Insertion refusée par l’éditeur : quitte le mode shell avant de préparer le prompt.");
  }
}

export function insertIssuePrompt(ui: PromptInsertionUI, text: string): void {
  // Revérifier après fermeture de l’overlay : un chargement asynchrone ne donne
  // aucune permission d’écraser un nouveau brouillon ou un changement de mode.
  assertPromptInsertionAllowed(ui);
  ui.setEditorText(text);
}
