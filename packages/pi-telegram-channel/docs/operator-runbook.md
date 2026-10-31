# Pi Telegram Channel — operator runbook

This is the copy-paste-oriented operating procedure for the standalone Telegram daemon, interactive **attached** Pi sessions and autonomous **isolated** Pi workers.

Read the [runtime contract](runtime.md) for implementation guarantees, [validation matrix](e2e-validation.md) for package evidence, [native systemd handoff](infra-handoff.md) for the deployment interface, and [migration guide](migration.md) before replacing the legacy poller. Native systemd declaration is intentionally deferred to infra issue [#718](http://host.tailnet.example:3000/jeremiealcaraz/infra/issues/718); do not create an unversioned production service as a shortcut.

## 1. Invariants

Keep these true at every step:

1. **One Telegram token, one poller.** Only `pi-telegram-daemon` calls `getUpdates`. Loading a Pi extension or starting an isolated worker never starts polling.
2. **No invisible fallback.** A selected isolated runtime does not fall back to attached, or the reverse. Use `/runtime list` and select explicitly when more than one runtime is connected.
3. **Local socket only.** Attached and isolated clients connect to an authenticated Unix socket on the daemon host. Do not expose it over TCP, a shared filesystem or a tunnel. A Pi process on another host cannot attach with v1.
4. **Separate code, configuration, state and product resources.**
   - package checkout: immutable program code;
   - configuration: private operator files outside the checkout;
   - state: mutable offsets, sessions and socket material outside the checkout;
   - product resources: versioned under the product repository, normally `<product>/.pi/`.
5. **No secrets in Git.** Bot, provider, Google, MimiRemind and socket tokens never belong in profiles, examples or commits. Private files and directories use `0600` and `0700` respectively.
6. **The daemon is explicit.** `pi install`, `pi -e`, `/reload` and loading the attached extension do not start or restart it.

## 2. Paths and ownership

Set local paths once per shell. These examples use user-owned directories and do not require root:

```bash
export PTC_ROOT="$HOME/code/agents/harness/pi/packages/pi-telegram-channel"
export PTC_CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}/pi-telegram-channel"
export PTC_STATE="${XDG_STATE_HOME:-$HOME/.local/state}/pi-telegram-channel"
export PTC_RUNTIME="${XDG_RUNTIME_DIR:-$PTC_STATE/run}/pi-telegram-channel"

umask 077
install -d -m 700 "$PTC_CONFIG" "$PTC_STATE" "$PTC_RUNTIME"
```

Expected mutable layout after operation:

```text
$PTC_STATE/
├── telegram-offset.json
├── media/
└── isolated/
    └── <profile>/
        ├── agent/                 # settings/models/auth when agentDir is omitted
        ├── sessions/              # Pi JSONL sessions
        └── session-registry.json  # Telegram conversation → session path, mode 0600

$PTC_RUNTIME/
├── daemon.sock
├── daemon.sock.token
└── poller.lock
```

The socket token is generated with mode `0600` on daemon start and removed on clean shutdown. It is not a Telegram credential.

## 3. Configure the shared daemon

### 3.1 Store the Telegram credential

Create a credential file interactively so the token does not enter shell history:

```bash
install -m 600 /dev/null "$PTC_CONFIG/bot-token"
read -rsp 'Temporary Telegram bot token: ' BOT_TOKEN; printf '\n'
printf '%s' "$BOT_TOKEN" > "$PTC_CONFIG/bot-token"
unset BOT_TOKEN
```

Use a dedicated test bot until the migration procedure explicitly authorizes the production token. Obtain the numeric Telegram user or chat allowlist independently; never use an open wildcard.

### 3.2 Create the private environment file

Replace `YOUR_NUMERIC_TELEGRAM_USER_ID` locally:

```bash
cat > "$PTC_CONFIG/daemon.env" <<EOF
TELEGRAM_BOT_TOKEN_FILE=$PTC_CONFIG/bot-token
TELEGRAM_ALLOWED_USERS=YOUR_NUMERIC_TELEGRAM_USER_ID

PI_TELEGRAM_STATE_DIR=$PTC_STATE
PI_TELEGRAM_SOCKET_PATH=$PTC_RUNTIME/daemon.sock
PI_TELEGRAM_SOCKET_TOKEN_FILE=$PTC_RUNTIME/daemon.sock.token
PI_TELEGRAM_LOCK_FILE=$PTC_RUNTIME/poller.lock
PI_TELEGRAM_HEALTH_HOST=127.0.0.1
PI_TELEGRAM_HEALTH_PORT=8765
PI_TELEGRAM_STALE_POLL_SECONDS=90
PI_TELEGRAM_STALE_FAILURE_THRESHOLD=3

LOG_LEVEL=INFO
LOG_FORMAT=json
EOF
chmod 600 "$PTC_CONFIG/daemon.env"
```

Use exactly one of `TELEGRAM_BOT_TOKEN_FILE` and `TELEGRAM_BOT_TOKEN`. The file form is preferred. At least one of `TELEGRAM_ALLOWED_USERS` or `TELEGRAM_ALLOWED_CHATS` is mandatory.

### 3.3 Start locally

First confirm that no legacy session, other host or previous daemon polls the same token. For a legacy cutover, follow [migration.md](migration.md) in order.

```bash
cd "$PTC_ROOT"
set -a
. "$PTC_CONFIG/daemon.env"
set +a
./bin/pi-telegram-daemon
```

For a background development smoke, redirect to a private log and record the PID outside the checkout:

```bash
cd "$PTC_ROOT"
set -a; . "$PTC_CONFIG/daemon.env"; set +a
nohup ./bin/pi-telegram-daemon >>"$PTC_STATE/daemon.log" 2>&1 &
printf '%s\n' "$!" > "$PTC_STATE/daemon.pid"
chmod 600 "$PTC_STATE/daemon.pid" "$PTC_STATE/daemon.log"
```

Production must use the future repository-owned systemd unit, not `nohup`.

### 3.4 Health

```bash
cd "$PTC_ROOT"
set -a; . "$PTC_CONFIG/daemon.env"; set +a
./bin/pi-telegram-healthcheck
```

Healthy output has `status: ok`, fresh `lastPollAgeSeconds`, `consecutiveFailures: 0`, and the expected connected runtime count. HTTP health binds to loopback only. `connected: 0` is healthy for polling but means no Pi runtime can answer prompts. A non-zero failure count identifies an active retry sequence; it returns to zero after the next successful `getUpdates` response.

## 4. Attached interactive Pi runtime

Use attached mode when a human is actively supervising a Pi terminal and wants Telegram prompts injected into that exact session.

### 4.1 Load the package

One-off diagnosis without changing settings:

```bash
set -a; . "$PTC_CONFIG/daemon.env"; set +a
pi -e "$PTC_ROOT"
```

Persistent local installation:

```bash
pi install "$PTC_ROOT"
```

If the package is declared manually in Pi settings, exclude the legacy `extensions/pi-telegram/index.ts` exactly as described in [migration.md](migration.md). Restart Pi or run `/reload` after changing settings. Never load both polling implementations.

The extension reads only:

```text
PI_TELEGRAM_SOCKET_PATH
PI_TELEGRAM_SOCKET_TOKEN_FILE
```

It does not read the Telegram bot token. Both paths must match the daemon environment. A daemon restart rotates the token; the connector reconnects and reads the new file automatically.

### 4.2 Inspect and select

Inside Pi:

```text
/telegram-attached
```

From Telegram:

```text
/runtime list
/runtime pi-attached
/runtime use <runtime-id>
```

With exactly one connected runtime the daemon can select it automatically. With multiple attached sessions, `/runtime pi-attached` lists candidates rather than guessing; use the full ID from `/runtime list`. Selection is scoped to the Telegram chat and topic.

Send a harmless prompt and verify that it appears in the intended Pi terminal and that the response reaches Telegram. Polling must remain healthy while the Pi turn is running.

### 4.3 Disconnect

Exit the Pi process or unload/reload the extension. `session_shutdown` unregisters the runtime. Confirm removal with:

```text
/runtime list
```

There is no supported remote attached transport. To use Pi on another machine, run the daemon there with the bot ownership moved safely, or implement a separately reviewed authenticated remote transport.

## 5. Isolated autonomous Pi runtime

Use isolated mode for a named, persistent and daemon-supervised Pi SDK worker with explicit model, tools and product resources.

### 5.1 Profile v1 fields

| Field | Required | Contract |
|---|---:|---|
| `id` | yes | Unique `[a-z0-9_-]` identifier, maximum 64 characters. |
| `displayName` | no | Human label; defaults to `id`. |
| `cwd` | yes | Absolute existing product/project directory. |
| `stateDir` | yes | Absolute unique mutable directory for sessions and registry. |
| `agentDir` | no | Absolute credential/settings directory; defaults to `<stateDir>/agent`. |
| `model` | yes | Explicit Pi `provider/model`. |
| `thinkingLevel` | no | `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. |
| `tools` | yes | Strict tool-name allowlist. `[]` means model-only. |
| `additionalSkillPaths` | no | Absolute existing skill roots. |
| `additionalExtensionPaths` | no | Absolute existing extension files/directories. |
| `additionalPromptTemplatePaths` | no | Absolute existing prompt roots. |
| `excludeExtensionPaths` | no | Absolute connector/resource paths to remove recursively. |

Unknown fields and secret-looking fields such as `apiKey`, `token`, `password` or `credential` are rejected.

### 5.2 Minimal model-only profile

```bash
export PRODUCT_ROOT="$HOME/code/my-product"
export PROFILE_STATE="$PTC_STATE/isolated/minimal"
export PROFILE_AGENT="$PROFILE_STATE/agent"
export PI_MODEL="openai-codex/gpt-5.6-luna"  # choose an available authenticated model

install -d -m 700 "$PRODUCT_ROOT" "$PROFILE_STATE" "$PROFILE_AGENT"
cat > "$PTC_CONFIG/isolated-runtimes.json" <<EOF
{
  "version": 1,
  "profiles": [
    {
      "id": "minimal",
      "displayName": "Minimal Pi",
      "cwd": "$PRODUCT_ROOT",
      "stateDir": "$PROFILE_STATE",
      "agentDir": "$PROFILE_AGENT",
      "model": "$PI_MODEL",
      "thinkingLevel": "medium",
      "tools": []
    }
  ]
}
EOF
chmod 600 "$PTC_CONFIG/isolated-runtimes.json"
```

`tools: []` is intentionally model-only. Built-in tools are not implicitly granted.

### 5.3 Product skill plus extension

Product resources belong in the product repository, not under mutable state:

```text
$PRODUCT_ROOT/.pi/
├── skills/
│   └── product-assistant/
│       └── SKILL.md
└── extensions/
    └── product-tools.ts
```

A reminder-enabled profile can declare:

```json
{
  "id": "product",
  "displayName": "Product assistant",
  "cwd": "/absolute/path/to/product",
  "stateDir": "/absolute/private/state/isolated/product",
  "agentDir": "/absolute/private/state/isolated/product/agent",
  "model": "openai-codex/gpt-5.6-luna",
  "thinkingLevel": "medium",
  "mimiremindSource": "pi-telegram-product",
  "tools": [
    "read",
    "create_reminder",
    "list_reminders",
    "cancel_reminder"
  ],
  "additionalSkillPaths": [
    "/absolute/path/to/product/.pi/skills"
  ],
  "additionalExtensionPaths": [
    "/absolute/path/to/product/.pi/extensions"
  ]
}
```

Loading an extension does **not** grant its tools. Every callable extension tool must also appear by exact name in `tools`; for MimiRemind that includes `create_reminder`, `list_reminders` and `cancel_reminder`. A reminder-enabled profile must also set a stable `mimiremindSource` identifying the client/service rather than its current host. Profiles without these tools intentionally have no reminder authority: their worker removes inherited MimiRemind/Reminderd URL and token variables before loading Pi. The validator rejects partial MimiRemind grants, missing attribution and `bash` on reminder-enabled profiles.

The isolated loader recursively removes the attached connector and legacy Telegram poller, even if a broad extension directory contains them.

### 5.4 Model authentication

Never put credentials in the profile JSON. Choose one controlled source:

- provide the model provider environment variable to the daemon service; workers inherit provider credentials but the daemon strips `TELEGRAM_BOT_TOKEN` before spawning them; or
- provision Pi's `auth.json` privately at `<agentDir>/auth.json`, mode `0600`.

`agentDir` also owns profile-local settings and model metadata. Do not point it at a human's broad global agent directory unless inheriting every credential and setting there is intentional.

### 5.5 Direct diagnostic launch

Start the daemon **without** `PI_TELEGRAM_ISOLATED_PROFILES`, then run one worker in a second terminal:

```bash
cd "$PTC_ROOT"
set -a; . "$PTC_CONFIG/daemon.env"; set +a
export PI_TELEGRAM_SOCKET_PATH="$PTC_RUNTIME/daemon.sock"
export PI_TELEGRAM_SOCKET_TOKEN_FILE="$PTC_RUNTIME/daemon.sock.token"
./bin/pi-isolated-worker \
  --profiles "$PTC_CONFIG/isolated-runtimes.json" \
  --profile minimal
```

Use this foreground mode to diagnose profile validation, authentication and resource loading. Stop it before enabling daemon supervision; never run direct and supervised copies of the same profile together.

### 5.6 Daemon-supervised launch

Add this line to `daemon.env`:

```text
PI_TELEGRAM_ISOLATED_PROFILES=/absolute/path/to/isolated-runtimes.json
```

Use the actual absolute path, then restart the daemon. It starts one process per profile and restarts a crashed worker independently.

From Telegram:

```text
/runtime list
/runtime pi-isolated minimal
```

For several profiles, `/runtime pi-isolated` lists workers and `/runtime pi-isolated <profile-id>` selects one. `/runtime use <runtime-id>` also works with the full ID.

## 6. Session persistence

The registry key is the Telegram `chatId`, plus `:thread:<threadId>` for topics. It maps to one Pi JSONL session path in:

```text
<stateDir>/session-registry.json
```

Verify persistence without inspecting conversation content:

```bash
chmod 600 "$PROFILE_STATE/session-registry.json"
python3 - "$PROFILE_STATE/session-registry.json" <<'PY'
import json, pathlib, sys
path = pathlib.Path(sys.argv[1])
data = json.loads(path.read_text())
assert data["version"] == 1
for conversation, session in data["sessions"].items():
    assert pathlib.Path(session).is_file(), (conversation, session)
print(f"valid mappings: {len(data['sessions'])}")
PY
```

Record the mapped session path, restart only the worker, send another message in the same Telegram chat/topic, and confirm the mapping still points to the same JSONL file. Do not edit the registry while a worker is running.

## 7. Telegram operations

```text
/runtime list                         # all connected runtimes
/runtime status                       # alias for list
/runtime pi-attached                  # select the only attached runtime or list attached candidates
/runtime pi-isolated                  # list isolated workers
/runtime pi-isolated <profile-id>     # select one profile
/runtime use <runtime-id>             # exact runtime selection
/cancel                               # cancel the active Pi request for this chat/topic
```

`/cancel` acknowledges whether an active request existed. It does not stop the daemon or worker.

## 8. Restart, upgrade and rollback

### Restart

For a local PID-managed smoke:

```bash
kill -TERM "$(cat "$PTC_STATE/daemon.pid")"
```

Expect the process to exit within five seconds, and `daemon.sock` plus `daemon.sock.token` to disappear. The lock file may remain, but its advisory lock must be released. Start the daemon again and wait for health plus runtime reconnection.

### Upgrade

```bash
cd "$PTC_ROOT"
npm install
npm run check
```

Then stop the daemon cleanly, update the package checkout or pinned Pi package reference, and restart it. Existing isolated state remains outside the checkout. Reload/restart attached Pi sessions only when the extension changed.

### Rollback

For a package-version rollback, stop the daemon, restore the previous reviewed revision, run `npm run check`, and restart with the same external configuration and state. For rollback to the legacy polling extension, follow the exact non-overlapping sequence in [migration.md](migration.md).

Never start the legacy poller before the daemon has fully released the token ownership lock and stopped polling.

## 9. Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| Telegram `Conflict` / terminated by another `getUpdates` | A second poller owns the bot token. | Stop this daemon, locate the legacy session/other host, and restore one owner only. |
| `another Telegram poller owns lock` | Same-token local daemon already runs. | Inspect the PID/service; do not delete the lock file to bypass ownership. |
| Runtime repeatedly disconnects or auth is rejected | Socket/token paths differ, token file is stale, or permissions deny reading. | Match both `PI_TELEGRAM_SOCKET_*` paths, verify `0600`, then let the client reconnect after daemon restart. Authentication is required only on `runtime.register`. |
| Health is OK but `connected: 0` | No attached session or isolated worker registered. | Start the intended client and inspect its foreground log. |
| Poll age grows while Pi answers | Old/blocking daemon or Telegram network failure. | Check `lastPollAgeSeconds`, `consecutiveFailures`, logs and package revision. Current turns run outside the polling loop. One or two transient failures retry in-process; the default third consecutive failure past 90 seconds, or one request hung for 90 seconds, exits for supervisor recovery. |
| Repeated `Telegram transport failure: timeout` with working IPv4 | One resolved address family may be intermittently unreachable. | Do not force IPv4 globally. Verify both families independently. The current transport gives each address five seconds to connect, then tries the next resolved address while retaining a 40-second I/O timeout after connection. |
| Private chat produces `threadId: null` errors | Stale connector/protocol implementation. | Upgrade both package sides. Private-chat requests omit optional `threadId`; they do not serialize null. |
| Extension loads but `list_reminders` is unavailable | Tool omitted from strict profile allowlist. | Add the exact extension tool name to `tools`, restart that worker, and verify with a harmless read/list call. |
| Skill not visible | Skill lies outside `<cwd>/.pi/skills` and `additionalSkillPaths`. | Move it into the product repository or add an explicit existing absolute root. |
| Worker restarts but loses conversation | `stateDir` changed, registry missing/corrupt, or session file deleted. | Restore the original private state and validate `session-registry.json`; do not silently create a replacement mapping. |
| Health returns 503 then process remains | Unsupported old shutdown implementation or non-cooperative dependency. | Upgrade first. Current signal/watchdog cleanup is single-flight, closes external runtime clients before awaiting the Unix server, then terminates workers with bounded grace/kill periods. |
| Tool succeeds but result body is absent | Expected conservative rendering. | Only reviewed safe operation fields are surfaced. Shell, Gmail, Calendar and unknown result bodies remain private. |

Logs must not contain credentials. Transport errors intentionally report only bounded categories (`timeout`, `DNS resolution failure`, `TLS failure`, `connection reset`, `connection refused` or an errno) because raw urllib exceptions can contain the credential-bearing Bot API URL. Preserve timestamps, profile IDs and categories, but redact message bodies before sharing diagnostics.

## 10. Complete removal

1. Stop the daemon under its actual supervisor and wait for exit.
2. Confirm no `pi-isolated-worker` remains.
3. Confirm `daemon.sock` and `daemon.sock.token` are absent and the poller lock is acquirable.
4. Remove the package from Pi settings, or for a local package installation run:

   ```bash
   pi remove "$PTC_ROOT"
   ```

5. Reload or exit attached Pi sessions.
6. Archive or delete the private configuration only after deciding whether rollback is still required.
7. Archive or delete each isolated `stateDir` only after deciding whether its Pi conversation history is still required.
8. Keep product-owned `<product>/.pi/` resources with the product repository.
9. Do not delete the legacy extension until [migration.md](migration.md) says rollback is no longer required.

A complete removal leaves no daemon, implicit startup, socket/token, active lock or orphaned worker. It does not silently delete Pi sessions or product resources.

## 11. Validation checklist

- [ ] Exactly one poller owns the Telegram token.
- [ ] Package checkout contains no secret or mutable runtime file.
- [ ] Daemon configuration and state directories are private.
- [ ] Health is fresh and loopback-only.
- [ ] Attached session appears, receives one prompt, then unregisters cleanly.
- [ ] Minimal isolated profile responds without tools.
- [ ] Product profile loads its skill and extension.
- [ ] Extension tools are unavailable until explicitly listed in `tools`.
- [ ] Worker restart reuses the same conversation/session mapping.
- [ ] `/runtime list`, both selection modes, `/runtime use` and `/cancel` are understood.
- [ ] SIGTERM exits within five seconds and releases socket token and lock.
- [ ] Upgrade, rollback and removal identify the real supervisor and leave no orphan.
