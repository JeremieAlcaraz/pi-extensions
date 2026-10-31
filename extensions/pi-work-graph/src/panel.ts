import { matchesKey, sliceByColumn, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { render as renderDiagram } from "grok-mermaid";
import type { LoadMetrics } from "./metrics.ts";
import { FRESH_MS, type LoadView } from "./loading-controller.ts";

export function presentationFresh(view:LoadView,now=Date.now()) {
  const age=now-Date.parse(view.snapshot?.loadedAt??'');
  return view.freshness==='fresh'&&Number.isFinite(age)&&age>=0&&age<FRESH_MS;
}

export function freshnessLabel(view:LoadView,now=Date.now()):string {
  if(!view.snapshot)return view.refreshing?'Connexion Gitea…':'';
  const date=new Date(view.snapshot.loadedAt),age=now-date.getTime();
  const origin=view.source==='memory'?'Cache mémoire':view.source==='disk'?'Cache disque':'Gitea';
  const status=presentationFresh(view,now)?'frais':view.freshness==='uncertain'?'action incertaine':view.freshness==='error'?'échec':'ancien';
  const duration=!Number.isFinite(age)||age<0?'horloge à vérifier':age<60_000?`${Math.floor(age/1000)} s`:`${Math.floor(age/60_000)} min`;
  const at=Number.isFinite(date.getTime())?date.toISOString().slice(0,19).replace('T',' ')+' UTC':'date inconnue';
  return `${origin} · ${status} ${duration} · ${at}${view.refreshing?' · ↻ actualisation…':''}`;
}
import { availability, descendants, hierarchyDescendants, dependencyLevels, groupAwaitingValidation, isOpen, progress, progressLabel, shortId, type Item, type Snapshot } from "./model.ts";

export interface ViewState { selected: string | null; expanded: string[]; detail: string | null; dependencies: boolean; view: "tree" | "graph"; graphMode: "blocks" | "contains"; query: string; status: string; nature: string; scope: "context" | "repository"; anchor: string | null }
export const initialState = (): ViewState => ({selected: null, expanded: [], detail: null, dependencies: false, view: "tree", graphMode: "blocks", query: "", status: "open", nature: "all", scope: "repository", anchor: null});
export const safeText = (value: string) => value.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))|[\x00-\x08\x0b-\x1f\x7f]/g, "");
const icons = {umbrella: "☂", epic: "◈", feature: "✧", bug: "⚑", improvement: "↗", maintenance: "⚒", test: "⚗", docs: "▤", unknown: "□"};
const statuses: Record<string, string> = {ready: "○", active: "▶", blocked: "⊘", done: "✓", paused: "Ⅱ", cancelled: "×", closed: "?", unknown: "?", review: "◇", todo: "·"};
const statusLabels: Record<string,string> = {ready:"Prête",active:"En cours",blocked:"Bloquée",done:"Terminée",paused:"En pause",cancelled:"Annulée",closed:"Fermée",unknown:"À vérifier",review:"En revue",todo:"À faire"};
const natureLabels = {feature:"Feature",bug:"Bug",improvement:"Amélioration",maintenance:"Maintenance",test:"Test",docs:"Documentation",unknown:"Issue"};
const natureColors: Record<Item["nature"],ThemeColor> = {feature:"syntaxFunction",bug:"error",improvement:"success",maintenance:"muted",test:"warning",docs:"syntaxString",unknown:"muted"};
interface Row { text: string; key?: string; target?: string; item?: Item; depth?: number; owner?: string; context?: string }
export interface PanelActions { open: (item: Item) => Promise<void>; close: (item: Item) => Promise<Item>; preparePrompt?: (item: Item) => Promise<void> }
function fuzzy(query: string, text: string) {let i = 0;const q = query.toLowerCase();for (const char of text.toLowerCase()) if (char === q[i]) i++;return i === q.length;}
export class WorkGraphPanel implements Component {
  snapshot: Snapshot | null = null;
  error = "";
  loading = true;
  private loadMetrics?: LoadMetrics;
  private loadView?:LoadView;
  private rows: Row[] = [];
  private offset = 0;
  private graphOffset = 0;
  private graphPan = 0;
  private graphMaxPan = 0;
  private followGraph = false;
  private searchMode = false;
  private fullDetail = false;
  private showWarnings = false;
  private showIndependent = true;
  private back: string | null = null;
  private detailScroll = false;
  private disposed = false;
  private confirmation: Item | null = null;
  private actionBusy = false;
  private actionMessage = "";
  private actions?: PanelActions;
  public state: ViewState;
  public project: string;
  private theme: Theme;
  private requestRender: () => void;
  private terminalRows: () => number;
  private done: () => void;
  private refresh: () => void;
  private save: (state: ViewState) => void;
  constructor(state: ViewState, theme: Theme, requestRender: () => void, terminalRows: () => number, done: () => void, refresh: () => void, save: (state: ViewState) => void, project: string, actions?: PanelActions) {
    this.state=state;this.theme=theme;this.requestRender=requestRender;this.terminalRows=terminalRows;this.done=done;this.refresh=refresh;this.save=save;this.project=project;
    this.actions=actions;
  }
  setSnapshot(snapshot: Snapshot, metrics?: LoadMetrics) {
    if (this.disposed) return;
    this.loadMetrics=metrics;
    this.snapshot = snapshot;this.project = snapshot.project;this.loading = false;this.error = "";
    const eligible = (item: Item) => snapshot.scope?.mode!=="project" || snapshot.scope.members?.includes(item.id)===true;
    const candidates=snapshot.items.filter(eligible),primary=snapshot.scope?.primary;
    if (!candidates.some(item => item.id === this.state.selected && (this.state.status !== "open" || isOpen(item)))) this.state.selected = candidates.find(item => item.repository===primary && item.kind === "issue" && item.status === "active" && isOpen(item))?.id ?? candidates.find(item => item.kind === "issue" && item.status === "active" && isOpen(item))?.id ?? candidates.find(item => item.kind !== "issue" && isOpen(item) && !snapshot.relations.some(link=>link.type === "contains" && link.to === item.id))?.id ?? candidates.find(item => isOpen(item))?.id ?? (this.state.status === "open" ? null : candidates[0]?.id ?? null);
    if (!snapshot.items.some(item => item.id === this.state.anchor)) this.state.anchor = this.state.selected;
    this.reveal(this.state.selected);this.requestRender();
  }
  setLoadView(view:LoadView,metrics?:LoadMetrics) {
    if(this.disposed)return;
    this.loadView=view;
    if(view.snapshot)this.setSnapshot({...view.snapshot,complete:view.snapshot.complete&&presentationFresh(view)},metrics);
    else {this.snapshot=null;this.rows=[];this.loadMetrics=metrics;}
    this.loading=view.refreshing;this.error=safeText(view.error??'');this.requestRender();
  }
  private reveal(target: string | null) {
    let parent = this.snapshot?.relations.find(link => link.type === "contains" && link.to === target)?.from;
    while (parent) {if (!this.state.expanded.includes(parent)) this.state.expanded.push(parent);parent = this.snapshot?.relations.find(link => link.type === "contains" && link.to === parent)?.from;}
  }
  private scopedIds(): Set<string> | null {
    if (!this.snapshot || this.state.scope === "repository" || this.state.query || !["all","open"].includes(this.state.status) || this.state.nature !== "all") return null;
    const snapshot = this.snapshot, anchor = this.state.anchor;
    if (!anchor) return null;
    let root = anchor, parent: string | undefined;
    while ((parent = snapshot.relations.find(link => link.type === "contains" && link.to === root)?.from)) root = parent;
    const ids = new Set([root]);
    // Include the selected hierarchy and connected dependencies, with their real parents.
    let changed = true;
    while (changed) {changed = false;for (const link of snapshot.relations) {
      if (ids.has(link.from) || ids.has(link.to)) {
        for (const id of [link.from,link.to]) if (!ids.has(id)) {ids.add(id);changed = true;}
      }
    }}
    return ids;
  }
  setError(message: string) {
    if (this.disposed) return;
    this.loading = false;this.error = safeText(message);
    // Retained data is stale, not a fresh complete snapshot after a failed R.
    if (this.snapshot) this.snapshot = {...this.snapshot,complete:false,warnings:[...new Set([...this.snapshot.warnings,"Actualisation échouée : dernières données chargées, compteurs partiels."])]};
    this.requestRender();
  }
  private filtered(item: Item) {const s = this.state;return fuzzy(s.query, `${item.title} ${item.id}`) && (s.status === "all" || (s.status === "open" ? isOpen(item) : availability(this.snapshot!, item) === s.status)) && (s.nature === "all" || item.nature === s.nature);}
  private statusText(item: Item) {const status = availability(this.snapshot!, item);return this.theme.fg(status === "done" ? "success" : status === "active" ? "accent" : status === "blocked" || status === "unknown" || status === "closed" ? "warning" : "dim", statuses[status]);}
  private title(item: Item) {return safeText(item.title).replace(/^\[(?:EPIC|UMBRELLA|STORY|TASK|DOCS|UX|BUG|FEATURE|TEST|MAINTENANCE)\]\s*/i,"");}
  private creationText(item: Item) {
    if (!item.createdAt || !/^\d{4}-\d{2}-\d{2}T/.test(item.createdAt)) return "";
    const date = new Date(item.createdAt);
    if (!Number.isFinite(date.getTime())) return "";
    const [year, month, day] = date.toISOString().slice(0,10).split("-");
    return this.theme.fg("dim",` · Création : ${day}/${month}/${year}`);
  }
  private treeItemRows(item: Item, depth: number, width: number): Row[] {
    const th = this.theme, group = item.kind !== "issue", expanded = this.state.expanded.includes(item.id);
    const indent = "   ".repeat(depth), prefix = `${indent}${group ? expanded ? "▾ " : "▸ " : "  "}${th.fg(group ? "accent" : natureColors[item.nature],group ? icons[item.kind === "umbrella" ? "umbrella" : "epic"] : icons[item.nature])} `;
    const tail = group ? th.fg("muted",progressLabel(this.snapshot!,item.id)) : "";
    const titleWidth = Math.max(4,width-visibleWidth(prefix)-(tail ? visibleWidth(tail)+2 : 0));
    const wrapped = wrapTextWithAnsi(`${group ? this.repoBadge(item)+" " : ""}${this.title(item)}`,titleWidth), parts = wrapped.slice(0,2);
    if (wrapped.length>2) parts[1]=truncateToWidth(parts[1],Math.max(1,titleWidth-1))+"…";
    const rows: Row[] = parts.map((copy,index)=>({text:`${index ? " ".repeat(visibleWidth(prefix)) : prefix}${group && depth === 0 ? th.bold(copy) : copy}${index === 0 && tail ? " ".repeat(Math.max(2,width-visibleWidth(prefix)-visibleWidth(copy)-visibleWidth(tail)))+tail : ""}`, ...(index === 0 ? {key:item.id,item,depth} : {owner:item.id})}));
    const status = availability(this.snapshot!,item);
    const awaiting = groupAwaitingValidation(this.snapshot!,item);
    rows.push({text:`${indent}    ${th.fg("muted",this.label(item))}${th.fg("dim",` · ${group ? (item.kind === "umbrella" ? "Umbrella" : "Épique")+(awaiting ? " ouvert" : "") : natureLabels[item.nature]} · `)}${awaiting ? th.fg("warning","◇ À valider") : item.unlabeled && status === "ready" ? th.fg("muted","Sans statut") : this.statusText(item)+th.fg("muted",` ${statusLabels[status]}`)}${this.creationText(item)}`,owner:item.id});
    return rows;
  }
  private itemText(item: Item, depth = 0, width = 74, last = true) {
    const expanded = this.state.expanded.includes(item.id), symbol = item.kind === "issue" ? icons[item.nature] : icons[item.kind];
    const prefix = `${"  ".repeat(depth)}${item.kind === "issue" ? depth ? last ? "└─" : "├─" : "· " : expanded ? "− " : "+ "}${this.theme.fg(item.kind === "issue" ? "muted" : "accent",symbol)} `;
    const tail = item.kind === "issue" ? this.statusText(item) : this.theme.fg("muted",progress(this.snapshot!,item.id));
    const title = this.title(item);
    const copy = truncateToWidth(title,Math.max(1,width-visibleWidth(prefix)-visibleWidth(tail)-2));
    return `${prefix}${copy}${" ".repeat(Math.max(1,width-visibleWidth(prefix)-visibleWidth(copy)-visibleWidth(tail)))}${tail}`;
  }
  private repoBadge(item: Item) {
    const repository = item.repository.split("/").pop()!;
    const collision = this.snapshot?.items.some(other => other.repository !== item.repository && other.repository.split("/").pop() === repository);
    const primary = this.snapshot?.scope?.primary;
    const external = primary ? item.repository !== primary : repository !== this.project;
    return this.theme.fg(external ? "muted" : "accent",this.theme.bold(`[${safeText(collision ? item.repository : repository)}]`))+(external ? this.theme.fg("dim"," ↗") : "");
  }
  private label(item: Item) {return this.snapshot?.items.some(other => other.repository !== item.repository && shortId(other) === shortId(item)) ? item.id : shortId(item);}
  private treeRows(width: number, organization = false): Row[] {
    const snapshot = this.snapshot!, rows: Row[] = [], byId = new Map(snapshot.items.map(item => [item.id,item]));
    const parents = new Map(snapshot.relations.filter(link => link.type === "contains").map(link => [link.to, link.from])), filtering = this.state.query || !["all","open"].includes(this.state.status) || this.state.nature !== "all";
    const scope = this.scopedIds();
    const include = (item: Item) => (!scope || scope.has(item.id)) && (this.filtered(item) || item.kind !== "issue" && hierarchyDescendants(snapshot, item.id).some(child => this.filtered(child)));
    const visit = (item: Item, depth: number, last = true) => {
      if (!include(item)) return;
      rows.push(...this.treeItemRows(item,depth,width));
      if (item.kind === "issue" && this.state.dependencies && !organization) for (const link of snapshot.relations.filter(link => link.type === "blocks" && (link.from === item.id || link.to === item.id))) {
        const incoming = link.to === item.id, other = byId.get(incoming ? link.from : link.to)!;
        rows.push({text: `${"   ".repeat(depth)}    ${incoming ? "←" : "→"} ${this.theme.fg("muted", this.label(other))} ${this.statusText(other)}`, key: `${item.id}:${incoming ? "need" : "blocks"}:${other.id}`, target: other.id,context:item.id});
      }
      const detailStart=rows.length;
      if (this.state.detail === item.id) {
        // Original title remains available in full, including any prefix stored in Gitea.
        for (const line of wrapTextWithAnsi(safeText(item.title),Math.max(8,width-6))) rows.push({text:this.theme.fg("text",`   │ ${line}`)});
        const text = this.fullDetail ? item.body : item.body.split(/\n\s*\n/).find(p => p.trim() && !p.startsWith("#") && !/^Parent /.test(p)) ?? item.body.slice(0, 220);
        for (const line of wrapTextWithAnsi(safeText(text || "Description vide."), Math.max(8,width-6)).slice(0, this.fullDetail ? 100 : 2)) rows.push({text: this.theme.fg("muted", `   │ ${line}`)});
        rows.push({text: this.theme.fg("dim", `   │ ${this.fullDetail ? item.labels.join(" · ") : "I · infos"}`)});
        if (this.fullDetail) rows.push(...wrapTextWithAnsi(safeText(`${item.id} · ${availability(snapshot,item)}${item.url ? " · "+item.url : ""}`),Math.max(8,width-6)).map(text=>({text:this.theme.fg("dim",`   │ ${text}`)})));
      }
      for (const row of rows.slice(detailStart)) row.context=item.id;
      if (item.kind !== "issue") {if (organization || filtering || this.state.expanded.includes(item.id)) {const children = snapshot.relations.filter(link => link.type === "contains" && link.from === item.id).map(link=>byId.get(link.to)!).filter(include).sort((a,b)=>a.number-b.number || a.repository.localeCompare(b.repository));children.forEach((child,index)=>visit(child,depth+1,index === children.length-1));}}
      // Keep breathing room between root blocks, not between every descendant.
      if (depth === 0) rows.push({text:""});
    };
    const roots = snapshot.items.filter(item => !parents.has(item.id));roots.filter(item => item.kind !== "issue").forEach(item => visit(item,0));
    const independent = roots.filter(item => item.kind === "issue" && include(item) && (this.showIndependent || !!this.state.query));if (independent.length && roots.some(item => item.kind !== "issue" && include(item))) {rows.push({text:this.theme.fg("border","─".repeat(width))},{text:this.theme.fg("muted",`▱ Issues indépendantes${" ".repeat(Math.max(1,width-23-String(independent.length).length))}${independent.length}`)},{text:""});}independent.forEach(item => visit(item,0));return rows;
  }
  private graphRows(width: number): Row[] {
    this.rows = [];
    const snapshot = this.snapshot!, organization = this.state.graphMode === "contains";
    const scope = this.scopedIds();
    let nodes = snapshot.items.filter(item => (!scope || scope.has(item.id)) && (organization || item.kind === "issue") && (this.filtered(item) || item.kind !== "issue" && hierarchyDescendants(snapshot,item.id).some(child=>this.filtered(child))));
    const links = snapshot.relations.filter(link => link.type === (organization ? "contains" : "blocks"));
    // A large graph is scoped to the selected connected component, never duplicated into a tree.
    if (nodes.length > 20 && this.state.selected) {
      const connected = new Set([this.state.selected]);if (!organization) descendants(snapshot, this.state.selected).forEach(item => connected.add(item.id));
      let changed = true;while (changed) {changed = false;for (const link of links) if (connected.has(link.from) || connected.has(link.to)) {if (!connected.has(link.from) || !connected.has(link.to)) changed = true;connected.add(link.from);connected.add(link.to);}}
      nodes = nodes.filter(item => connected.has(item.id));
    }
    const limited = nodes.length > 40;nodes = nodes.slice(0,40);
    const ids = new Map(nodes.map((item,index) => [item.id, `N${index}`]));
    const source = (short: boolean) => `flowchart TD\n${nodes.map(item => `${ids.get(item.id)}["${safeText(`${item.id === this.state.selected ? "▸ " : ""}${shortId(item)} ${item.kind === "issue" ? statuses[availability(snapshot,item)] : progress(snapshot,item.id)}${short ? "" : " " + truncateToWidth(safeText(item.title),16)}`).replace(/["<>\[\]{};\\]/g,"'")}"]`).join("\n")}\n${links.filter(link => ids.has(link.from) && ids.has(link.to)).map(link => `${ids.get(link.from)} ${organization ? "-.->" : "-->"} ${ids.get(link.to)}`).join("\n")}`;
    const art = renderDiagram(source(true));
    if (!art || art.warnings.length) return [{text:"Graphe indisponible · L organisation / G arbre"}];
    this.graphMaxPan = Math.max(0,art.width-width);this.graphPan = Math.min(this.graphPan,this.graphMaxPan);
    const renderRows: Row[] = art.styled.map(spans => ({text: spans.map(span => this.theme.fg(span.cls === "edge" ? "accent" : span.cls === "border" ? "border" : "text",span.text)).join("")}));
    if (art.width > width) renderRows.unshift({text:this.theme.fg("dim", "← → déplacer le graphe")});
    if (limited) renderRows.unshift({text:this.theme.fg("warning", "Graphe limité à 40 issues")});
    const ordered = organization ? nodes : dependencyLevels(snapshot,nodes).flat();
    this.rows = ordered.map(item => ({text: this.itemText(item), item, key: item.id}));
    return renderRows;
  }
  private navigate(target: string) {
    const item=this.snapshot?.items.find(item=>item.id === target);
    if (item?.kind === "issue" && !this.snapshot?.relations.some(link=>link.type === "contains" && link.to === target)) this.showIndependent = true;
    this.state.query = "";this.state.status = item && !isOpen(item) ? "all" : "open";this.state.nature = "all";this.state.view = "tree";this.state.selected = target;this.state.anchor = target;this.state.detail = null;this.fullDetail = false;this.reveal(target);
  }
  private selectedItem(): Item | undefined {
    const row=this.rows.find(row=>row.key === this.state.selected);
    return this.snapshot?.items.find(item=>item.id === (row?.target ?? this.state.selected));
  }
  private async runAction(item: Item, close: boolean) {
    if (!this.actions || this.actionBusy) return;
    this.actionBusy=true;this.actionMessage=close ? "Fermeture dans Gitea…" : "Ouverture dans Gitea…";this.requestRender();
    try {
      if (close) {
        const updated=await this.actions.close(item);
        if (this.disposed) return;
        if (this.snapshot) this.setSnapshot({...this.snapshot,items:this.snapshot.items.map(node=>node.id === updated.id ? updated : node)});
        this.actionMessage=`${this.label(updated)} · Fermée dans Gitea`;
      } else {await this.actions.open(item);if (!this.disposed) this.actionMessage=`${this.label(item)} · Ouverte dans le navigateur`;}
    } catch (error) {if (!this.disposed) this.actionMessage=safeText(error instanceof Error ? error.message : "Action impossible.");}
    finally {this.actionBusy=false;this.confirmation=null;if (!this.disposed) this.requestRender();}
  }
  private async preparePrompt() {
    const item = this.selectedItem();
    if (!item) this.actionMessage = "Sélectionne une issue pour préparer le prompt.";
    else if (!this.actions?.preparePrompt) this.actionMessage = "Préparation de prompt indisponible dans cette vue.";
    else {
      this.actionBusy = true;
      this.actionMessage = "Préparation du prompt…";
      this.requestRender();
      try { await this.actions.preparePrompt({...item}); }
      catch (error) { if (!this.disposed) this.actionMessage = safeText(error instanceof Error ? error.message : "Préparation impossible."); }
      finally { this.actionBusy = false; }
    }
    if (!this.disposed) this.requestRender();
  }
  handleInput(data: string) {
    if (this.disposed) return;
    if (matchesKey(data,"ctrl+shift+w") || matchesKey(data,"ctrl+c")) {this.done();return;}
    if (this.actionBusy) return;
    if (this.confirmation) {
      if (matchesKey(data,"escape") || data.toLowerCase() === "n") {this.confirmation=null;this.requestRender();}
      else if (matchesKey(data,"enter")) void this.runAction(this.confirmation,true);
      return;
    }
    const s = this.state;
    if (!(matchesKey(data,"pageDown") || matchesKey(data,"pageUp"))) this.detailScroll=false;
    if (matchesKey(data,"escape")) {
      if (this.searchMode) this.searchMode = false;
      else if (s.query || !["all","open"].includes(s.status) || s.nature !== "all") {s.query = "";s.status = "open";s.nature = "all";}
      else if (s.detail) {s.detail = null;this.fullDetail = false;}
      else if (s.view === "graph") s.view = "tree";
      else {this.done();return;}
    } else if (this.searchMode) {
      if (matchesKey(data,"enter")) this.searchMode = false;
      else if (matchesKey(data,"backspace")) s.query = s.query.slice(0,-1);
      else if ([...data].every(char => char.codePointAt(0)! >= 32) && !data.includes("\x1b")) s.query += data;
      this.offset = 0;
    } else if (data.toLowerCase() === "p") {void this.preparePrompt();return;}
    else if (data === "r" || data === "R") {this.loading = true;this.refresh();}
    else if (data === "/") this.searchMode = true;
    else if (data.toLowerCase() === "f") {const values = ["open","all","ready","blocked","active","done","paused","review","closed","cancelled","unknown"];s.status = values[(values.indexOf(s.status)+1)%values.length];}
    else if (data.toLowerCase() === "t") {const values = ["all","feature","bug","improvement","maintenance","test","docs","unknown"];s.nature = values[(values.indexOf(s.nature)+1)%values.length];}
    else if (data.toLowerCase() === "h") {s.status=s.status === "all" ? "open" : "all";this.offset=0;}
    else if (data.toLowerCase() === "d") s.dependencies = !s.dependencies;
    else if (data.toLowerCase() === "u" && s.view === "tree") {this.showIndependent = !this.showIndependent;this.offset = 0;}
    else if (data.toLowerCase() === "a") {s.scope = s.scope === "context" ? "repository" : "context";s.anchor = this.rows.find(row=>row.key === s.selected)?.target ?? s.selected;this.offset = 0;this.graphOffset = 0;this.reveal(s.anchor);}
    else if (data.toLowerCase() === "g") {s.view = s.view === "tree" ? "graph" : "tree";this.graphOffset = 0;this.graphPan = 0;}
    else if (data.toLowerCase() === "l" && s.view === "graph") {s.graphMode = s.graphMode === "blocks" ? "contains" : "blocks";this.graphOffset = 0;this.graphPan = 0;}
    else if (data.toLowerCase() === "o" || data.toLowerCase() === "c") {
      const item=this.selectedItem();
      if (item) {
        if (this.loading) this.actionMessage="Attendre la fin du chargement Gitea.";
        else if (!this.actions) this.actionMessage="Actions Gitea indisponibles dans cette vue.";
        else if (data.toLowerCase() === "o") void this.runAction(item,false);
        else if (item.forgeState === "closed" || !item.forgeState && ["closed","done","cancelled"].includes(item.status)) this.actionMessage=`${this.label(item)} · Déjà fermée`;
        else this.confirmation={...item};
      }
    }
    else if (data === "?") this.showWarnings = !this.showWarnings;
    else if (data.toLowerCase() === "i") {const item = this.snapshot?.items.find(item=>item.id === s.selected);if (item) {s.detail = item.id;this.fullDetail = !this.fullDetail;}}
    else if (data.toLowerCase() === "b" && this.back) {const target = this.back;this.back = null;this.navigate(target);}
    else if (s.view === "graph" && (matchesKey(data,"left") || matchesKey(data,"right"))) this.graphPan = Math.max(0,Math.min(this.graphMaxPan,this.graphPan+(matchesKey(data,"right") ? 8 : -8)));
    else if (matchesKey(data,"pageDown") || matchesKey(data,"pageUp")) {const delta = matchesKey(data,"pageDown") ? 8 : -8;if (s.view === "graph") this.graphOffset = Math.max(0,this.graphOffset+delta);else if (s.detail && this.fullDetail) {this.detailScroll=true;this.offset=Math.max(0,this.offset+delta);}else {const selectable = this.rows.filter(row=>row.key),index = Math.max(0,selectable.findIndex(row=>row.key===s.selected));s.selected = selectable[Math.max(0,Math.min(selectable.length-1,index+delta))]?.key ?? null;}}
    else {
      const selectable = this.rows.filter(row => row.key), index = Math.max(0,selectable.findIndex(row => row.key === s.selected)), current = selectable[index];
      if (matchesKey(data,"up") || matchesKey(data,"down")) {s.selected = selectable[Math.max(0,Math.min(selectable.length-1,index+(matchesKey(data,"down") ? 1 : -1)))]?.key ?? null;this.followGraph = true;}
      else if (s.view === "tree" && (matchesKey(data,"left") || matchesKey(data,"right"))) {
        if (current?.target) {if (matchesKey(data,"right")) {this.back=current.key!.split(":")[0];this.navigate(current.target);}else s.selected=current.key!.split(":")[0];}
        else if (current?.item) {
          const item=current.item;
          if (matchesKey(data,"right")) {
            if (item.kind === "issue") {s.detail=item.id;this.fullDetail=false;}
            else if (!s.expanded.includes(item.id)) s.expanded.push(item.id);
            else {const child=selectable.slice(index+1).find(row=>this.snapshot?.relations.some(link=>link.type === "contains" && link.from === item.id && link.to === row.key));if(child) s.selected=child.key!;}
          } else if (s.detail === item.id) {s.detail=null;this.fullDetail=false;}
          else if (s.expanded.includes(item.id)) s.expanded=s.expanded.filter(id=>id !== item.id);
          else {const parent=this.snapshot?.relations.find(link=>link.type === "contains" && link.to === item.id)?.from;if(parent) s.selected=parent;}
        }
      }
      else if (data === " " || matchesKey(data,"enter")) {
        if (current?.target) {this.back = current.key!.split(":")[0];this.navigate(current.target);}
        else if (current?.item) {if (s.view === "graph") this.navigate(current.item.id);else if (current.item.kind === "issue") {s.detail = s.detail === current.item.id ? null : current.item.id;this.fullDetail = false;}else s.expanded = s.expanded.includes(current.item.id) ? s.expanded.filter(id => id !== current.item!.id) : [...s.expanded,current.item.id];}
      }
    }
    this.save(s);this.requestRender();
  }
  render(width: number): string[] {
    // Recheck acquisition age on paint too (sleep/clock changes); savedAt is not freshness.
    if(this.loadView?.snapshot)this.snapshot={...this.loadView.snapshot,complete:this.loadView.snapshot.complete&&presentationFresh(this.loadView)};
    const inner = Math.max(4,width-4), th = this.theme;
    const frame = (content: string, selected = false) => {const text = truncateToWidth(content,inner), padded = text+" ".repeat(Math.max(0,inner-visibleWidth(text)));return th.fg("accent","┃ ")+(selected ? th.bg("selectedBg",padded) : padded)+th.fg("accent"," ┃");};
    const airy = this.terminalRows() >= 20 && this.state.view === "tree";
    const lines = [th.fg("accent","╭"+"━".repeat(width-2)+"╮"),...(airy ? [frame("")] : []),frame(th.fg("accent",th.bold(`▱ ${safeText(this.project)}`)))];
    if (this.snapshot) {
      const scope=this.snapshot.scope;
      if (scope && (this.showWarnings || !this.snapshot.complete)) lines.push(frame(th.fg(this.snapshot.complete ? "muted" : "warning",`${this.snapshot.complete ? "Périmètre chargé" : "Périmètre partiel"} · ${scope.configured.length} dépôt(s) autorisé(s) · ${this.snapshot.items.length} éléments chargés / borne ${scope.maxItems}`)));
      else if (!this.snapshot.complete) lines.push(frame(th.fg("warning",`Périmètre partiel · ${this.snapshot.items.length} éléments chargés`)));
      if (this.showWarnings) lines.push(frame(th.fg("muted","Session : issue en cours non reliée")));
    }
    if(this.loadView)lines.push(frame(th.fg(presentationFresh(this.loadView)?'muted':'warning',freshnessLabel(this.loadView))));
    if(this.loadView?.notice)lines.push(frame(th.fg('warning',safeText(this.loadView.notice))));
    const visibleScope=this.scopedIds();
    const active = this.snapshot?.items.filter(item => item.kind === "issue" && item.status === "active" && isOpen(item) && this.filtered(item) && (!visibleScope || visibleScope.has(item.id)) && (this.snapshot?.scope?.mode!=="project" || this.snapshot.scope.members?.includes(item.id))) ?? [];
    if (active.length) lines.push(frame(th.fg("accent",`Gitea ▶ ${this.label(active[0])}${active.length > 1 ? ` · +${active.length-1} en cours` : " · en cours"}`)));
    else if (this.snapshot && this.showWarnings) lines.push(frame(th.fg("dim",this.snapshot.complete ? "Gitea : aucune issue marquée en cours" : "Gitea : suivi en cours incomplet")));
    const scope = this.scopedIds(), scopeCount = this.snapshot?.items.filter(item=>(!scope || scope.has(item.id)) && this.filtered(item)).length ?? 0;
    const independentCount = this.snapshot?.items.filter(item=>item.kind === "issue" && (!scope || scope.has(item.id)) && this.filtered(item) && !this.snapshot!.relations.some(link=>link.type === "contains" && link.to === item.id)).length ?? 0;
    const independentHint = this.state.view === "tree" && independentCount ? ` · U ${independentCount} indép.${!this.showIndependent && !this.state.query ? " masquées" : ""}` : "";
    const viewLabel=`${this.state.view === "tree" ? "≡" : this.state.graphMode === "blocks" ? "→" : "┊"}  ${scope ? "Contexte" : this.snapshot?.scope?.mode==="project" ? "Projet · branches liées" : (this.snapshot?.scope?.configured.length ?? 1) > 1 ? "Multi-repos · fédéré" : "Dépôt"} · ${this.state.status === "all" ? "Historique inclus" : this.state.status === "open" ? "Ouverts" : statusLabels[this.state.status] ?? this.state.status} · ${scopeCount}${independentHint}${this.loading ? " · chargement…" : ""}`,linksLabel=`D Liens ${this.state.dependencies ? "●" : "○"}`;
    lines.push(frame(th.fg("muted",viewLabel)+" ".repeat(Math.max(2,inner-visibleWidth(viewLabel)-visibleWidth(linksLabel)))+th.fg(this.state.dependencies ? "accent" : "muted",linksLabel)));if (airy) lines.push(frame(""));
    if (this.searchMode || this.state.query || !["all","open"].includes(this.state.status) || this.state.nature !== "all") lines.push(frame(th.fg("dim",`/${safeText(this.state.query)}${this.searchMode ? "│" : ""} · ${this.state.status} · ${this.state.nature}`)));
    if (this.error) lines.push(frame(th.fg("warning",this.error+" · R réessayer")));
    if (this.actionMessage) lines.push(frame(th.fg("muted",this.actionMessage)));
    if (this.snapshot?.warnings.length) lines.push(frame(th.fg("warning",`⚠ ${this.snapshot.warnings.length} · ? informations`)));
    lines.push(frame(th.fg("border","─".repeat(inner))));
    let body: Row[] = [];
    if (this.snapshot) {if (this.state.view === "tree") {body = this.treeRows(inner);this.rows = body;}else body = this.graphRows(inner);}
    if (this.showWarnings && this.snapshot) body.unshift(...["P préparer le prompt · O ouvrir Gitea · C fermer (confirmation) · H historique", "A contexte / dépôt · I détails · R actualiser", "U masquer / afficher les indépendantes (arbre) · recherche inclut les masquées", "D liens · G graphe · L organisation · / recherche · F T filtres",...this.snapshot.warnings].flatMap(text => wrapTextWithAnsi(safeText(text),inner).map(line => ({text:th.fg("muted",line)}))));
    if (this.confirmation) {
      const item=this.confirmation, children=this.snapshot ? descendants(this.snapshot,item.id).filter(isOpen).length : 0;
      body=[{text:th.fg("warning",`Fermer ${this.label(item)} dans Gitea ?`)},...wrapTextWithAnsi(this.title(item),inner).map(text=>({text})),{text:""},{text:th.fg("muted","Cette action ferme uniquement cet élément.")},...(children ? [{text:th.fg("warning",`${children} issue(s) liée(s) encore ouvertes.`)}] : [])];
    }
    if (!body.length) body = [{text: th.fg("dim",this.loading ? "Chargement Gitea…" : this.state.status === "open" ? "Aucune issue ouverte · H voir l’historique" : "Aucune issue") }];
    if (this.snapshot && !this.searchMode && !this.rows.some(row => row.key === this.state.selected)) this.state.selected = this.rows.find(row => row.key)?.key ?? null;
    const maxHeight = Math.min(32,Math.max(10,Math.floor(this.terminalRows()*0.9)),this.terminalRows()-2);
    const capacity = Math.max(1,maxHeight-lines.length-(this.state.view === "graph" ? 4 : 5)), total = body.length;
    if (this.state.view === "tree") {const selected = body.findIndex(row => row.key === this.state.selected);let end=selected;while(selected>=0 && end-selected<capacity-1 && (body[end+1]?.owner === this.state.selected || body[end+1]?.context === this.state.selected)) end++;if (selected >= 0 && !this.detailScroll) {if (selected < this.offset) this.offset = selected;else if (end >= this.offset+capacity) this.offset = Math.min(selected,end-capacity+1);}this.offset = Math.max(0,Math.min(this.offset,total-capacity));while (body[this.offset]?.owner && this.offset < selected && !this.detailScroll) this.offset++;}
    else {if (this.followGraph) {const selected = body.findIndex(row=>row.text.includes("▸ "));if (selected >= 0) this.graphOffset = Math.max(0,selected-Math.floor(capacity/2));this.followGraph = false;}this.graphOffset = Math.max(0,Math.min(this.graphOffset,total-capacity));}
    const start = this.state.view === "tree" ? this.offset : this.graphOffset;
    let stop=Math.min(total,start+capacity);
    if (this.state.view === "tree" && stop<total && body[stop]?.owner) {const owner=body[stop].owner;let cardStart=stop-1;while(cardStart>start && body[cardStart]?.owner===owner) cardStart--;if(cardStart>start && body[cardStart]?.key===owner) stop=cardStart;}
    body.slice(start,stop).forEach(row => {const text = this.state.view === "graph" ? sliceByColumn(row.text,this.graphPan,inner) : row.text;lines.push(frame(text,row.key === this.state.selected || row.owner === this.state.selected));});
    if (start || stop<total) {
      const selectable=body.filter(row=>row.key),before=body.slice(0,start).filter(row=>row.key).length,shown=body.slice(start,stop).filter(row=>row.key).length;
      const position=this.state.view === "tree" && shown ? `${before+1}–${before+shown}/${selectable.length} éléments` : `${Math.min(total,start+1)}–${stop}/${total} lignes`;
      lines.push(frame(th.fg("dim",`${start ? "↑ " : ""}${stop<total ? "↓ " : ""} ${position} · Pg↑ Pg↓`)));
    }
    if (this.state.view === "graph") {const selected = this.snapshot?.items.find(item => item.id === this.state.selected);if (selected) lines.push(frame(th.fg("accent",`${shortId(selected)} · ${safeText(selected.title)}`)));}
    while (lines.length<maxHeight-(airy ? 3 : 2)) lines.push(frame(""));
    if (airy) lines.push(frame(""));
    const footer=this.confirmation ? this.actionBusy ? "Fermeture…" : "Entrée confirmer · Échap annuler" : inner>=80 ? "↑↓ ←→ Espace · P prompt · O ouvrir · C fermer · / · H · ? · Échap" : "↑↓ Espace · P prompt · O · C · ? · Échap";
    lines.push(frame(th.fg("dim",footer)),th.fg("accent","╰"+"━".repeat(width-2)+"╯"));
    if (this.snapshot && this.loadMetrics) {this.loadMetrics.firstRender();if(!this.loading){this.loadMetrics.finish(this.error?'error':'success');this.loadMetrics=undefined;}}
    return lines;
  }
  invalidate() {}
  dispose() {this.disposed = true;}
}
