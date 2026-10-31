# Pi Telegram Channel

Pi package plus standalone Telegram daemon shared by two Pi execution modes:

```text
Telegram Bot API
       |
       v
single daemon / polling owner
       |
       +-- pi-attached  <-> extension loaded by an interactive Pi
       +-- pi-isolated  -> autonomous Pi SDK worker
```

## Current status

Stories #106–#109 and #111–#112 provide the package boundary, protocol v1, dependency-free Python daemon, durable polling offsets, authorization, media delivery, validated Hermes-like renderer, attached interactive connector, profiled isolated Pi SDK workers, reversible legacy migration, single-poller ownership, authenticated local sockets, health reporting and stale-poll shutdown.

Loading the extension starts only a local Unix-socket client after `session_start`; it never starts Telegram polling or reads the bot token. The separately supervised daemon remains the sole Telegram owner. If the daemon is absent, Pi stays usable and the connector reports `telegram: disconnected` while retrying locally.

Future story #113 adds the complete end-to-end matrix and native systemd/infra handoff.

## Package boundaries

- `src/protocol/` is runtime-neutral and imports neither Telegram nor Pi SDK APIs.
- `python/pi_telegram_channel/` owns Telegram polling, transport and rendering and imports no Pi SDK API.
- `src/daemon/` is the TypeScript-side daemon boundary and imports no Pi extension API.
- `extensions/attached-session.ts` connects the current interactive Pi session to the daemon over JSONL on a local Unix socket and never polls Telegram.
- `src/isolated/` validates profiles, filters resources, persists chat/session mappings and runs autonomous Pi SDK workers in separate processes.
- Mutable state and secrets never live in this package directory.

## Protocol

Every message is a JSON object with:

```json
{
  "protocolVersion": 1,
  "type": "runtime.register",
  "messageId": "msg-1",
  "sentAt": "2026-08-13T12:00:00.000Z"
}
```

Identifiers are strings to avoid precision loss and to keep Telegram, Pi session and local socket identifiers consistent.

Message families:

- `runtime.*` — register, unregister, heartbeat and errors;
- `prompt.*` — requests and cancellation from the daemon;
- `output.*` — text, tool lifecycle, media delivery and turn completion from Pi.

Unknown additional fields are tolerated for additive evolution. Unknown message types and protocol versions are rejected explicitly.

## Operator documentation

Use [`docs/operator-runbook.md`](docs/operator-runbook.md) for copy-paste setup, attached and isolated recipes, profile fields, runtime selection, health, troubleshooting, restart, rollback and complete removal.

Supporting contracts:

- [`docs/runtime.md`](docs/runtime.md) — security, health, lifecycle and safe tool-result guarantees;
- [`docs/migration.md`](docs/migration.md) — non-overlapping cutover from and rollback to the legacy poller;
- [`docs/e2e-validation.md`](docs/e2e-validation.md) — automated and real-bot validation evidence;
- [`docs/infra-handoff.md`](docs/infra-handoff.md) — deterministic native-systemd interface for the infra repository.

## Development

```bash
cd ~/code/agents/harness/pi/packages/pi-telegram-channel
npm install
npm test        # Bun protocol tests + Python pytest suite
npm run check  # tests + TypeScript typecheck
```

The extension can be tested without changing durable settings:

```bash
pi -e ~/code/agents/harness/pi/packages/pi-telegram-channel
```

The daemon executable is available separately. Start from `config/daemon.env.example`; prefer a credential file instead of an inline token:

```bash
TELEGRAM_BOT_TOKEN_FILE=/run/credentials/pi-telegram-channel/bot-token \
TELEGRAM_ALLOWED_USERS=... \
PI_TELEGRAM_STATE_DIR=~/.local/state/pi-telegram-channel \
PI_TELEGRAM_ISOLATED_PROFILES=/absolute/path/to/isolated-runtimes.json \
./bin/pi-telegram-daemon

# In a separate terminal, with the same optional socket override:
PI_TELEGRAM_SOCKET_PATH=~/.local/state/pi-telegram-channel/daemon.sock \
pi -e ~/code/agents/harness/pi/packages/pi-telegram-channel
```

`pi install` does not start the daemon executable. Production lifecycle ownership belongs to systemd, and mutable state must remain outside the package checkout.

Runtime safeguards:

- an exclusive `flock` prevents a second daemon from owning the same default token-derived lock;
- a rotating 0600 socket token authenticates attached and isolated clients;
- the Unix socket itself is 0600;
- `/healthz` binds to loopback only and reports polling freshness, consecutive transport failures and runtime counts;
- dual-stack connection attempts have a bounded per-address fallback without forcing IPv4;
- stale polling tolerates two transient failures, while a hung request or persistent failure terminates the daemon for supervisor recovery;
- SIGINT/SIGTERM remove the socket token, close workers and release the lock.

Probe health with:

```bash
./bin/pi-telegram-healthcheck
```

Telegram runtime commands:

```text
/runtime list
/runtime pi-attached
/runtime pi-isolated <profile-id>
/runtime use <runtime-id>
/cancel
```

With one connected runtime it is selected automatically. With several attached or isolated runtimes, selection is explicit and scoped to the Telegram chat/topic. There is no invisible fallback.

## Isolated Pi profiles

Start from `config/isolated-runtimes.example.json` and follow the validated recipes in [`docs/operator-runbook.md`](docs/operator-runbook.md). Each profile must explicitly declare:

- a unique id and state directory;
- an absolute existing project `cwd`;
- a model and tool allowlist;
- optional project-owned extension, skill and prompt paths.

The daemon starts one supervised Node process per profile. A crash restarts only that worker. Conversation mappings and Pi JSONL sessions are stored under the profile `stateDir`, outside this package checkout.

Global resources are not inherited from the interactive Pi agent directory unless a profile explicitly points to one. Project `.pi` resources are loaded through `DefaultResourceLoader`, while both the attached connector and legacy `extensions/pi-telegram/` are removed recursively before the isolated session is bound.

Profile files must never contain tokens, passwords, API keys or credentials. Model authentication is resolved from the profile agent directory or process environment at runtime.

The harness now loads this package and force-excludes the legacy extension entry point. This does not start the daemon or reload an already-running Pi session. Do not start the daemon with the real bot token until the old owner has run `/telegram-disconnect`.

See [`docs/migration.md`](docs/migration.md) for the cutover order, verification and exact rollback procedure.
