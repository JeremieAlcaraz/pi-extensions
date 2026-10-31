export type Kind = "umbrella" | "epic" | "issue";
export type Status = "todo" | "active" | "paused" | "done" | "cancelled" | "review" | "closed";
export type Nature = "feature" | "bug" | "improvement" | "maintenance" | "test" | "docs" | "unknown";
export interface Item {
  id: string; repository: string; number: number; title: string; body: string;
  kind: Kind; nature: Nature; status: Status; labels: string[]; url: string;
  createdAt?: string;
  explicitBlocked?: boolean; relationsComplete?: boolean; forgeState?: "open" | "closed"; unlabeled?: boolean;
}
export interface Relation { from: string; to: string; type: "contains" | "blocks" }
export interface RepositoryScope { mode?: "project" | "federated"; inventoried?: string[]; members?: string[]; primary: string; configured: string[]; missing: string[]; failed: string[]; maxItems: number }
export interface Snapshot { project: string; items: Item[]; relations: Relation[]; warnings: string[]; loadedAt: string; complete: boolean; scope?: RepositoryScope }
export const identity = (repository: string, number: number) => `${repository}#${number}`;
export const shortId = (item: Item) => `${item.repository.split("/").pop()}#${item.number}`;
export const isOpen = (item: Item) => item.forgeState !== "closed" && !["done","closed","cancelled"].includes(item.status);

export function validateRelations(items: Item[], input: Relation[]): Relation[] {
  const byId = new Map(items.map(item => [item.id, item])), parents = new Map<string, string>();
  const unique = new Map<string, Relation>();
  for (const link of input) {
    const from = byId.get(link.from), to = byId.get(link.to);
    if (!from || !to) throw new Error(`Relation inconnue : ${link.from} → ${link.to}`);
    if (from.id === to.id) throw new Error("Une issue ne peut pas se relier à elle-même.");
    if (link.type === "contains") {
      if (!(from.kind === "umbrella" && to.kind !== "umbrella" || from.kind === "epic" && to.kind === "issue")) throw new Error("Regroupement incompatible avec les types d’issues.");
      if (parents.has(to.id) && parents.get(to.id) !== from.id) throw new Error(`Deux parents pour ${to.id}`);
      parents.set(to.id, from.id);
    } else if (from.kind !== "issue" || to.kind !== "issue") throw new Error("Une dépendance d’exécution doit relier deux issues.");
    unique.set(`${link.type}:${from.id}:${to.id}`, link);
  }
  const links = [...unique.values()];
  for (const type of ["contains", "blocks"] as const) {
    const visited = new Set<string>(), active = new Set<string>();
    function visit(id: string) {
      if (active.has(id)) throw new Error(`Cycle ${type} détecté : ${id}`);
      if (visited.has(id)) return;
      active.add(id);links.filter(link => link.type === type && link.from === id).forEach(link => visit(link.to));active.delete(id);visited.add(id);
    }
    items.forEach(item => visit(item.id));
  }
  return links;
}
export function availability(snapshot: Snapshot, item: Item): Status | "ready" | "blocked" | "unknown" {
  if (item.status !== "todo") return item.status;
  const byId = new Map(snapshot.items.map(node => [node.id, node]));
  if (item.explicitBlocked || snapshot.relations.some(link => link.type === "blocks" && link.to === item.id && byId.get(link.from)?.status !== "done")) return "blocked";
  return item.relationsComplete === false ? "unknown" : "ready";
}
// Presentation traverses containers too; accounting below deliberately does not.
export function hierarchyDescendants(snapshot: Snapshot, id: string): Item[] {
  const ids = new Set<string>();
  function visit(parent: string) { snapshot.relations.filter(link => link.type === "contains" && link.from === parent).forEach(link => {if (!ids.has(link.to)) {ids.add(link.to);visit(link.to);}}); }
  visit(id);return snapshot.items.filter(item => ids.has(item.id));
}
export function descendants(snapshot: Snapshot, id: string): Item[] {
  return hierarchyDescendants(snapshot,id).filter(item => item.kind === "issue" && item.status !== "cancelled");
}
export function progress(snapshot: Snapshot, id: string): string {
  const issues = descendants(snapshot, id);
  return `${issues.filter(item => item.status === "done").length}/${issues.length}${snapshot.complete ? "" : "+"}`;
}
export function progressLabel(snapshot: Snapshot, id: string): string {
  const issues=descendants(snapshot,id);
  if (!issues.length) return snapshot.complete ? "Aucune issue liée" : "Liens incomplets";
  return `${progress(snapshot,id)} terminées`;
}
export function groupAwaitingValidation(snapshot: Snapshot, item: Item): boolean {
  if (item.kind === "issue" || !isOpen(item) || !snapshot.complete || item.relationsComplete === false) return false;
  const issues = descendants(snapshot, item.id);
  return issues.length > 0 && issues.every(child => child.status === "done");
}
export function dependencyLevels(snapshot: Snapshot, items = snapshot.items.filter(item => item.kind === "issue")): Item[][] {
  const levels = new Map<string, number>();
  function level(id: string): number {if (levels.has(id)) return levels.get(id)!;const parents = snapshot.relations.filter(link => link.type === "blocks" && link.to === id);const value = parents.length ? 1 + Math.max(...parents.map(link => level(link.from))) : 0;levels.set(id, value);return value;}
  items.forEach(item => level(item.id));
  return [...new Set(items.map(item => levels.get(item.id)!))].sort((a,b) => a-b).map(value => items.filter(item => levels.get(item.id) === value));
}
