// pi-auto-title — nomme automatiquement la session Pi et sa fenêtre TUIOS.
//
// Après le premier échange (agent_settled), un appel court à un petit modèle
// (par défaut clover/gpt-6-luna) produit un titre « projet · tâche » de 2 à 4
// mots. Il est appliqué :
//   - à la session Pi (pi.setSessionName → visible dans /resume) ;
//   - à la fenêtre TUIOS du pane (tuios set-window --name), si Pi tourne dans TUIOS.
// Le titre est revu au plus tous les RETITLE_EVERY échanges, seulement si le
// sujet a franchement changé (le modèle répond KEEP sinon).
//
// Garde-fous :
//   - un nom posé à la main (fenêtre ou session) n'est jamais écrasé ;
//   - appel en arrière-plan, borné (timeout), jamais bloquant ;
//   - échec → repli sur la première ligne du message tronquée ;
//   - aucun secret géré ici : l'auth passe par le modelRegistry de Pi.
//
// Config par variables d'environnement (facultatives) :
//   PI_AUTO_TITLE=0                    désactive
//   PI_AUTO_TITLE_MODEL=provider/id    défaut clover/gpt-6-luna
//
// Commande : /auto-title [now|off|on|status]

import { execFile } from "node:child_process";
import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ENTRY = "pi-auto-title";
const RETITLE_EVERY = 6; // échanges entre deux révisions possibles
const MAX_CONTEXT = 1500;
const TIMEOUT_MS = 20_000;
const MAX_LEN = 48;

type State = { name?: string; settled: number; lastCheck: number; disabled: boolean };

function run(cmd: string, args: string[], timeout = 3000): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout)));
    } catch {
      resolve(null);
    }
  });
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((p: any) => p && p.type === "text" && typeof p.text === "string")
    .map((p: any) => p.text)
    .join("\n");
}

function clean(raw: string): string {
  let t = raw.split("\n").map((l) => l.trim()).find((l) => l) ?? "";
  t = t.replace(/^(titre|title)\s*:\s*/i, "").replace(/^["'«»`*\s]+|["'«»`*.!?:;\s]+$/g, "");
  t = t.replace(/\s+/g, " ").trim().toLocaleLowerCase("fr");
  if (t.length > MAX_LEN) t = t.slice(0, MAX_LEN).replace(/\s+\S*$/, "").trim();
  return t;
}

function fallbackTitle(project: string, firstUser: string): string {
  const line = firstUser.split("\n").map((l) => l.trim()).find((l) => l) ?? "";
  const short = line.length > 40 ? line.slice(0, 40).replace(/\s+\S*$/, "") : line;
  return clean(short ? `${project} · ${short}` : project);
}

// Dossiers trop génériques pour servir de nom de projet.
const GENERIC_DIRS = new Set(["downloads", "desktop", "documents", "tmp", "temp", "c", "src", "code", "projects", "home"]);

// Nom de projet : racine Git, sinon dossier courant s'il est parlant, sinon null
// (le modèle déduit alors un nom court depuis la conversation).
export async function projectName(cwd: string): Promise<string | null> {
  const top = ((await run("git", ["-C", cwd, "rev-parse", "--show-toplevel"], 1500)) ?? "").trim();
  const name = basename(top || cwd);
  const home = process.env.HOME ?? "";
  if (!name || (top === "" && (cwd === home || GENERIC_DIRS.has(name.toLowerCase())))) return null;
  return name;
}

// Demandes de l'utilisateur seulement (pas de sorties d'outils ni de réponses).
export function userRequests(entries: any[]): string[] {
  return entries
    .filter((e) => e?.type === "message" && e.message?.role === "user")
    .map((e) => textOf(e.message.content).replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export function buildPrompt(project: string | null, asks: string[], currentTitle?: string): { system: string; user: string } {
  const head = project ? `« ${project} · <tâche> »` : "« <projet> · <tâche> »";
  const system = [
    "Tu nommes la fenêtre de terminal où un agent de code travaille, d'après ce sur quoi il travaille MAINTENANT.",
    `Réponds UNIQUEMENT par un titre de la forme ${head}, où <tâche> fait 2 à 4 mots.`,
    project
      ? ""
      : "<projet> : un nom court (1 à 2 mots) du produit, de l'app ou du sujet principal, déduit de la conversation.",
    "Donne la priorité aux demandes les plus récentes : la première demande n'est qu'un contexte et la conversation a pu dériver.",
    "Français, minuscules, sans ponctuation finale, sans guillemets, termes techniques gardés tels quels.",
    currentTitle
      ? `Titre actuel : « ${currentTitle} ». Réponds exactement KEEP s'il reste globalement juste pour la tâche en cours, même imparfait : une reformulation ou une nuance ne justifie PAS de renommer. Ne donne un nouveau titre que si le sujet principal a clairement changé (autre fonctionnalité, autre problème, autre livrable).`
      : "",
  ].filter(Boolean).join("\n");
  const first = asks[0].slice(0, 300);
  const recent = asks.slice(1).slice(-3).map((a) => `- ${a.slice(0, 400)}`);
  const user = [
    project ? `Projet : ${project}` : "",
    `Demande initiale (contexte) : ${first}`,
    recent.length ? `Demandes les plus récentes (les plus importantes, dans l'ordre) :\n${recent.join("\n")}` : "",
  ].filter(Boolean).join("\n\n").slice(0, MAX_CONTEXT + 400);
  return { system, user };
}

export default function (pi: ExtensionAPI) {
  if (process.env.PI_AUTO_TITLE === "0") return;

  const inTuios = process.env.TUIOS_ENV === "1" && !!process.env.TUIOS_PANE_ID;
  const paneId = process.env.TUIOS_PANE_ID ?? "";
  const tuiosSession = process.env.TUIOS_SESSION ?? "";
  const [modelProvider, ...rest] = (process.env.PI_AUTO_TITLE_MODEL ?? "clover/gpt-6-luna").split("/");
  const modelId = rest.join("/");

  let state: State = { settled: 0, lastCheck: 0, disabled: false };
  let busy = false;
  let epoch = 0;

  const persist = () => {
    try {
      pi.appendEntry(ENTRY, { ...state });
    } catch {}
  };

  // Nom manuel de la fenêtre TUIOS (custom_name), s'il diffère du nôtre.
  async function windowCustomName(): Promise<string | null | undefined> {
    if (!inTuios) return undefined;
    const args = ["list-windows", "--json"];
    if (tuiosSession) args.splice(1, 0, "-s", tuiosSession);
    const out = await run("tuios", args);
    if (!out) return undefined;
    try {
      const d = JSON.parse(out);
      const w = (d.windows ?? []).find((x: any) => x.window_id === paneId);
      return w ? (w.custom_name ?? null) : undefined;
    } catch {
      return undefined;
    }
  }

  async function apply(title: string) {
    pi.setSessionName(title);
    if (inTuios) {
      const session = tuiosSession ? ["-s", tuiosSession] : [];
      await run("tuios", ["set-window", ...session, "-w", paneId, "--name", title]);
    }
    state.name = title;
    persist();
  }

  async function generate(ctx: any, revise: boolean): Promise<string | null> {
    const cwd = ctx.cwd ?? process.cwd();
    const project = await projectName(cwd);
    let entries: any[] = [];
    try {
      entries = ctx.sessionManager.getBranch() ?? [];
    } catch {}
    const asks = userRequests(entries);
    if (!asks.length) return null;
    const fallbackProject = project ?? basename(cwd);

    const model = ctx.modelRegistry.find(modelProvider, modelId);
    if (!model) return revise ? null : fallbackTitle(fallbackProject, asks.at(-1)!);

    const { system, user } = buildPrompt(project, asks, revise ? state.name : undefined);

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const msg: any = await ctx.modelRegistry
        .streamSimple(
          model,
          { systemPrompt: system, messages: [{ role: "user", content: user, timestamp: Date.now() }] },
          { reasoning: "low", maxTokens: 400, signal: ac.signal },
        )
        .result();
      if (msg?.stopReason === "error" || msg?.stopReason === "aborted") throw new Error("model");
      const raw = textOf(msg?.content);
      if (revise && /^\s*KEEP\b/i.test(raw)) return null;
      const t = clean(raw);
      return t || (revise ? null : fallbackTitle(fallbackProject, asks.at(-1)!));
    } catch {
      return revise ? null : fallbackTitle(fallbackProject, asks.at(-1)!);
    } finally {
      clearTimeout(timer);
    }
  }

  async function maybeTitle(ctx: any, force = false) {
    if (busy || state.disabled) return;
    const revise = !!state.name && !force;
    if (revise && state.settled - state.lastCheck < RETITLE_EVERY) return;
    // Noms posés à la main : on n'y touche pas.
    const sessionName = pi.getSessionName();
    if (!force && sessionName && sessionName !== state.name) return;
    const custom = await windowCustomName();
    if (!force && custom && custom !== state.name) return;

    busy = true;
    const myEpoch = epoch;
    try {
      state.lastCheck = state.settled;
      const title = await generate(ctx, revise);
      if (myEpoch !== epoch) return;
      if (title && title !== state.name) await apply(title);
      else persist();
    } finally {
      busy = false;
    }
  }

  pi.on("session_start", (_e, ctx) => {
    epoch++;
    busy = false;
    state = { settled: 0, lastCheck: 0, disabled: false };
    try {
      for (const e of ctx.sessionManager.getBranch() ?? []) {
        if ((e as any)?.type === "custom" && (e as any).customType === ENTRY && (e as any).data) {
          state = { ...state, ...(e as any).data };
        }
      }
    } catch {}
  });

  pi.on("agent_settled", (e, ctx) => {
    if (ctx.mode !== "tui" || e.aborted) return;
    state.settled++;
    void maybeTitle(ctx).catch(() => {});
  });

  pi.registerCommand("auto-title", {
    description: "Titre IA de la session/fenêtre : /auto-title [now|off|on|status]",
    handler: async (args, ctx) => {
      const a = args.trim();
      if (a === "off" || a === "on") {
        state.disabled = a === "off";
        persist();
        ctx.ui.notify(`auto-title ${a === "off" ? "désactivé" : "activé"} pour cette session`, "info");
      } else if (a === "now") {
        state.disabled = false;
        ctx.ui.notify("auto-title : génération…", "info");
        await maybeTitle(ctx, true);
        ctx.ui.notify(`auto-title : ${state.name ?? "(aucun titre)"}`, "info");
      } else {
        ctx.ui.notify(
          `auto-title ${state.disabled ? "off" : "on"} · modèle ${modelProvider}/${modelId} · titre ${state.name ?? "—"} · TUIOS ${inTuios ? "oui" : "non"}`,
          "info",
        );
      }
    },
  });
}
