import test from "node:test";
import assert from "node:assert/strict";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { normalize } from "../src/gitea.ts";
import { demoSnapshot } from "../src/demo.ts";
import { WorkGraphPanel, initialState } from "../src/panel.ts";

const theme = {fg: (_color: string, text: string) => text, bg: (_color: string, text: string) => text, bold: (text: string) => text} as Theme;

test("hierarchy children use ascending numeric issue order without reordering roots or snapshot", () => {
  const item = (number: number, epic = false) => normalize({number, title: `Item ${number}`, state: "open", labels: epic ? [{name: "type/epic"}] : []}, "owner/agents");
  const [epic, otherEpic, independent, otherIndependent, high, low, middle] = [item(127, true), item(87, true), item(126), item(9), item(138), item(2), item(137)];
  const snapshot = {...demoSnapshot(), items: [epic, otherEpic, independent, otherIndependent, high, low, middle], relations: [high, middle, low].map(child => ({from: epic.id, to: child.id, type: "contains" as const}))};
  const before = JSON.stringify(snapshot);
  const state = initialState();
  const panel = new WorkGraphPanel(state, theme, () => {}, () => 80, () => {}, () => {}, () => {}, "agents");
  panel.setSnapshot(snapshot);
  state.expanded = [epic.id];
  // Inspect complete tree rows independently of the paginated viewport.
  const rows = (panel as unknown as {treeRows(width: number): {key?: string}[]}).treeRows(100);
  assert.deepEqual(rows.flatMap(row => row.key ? [row.key] : []), [epic.id, low.id, middle.id, high.id, otherEpic.id, independent.id, otherIndependent.id]);
  assert.equal(JSON.stringify(snapshot), before);
  state.query = "Item";
  state.status = "all";
  state.expanded = [];
  const filtered = (panel as unknown as {treeRows(width: number): {key?: string}[]}).treeRows(100);
  assert.deepEqual(filtered.flatMap(row => row.key ? [row.key] : []), rows.flatMap(row => row.key ? [row.key] : []));
});
