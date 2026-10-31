import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";

const EXTENSION_VERSION = "0.1.0";
const DEFAULT_BASE = "@";
const MAX_WINDOW_NAME_LENGTH = 40;

export type WorktreeForkArgs = {
  branch: string;
  base: string;
  windowName?: string;
  repositoryPath?: string;
  help: boolean;
};

type ExecResult = {
  stdout: string;
  stderr: string;
  code: number;
};

type CommandRunner = (
  command: string,
  args: string[],
  options?: { cwd?: string; timeout?: number },
) => Promise<ExecResult>;

type WorktrunkResult = {
  action?: string;
  branch?: string;
  path: string;
};

export type WorktreeForkDependencies = {
  cwd: string;
  sessionFile?: string;
  env?: NodeJS.ProcessEnv;
  run: CommandRunner;
  confirm: (title: string, message: string) => Promise<boolean>;
  notify: (message: string, level: "info" | "warning" | "error") => void;
  skipConfirmation?: boolean;
  initialPrompt?: string;
  reason?: string;
};

export type WorktreeForkOutcome = {
  branch: string;
  worktreePath: string;
  windowName: string;
  tmuxWindow?: string;
};

export const WORKTREE_FORK_USAGE = [
  "Usage:",
  "  /worktree-fork <branch> [--from <ref>] [--window <name>] [--repo <path>]",
  "",
  "Examples:",
  "  /worktree-fork story/1265-surrealist-package",
  "  /worktree-fork fix/login --from main",
  "  /worktree-fork feature/existing --window auth-work",
  "  /worktree-fork story/675-surrealist-endpoint --from main --repo /Users/me/c/infra",
  "",
  "Natural-language smoke tests can use the worktree_fork_smoke tool.",
].join("\n");

export const DEFAULT_SMOKE_VERIFICATION_PROMPT = [
  "Run a read-only smoke verification for this newly forked Pi session.",
  "1. Check the current working directory and current Git branch.",
  "2. Confirm that the cwd is a linked Worktrunk worktree rather than the source worktree.",
  "3. Confirm from the inherited conversation that this session contains the prior context.",
  "4. Do not modify files, commit, push, merge, or remove the worktree.",
  "5. Report a concise PASS or FAIL summary, then remain interactive for the user.",
].join("\n");

export function createSmokeBranchName(
  issue?: number,
  now = new Date(),
): string {
  const timestamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `smoke/pi-worktree-fork-${issue ?? "test"}-${timestamp}`;
}

export function tokenizeArguments(input: string): string[] {
  const tokens: string[] = [];
  let token = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  let started = false;

  for (const character of input.trim()) {
    if (escaped) {
      token += character;
      escaped = false;
      started = true;
      continue;
    }

    if (character === "\\" && quote !== "'") {
      escaped = true;
      started = true;
      continue;
    }

    if (quote) {
      if (character === quote) quote = null;
      else token += character;
      started = true;
      continue;
    }

    if (character === "'" || character === '"') {
      quote = character;
      started = true;
      continue;
    }

    if (/\s/.test(character)) {
      if (started) {
        tokens.push(token);
        token = "";
        started = false;
      }
      continue;
    }

    token += character;
    started = true;
  }

  if (escaped) throw new Error("Trailing escape in command arguments");
  if (quote) throw new Error("Unclosed quote in command arguments");
  if (started) tokens.push(token);
  return tokens;
}

export function parseWorktreeForkArgs(input: string): WorktreeForkArgs {
  const tokens = tokenizeArguments(input);
  let branch: string | undefined;
  let base = DEFAULT_BASE;
  let windowName: string | undefined;
  let repositoryPath: string | undefined;
  let help = false;

  const takeValue = (option: string, index: number): [string, number] => {
    const value = tokens[index + 1];
    if (!value) throw new Error(`${option} requires a value`);
    return [value, index + 1];
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];

    if (token === "--help" || token === "-h") {
      help = true;
      continue;
    }

    if (token === "--from" || token === "--base" || token === "-b") {
      const [value, nextIndex] = takeValue(token, index);
      base = value;
      index = nextIndex;
      continue;
    }

    if (token.startsWith("--from=") || token.startsWith("--base=")) {
      base = token.slice(token.indexOf("=") + 1);
      if (!base) throw new Error(`${token.split("=")[0]} requires a value`);
      continue;
    }

    if (token === "--window" || token === "-n") {
      const [value, nextIndex] = takeValue(token, index);
      windowName = value;
      index = nextIndex;
      continue;
    }

    if (token.startsWith("--window=")) {
      windowName = token.slice("--window=".length);
      if (!windowName) throw new Error("--window requires a value");
      continue;
    }

    if (token === "--repo" || token === "--repository") {
      const [value, nextIndex] = takeValue(token, index);
      repositoryPath = value;
      index = nextIndex;
      continue;
    }

    if (token.startsWith("--repo=") || token.startsWith("--repository=")) {
      repositoryPath = token.slice(token.indexOf("=") + 1);
      if (!repositoryPath)
        throw new Error(`${token.split("=")[0]} requires a value`);
      continue;
    }

    if (token.startsWith("-")) throw new Error(`Unknown option: ${token}`);
    if (branch) throw new Error(`Unexpected extra argument: ${token}`);
    branch = token;
  }

  if (!branch && !help) throw new Error("A branch name is required");
  return { branch: branch ?? "", base, windowName, repositoryPath, help };
}

export function sanitizeWindowName(value: string): string {
  const leaf = value.includes("/")
    ? value.slice(value.lastIndexOf("/") + 1)
    : value;
  const sanitized = leaf
    .replace(/[^A-Za-z0-9_.-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, MAX_WINDOW_NAME_LENGTH);
  if (!sanitized)
    throw new Error("The tmux window name is empty after sanitization");
  return sanitized;
}

export function buildWorktrunkArgs(
  repoRoot: string,
  branch: string,
  base: string,
  create: boolean,
): string[] {
  const args = ["-C", repoRoot, "switch"];
  if (create) args.push("--create", branch, "--base", base);
  else args.push(branch);
  args.push("--format", "json", "--no-cd");
  return args;
}

export function parseWorktrunkResult(
  stdout: string,
  repoRoot: string,
): WorktrunkResult {
  const candidates = [
    stdout.trim(),
    ...stdout.trim().split("\n").reverse(),
  ].filter(Boolean);
  let parsed: Record<string, unknown> | undefined;

  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        parsed = value as Record<string, unknown>;
        break;
      }
    } catch {
      // Hooks or older Worktrunk versions may emit additional lines. Try the next line.
    }
  }

  if (!parsed) throw new Error("Worktrunk did not return valid JSON output");
  const rawPath = parsed.path ?? parsed.worktree_path ?? parsed.worktreePath;
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new Error("Worktrunk JSON output does not contain a worktree path");
  }

  return {
    action: typeof parsed.action === "string" ? parsed.action : undefined,
    branch: typeof parsed.branch === "string" ? parsed.branch : undefined,
    path: isAbsolute(rawPath) ? rawPath : resolve(repoRoot, rawPath),
  };
}

export function quoteShellArgument(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function formatCommand(command: string, args: string[]): string {
  return [command, ...args].map(quoteShellArgument).join(" ");
}

function failureMessage(label: string, result: ExecResult): string {
  const detail =
    result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
  return `${label} failed: ${detail}`;
}

export function resolveRepositoryPath(
  sessionCwd: string,
  requestedPath?: string,
): string {
  const candidate = requestedPath
    ? isAbsolute(requestedPath)
      ? requestedPath
      : resolve(sessionCwd, requestedPath)
    : sessionCwd;
  if (!existsSync(candidate))
    throw new Error(`Target repository path does not exist: ${candidate}`);
  try {
    return realpathSync(candidate);
  } catch (error) {
    throw new Error(
      `Target repository path cannot be resolved: ${candidate}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function resolveExecutable(
  run: CommandRunner,
  name: string,
  cwd: string,
): Promise<string> {
  const result = await run("which", [name], { cwd, timeout: 5_000 });
  if (result.code !== 0 || !result.stdout.trim())
    throw new Error(`${name} is not available on PATH`);
  return result.stdout.trim().split("\n")[0];
}

async function branchExists(
  run: CommandRunner,
  repoRoot: string,
  branch: string,
): Promise<boolean> {
  const local = await run(
    "git",
    ["-C", repoRoot, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
    {
      cwd: repoRoot,
      timeout: 5_000,
    },
  );
  if (local.code === 0) return true;

  const remote = await run(
    "git",
    ["-C", repoRoot, "branch", "--remotes", "--list", `*/${branch}`],
    {
      cwd: repoRoot,
      timeout: 5_000,
    },
  );
  if (remote.code !== 0)
    throw new Error(failureMessage("Remote branch lookup", remote));
  return remote.stdout.trim().length > 0;
}

export async function executeWorktreeFork(
  request: WorktreeForkArgs,
  dependencies: WorktreeForkDependencies,
): Promise<WorktreeForkOutcome | null> {
  const { cwd, sessionFile, run, confirm, notify } = dependencies;
  const env = dependencies.env ?? process.env;
  const repositoryCwd = resolveRepositoryPath(cwd, request.repositoryPath);

  if (!sessionFile)
    throw new Error(
      "The current Pi session is ephemeral; start or resume a persisted session first",
    );
  if (!existsSync(sessionFile))
    throw new Error(
      `The current Pi session file no longer exists: ${sessionFile}`,
    );
  if (!env.TMUX && !env.TMUX_PANE)
    throw new Error("/worktree-fork must be run from inside tmux");

  const [wtBin, tmuxBin, piBin] = await Promise.all([
    resolveExecutable(run, "wt", repositoryCwd),
    resolveExecutable(run, "tmux", repositoryCwd),
    resolveExecutable(run, "pi", repositoryCwd),
  ]);

  const rootResult = await run(
    "git",
    ["-C", repositoryCwd, "rev-parse", "--show-toplevel"],
    { cwd: repositoryCwd, timeout: 5_000 },
  );
  if (rootResult.code !== 0 || !rootResult.stdout.trim())
    throw new Error(failureMessage("Git repository lookup", rootResult));
  const repoRoot = rootResult.stdout.trim();

  const bareResult = await run(
    "git",
    ["-C", repoRoot, "rev-parse", "--is-bare-repository"],
    { cwd: repoRoot, timeout: 5_000 },
  );
  if (bareResult.code !== 0)
    throw new Error(failureMessage("Git repository validation", bareResult));
  if (bareResult.stdout.trim() === "true")
    throw new Error("Bare repositories are not supported");

  const branchValidation = await run(
    "git",
    ["check-ref-format", "--branch", request.branch],
    { cwd: repoRoot, timeout: 5_000 },
  );
  if (branchValidation.code !== 0)
    throw new Error(`Invalid branch name: ${request.branch}`);

  const exists = await branchExists(run, repoRoot, request.branch);
  if (exists && request.base !== DEFAULT_BASE) {
    throw new Error(
      "--from/--base can only be used when creating a new branch",
    );
  }

  const wtArgs = buildWorktrunkArgs(
    repoRoot,
    request.branch,
    request.base,
    !exists,
  );
  const windowName = sanitizeWindowName(request.windowName ?? request.branch);
  const approved =
    dependencies.skipConfirmation === true
      ? true
      : await confirm(
          "Create worktree and fork Pi session?",
          [
            `Branch: ${request.branch}`,
            `Mode: ${exists ? "existing branch" : `create from ${request.base}`}`,
            `Repository: ${repoRoot}`,
            `Window: ${windowName}`,
            ...(dependencies.reason ? [`Reason: ${dependencies.reason}`] : []),
            `Worktrunk: ${formatCommand(wtBin, wtArgs)}`,
            `Session source: ${sessionFile}`,
          ].join("\n"),
        );
  if (!approved) {
    notify("Worktree fork cancelled", "info");
    return null;
  }

  const wtResult = await run(wtBin, wtArgs, {
    cwd: repoRoot,
    timeout: 120_000,
  });
  if (wtResult.code !== 0)
    throw new Error(failureMessage("Worktrunk", wtResult));
  const worktree = parseWorktrunkResult(wtResult.stdout, repoRoot);

  if (
    worktree.action === "already_at" &&
    resolve(worktree.path) === resolve(repoRoot)
  ) {
    throw new Error(
      `Branch ${request.branch} is already the current worktree; no new worktree was created`,
    );
  }

  const tmuxArgs = [
    "new-window",
    "-P",
    "-F",
    "#{window_id}:#{window_name}",
    "-n",
    windowName,
    "-c",
    worktree.path,
    piBin,
    "--fork",
    sessionFile,
  ];
  if (dependencies.initialPrompt) tmuxArgs.push(dependencies.initialPrompt);
  const tmuxResult = await run(tmuxBin, tmuxArgs, {
    cwd: worktree.path,
    timeout: 15_000,
  });
  if (tmuxResult.code !== 0) {
    const recovery = formatCommand(tmuxBin, tmuxArgs);
    throw new Error(
      `${failureMessage("tmux/Pi launch", tmuxResult)}\nWorktree kept at: ${worktree.path}\nRecovery: ${recovery}`,
    );
  }

  const tmuxWindow = tmuxResult.stdout.trim() || undefined;
  notify(
    `Created worktree ${worktree.path}\nOpened tmux window ${tmuxWindow ?? windowName}\nForked Pi from ${basename(sessionFile)}`,
    "info",
  );

  return {
    branch: worktree.branch ?? request.branch,
    worktreePath: worktree.path,
    windowName,
    tmuxWindow,
  };
}

export default function worktreeForkExtension(pi: ExtensionAPI) {
  type PendingWorktreeRequest = {
    request: WorktreeForkArgs;
    skipConfirmation: boolean;
    initialPrompt?: string;
    reason?: string;
  };

  const pendingWorktreeRequests = new Map<string, PendingWorktreeRequest>();

  const executeFromContext = async (
    request: WorktreeForkArgs,
    ctx: ExtensionContext,
    options: {
      skipConfirmation?: boolean;
      initialPrompt?: string;
      reason?: string;
    } = {},
  ) =>
    executeWorktreeFork(request, {
      cwd: ctx.sessionManager.getCwd(),
      sessionFile: ctx.sessionManager.getSessionFile(),
      env: process.env,
      run: async (command, commandArgs, runOptions) => {
        const result = await pi.exec(command, commandArgs, {
          cwd: runOptions?.cwd,
          timeout: runOptions?.timeout,
        });
        return {
          stdout: result.stdout,
          stderr: result.stderr,
          code: result.code ?? 1,
        };
      },
      confirm: (title, message) => ctx.ui.confirm(title, message),
      notify: (message, level) => ctx.ui.notify(message, level),
      ...options,
    });

  pi.registerCommand("worktree-fork", {
    description:
      "Create or select a Worktrunk worktree and fork the current Pi session into a new tmux window",
    getArgumentCompletions: (prefix) => {
      const options = ["--from @", "--from main", "--window ", "--repo "];
      const matches = options.filter((value) => value.startsWith(prefix));
      return matches.length > 0
        ? matches.map((value) => ({ value, label: value }))
        : null;
    },
    handler: async (args, ctx) => {
      await ctx.waitForIdle();

      let request: WorktreeForkArgs;
      try {
        request = parseWorktreeForkArgs(args ?? "");
      } catch (error) {
        ctx.ui.notify(
          `${error instanceof Error ? error.message : String(error)}\n\n${WORKTREE_FORK_USAGE}`,
          "error",
        );
        return;
      }

      if (request.help) {
        ctx.ui.notify(WORKTREE_FORK_USAGE, "info");
        return;
      }

      try {
        await executeFromContext(request, ctx);
      } catch (error) {
        ctx.ui.notify(
          error instanceof Error ? error.message : String(error),
          "error",
        );
      }
    },
  });

  let worktreeRunActive = false;
  pi.on("agent_settled", async (_event, ctx) => {
    if (worktreeRunActive || pendingWorktreeRequests.size === 0) return;
    worktreeRunActive = true;

    try {
      while (pendingWorktreeRequests.size > 0) {
        const first = pendingWorktreeRequests.entries().next().value as
          [string, PendingWorktreeRequest] | undefined;
        if (!first) break;
        const [requestId, pending] = first;
        pendingWorktreeRequests.delete(requestId);

        try {
          await executeFromContext(pending.request, ctx, {
            skipConfirmation: pending.skipConfirmation,
            initialPrompt: pending.initialPrompt,
            reason: pending.reason,
          });
        } catch (error) {
          ctx.ui.notify(
            error instanceof Error ? error.message : String(error),
            "error",
          );
        }
      }
    } finally {
      worktreeRunActive = false;
    }
  });

  pi.registerTool({
    name: "worktree_fork",
    label: "Worktree Fork",
    description:
      "Queue creation or selection of a normal Worktrunk worktree in the current or an explicitly targeted repository, open it in tmux, and fork the current Pi session. Call only after the user explicitly approves the exact branch/base/repository proposal. Never call merely to recommend or discuss a worktree; the extension will still show a final confirmation dialog before mutation.",
    promptSnippet:
      "Create an approved normal Worktrunk worktree and fork the current Pi session into tmux",
    promptGuidelines: [
      "Load the worktree skill when the user operationally asks for a worktree, branch isolation, or moving the current Pi context into a separate checkout; do not trigger on documentation or quoted text that merely mentions worktrees.",
      "Pi may recommend a worktree for genuinely sensitive epics such as migrations, security/auth changes, infrastructure/build changes, cross-cutting refactors, parallel-agent work, difficult rollback, or several c2/c3 issues, but recommendations must be rare and include a concrete rationale.",
      "Never call worktree_fork while only considering or recommending isolation. Call worktree_fork only after the user explicitly approves the exact normal branch, base, and any cross-repository target, and set userApproved=true.",
      "When the issue belongs to another repository or the session cwd is bare/non-worktree, pass the exact approved repositoryPath instead of asking the user to relaunch Pi.",
      "Do not recommend a worktree for documentation, read-only investigation, local c1 changes, small isolated fixes, isolated tests, an already suitable worktree, or after a recent refusal.",
    ],
    parameters: Type.Object({
      branch: Type.String({
        minLength: 1,
        description: "Exact user-approved branch name",
      }),
      base: Type.Optional(
        Type.String({
          minLength: 1,
          description: "User-approved base ref; defaults to Worktrunk @",
        }),
      ),
      windowName: Type.Optional(
        Type.String({
          minLength: 1,
          description: "Optional concise tmux window name",
        }),
      ),
      repositoryPath: Type.Optional(
        Type.String({
          minLength: 1,
          description:
            "Exact user-approved repository path when it differs from the current Pi session cwd",
        }),
      ),
      reason: Type.String({
        minLength: 1,
        description:
          "Concrete reason this task benefits from worktree isolation",
      }),
      userApproved: Type.Boolean({
        description:
          "Must be true only after the user explicitly approved the exact branch/base and any repository target",
      }),
    }),
    async execute(_toolCallId, params) {
      if (!params.userApproved) {
        throw new Error(
          "worktree_fork requires explicit user approval of the exact branch and base",
        );
      }
      if (params.branch.startsWith("smoke/")) {
        throw new Error(
          "Use worktree_fork_smoke for smoke/* branches instead of the normal worktree tool",
        );
      }

      const requestId = randomUUID();
      pendingWorktreeRequests.set(requestId, {
        request: {
          branch: params.branch,
          base: params.base ?? DEFAULT_BASE,
          windowName: params.windowName,
          repositoryPath: params.repositoryPath,
          help: false,
        },
        skipConfirmation: false,
        reason: params.reason,
      });
      while (pendingWorktreeRequests.size > 20) {
        const oldest = pendingWorktreeRequests.keys().next().value;
        if (!oldest) break;
        pendingWorktreeRequests.delete(oldest);
      }

      return {
        content: [
          {
            type: "text",
            text: `Queued approved worktree ${params.branch}. After this turn settles, Pi will show the final Worktrunk confirmation and then open the forked session in tmux.`,
          },
        ],
        details: {
          branch: params.branch,
          base: params.base ?? DEFAULT_BASE,
          repositoryPath: params.repositoryPath,
          reason: params.reason,
          requestId,
          queued: true,
        },
        terminate: true,
      };
    },
  });

  pi.registerTool({
    name: "worktree_fork_smoke",
    label: "Worktree Fork Smoke",
    description:
      "Queue a complete Worktrunk + tmux + Pi session-fork smoke test. Use only when the user explicitly asks to create a smoke-test worktree and open the forked Pi session in a new tmux window.",
    promptSnippet:
      "Create a Worktrunk smoke worktree and open a forked Pi session in tmux when explicitly requested",
    promptGuidelines: [
      "Use worktree_fork_smoke only when the user explicitly asks Pi to create a smoke-test worktree and open or verify the forked session in tmux.",
      "Do not use worktree_fork_smoke for general Git work, implicit branch creation, or when the user is only asking how the workflow works.",
    ],
    parameters: Type.Object({
      issue: Type.Optional(
        Type.Integer({
          minimum: 1,
          description:
            "Optional issue number included in the generated smoke branch name",
        }),
      ),
      branch: Type.Optional(
        Type.String({
          minLength: 1,
          description:
            "Optional explicit smoke branch. Defaults to a unique smoke/pi-worktree-fork-* branch.",
        }),
      ),
      base: Type.Optional(
        Type.String({
          minLength: 1,
          description: "Base ref for a new branch; defaults to Worktrunk @",
        }),
      ),
      windowName: Type.Optional(
        Type.String({ minLength: 1, description: "Optional tmux window name" }),
      ),
    }),
    async execute(_toolCallId, params) {
      const branch = params.branch ?? createSmokeBranchName(params.issue);
      if (!branch.startsWith("smoke/")) {
        throw new Error(
          "Natural-language smoke branches must use the smoke/ prefix",
        );
      }

      const nonce = randomUUID();
      pendingWorktreeRequests.set(nonce, {
        request: {
          branch,
          base: params.base ?? DEFAULT_BASE,
          windowName: params.windowName,
          help: false,
        },
        skipConfirmation: true,
        initialPrompt: DEFAULT_SMOKE_VERIFICATION_PROMPT,
        reason: "Explicitly requested isolated smoke test",
      });
      while (pendingWorktreeRequests.size > 20) {
        const oldest = pendingWorktreeRequests.keys().next().value;
        if (!oldest) break;
        pendingWorktreeRequests.delete(oldest);
      }

      return {
        content: [
          {
            type: "text",
            text: `Queued smoke worktree ${branch}. The extension will run it directly when this agent turn settles, then tmux will open the forked Pi session and start read-only verification.`,
          },
        ],
        details: { branch, requestId: nonce, queued: true },
        terminate: true,
      };
    },
  });
}

export const worktreeForkExtensionVersion = EXTENSION_VERSION;
