# pi-worktree-fork

Local Pi extension that creates or selects a Worktrunk worktree, opens a tmux window in it, and forks the current persisted Pi conversation into that window.

## Why

Pi sessions are tied to their working directory. Moving work to another worktree otherwise requires manually finding the current session, changing directory, and launching `pi --fork` from the destination.

`/worktree-fork` keeps the original Pi process untouched while creating a separate session with the same active conversation branch and the new worktree as its cwd. It can target an explicitly approved repository different from the current session cwd, including when the source session was launched from a bare coordination repository.

## Requirements

- Pi running with a persisted session (not `--no-session`)
- [Worktrunk](https://worktrunk.dev/) available as `wt`
- tmux, with Pi currently running inside a tmux client
- Git repository managed normally by Worktrunk

The extension uses Worktrunk as the only worktree mutation path. It does not run `git worktree add`, duplicate Worktrunk path-template logic, disable Worktrunk hooks, or use `--clobber`/`--yes` implicitly.

## Usage

```text
/worktree-fork <branch> [--from <ref>] [--window <name>] [--repo <path>]
```

Examples:

```text
/worktree-fork story/1265-surrealist-package
/worktree-fork fix/login --from main
/worktree-fork feature/existing --window auth-work
/worktree-fork story/675-surrealist-endpoint --from main --repo /Users/me/c/infra
```

### Context-aware normal worktree

The model-discoverable `worktree` skill decides whether isolation is appropriate, clarifies missing branch/base/repository details, and distinguishes a recommendation from explicit approval. The extension registers the general `worktree_fork` tool as the execution layer.

Example explicit request:

```text
Worktree pour l'issue 1265. Je propose story/1265-surrealist-package depuis @.
```

Example proactive recommendation for sensitive work:

```text
Cet epic modifie le schéma, l'API et plusieurs consommateurs, avec plusieurs issues c2/c3. Je recommande un worktree dédié. Veux-tu que je crée epic/storage-migration depuis @ ?
```

The general tool may only be called after the user approves the exact branch/base and any cross-repository target. Its optional `repositoryPath` parameter selects the owning repository without changing or restarting the source Pi process. It records `userApproved: true`, waits for `agent_settled`, and still displays the final confirmation dialog containing the branch, base, repository, reason, Worktrunk command, and source session before mutation.

The skill suppresses recommendations for documentation, read-only investigation, local c1 changes, small isolated fixes, isolated tests, an already suitable worktree, and recent refusals. It replaces the previous `workmux` dispatcher; neither the skill nor the extension uses `workmux` for creation.

### Natural-language smoke test

The extension also registers the `worktree_fork_smoke` tool. When the user explicitly asks Pi to run the complete smoke test, the model can queue the operation without requiring the user to type a slash command or approve a second dialog.

Example prompt:

```text
Crée un worktree de smoke test pour l'issue 100, fork la session courante dedans et ouvre-le dans une nouvelle fenêtre tmux.
```

The tool:

1. generates a unique `smoke/pi-worktree-fork-<issue>-<timestamp>` branch unless an explicit `smoke/*` branch was requested;
2. stores a one-time in-memory request and waits for Pi's `agent_settled` event;
3. runs the same validated Worktrunk workflow directly from that lifecycle event, without injecting a fake slash-command message;
4. opens the tmux window and launches the forked Pi session;
5. supplies the new Pi with a read-only verification prompt so it checks its cwd, branch, linked-worktree state, and inherited conversation context;
6. leaves the new Pi interactive after reporting PASS or FAIL.

Natural-language auto-approval is restricted to branches beginning with `smoke/`. The tool cannot silently create a normal feature/story branch. The explicit slash command continues to require confirmation.

For a new branch, the default base is Worktrunk's `@` shortcut (the invoking worktree):

```bash
wt -C <repo> switch \
  --create <branch> \
  --base @ \
  --format json \
  --no-cd
```

For an existing local or remote branch:

```bash
wt -C <repo> switch <branch> --format json --no-cd
```

The extension parses Worktrunk's structured result, then launches:

```bash
tmux new-window \
  -n <sanitized-branch-name> \
  -c <worktree-path-from-worktrunk> \
  <resolved-pi-executable> --fork <source-session-file>
```

All subprocesses receive argument arrays. User-provided branch, base, window, path, and session values are never concatenated into an executable shell command.

## Behavior

1. Wait for Pi to become idle.
2. Resolve the optional target repository, then validate the persisted session, tmux runtime, executables, non-bare Git worktree, and branch name.
3. Detect whether the requested branch already exists locally or on a remote.
4. Show the exact Worktrunk operation and session source for confirmation.
5. Run `wt switch` with hooks enabled and JSON output.
6. Use the path returned by Worktrunk.
7. Open a tmux window and start `pi --fork` there.
8. Leave the source session and Pi process running in their original worktree.

`--from` (also accepted as `--base` or `-b`) is valid only when creating a new branch. `--repo` (also accepted as `--repository`) selects a target repository relative to the session cwd or by absolute path. Worktrunk decides the destination worktree path according to its configuration.

## Failure and recovery

Before Worktrunk succeeds, failures leave worktree state unchanged unless Worktrunk itself reports otherwise.

If Worktrunk succeeds but tmux or Pi launch fails, the extension deliberately keeps the worktree. The error includes:

- the retained worktree path;
- a shell-quoted recovery command that can be run manually.

The extension never removes a worktree automatically after a partial failure.

Common failures:

- **Ephemeral session** — start or resume a persisted Pi session.
- **Outside tmux** — run Pi inside tmux so the destination window is unambiguous.
- **Missing `wt`, `tmux`, or `pi`** — make the executable available on `PATH`.
- **Branch/path conflict or hook failure** — inspect the Worktrunk error; the extension does not bypass it with `--clobber`, `--yes`, or `--no-hooks`.
- **Invalid target repository** — the explicit path must exist, resolve to a Git worktree, and must not be bare.
- **Current branch requested** — no new worktree would be created, so the extension stops instead of opening a duplicate Pi in the same repository root.

## Installation

The local Pi harness already discovers every extension below:

```text
~/code/agents/harness/pi/extensions
```

After adding or editing this extension, run:

```text
/reload
```

No `harness/pi/settings.json` change is required.

## Tests

```bash
cd ~/code/agents/harness/pi/extensions/pi-worktree-fork
bun test index.test.ts
```

The suite covers argument parsing, safe argv construction, Worktrunk JSON parsing, branch detection, tmux naming, cancellation, missing session/tmux state, Worktrunk failures, recovery output after tmux failure, skill discoverability and suppression rules, general-tool approval gating, final confirmation, natural-language queueing, `agent_settled` execution, smoke-branch restrictions, one-time authorization, and automatic verification-prompt launch.

A manual smoke test should confirm:

1. `/worktree-fork test/session-fork` creates a Worktrunk worktree.
2. A new tmux window starts Pi in that worktree.
3. `/session` reports the destination cwd and a distinct session ID.
4. The source Pi session remains active in its original cwd.
