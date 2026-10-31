# Native systemd deployment contract

This document is the repository-neutral handoff from `pi-telegram-channel` to the infrastructure repository. It specifies what a native systemd workload must provide without applying or changing any live host.

The concrete Anemone declaration belongs to infra issue [#718](http://host.tailnet.example:3000/jeremiealcaraz/infra/issues/718). The temporary-bot apply and removal belong to [#719](http://host.tailnet.example:3000/jeremiealcaraz/infra/issues/719). Neither operation is part of this package.

See the [operator runbook](operator-runbook.md) for local procedures, [runtime contract](runtime.md) for lifecycle guarantees, and [migration guide](migration.md) for legacy token cutover.

## 1. Deployment boundary

One service owns:

```text
one Telegram credential
→ one pi-telegram-daemon process
→ one polling loop
→ zero or more daemon-supervised pi-isolated-worker children
```

The service does not own:

- the product checkout or product `.pi` resources;
- PocketBase, Web or existing application services;
- remote attached Pi sessions;
- Tailscale, public HTTP ingress or a reverse proxy;
- production bot cutover before separate approval.

Attached Pi is local-only to the service's Unix socket and is not a production dependency.

## 2. Release contract

Infra must deploy a pinned, verifiable package release. A recommended immutable layout is:

```text
/opt/pi-telegram-channel/
├── releases/<commit-or-version>/
└── current -> releases/<commit-or-version>
```

The release must contain the package `files` declared in `package.json`, runtime Node dependencies, the Pi coding-agent peer dependency and executable bits on `bin/*`. Build or dependency installation happens before activation; `ExecStart` must not run `npm install`, `uv`, a compiler or a network fetch.

Required runtime executables:

```text
/opt/pi-telegram-channel/current/bin/pi-telegram-daemon
/opt/pi-telegram-channel/current/bin/pi-telegram-healthcheck
/opt/pi-telegram-channel/current/bin/pi-isolated-worker
```

Rollback switches `current` to a previously verified release and restarts the single service only after its active process has stopped.

## 3. Service identity and filesystem

Use a dedicated non-login identity, for example:

```text
User=pi-telegram-channel
Group=pi-telegram-channel
```

Minimum stable paths:

| Purpose | Path | Ownership/mode |
|---|---|---|
| Mutable daemon state | `/var/lib/pi-telegram-channel` | service user, `0700` |
| Per-profile state | `/var/lib/pi-telegram-channel/isolated/<profile>` | service user, `0700` |
| Runtime socket/token/lock | `/run/pi-telegram-channel` | service user, `0700` |
| Non-secret configuration | `/etc/pi-telegram-channel` | root-owned, not writable by service |
| Immutable package release | `/opt/pi-telegram-channel/releases/<release>` | root-owned, read-only to service |
| Product checkout | host inventory decision, read-only to service except explicit application boundaries | separate ownership |

Use systemd `StateDirectory=pi-telegram-channel`, `RuntimeDirectory=pi-telegram-channel`, `RuntimeDirectoryMode=0700` and `UMask=0077`. Do not place state, sessions, credentials or generated socket material under the release or product checkout.

The service needs write access only to its state and runtime directories. Product-owned skills and extensions stay in the pinned product checkout under `<product>/.pi/`; deployment must not copy them from `~/code/agents` or mutable state.

## 4. Non-secret environment

The rendered non-secret environment must resolve to:

```text
PI_TELEGRAM_STATE_DIR=/var/lib/pi-telegram-channel
PI_TELEGRAM_SOCKET_PATH=/run/pi-telegram-channel/daemon.sock
PI_TELEGRAM_SOCKET_TOKEN_FILE=/run/pi-telegram-channel/daemon.sock.token
PI_TELEGRAM_LOCK_FILE=/run/pi-telegram-channel/poller.lock
PI_TELEGRAM_HEALTH_HOST=127.0.0.1
PI_TELEGRAM_HEALTH_PORT=8765
PI_TELEGRAM_STALE_POLL_SECONDS=90
PI_TELEGRAM_STALE_FAILURE_THRESHOLD=3
PI_TELEGRAM_ISOLATED_PROFILES=/etc/pi-telegram-channel/isolated-runtimes.json
LOG_LEVEL=INFO
LOG_FORMAT=json
```

At least one explicit Telegram user/chat allowlist is required. Treat owner identifiers as private configuration when infrastructure policy requires it.

The isolated profiles file is non-secret and contains absolute paths only. It must identify:

- a pinned product `cwd`;
- a unique state directory under `/var/lib/pi-telegram-channel/isolated/`;
- a private `agentDir` for profile-local auth/settings;
- an explicit model;
- a strict `tools` allowlist;
- product-owned skill/extension roots.

There is no isolated-to-attached fallback.

## 5. Credential inputs

Deliver credentials through workload-scoped SOPS materialization plus systemd credentials or root-only rendered files. Never put secret values in Git, unit text, environment examples, process arguments, journal output or health output.

Required/conditional inputs:

| Credential | Consumer | Recommended materialization |
|---|---|---|
| Temporary or production Telegram bot token | daemon only | systemd credential file referenced by `TELEGRAM_BOT_TOKEN_FILE` |
| Model provider API key or OAuth auth file | isolated worker | provider environment credential or `<agentDir>/auth.json`, mode `0600` |
| Bounded product/backend credential | product extension only | workload credential/root-only file defined by the product adapter |

The generated `daemon.sock.token` is not an input. The daemon rotates it at start and removes it at shutdown. Attached and isolated clients read it for local `runtime.register` authentication.

The daemon already removes inline `TELEGRAM_BOT_TOKEN` before spawning workers. Infra should prefer `TELEGRAM_BOT_TOKEN_FILE` and ensure filesystem policy prevents unrelated services from reading it.

Missing credentials must fail closed before polling or product mutation.

## 6. Unit contract

The concrete unit may vary with repository conventions, but it must preserve these semantics:

```ini
[Service]
Type=simple
User=pi-telegram-channel
Group=pi-telegram-channel
WorkingDirectory=/opt/pi-telegram-channel/current
ExecStart=/opt/pi-telegram-channel/current/bin/pi-telegram-daemon
Restart=on-failure
RestartSec=2s
TimeoutStopSec=6s
StateDirectory=pi-telegram-channel
RuntimeDirectory=pi-telegram-channel
RuntimeDirectoryMode=0700
UMask=0077
```

The actual unit must also load private credentials and non-secret configuration through infra-owned declarations.

Compatible hardening should include, after validation against the pinned Node/Python runtime and product checkout:

```text
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
```

Grant only the read paths and write paths required by the release, product checkout, state, runtime and credential materialization. Do not use a blanket filesystem or privilege escape to make a profile work.

`ExecStart` is the daemon only. It supervises isolated workers from `PI_TELEGRAM_ISOLATED_PROFILES`; systemd must not also instantiate duplicate workers for those profiles.

## 7. Health and restart

The canonical probe is:

```bash
PI_TELEGRAM_HEALTH_HOST=127.0.0.1 \
PI_TELEGRAM_HEALTH_PORT=8765 \
/opt/pi-telegram-channel/current/bin/pi-telegram-healthcheck
```

The check must validate:

- HTTP status is healthy;
- polling is running and fresh, with `consecutiveFailures` normally zero;
- expected isolated profile count is configured;
- expected runtime registration appears after startup;
- only one poller process owns the configured token;
- socket, socket token, lock and state ownership/modes are correct;
- journal and process arguments contain no secret values.

The daemon retries one or two transient transport failures in-process. It exits fatally when one request remains in flight past the freshness window, or when the configured consecutive-failure threshold is reached after polling becomes stale. `Restart=on-failure` then recovers persistent failures. SIGTERM, watchdog failure and update-handler failures converge on bounded cleanup. `TimeoutStopSec=6s` leaves margin over the package's five-second tested exit bound without hiding a stuck shutdown.

Do not use an external health process that starts a second daemon or calls Telegram `getUpdates`.

## 8. Logging

Use journald for the service. Logs may contain timestamps, profile IDs, runtime errors and bounded operational metadata, but must not contain:

- Telegram or provider tokens;
- auth file bodies;
- Google/MimiRemind credentials;
- raw sensitive tool results;
- complete owner context or proposal payloads unless independently redacted.

Health output is deliberately non-secret. Safe Telegram tool-result rendering does not imply that arbitrary result bodies are safe to journal.

## 9. Repository-only dry-run requirements

Before any apply, infra #718 must prove offline that:

1. inventory references exactly one new workload root;
2. unit syntax and shell scripts are valid;
3. release identity is pinned and checksummed/verifiable;
4. paths and permissions match this contract;
5. missing credentials fail closed;
6. product `.pi` resources resolve from the pinned product checkout;
7. the tools allowlist names every required extension tool and no broader authority;
8. dry-run shows no changes to existing MimiFit, PocketBase, Web, backup or Tailscale services;
9. rollback/removal selects only the new workload;
10. no command has contacted or changed Anemone.

The package repository must remain untouched by infra-specific secrets or generated units.

## 10. Canary apply boundary

A live canary belongs only to infra #719 after its dry-run is reviewed. It requires a separate explicit operator approval for each apply, restart/fault injection and removal plan.

The canary must use a distinct temporary Telegram bot. It must not stage, read or stop the production bot credential and must not change `mimifit-assistant.service`, PocketBase, Web, backups or Tailscale publication.

Required evidence:

- pre-apply service/process/listener/disk snapshot;
- one-poller proof;
- health and runtime registration;
- product skill/reference and bounded tool loading;
- persistent session across service restart;
- controlled stale/failure recovery;
- secret-leak checks;
- complete removal and return to pre-canary state.

## 11. Rollback and removal

### Release rollback

1. Stop the service and wait for bounded exit.
2. Confirm its process and children are gone.
3. Switch `current` to the previous verified release.
4. Start exactly one service.
5. verify health, one poller, worker registration and session mapping.

### Canary removal

1. Stop and disable only the canary unit.
2. Remove its rendered unit/config and temporary credentials through infra tooling.
3. Revoke/delete only the temporary bot credential.
4. Remove runtime files and selected canary state only after explicit confirmation.
5. Prove existing services and production credentials are unchanged.

### Production cutover rollback

Production token cutover is outside this handoff and belongs to MimiFit #188. Its rollback must disable the new production poller before restoring exactly one legacy poller. Never overlap them.

## 12. Handoff checklist

- [ ] Pinned release and runtime dependencies are available without runtime builds.
- [ ] Dedicated non-login identity is declared.
- [ ] `/var/lib/pi-telegram-channel` and `/run/pi-telegram-channel` use private ownership/modes.
- [ ] Credentials are workload-scoped and absent from Git, arguments and logs.
- [ ] Product resources come from the product checkout.
- [ ] One daemon owns polling and supervises all declared workers.
- [ ] Health is loopback-only and restart policy handles stale polling.
- [ ] Stop timeout preserves the package's bounded shutdown contract.
- [ ] Dry-run and rollback are bounded to the new workload.
- [ ] No live-host mutation occurs before a separate approved canary issue.
