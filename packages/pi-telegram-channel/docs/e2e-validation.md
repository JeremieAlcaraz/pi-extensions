# End-to-end validation matrix

This document records the package-level evidence required by agents issue #113. It separates deterministic automated coverage, local temporary-bot smokes and future infrastructure work.

No production Telegram credential, Anemone service, Proxmox resource, Tailscale service, MimiFit runtime or PocketBase data was changed during this validation.

Related documents:

- [operator runbook](operator-runbook.md)
- [runtime contract](runtime.md)
- [migration and rollback](migration.md)
- [native systemd handoff](infra-handoff.md)

## 1. Test boundaries

Three layers are intentionally distinct:

1. **Automated package tests** use temporary directories, fake Telegram transport and real local Unix sockets/processes where appropriate.
2. **Local real-bot smokes** use a dedicated temporary Telegram bot, private state under `~/.local/state/pi-telegram-channel-test`, one local daemon and explicit Pi runtimes.
3. **Infrastructure canary** is not run here. Repository declaration belongs to infra #718 and an explicitly approved temporary-bot Anemone apply belongs to #719.

Passing layer 1 does not authorize layer 3. No test starts a second poller for an active bot token.

## 2. Automated matrix

| Capability | Evidence | Expected invariant |
|---|---|---|
| Protocol | `tests/protocol.test.ts` | Every v1 message round-trips; optional IDs remain strings; corruption and unknown versions fail explicitly. |
| Attached lifecycle | `tests/attached-bridge.test.ts`, `tests/socket-client.test.ts` | Register, inject, stream, cancel, reload and unregister without owning Telegram polling. |
| Multiple attached targets | `tests/python/test_attached_runtime.py` | Two connected IDs require explicit selection; `/runtime use` targets exactly one; no fallback. |
| Isolated profile | `tests/isolated-profile.test.ts` | Absolute paths, explicit model/tools, no secret fields, unique state. |
| Isolated resources | `tests/isolated-resources.test.ts`, `tests/operator-runbook.test.ts` | Product skill/extension loads; attached and legacy connectors are removed; roots are bounded. |
| Isolated persistence | `tests/isolated-worker.test.ts`, `tests/isolated-profile.test.ts` | Same conversation reuses its session and registry survives a new instance. |
| Long reply and tool grouping | `tests/python/test_daemon.py::test_daemon_smoke_renders_tools_long_output_media_and_typing` | Output is split/numbered under Telegram limits; duplicate tools group; typing continues. |
| Media | `tests/python/test_daemon.py`, `tests/python/test_media.py` | Document/location/media-group payloads, MIME/size limits and download paths are deterministic. |
| Safe tool results | `tests/python/test_tool_results.py`, `tests/python/test_daemon.py` | Reviewed IDs render; shell, unknown, malformed and failed bodies remain private. |
| Polling durability | `tests/python/test_transport.py`, `tests/python/test_daemon.py` | Retry/backoff, offset claim and duplicate suppression preserve one delivery. |
| Health/security | `tests/python/test_security_health.py` | Loopback health, token redaction, permissions, auth and lock contention fail closed. |
| Bounded shutdown | `tests/python/test_daemon_lifecycle.py`, `tests/python/test_daemon_process_lifecycle.py`, `tests/python/test_attached_runtime.py` | SIGTERM/watchdog exit within five seconds even with blocked HTTP, external clients and workers. |
| Install/remove | `tests/package-lifecycle.test.ts` | Real Pi CLI adds then removes the package in a disposable agent directory and starts no daemon/state. |
| Legacy migration | `scripts/check-migration-settings.ts` | Replacement resolves once, legacy poller is excluded, rollback restores it. |
| Runbook | `tests/operator-runbook.test.ts` | Links, Bash syntax, secret absence, fresh profiles and resource discovery stay valid. |

Canonical command:

```bash
cd ~/code/agents/harness/pi/packages/pi-telegram-channel
npm run check
```

The #113 validation baseline is:

```text
TypeScript/Bun:  package tests, including lifecycle and documentation guardrails
Python/pytest:   daemon, transport, rendering, media, health, lifecycle and security
TypeScript:      noEmit typecheck
Migration:       real Pi DefaultResourceLoader settings check
```

Exact counts are reported by the command and may increase as regressions are added; documentation does not freeze a count.

## 3. Real attached Pi smoke

Validated with the temporary bot and a real interactive Pi session:

1. daemon owned the only temporary-bot polling loop;
2. attached extension registered after `session_start`;
3. `/runtime list` exposed the attached runtime ID;
4. a Telegram prompt appeared in the intended Pi terminal;
5. Pi produced `PI ATTACHED OK` in the terminal and Telegram;
6. polling continued while the Pi turn was active;
7. private-chat requests omitted `threadId` instead of serializing `null`;
8. request completion persisted the Telegram offset;
9. Pi shutdown/reload unregistered and reconnected without daemon restart.

Defects found and fixed by this smoke are preserved as regression tests:

- authenticate only `runtime.register`, not heartbeat/output;
- process Pi turns outside the polling loop;
- omit absent optional JSON fields.

Multiple attached routing is covered deterministically with two concurrent local socket clients because it does not require a second Telegram poller or a second bot. The registry refuses to guess and requires `/runtime use <id>`.

## 4. Real isolated Pi smoke

Validated with a real Pi SDK worker and the same temporary daemon:

1. `/runtime pi-isolated demo` selected `pi-isolated:demo` explicitly;
2. prompt returned `PI ISOLATED OK` without appearing in the attached terminal;
3. one Pi JSONL session was created under the profile `stateDir`;
4. `session-registry.json` was persisted mode `0600`;
5. daemon restarts caused the worker to reconnect;
6. worker restarts retained the same conversation mapping and existing session file;
7. a product skill was discovered from the isolated resource boundary;
8. the MimiRemind extension loaded only after its tools were named explicitly;
9. real `list_reminders`, `create_reminder` and `cancel_reminder` calls succeeded;
10. every disposable reminder created during validation was cancelled.

A real Google Calendar read also proved that a profile-owned skill could invoke its bounded authenticated harness without moving credentials into the profile. The result body remained private in Telegram.

## 5. Renderer and operation-ID smoke

The temporary bot validated:

- progressive tool cards;
- reminder product cards without technical raw JSON;
- copyable validated `rem_…` operation IDs independent of final assistant prose;
- conservative suppression of arbitrary tool results;
- Telegram-compatible HTML (real newlines instead of unsupported `<br>` tags).

Long output, numbering and media delivery are additionally asserted against exact Telegram API method/payload boundaries in the automated daemon test. This keeps the test repeatable without sending large unsolicited messages or files to a real chat on every package check.

## 6. Watchdog, shutdown and recovery smoke

The local daemon was intentionally not placed under a supervisor. A real Telegram network outage produced repeated retry/backoff, then:

```text
RuntimeError: Telegram polling became stale
```

Observed post-exit state:

- daemon process absent;
- Unix socket absent;
- socket token absent;
- polling advisory lock acquirable;
- external isolated worker remained alive and retried the missing socket;
- persistent registry still mapped to an existing session file.

After manually starting the daemon—the action systemd `Restart=on-failure` will own—the health probe returned `status: ok`, polling became fresh, the isolated worker reconnected and the prior mapping remained valid.

A separate real SIGTERM smoke with an external reconnecting worker exited in 0.154 seconds. This exposed and fixed the required Unix shutdown order: stop accepting, close/abort clients, then await server closure with a bound.

## 7. Real package lifecycle smoke

The package was installed and removed using the real Pi CLI with all user state redirected:

```bash
ROOT="$(mktemp -d)"
PI_CODING_AGENT_DIR="$ROOT/agent" pi install "$PWD"
PI_CODING_AGENT_DIR="$ROOT/agent" pi remove "$PWD"
rm -rf "$ROOT"
```

Observed contract:

- install added one normalized package entry to the temporary `settings.json`;
- remove restored `packages: []`;
- neither command created daemon state, a socket, lock, token or worker;
- the real user Pi settings were untouched.

This is now automated in `tests/package-lifecycle.test.ts` using the package-local Pi binary.

## 8. Removal and rollback matrix

| Operation | Proof |
|---|---|
| Remove Pi package | Real temporary `pi install/remove` lifecycle test. |
| Disconnect attached | Session shutdown unregisters; no daemon ownership. |
| Stop isolated worker | Worker handles SIGTERM; supervisor grace/kill is bounded. |
| Stop daemon | SIGTERM and watchdog process tests release socket token and lock. |
| Preserve state for rollback | Profiles and sessions live outside checkout and are not deleted implicitly. |
| Restore legacy extension | Migration checker resolves rollback settings without starting a poller. |
| Prevent overlap | Lock contention and migration order require exactly one poller. |

Destructive deletion of private sessions, product resources or the legacy source is intentionally not part of package removal.

## 9. No-live-infra verification

During #113:

- no Anemone command was executed;
- no Proxmox, Tailscale or systemd mutation tool was called;
- no infra file was edited;
- no production bot credential was read, staged or rotated;
- no MimiFit, PocketBase or Web runtime was contacted or changed.

The handoff is documentation only. Live canary mutation remains behind infra #719's separate explicit approvals.

## 10. Acceptance conclusion

The package matches the neutral single-poller architecture and is removable through Pi settings. Real attached and isolated paths have both completed prompts through the shared daemon. Routing is explicit, sessions persist, long/media boundaries are deterministic, shutdown is bounded, watchdog recovery is supervisor-compatible, and the infra repository now has a complete native-systemd contract without any live-host mutation.
