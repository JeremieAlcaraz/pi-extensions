import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import type { LoadMetrics } from "./metrics.ts";
import { ReadScheduler, resolveReadConcurrency, type ReadConcurrency } from "./request-scheduler.ts";
import { teaRevision } from "./auth-source.ts";
import { identity, validateRelations, type Item, type Kind, type Nature, type Relation, type Snapshot, type Status } from "./model.ts";

export interface Mapping { kinds: Partial<Record<Kind, string[]>>; natures: Partial<Record<Nature, string[]>>; statuses: Partial<Record<Status | "blocked", string[]>> }
export interface Config { url: string; token: string; repositories: string[]; project: string; maxItems: number; mapping: Mapping; mode?: "project" | "federated"; readConcurrency?: ReadConcurrency; authSource?: {revision:string; persistent:boolean} }
export const DEFAULT_MAPPING: Mapping = {
  kinds: { epic: ["type/epic", "type:epic"], umbrella: ["role:umbrella", "role/umbrella", "type/umbrella", "type:umbrella"] },
  natures: Object.fromEntries(["feature", "bug", "improvement", "maintenance", "test", "docs"].map(type => [type, [`type/${type}`, `type:${type}`]])),
  statuses: { active: ["status/in-progress", "status:in-progress"], done: ["status/done", "status:done"], cancelled: ["status/cancelled", "status:cancelled"], paused: ["status/paused", "status:paused"], review: ["status/review", "status:review"], blocked: ["status/blocked", "status:blocked"] },
};
export function validRepository(value: string): string {
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(value) || value.split("/").some(part => part === "." || part === "..")) throw new Error("Dépôt attendu : propriétaire/dépôt.");
  return value;
}
export function remoteRepository(remote: string): string {
  const path = /^[\w-]+@[^:]+:(.+)$/.exec(remote)?.[1] ?? new URL(remote).pathname.replace(/^\//, "");
  return validRepository(path.replace(/\.git$/, "").replace(/\/$/, ""));
}
export async function readConfig(cwd: string, repository: string): Promise<Config> {
  let local: any = {};
  try { local = JSON.parse(await readFile(join(cwd, ".pi", "work-graph.json"), "utf8")); } catch (error: any) {if (error.code !== "ENOENT") throw new Error("Configuration .pi/work-graph.json invalide.");}
  const readConcurrency = resolveReadConcurrency(local?.readConcurrency);
  const envUrl=process.env.GITEA_URL,envToken=process.env.GITEA_TOKEN,selected=process.env.GITEA_LOGIN;
  let login: any = {}, authSource: Config["authSource"];
  if (Boolean(envUrl)!==Boolean(envToken)) throw new Error("Fournir GITEA_URL et GITEA_TOKEN ensemble.");
  if (!envUrl || !envToken) {
    const path = process.env.GITEA_CONFIG_PATH ?? join(homedir(), ".config", "tea", "config.yml");
    // Explicit name "default" is NOT the implicit default-profile selector.
    const selector=JSON.stringify([selected!==undefined,selected??null]);
    const before=await teaRevision(path,selector);
    let tea:any;try {tea=parse(await readFile(path,"utf8"));} catch {throw new Error("Configuration Tea illisible.");}
    const after=await teaRevision(path,selector);
    if(before!==after)throw new Error("Source Tea modifiée pendant la lecture.");
    if(before)authSource={revision:before,persistent:true};
    const entries = tea?.logins ?? [];
    if(!Array.isArray(entries))throw new Error("Configuration Tea invalide.");
    login = selected!==undefined ? entries.find((entry: any) => entry?.name === selected) : entries.find((entry: any) => entry?.default === true) ?? (entries.length === 1 ? entries[0] : entries.find((entry: any) => entry?.name === "default"));
    if (!login) throw new Error("Choisir un compte tea avec GITEA_LOGIN.");
  }
  let url:URL;try{url=new URL(envUrl ?? login.url);}catch{throw new Error("URL Gitea invalide.");}
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("URL Gitea invalide.");
  const token = envToken ?? login.token;
  if (typeof token !== "string" || !token) throw new Error("Jeton Gitea absent.");
  const repositories = [...new Set([repository, ...(local.repositories ?? [])].map(validRepository))] as string[];
  const mapping: Mapping = { kinds: {...DEFAULT_MAPPING.kinds, ...local.mapping?.kinds}, natures: {...DEFAULT_MAPPING.natures, ...local.mapping?.natures}, statuses: {...DEFAULT_MAPPING.statuses, ...local.mapping?.statuses} };
  for (const section of Object.values(mapping)) for (const values of Object.values(section)) if (!Array.isArray(values) || values.some(value => typeof value !== "string")) throw new Error("Correspondances de labels invalides.");
  if (local.mode !== undefined && !["project", "federated"].includes(local.mode)) throw new Error("Mode Work Graph invalide.");
  return { mode: local.mode ?? "project", url: url.href.replace(/\/$/, ""), token, repositories, project: repository.split("/")[1], maxItems: Math.min(500, Math.max(20, Number(local.maxItems) || 250)), mapping, authSource, readConcurrency };
}
function has(labels: string[], mapping: string[] | undefined) {return mapping?.some(label => labels.includes(label.toLowerCase())) ?? false;}
export function normalize(raw: any, repository: string, mapping = DEFAULT_MAPPING): Item {
  validRepository(repository);
  if (!Number.isInteger(raw.number) || raw.number < 1 || typeof raw.title !== "string") throw new Error("Issue Gitea invalide.");
  const names: string[] = (raw.labels ?? []).map((label: any) => typeof label === "string" ? label : label.name).filter((name: any) => typeof name === "string"), labels = names.map(name => name.toLowerCase());
  const kind: Kind = has(labels, mapping.kinds.umbrella) ? "umbrella" : has(labels, mapping.kinds.epic) ? "epic" : "issue";
  const nature = (Object.keys(mapping.natures) as Nature[]).find(type => has(labels, mapping.natures[type])) ?? "unknown";
  const status: Status = has(labels, mapping.statuses.cancelled) ? "cancelled" : has(labels, mapping.statuses.done) ? "done" : raw.state === "closed" ? "closed" : has(labels, mapping.statuses.paused) ? "paused" : has(labels, mapping.statuses.active) ? "active" : has(labels, mapping.statuses.review) ? "review" : "todo";
  return { id: identity(repository, raw.number), repository, number: raw.number, title: raw.title, body: raw.body ?? "", createdAt: typeof raw.created_at === "string" && /^\d{4}-\d{2}-\d{2}T/.test(raw.created_at) && Number.isFinite(Date.parse(raw.created_at)) ? new Date(raw.created_at).toISOString() : undefined, kind, nature, status, labels: names, url: raw.html_url ?? "", explicitBlocked: has(labels, mapping.statuses.blocked), relationsComplete: true, forgeState:raw.state === "closed" ? "closed" : "open", unlabeled:!labels.some(label=>/^status[/:]/.test(label)) && !Object.values(mapping.statuses).some(values=>has(labels,values)) };
}
function issuePath(item: Item): string {
  const repository = validRepository(item.repository);
  if (!Number.isSafeInteger(item.number) || item.number < 1 || item.id !== identity(repository, item.number)) throw new Error("Référence d’issue invalide.");
  return `${repository}/issues/${item.number}`;
}
export function issueUrl(config: Config, item: Item): string {
  // Build from the configured forge, never from an untrusted html_url.
  return `${config.url}/${issuePath(item)}`;
}
export async function closeIssue(config: Config, item: Item, signal?: AbortSignal, transport: typeof fetch = fetch): Promise<Item> {
  const path = issuePath(item);
  let response: Response;
  try {
    response = await transport(`${config.url}/api/v1/repos/${path}`, {
      method:"PATCH", headers:{Authorization:`token ${config.token}`,Accept:"application/json","Content-Type":"application/json"},
      body:JSON.stringify({state:"closed"}), redirect:"error",
      signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    });
  } catch {throw new Error("Fermeture non confirmée : connexion interrompue. R pour relire Gitea.");}
  if (!response.ok) throw new Error(response.status === 403 ? "Fermeture refusée : droits d’écriture Gitea insuffisants." : `Fermeture non confirmée · Gitea HTTP ${response.status}`);
  let raw: any;
  try {raw=await response.json();} catch {throw new Error("Fermeture non confirmée : réponse Gitea invalide. R pour vérifier.");}
  if (raw.number !== item.number || raw.state !== "closed" || raw.pull_request || raw.repository?.full_name && raw.repository.full_name !== item.repository) throw new Error("Fermeture non confirmée : réponse Gitea incohérente. R pour vérifier.");
  return {...normalize(raw,item.repository,config.mapping),relationsComplete:item.relationsComplete};
}
function unfenced(body: string): string {
  // Ignore Markdown examples, including tilde/long/indented and unclosed fences.
  let fence: { char: string; length: number } | undefined;
  return body.split("\n").map(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return "";
    }
    if (marker && (marker[1][0] !== "`" || !marker[2].includes("`"))) {
      fence = { char: marker[1][0], length: marker[1].length };
      return "";
    }
    return line;
  }).join("\n");
}
export function explicitParents(item: Item): string[] {
  return [...unfenced(item.body).matchAll(/^Parent (?:epic|umbrella):[ \t]*(?:(\w[\w.-]*\/[\w.-]+))?#([1-9]\d*)[ \t]*\r?$/gim)].map(match => identity(match[1] ? validRepository(match[1]) : item.repository, Number(match[2])));
}
// Canonical managed backlinks are scope hints ONLY, never inferred parentage
// or permission to fetch an undeclared child repository.
function childReferences(item: Item, forge: string): string[] {
  if (item.kind === "issue") return [];
  const body=unfenced(item.body),starts=[...body.matchAll(/^<!-- pi-gitea-plan:start:([\w-]+) -->\r?$/gm)];
  if (starts.length !== 1) return [];
  const start=starts[0],end=`<!-- pi-gitea-plan:end:${start[1]} -->`;
  if (body.split(end).length !== 2) return [];
  const block=body.slice(start.index!+start[0].length,body.indexOf(end));
  const section=block.split(/^## Liens retour\r?$/m);
  if (section.length !== 2) return [];
  const hints:string[]=[];
  for (const line of section[1].split("\n")) {
    const match=/^- \[([\w.-]+\/[\w.-]+)#([1-9]\d*)\]\(([^\s)]+)\)\r?$/.exec(line);
    if (!match) continue;
    try {
      const repo=validRepository(match[1]);
      if (match[3] === `${forge}/${repo}/issues/${match[2]}`) hints.push(identity(repo,Number(match[2])));
    } catch { /* Invalid documentary hints grant no authority. */ }
  }
  return [...new Set(hints)];
}
function childRepositoryHints(item: Item, forge: string): string[] {
  return [...new Set(childReferences(item,forge).map(id=>id.slice(0,id.lastIndexOf("#"))))];
}
function repositoryOf(raw: any, fallback: string): string {
  if (raw.repository?.full_name) return validRepository(raw.repository.full_name);
  if (raw.html_url) {const match = new URL(raw.html_url).pathname.match(/\/([^/]+\/[^/]+)\/issues\/\d+$/);if (match) return validRepository(match[1]);}
  return fallback;
}
export async function loadSnapshot(config: Config, signal?: AbortSignal, transport: typeof fetch = fetch, metrics?: LoadMetrics): Promise<Snapshot> {
  const readConcurrency = resolveReadConcurrency(config.readConcurrency);
  const projectMode = config.mode !== "federated";
  const inventories = projectMode ? config.repositories.slice(0,1) : config.repositories;
  const branchIds = new Set<string>();
  const snapshot: Snapshot = {project: config.project, items: [], relations: [], warnings: [], complete: true, loadedAt: new Date().toISOString(),scope:{mode:projectMode ? "project" : "federated",inventoried:[...inventories],primary:config.repositories[0],configured:[...config.repositories],missing:[],failed:[],maxItems:config.maxItems}};
  function missingRepository(repository: string) {
    if (!config.repositories.includes(repository)) {
      snapshot.complete=false;
      if (!snapshot.scope!.missing.includes(repository)) snapshot.scope!.missing.push(repository);
    }
  }
  const byId = new Map<string, Item>(), links: Relation[] = [];
  const controller = new AbortController();
  signal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const scheduler = new ReadScheduler(readConcurrency, signal);
  const checkCancelled = () => { if (signal!.aborted) throw new Error("Chargement annulé."); };
  function get(endpoint: string, knownParent?: string, continuation = false) {
    return scheduler.run(async () => {
      checkCancelled();
      // A queued parent may have been discovered by another read in the meantime.
      if (knownParent && byId.has(knownParent)) return undefined;
      if (continuation && byId.size >= config.maxItems) return [];
      const finish=metrics?.request();let ok=false;
      try {
        const response = await transport(`${config.url}/api/v1/${endpoint}`, { headers: {Authorization: `token ${config.token}`, Accept: "application/json"}, signal: AbortSignal.any([signal!, AbortSignal.timeout(10000)]), redirect: "error" });
        checkCancelled();
        if (!response.ok) throw new Error(`Gitea HTTP ${response.status}`);
        const value=await response.json();checkCancelled();ok=true;return value;
      } finally {finish?.(ok);}
    });
  }
  // Prefetched failures are observed immediately, even if cancellation prevents consumption.
  type ReadResult = { value: any } | { error: unknown };
  const prefetch = (endpoint: string, knownParent?: string, continuation = false): Promise<ReadResult> => get(endpoint, knownParent, continuation).then(value => ({value}), error => ({error}));
  type PageRead = { pending: Promise<ReadResult>; next?: Promise<ReadResult> };
  function preparePage(endpoint: string, page = 1, pending?: Promise<ReadResult>, seen?: Set<string>): PageRead {
    const pageUrl = (number: number) => `${endpoint}${endpoint.includes("?") ? "&" : "?"}limit=50&page=${number}`;
    const cursor: PageRead = {pending: pending ?? prefetch(pageUrl(page))};
    cursor.pending = cursor.pending.then(result => {
      // Only one-page lookahead; later pages are armed when this cursor is consumed.
      // This overlaps pagination without letting a slow endpoint buffer its entire graph.
      if ("value" in result && Array.isArray(result.value) && result.value.length && byId.size < config.maxItems
        && page < config.maxItems + 1 && !seen?.has(JSON.stringify(result.value))) cursor.next = prefetch(pageUrl(page + 1), undefined, true);
      return result;
    }).catch(error => ({error}));
    return cursor;
  }
  async function read(pending: Promise<ReadResult>) {
    const result = await pending;checkCancelled();
    if ("error" in result) throw result.error;
    return result.value;
  }
  function add(raw: any, repository: string): Item | undefined {
    if (raw.pull_request) return undefined;
    const item = normalize(raw, repository, config.mapping);
    missingRepository(repository);
    for (const hint of childRepositoryHints(item,config.url)) missingRepository(hint);
    if (byId.has(item.id)) return byId.get(item.id);
    if (byId.size >= config.maxItems) {snapshot.complete = false;return undefined;}
    byId.set(item.id, item);snapshot.items.push(item);
    if (projectMode && item.kind==="issue" && typeof item.body==="string") {
      const parents=explicitParents(item);
      if (parents.length===1 && branchIds.has(parents[0]) && byId.get(parents[0])?.kind==="epic") branchIds.add(item.id);
    }
    return item;
  }
  async function list(endpoint: string, consume: (raw: any) => void, first?: PageRead, afterPage?: () => void) {
    const seen = new Set<string>();
    let cursor = first ?? preparePage(endpoint);
    // Gitea may cap limit below 50. Only an empty page establishes the tail;
    // one item per page is supported, with a bound and stagnation detection.
    for (let page = 1; page <= config.maxItems + 1; page++) {
      const values = await read(cursor.pending);
      checkCancelled();
      if (!Array.isArray(values)) throw new Error("Réponse Gitea inattendue.");
      if (!values.length) return true;
      const signature = JSON.stringify(values);
      if (seen.has(signature)) throw new Error("Pagination Gitea stagnante.");
      seen.add(signature);
      values.forEach(consume);afterPage?.();
      if (byId.size >= config.maxItems) break;
      if (page < config.maxItems + 1) cursor = preparePage(endpoint, page + 1, cursor.next, seen);
    }
    snapshot.complete = false;return false;
  }
  try {
  const finishRepositories=metrics?.phase("repositories");
  // Fetch independent first pages concurrently; commit in configured repository order.
  // This preserves deterministic admission at maxItems (arrival order grants no priority).
  const firstRepositories = inventories.map(repository => preparePage(`repos/${repository}/issues?state=all&type=issues`));
  try {for (const [index, repository] of inventories.entries()) {
    try {await list(`repos/${repository}/issues?state=all&type=issues`, raw => add(raw, repository), firstRepositories[index]);}
    catch (error) {
      if (signal?.aborted) throw new Error("Chargement annulé.");
      snapshot.complete=false;snapshot.scope!.failed.push(repository);
      // Only technical, bounded reasons; never server bodies or credentials.
      const reason=error instanceof Error && /^Gitea HTTP \d{3}$|^Pagination Gitea stagnante\.$/.test(error.message) ? error.message : "lecture impossible";
      snapshot.warnings.push(`${repository} : ${reason}`);
    }
  }
  } finally {finishRepositories?.();}
  const finishRelations=metrics?.phase("relations");
  try {
  if (projectMode) {
    snapshot.items.forEach(item=>branchIds.add(item.id));
    const expanded = new Set<string>();
    const pending = new Map<string,Promise<ReadResult>>();
    const reference = (id: string) => {
      const split=id.lastIndexOf("#"),repo=id.slice(0,split),number=Number(id.slice(split+1));
      if (!config.repositories.includes(repo)) {missingRepository(repo);return undefined;}
      if (!pending.has(id)) {
        if (pending.size>=config.maxItems || byId.size>=config.maxItems) {snapshot.complete=false;return undefined;}
        pending.set(id,prefetch(`repos/${repo}/issues/${number}`,id));
      }
      return pending.get(id)!;
    };
    const admit = async(id: string, request: Promise<ReadResult> | undefined): Promise<Item | undefined> => {
      if (byId.has(id)) return byId.get(id);
      if (!request) return undefined;
      const raw=await read(request),split=id.lastIndexOf("#"),repo=id.slice(0,split);
      if (!raw || raw.number!==Number(id.slice(split+1)) || raw.pull_request || raw.repository?.full_name && raw.repository.full_name!==repo) throw new Error("Référence incohérente.");
      return add(raw,repo);
    };
    // First resolve the actual project hierarchy. Backlinks discover candidates only:
    // the target's own canonical parent declaration must agree before admission.
    for (let offset=0;offset<snapshot.items.length;offset++) {
      checkCancelled();const item=snapshot.items[offset];
      if (!branchIds.has(item.id)) continue;
      const parents=[...new Set(explicitParents(item))];
      for (const id of parents.length===1?parents:[]) {
        try {const parent=byId.get(id)??await admit(id,reference(id));if(parent)branchIds.add(parent.id);}
        catch {if(signal?.aborted)throw new Error("Chargement annulé.");snapshot.complete=false;snapshot.warnings.push(`${item.id} : parent inaccessible`);}
      }
      // A promoted ancestor may precede this item; discover each branch container once.
      for (const group of snapshot.items.filter(node=>branchIds.has(node.id)&&node.kind!=="issue"&&!expanded.has(node.id))) {
        expanded.add(group.id);
        if (group.kind==="umbrella" && config.repositories.length>1) {
          snapshot.complete=false;
          snapshot.warnings.push(`${group.id} : vue externe bornée aux liens déclarés, couverture non certifiée.`);
        }
        if (group.repository!==config.repositories[0]) {
          snapshot.complete=false;
          snapshot.warnings.push(`${group.id} : descendance externe limitée aux liens déclarés, exhaustivité non certifiée.`);
        }
        const candidates=childReferences(group,config.url),ids=candidates.slice(0,config.maxItems);
        if(candidates.length>ids.length) {snapshot.complete=false;snapshot.warnings.push(`${group.id} : borne de liens déclarés atteinte`);}
        const requests=ids.map(id=>byId.has(id)?undefined:reference(id));
        for (const [index,id] of ids.entries()) {
          try {
            let child=byId.get(id);
            if (!child && requests[index]) {
              const raw=await read(requests[index]!),split=id.lastIndexOf("#"),repo=id.slice(0,split);
              if (!raw || raw.number!==Number(id.slice(split+1)) || raw.pull_request || raw.repository?.full_name && raw.repository.full_name!==repo) throw new Error("Référence incohérente.");
              const candidate=normalize(raw,repo,config.mapping);
              if (explicitParents(candidate).length!==1 || explicitParents(candidate)[0]!==group.id
                || !(group.kind==="umbrella"&&candidate.kind==="epic" || group.kind==="epic"&&candidate.kind==="issue")) throw new Error("Lien enfant non confirmé.");
              child=add(raw,repo);
            }
            if (child) {
              if (explicitParents(child).length!==1 || explicitParents(child)[0]!==group.id) throw new Error("Lien enfant non confirmé.");
              branchIds.add(child.id);
            }
          } catch {if(signal?.aborted)throw new Error("Chargement annulé.");snapshot.complete=false;snapshot.warnings.push(`${group.id} : lien enfant inaccessible ou non confirmé`);}
        }
      }
    }
  }
  // Prefetch each independent direction with one-page lookahead, not whole subgraphs.
  // Ordered commits preserve admission, pagination stop rules and warning order.
  type Plan = { parents: string[]; parent?: Promise<ReadResult>; directions: PageRead[] };
  const plans: Plan[] = [], parentsInFlight = new Map<string, Promise<ReadResult>>();
  function planDiscovered() {
    while (plans.length < snapshot.items.length) {
      const item = snapshot.items[plans.length], parents = [...new Set(explicitParents(item))];
      let parent: Promise<ReadResult> | undefined;
      if (parents.length === 1 && !byId.has(parents[0]) && (!projectMode || config.repositories.includes(parents[0].slice(0,parents[0].lastIndexOf("#"))))) {
        const id = parents[0], split = id.lastIndexOf("#");
        parent = parentsInFlight.get(id);
        if (!parent) {
          parent = prefetch(`repos/${id.slice(0,split)}/issues/${id.slice(split+1)}`, id);
          parentsInFlight.set(id,parent);
          void parent.then(() => { if (parentsInFlight.get(id) === parent) parentsInFlight.delete(id); });
        }
      }
      const permitted = !projectMode || config.repositories.includes(item.repository);
      if (projectMode && item.repository===config.repositories[0]) branchIds.add(item.id);
      const full = !projectMode || branchIds.has(item.id);
      if (!permitted) {item.relationsComplete=false;snapshot.complete=false;}
      const directions = item.kind === "issue" && permitted ? (full ? ["dependencies", "blocks"] : ["dependencies"]).map(direction => preparePage(`repos/${item.repository}/issues/${item.number}/${direction}`)) : [];
      plans.push({parents,parent,directions});
    }
  }
  // Newly encountered prerequisites and explicit parents are read from the same forge.
    planDiscovered();
    for (let offset = 0; offset < snapshot.items.length; offset++) {
      checkCancelled();
      // A page may admit valid rows before a later row throws, skipping afterPage.
      if (!plans[offset]) planDiscovered();
      const item = snapshot.items[offset], plan = plans[offset], parents = plan.parents;
      if (parents.length > 1) {snapshot.warnings.push(`${item.id} : rattachement ambigu`);snapshot.complete = false;}
      else if (parents[0]) {
        const parentId = parents[0], split = parentId.lastIndexOf("#"), repo = parentId.slice(0, split);
        try {const parent = byId.get(parentId) ?? add(await read(plan.parent!), repo);if (parent) {links.push({from: parent.id, to: item.id, type: "contains"});if (!config.repositories.includes(repo)) snapshot.complete = false;}else snapshot.complete = false;}
        catch {if (signal?.aborted) throw new Error("Chargement annulé.");snapshot.warnings.push(`${item.id} : parent inaccessible`);snapshot.complete = false;}
      }
      planDiscovered();
      if (item.kind !== "issue") {
        if (projectMode && !branchIds.has(item.id) && item.repository!==config.repositories[0]) {
          snapshot.complete=false;snapshot.warnings.push(`${item.id} : parent de référence seulement, autres enfants non inventoriés.`);
        }
        continue;
      }
      const directions = !projectMode || branchIds.has(item.id) ? ["dependencies", "blocks"] as const : ["dependencies"] as const;
      if (projectMode && !config.repositories.includes(item.repository)) continue;
      for (const [index, direction] of directions.entries()) {
        try {const complete = await list(`repos/${item.repository}/issues/${item.number}/${direction}`, raw => {const other = add(raw, repositoryOf(raw, item.repository));if (!other) {item.relationsComplete = false;return;}links.push({from: direction === "dependencies" ? other.id : item.id, to: direction === "dependencies" ? item.id : other.id, type: "blocks"});}, plan.directions[index], planDiscovered);if (!complete) item.relationsComplete = false;}
        catch {if (signal?.aborted) throw new Error("Chargement annulé.");item.relationsComplete = false;snapshot.complete = false;snapshot.warnings.push(`${item.id} : ${direction} inaccessible`);}
      }
    }
  // A malformed relation is surfaced; it is never silently replaced by an inferred parent.
  } finally {finishRelations?.();}
  const finishValidation=metrics?.phase("validation");
  try {snapshot.relations = validateRelations(snapshot.items, links);} finally {finishValidation?.();}
  if (snapshot.scope!.missing.length) snapshot.warnings.push(`Dépôts hors configuration : ${snapshot.scope!.missing.join(", ")} · aucune découverte automatique des enfants.`);
  if (byId.size >= config.maxItems) snapshot.warnings.push(`Borne de ${config.maxItems} éléments atteinte : total non certifié.`);
  if (!snapshot.complete) snapshot.warnings.unshift("Périmètre incomplet : les compteurs portent un + et indiquent seulement les éléments chargés.");
  await scheduler.idle();
  checkCancelled();
  if (projectMode) snapshot.scope!.members=[...branchIds];
  return snapshot;
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    // No queued launch or response mutation after loadSnapshot settles, including errors.
    await scheduler.idle();
    scheduler.dispose();
  }
}
