# pi-session-reload

Issue [agents #125](https://host.tailnet.example/jeremiealcaraz/agents/issues/125).
Same-session **explicitly requested** resource reloads on the official Pi runtime.
Extension `pi-session-reload`, model-only tool `pi_session_reload`. No new npm
package, runtime fork, subprocess, network, shell executor or change to Jasmine.

## Bootstrap / usage

The harness already discovers `~/code/agents/harness/pi/extensions`; no settings change needed.
One initial manual `/reload` (or the next normal Pi start) is required to load this
new extension. It cannot bootstrap itself from an unloaded module. Jérémie performed
that bootstrap; a subsequent explicitly requested agentic reload and automatic
continuation were verified in the owner's current session on 2026-10-10.

Agent request:
```json
{"action":"request","expectedTools":["my_new_tool"],"resume":true}
```
Then `{ "action":"status" }` or `{ "action":"cancel" }`.
Default resume is true; use false to reload without an automatic model continuation.
`expectedTools` is optional (max32 names), checked against the fresh registry.
It proves registration, **not** changed implementation/dependency freshness.
Status/cancel do not accept request options. Strict schema rejects arbitrary paths,
commands or continuation prompts. No deployment/installation/approval action is run.

Human commands: `/session-reload`, `/session-reload status`, `/session-reload cancel`.
`/session-reload-internal <nonce>` is the one-shot command dispatch, not a general
reload bypass; it requires the current pending request and its runtime/session.

## Protocol / guarantees

1. Save one branch-scoped custom entry (`pi-session-reload-v1`) with request UUID,
   generation, PID, session ID/file and optional expected tool names. No credentials,
   personal inputs or arbitrary resume instructions are persisted.
2. Coalesce requests under the same UUID without extending the initial deadline.
   A bounded timer checks official `ctx.isIdle()` and `hasPendingMessages()`;
   `agent_settled` merely schedules a later check. No reload inside an awaited tool
   or lifecycle notification. Pending wait expires after120s without dispatch.
3. Send only the registered extension command through
   `pi.sendUserMessage(...,{expandPromptTemplates:true})`. Do not inject `/reload`
   as ordinary model text and do not synthesize keyboard input in the owner session.
4. Command checks idleness/queue/session/nonce again, records `attempting`, then
   calls official **CommandContext** `ctx.reload()`. No wait-for-idle deadlock.
5. Fresh `session_start(reason:reload)` checks changed generation, same PID/session
   ID/file, deadline and expected registry entries. Since `session_start` is emitted
   *inside* reload, it is not completion proof: a process-local **plain-data-only**
   handoff additionally waits for the old `ctx.reload()` promise to return.
   No old pi/context/effect callback is kept or used after reload.
6. Only the fresh runtime records `reloaded` after both proofs and reports it.
   Optional continuation is a fixed custom extension message, not forged user
   consent. Consume it before dispatch so it cannot loop/replay. Skip continuation
   if new user work/messages are already pending; do not inject it later.

States: `not_requested`, `requested`, `attempting`, `reloaded`, `cancelled`,
`failed`, `unknown`. Accepted/requested/attempting is never success. Once attempting,
cancellation/repeated request refuses; a rejected reload reports unknown without
replaying. Process restart/session resume/fork/manual intervening reload cannot
silently resurrect old requests. Transport/resource failure may require manual
recovery; a complete-looking session_start is insufficient.

## Limits / safety

- Automatic **request is TUI-only** in v1. RPC/print fail explicitly; no unverified
  reload adapter is used. Read-only status/cancel remain available there.
- Official idleness covers agent runs, retries, compaction and pending messages.
  It cannot certify arbitrary detached work started by another extension. Do not
  request while deployments, approvals, recordings or untracked background jobs
  are active. Existing extension shutdown policies may themselves release resources.
- Reload is not a model permission grant, commit/push, device install or deployment.
  Never replay interrupted/uncertain business actions after resumption.
- Native ESM dependency caches, dependency installation and runtime upgrades can
  require a real process restart. This extension never restarts Pi, weakens pins,
  changes the official runtime or claims all native modules became fresh.
- No permanent watcher, automatic source-update trigger or infinite reload loop.

## Tests / evidence

Run:
```sh
node --experimental-strip-types --test \
  extensions/pi-session-reload/state.test.ts \
  extensions/pi-session-reload/extension.test.mjs \
  extensions/pi-session-reload/lifecycle.test.mjs
```

The official loader tests the public tool, idle/queue/coalescing/cancel gates,
unknown/rejection/one-shot behavior, fresh-only continuation and missing-tool errors.
The real lifecycle test starts **an isolated offline Pi TUI**, with a dedicated
empty-config tmux server, fictional commands/data, no model/API/auth and no owner
session. A fixture command invokes the same request adapter; public model-tool
execution during an active turn is tested with mocked contexts. The real TUI
loads a previously absent tool after reload, preserves PID/session ID/file plus
fictional branch marker/conversation, and leaves resume false (no model request).
The isolated fixture does not call an LLM. Subsequently, the owner authorized a
live automatic test: the public tool returned `requested`, the fresh runtime
emitted its continuation and the resumed assistant checked `status=reloaded` with
`resumed=true`, changed generation and identical PID/session ID/file. No other
operation or deployment was replayed.

Metadata evidence: `/tmp/pi-session-reload-125-lifecycle.json`. Successful fixture
and test tmux server are removed. The first attempt timed out because it inherited
personal tmux startup config; the harness was fixed to use `-f /dev/null`. A later
combined run exposed a startup race in the harness's fixed sleep; it now waits for
actual startup metadata and the rendered editor/footer before sending commands.
Both fictional failed fixtures were retained for diagnosis, not reported as passing.
Final combined suite: **11 passing tests, no skips**. Tested on official Pi1.0.0.
Live owner-session reload plus automatic continuation also passed after bootstrap;
this does not imply any MimiRelation activation or other deployment.
