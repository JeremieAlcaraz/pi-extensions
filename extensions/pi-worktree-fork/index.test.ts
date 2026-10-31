import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import worktreeForkExtension, {
  buildWorktrunkArgs,
  createSmokeBranchName,
  DEFAULT_SMOKE_VERIFICATION_PROMPT,
  executeWorktreeFork,
  parseWorktreeForkArgs,
  parseWorktrunkResult,
  quoteShellArgument,
  resolveRepositoryPath,
  sanitizeWindowName,
  tokenizeArguments,
  type WorktreeForkArgs,
} from "./index.ts";

type Call = { command: string; args: string[]; cwd?: string };

type FakeOptions = {
  branchExists?: boolean;
  remoteBranchExists?: boolean;
  crossRepository?: boolean;
  repositoryLookupFails?: boolean;
  bareRepository?: boolean;
  wtResult?: { stdout: string; stderr?: string; code?: number };
  tmuxResult?: { stdout?: string; stderr?: string; code?: number };
};

function createFixture(options: FakeOptions = {}) {
  const root = mkdtempSync(join(tmpdir(), "pi-worktree-fork-"));
  const sessionFile = join(root, "source session.jsonl");
  writeFileSync(sessionFile, '{"type":"session"}\n');
  const repositoryRoot = options.crossRepository
    ? join(root, "target-repository")
    : root;
  if (options.crossRepository) mkdirSync(repositoryRoot);
  const worktreePath = join(root, "repo.feature-auth");
  const calls: Call[] = [];
  const confirmations: string[] = [];
  const notifications: Array<{ message: string; level: string }> = [];
  let confirmation = true;

  const run = async (
    command: string,
    args: string[],
    runOptions?: { cwd?: string },
  ) => {
    calls.push({ command, args, cwd: runOptions?.cwd });

    if (command === "which") {
      return { stdout: `/test/bin/${args[0]}\n`, stderr: "", code: 0 };
    }
    if (command === "git" && args.includes("--show-toplevel")) {
      return options.repositoryLookupFails
        ? { stdout: "", stderr: "not a git repository", code: 128 }
        : { stdout: `${repositoryRoot}\n`, stderr: "", code: 0 };
    }
    if (command === "git" && args.includes("--is-bare-repository")) {
      return {
        stdout: options.bareRepository ? "true\n" : "false\n",
        stderr: "",
        code: 0,
      };
    }
    if (command === "git" && args[0] === "check-ref-format") {
      return { stdout: `${args.at(-1)}\n`, stderr: "", code: 0 };
    }
    if (command === "git" && args.includes("show-ref")) {
      return { stdout: "", stderr: "", code: options.branchExists ? 0 : 1 };
    }
    if (command === "git" && args.includes("--remotes")) {
      return {
        stdout: options.remoteBranchExists ? "  origin/feature/auth\n" : "",
        stderr: "",
        code: 0,
      };
    }
    if (command === "/test/bin/wt") {
      return {
        stdout:
          options.wtResult?.stdout ??
          JSON.stringify({
            action: "created",
            branch: "feature/auth",
            path: worktreePath,
          }),
        stderr: options.wtResult?.stderr ?? "",
        code: options.wtResult?.code ?? 0,
      };
    }
    if (command === "/test/bin/tmux") {
      return {
        stdout: options.tmuxResult?.stdout ?? "@9:auth\n",
        stderr: options.tmuxResult?.stderr ?? "",
        code: options.tmuxResult?.code ?? 0,
      };
    }
    throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
  };

  return {
    root,
    repositoryRoot,
    sessionFile,
    worktreePath,
    calls,
    confirmations,
    notifications,
    setConfirmation(value: boolean) {
      confirmation = value;
    },
    dependencies: {
      cwd: root,
      sessionFile,
      env: { TMUX: "/tmp/tmux.sock,1,0", TMUX_PANE: "%4" },
      run,
      confirm: async (_title: string, message: string) => {
        confirmations.push(message);
        return confirmation;
      },
      notify: (message: string, level: "info" | "warning" | "error") =>
        notifications.push({ message, level }),
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

const newBranchRequest: WorktreeForkArgs = {
  branch: "feature/auth",
  base: "@",
  help: false,
};

describe("argument parsing", () => {
  test("tokenizes quoted and escaped arguments", () => {
    expect(
      tokenizeArguments(
        `feature/auth --window "auth work" --from release\\ candidate`,
      ),
    ).toEqual([
      "feature/auth",
      "--window",
      "auth work",
      "--from",
      "release candidate",
    ]);
  });

  test("parses the branch and options", () => {
    expect(
      parseWorktreeForkArgs("story/1265-package --from=@ --window story-1265"),
    ).toEqual({
      branch: "story/1265-package",
      base: "@",
      windowName: "story-1265",
      repositoryPath: undefined,
      help: false,
    });
  });

  test("uses the current worktree as the default base", () => {
    expect(parseWorktreeForkArgs("feature/auth")).toEqual({
      branch: "feature/auth",
      base: "@",
      windowName: undefined,
      repositoryPath: undefined,
      help: false,
    });
  });

  test("parses an explicit target repository", () => {
    expect(
      parseWorktreeForkArgs(
        "story/675-endpoint --from main --repo /Users/me/c/infra",
      ),
    ).toEqual({
      branch: "story/675-endpoint",
      base: "main",
      windowName: undefined,
      repositoryPath: "/Users/me/c/infra",
      help: false,
    });
  });

  test("rejects missing values and extra arguments", () => {
    expect(() => parseWorktreeForkArgs("feature/auth --window")).toThrow(
      "--window requires a value",
    );
    expect(() => parseWorktreeForkArgs("feature/auth --repo")).toThrow(
      "--repo requires a value",
    );
    expect(() => parseWorktreeForkArgs("feature/auth another")).toThrow(
      "Unexpected extra argument",
    );
  });
});

describe("Worktrunk helpers", () => {
  test("builds create and existing-branch argv without a shell", () => {
    expect(buildWorktrunkArgs("/repo", "feature/auth", "@", true)).toEqual([
      "-C",
      "/repo",
      "switch",
      "--create",
      "feature/auth",
      "--base",
      "@",
      "--format",
      "json",
      "--no-cd",
    ]);
    expect(buildWorktrunkArgs("/repo", "feature/auth", "@", false)).toEqual([
      "-C",
      "/repo",
      "switch",
      "feature/auth",
      "--format",
      "json",
      "--no-cd",
    ]);
  });

  test("parses current and compatibility path fields", () => {
    expect(
      parseWorktrunkResult(
        '{"action":"created","branch":"feature/auth","path":"/tmp/wt"}',
        "/repo",
      ),
    ).toEqual({
      action: "created",
      branch: "feature/auth",
      path: "/tmp/wt",
    });
    expect(
      parseWorktrunkResult(
        'hook output\n{"worktree_path":"relative-wt"}',
        "/repo",
      ).path,
    ).toBe("/repo/relative-wt");
  });

  test("rejects missing paths", () => {
    expect(() => parseWorktrunkResult('{"action":"created"}', "/repo")).toThrow(
      "does not contain a worktree path",
    );
  });
});

describe("safe names and diagnostics", () => {
  test("derives a bounded tmux window name from the branch leaf", () => {
    expect(sanitizeWindowName("story/1265 surrealist package")).toBe(
      "1265-surrealist-package",
    );
    expect(sanitizeWindowName(`feature/${"a".repeat(80)}`)).toHaveLength(40);
  });

  test("quotes recovery commands safely", () => {
    expect(quoteShellArgument("/tmp/source session.jsonl")).toBe(
      "'/tmp/source session.jsonl'",
    );
    expect(quoteShellArgument("a'b")).toBe("'a'\"'\"'b'");
    expect(quoteShellArgument("feature/auth")).toBe("feature/auth");
  });
});

describe("worktree fork workflow", () => {
  test("resolves explicit repositories without a shell", () => {
    const root = mkdtempSync(join(tmpdir(), "pi-worktree-repository-"));
    const target = join(root, "target");
    mkdirSync(target);
    try {
      expect(resolveRepositoryPath(root)).toBe(realpathSync(root));
      expect(resolveRepositoryPath(root, "target")).toBe(realpathSync(target));
      expect(() => resolveRepositoryPath(root, "missing")).toThrow(
        "Target repository path does not exist",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("creates a new branch with Worktrunk and launches forked Pi in tmux", async () => {
    const fixture = createFixture();
    try {
      const result = await executeWorktreeFork(
        newBranchRequest,
        fixture.dependencies,
      );
      expect(result).toEqual({
        branch: "feature/auth",
        worktreePath: fixture.worktreePath,
        windowName: "auth",
        tmuxWindow: "@9:auth",
      });

      expect(fixture.calls).toContainEqual({
        command: "/test/bin/wt",
        args: buildWorktrunkArgs(fixture.root, "feature/auth", "@", true),
        cwd: fixture.root,
      });
      expect(fixture.calls).toContainEqual({
        command: "/test/bin/tmux",
        args: [
          "new-window",
          "-P",
          "-F",
          "#{window_id}:#{window_name}",
          "-n",
          "auth",
          "-c",
          fixture.worktreePath,
          "/test/bin/pi",
          "--fork",
          fixture.sessionFile,
        ],
        cwd: fixture.worktreePath,
      });
      expect(fixture.notifications.at(-1)?.message).toContain("Forked Pi");
    } finally {
      fixture.cleanup();
    }
  });

  test("targets another repository while forking the current session", async () => {
    const fixture = createFixture({ crossRepository: true });
    try {
      await executeWorktreeFork(
        { ...newBranchRequest, repositoryPath: fixture.repositoryRoot },
        fixture.dependencies,
      );
      expect(fixture.calls).toContainEqual({
        command: "/test/bin/wt",
        args: buildWorktrunkArgs(
          fixture.repositoryRoot,
          "feature/auth",
          "@",
          true,
        ),
        cwd: fixture.repositoryRoot,
      });
      expect(fixture.confirmations[0]).toContain(
        `Repository: ${fixture.repositoryRoot}`,
      );
      const tmuxCall = fixture.calls.find(
        (call) => call.command === "/test/bin/tmux",
      );
      expect(tmuxCall?.args).toContain(fixture.sessionFile);
    } finally {
      fixture.cleanup();
    }
  });

  test("rejects invalid target repositories before Worktrunk", async () => {
    const nonGit = createFixture({
      crossRepository: true,
      repositoryLookupFails: true,
    });
    const bare = createFixture({ crossRepository: true, bareRepository: true });
    try {
      await expect(
        executeWorktreeFork(
          { ...newBranchRequest, repositoryPath: nonGit.repositoryRoot },
          nonGit.dependencies,
        ),
      ).rejects.toThrow("Git repository lookup failed");
      await expect(
        executeWorktreeFork(
          { ...newBranchRequest, repositoryPath: bare.repositoryRoot },
          bare.dependencies,
        ),
      ).rejects.toThrow("Bare repositories are not supported");
      expect(
        [...nonGit.calls, ...bare.calls].some(
          (call) => call.command === "/test/bin/wt",
        ),
      ).toBe(false);
    } finally {
      nonGit.cleanup();
      bare.cleanup();
    }
  });

  test("uses wt switch without --create for an existing local branch", async () => {
    const fixture = createFixture({ branchExists: true });
    try {
      await executeWorktreeFork(newBranchRequest, fixture.dependencies);
      const wtCall = fixture.calls.find(
        (call) => call.command === "/test/bin/wt",
      );
      expect(wtCall?.args).toEqual(
        buildWorktrunkArgs(fixture.root, "feature/auth", "@", false),
      );
    } finally {
      fixture.cleanup();
    }
  });

  test("treats a matching remote branch as existing", async () => {
    const fixture = createFixture({ remoteBranchExists: true });
    try {
      await executeWorktreeFork(newBranchRequest, fixture.dependencies);
      const wtCall = fixture.calls.find(
        (call) => call.command === "/test/bin/wt",
      );
      expect(wtCall?.args).not.toContain("--create");
    } finally {
      fixture.cleanup();
    }
  });

  test("does not call Worktrunk after cancellation", async () => {
    const fixture = createFixture();
    fixture.setConfirmation(false);
    try {
      expect(
        await executeWorktreeFork(newBranchRequest, fixture.dependencies),
      ).toBeNull();
      expect(
        fixture.calls.some((call) => call.command === "/test/bin/wt"),
      ).toBe(false);
      expect(fixture.notifications).toContainEqual({
        message: "Worktree fork cancelled",
        level: "info",
      });
    } finally {
      fixture.cleanup();
    }
  });

  test("keeps the worktree and reports a recovery command when tmux fails", async () => {
    const fixture = createFixture({
      tmuxResult: { code: 1, stderr: "no server" },
    });
    try {
      let message = "";
      try {
        await executeWorktreeFork(newBranchRequest, fixture.dependencies);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toContain(`Worktree kept at: ${fixture.worktreePath}`);
      expect(message).toContain("Recovery:");
      expect(
        fixture.calls.filter((call) => call.command === "/test/bin/wt"),
      ).toHaveLength(1);
    } finally {
      fixture.cleanup();
    }
  });

  test("rejects ephemeral sessions and non-tmux invocations before mutation", async () => {
    const fixture = createFixture();
    try {
      await expect(
        executeWorktreeFork(newBranchRequest, {
          ...fixture.dependencies,
          sessionFile: undefined,
        }),
      ).rejects.toThrow("session is ephemeral");
      await expect(
        executeWorktreeFork(newBranchRequest, {
          ...fixture.dependencies,
          env: {},
        }),
      ).rejects.toThrow("inside tmux");
      expect(
        fixture.calls.some((call) => call.command === "/test/bin/wt"),
      ).toBe(false);
    } finally {
      fixture.cleanup();
    }
  });

  test("propagates Worktrunk hook or creation failures without launching tmux", async () => {
    const fixture = createFixture({
      wtResult: { stdout: "", stderr: "pre-start hook failed", code: 1 },
    });
    try {
      await expect(
        executeWorktreeFork(newBranchRequest, fixture.dependencies),
      ).rejects.toThrow("Worktrunk failed: pre-start hook failed");
      expect(
        fixture.calls.some((call) => call.command === "/test/bin/tmux"),
      ).toBe(false);
    } finally {
      fixture.cleanup();
    }
  });
});

describe("context-aware worktree skill", () => {
  const skill = readFileSync(
    resolve(import.meta.dir, "../../../../skills/worktree/SKILL.md"),
    "utf8",
  );

  test("is model-discoverable and delegates execution to the extension", () => {
    expect(skill).not.toContain("disable-model-invocation: true");
    expect(skill).not.toContain("workmux add");
    expect(skill).toContain(
      "delegate approved creation to the worktree_fork tool",
    );
    expect(skill).toContain(
      "Never create a normal branch without explicit approval",
    );
  });

  test("defines explicit, proactive, and suppression routes", () => {
    expect(skill).toContain("Route A — explicit operational intent");
    expect(skill).toContain(
      "Route B — proactive recommendation for sensitive work",
    );
    expect(skill).toContain("Critical signals");
    expect(skill).toContain("Suppression rules");
    expect(skill).toContain("documentation or copy-only work");
    expect(skill).toContain("local `complexity:c1` change");
    expect(skill).toContain("already the right worktree");
    expect(skill).toContain("repositoryPath");
    expect(skill).toContain("instead of asking the user to relaunch Pi");
  });
});

describe("natural-language smoke orchestration", () => {
  test("generates stable smoke branch names", () => {
    expect(
      createSmokeBranchName(100, new Date("2026-08-02T12:34:56.789Z")),
    ).toBe("smoke/pi-worktree-fork-100-20260802-123456Z");
  });

  test("registers the tool and launches an auto-verifying Pi directly on agent_settled", async () => {
    const fixture = createFixture();
    const commands = new Map<
      string,
      { handler: (args: string, ctx: any) => Promise<void> }
    >();
    const events = new Map<
      string,
      (event: unknown, ctx: any) => Promise<void>
    >();
    const tools = new Map<string, any>();
    const pi = {
      registerCommand(
        name: string,
        definition: { handler: (args: string, ctx: any) => Promise<void> },
      ) {
        commands.set(name, definition);
      },
      registerTool(definition: any) {
        tools.set(definition.name, definition);
      },
      on(name: string, handler: (event: unknown, ctx: any) => Promise<void>) {
        events.set(name, handler);
      },
      exec: fixture.dependencies.run,
    } as any;

    const previousTmux = process.env.TMUX;
    const previousPane = process.env.TMUX_PANE;
    process.env.TMUX = "/tmp/tmux.sock,1,0";
    process.env.TMUX_PANE = "%4";

    try {
      worktreeForkExtension(pi);
      expect(commands.has("worktree-fork")).toBe(true);
      expect(events.has("agent_settled")).toBe(true);
      expect(tools.has("worktree_fork")).toBe(true);
      expect(tools.has("worktree_fork_smoke")).toBe(true);

      const queued = await tools
        .get("worktree_fork_smoke")
        .execute("tool-1", { issue: 100 });
      expect(queued.terminate).toBe(true);
      expect(queued.details.branch).toStartWith("smoke/pi-worktree-fork-100-");
      expect(
        fixture.calls.some((call) => call.command === "/test/bin/wt"),
      ).toBe(false);

      const notifications: Array<{ message: string; level: string }> = [];
      await events.get("agent_settled")?.(
        {},
        {
          sessionManager: {
            getCwd: () => fixture.root,
            getSessionFile: () => fixture.sessionFile,
          },
          ui: {
            confirm: async () => {
              throw new Error(
                "queued smoke must not ask for a second confirmation",
              );
            },
            notify: (message: string, level: string) =>
              notifications.push({ message, level }),
          },
        },
      );

      const tmuxCall = fixture.calls.find(
        (call) => call.command === "/test/bin/tmux",
      );
      expect(tmuxCall?.args.at(-1)).toBe(DEFAULT_SMOKE_VERIFICATION_PROMPT);
      expect(notifications.at(-1)?.message).toContain("Forked Pi");
    } finally {
      if (previousTmux === undefined) delete process.env.TMUX;
      else process.env.TMUX = previousTmux;
      if (previousPane === undefined) delete process.env.TMUX_PANE;
      else process.env.TMUX_PANE = previousPane;
      fixture.cleanup();
    }
  });

  test("queues a normal worktree only after recorded approval and keeps the final UI confirmation", async () => {
    const fixture = createFixture({ crossRepository: true });
    const events = new Map<
      string,
      (event: unknown, ctx: any) => Promise<void>
    >();
    const tools = new Map<string, any>();
    const pi = {
      registerCommand() {},
      registerTool(definition: any) {
        tools.set(definition.name, definition);
      },
      on(name: string, handler: (event: unknown, ctx: any) => Promise<void>) {
        events.set(name, handler);
      },
      exec: fixture.dependencies.run,
    } as any;

    const previousTmux = process.env.TMUX;
    const previousPane = process.env.TMUX_PANE;
    process.env.TMUX = "/tmp/tmux.sock,1,0";
    process.env.TMUX_PANE = "%4";

    try {
      worktreeForkExtension(pi);
      const tool = tools.get("worktree_fork");
      await expect(
        tool.execute("tool-denied", {
          branch: "epic/sensitive",
          reason: "Cross-cutting schema migration",
          userApproved: false,
        }),
      ).rejects.toThrow("requires explicit user approval");

      const queued = await tool.execute("tool-approved", {
        branch: "epic/sensitive",
        base: "@",
        repositoryPath: fixture.repositoryRoot,
        reason: "Cross-cutting schema migration",
        userApproved: true,
      });
      expect(queued.terminate).toBe(true);
      expect(queued.details.repositoryPath).toBe(fixture.repositoryRoot);
      expect(
        fixture.calls.some((call) => call.command === "/test/bin/wt"),
      ).toBe(false);

      const confirmations: string[] = [];
      const notifications: Array<{ message: string; level: string }> = [];
      await events.get("agent_settled")?.(
        {},
        {
          sessionManager: {
            getCwd: () => fixture.root,
            getSessionFile: () => fixture.sessionFile,
          },
          ui: {
            confirm: async (_title: string, message: string) => {
              confirmations.push(message);
              return true;
            },
            notify: (message: string, level: string) =>
              notifications.push({ message, level }),
          },
        },
      );

      expect(confirmations).toHaveLength(1);
      expect(confirmations[0]).toContain("Branch: epic/sensitive");
      expect(confirmations[0]).toContain(
        `Repository: ${fixture.repositoryRoot}`,
      );
      expect(confirmations[0]).toContain(
        "Reason: Cross-cutting schema migration",
      );
      expect(
        fixture.calls.find((call) => call.command === "/test/bin/wt")?.args,
      ).toEqual(
        buildWorktrunkArgs(fixture.repositoryRoot, "epic/sensitive", "@", true),
      );
      expect(
        fixture.calls.some((call) => call.command === "/test/bin/wt"),
      ).toBe(true);
      expect(
        fixture.calls.some((call) => call.command === "/test/bin/tmux"),
      ).toBe(true);
      expect(notifications.at(-1)?.message).toContain("Forked Pi");
    } finally {
      if (previousTmux === undefined) delete process.env.TMUX;
      else process.env.TMUX = previousTmux;
      if (previousPane === undefined) delete process.env.TMUX_PANE;
      else process.env.TMUX_PANE = previousPane;
      fixture.cleanup();
    }
  });

  test("general tool guidelines separate recommendations from approved execution", () => {
    const tools = new Map<string, any>();
    worktreeForkExtension({
      registerCommand() {},
      registerTool(definition: any) {
        tools.set(definition.name, definition);
      },
      on() {},
    } as any);
    const guidelines = tools.get("worktree_fork").promptGuidelines.join("\n");
    expect(guidelines).toContain(
      "Never call worktree_fork while only considering or recommending isolation",
    );
    expect(guidelines).toContain("several c2/c3 issues");
    expect(guidelines).toContain(
      "documentation, read-only investigation, local c1 changes",
    );
  });

  test("exposes slash-command help without running commands", async () => {
    const commands = new Map<
      string,
      { handler: (args: string, ctx: any) => Promise<void> }
    >();
    const pi = {
      registerCommand(
        name: string,
        definition: { handler: (args: string, ctx: any) => Promise<void> },
      ) {
        commands.set(name, definition);
      },
      registerTool() {},
      on() {},
    } as any;
    worktreeForkExtension(pi);

    const notifications: Array<{ message: string; level: string }> = [];
    await commands.get("worktree-fork")?.handler("--help", {
      waitForIdle: async () => {},
      ui: {
        notify: (message: string, level: string) =>
          notifications.push({ message, level }),
      },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].message).toContain("/worktree-fork <branch>");
  });
});
