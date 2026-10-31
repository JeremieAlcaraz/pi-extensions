# Runtime configuration and health contract

This document defines runtime guarantees. Use the [operator runbook](operator-runbook.md) for copy-paste installation, attached/isolated setup, operations and removal, and the [migration guide](migration.md) for legacy cutover.

## Required configuration

The daemon requires exactly one Telegram credential source:

```text
TELEGRAM_BOT_TOKEN
TELEGRAM_BOT_TOKEN_FILE
```

Prefer `TELEGRAM_BOT_TOKEN_FILE` under systemd credentials. Setting both is rejected. At least one of `TELEGRAM_ALLOWED_USERS` or `TELEGRAM_ALLOWED_CHATS` is also required, so the daemon fails closed.

See `config/daemon.env.example` for all supported paths and timeouts.

Mutable files must live outside the package checkout:

```text
state/
├── telegram-offset.json
├── media/
├── daemon.sock
├── daemon.sock.token
└── isolated/
```

The socket token rotates on each daemon start, is written mode 0600, and is removed during shutdown. Attached and isolated clients read it from `PI_TELEGRAM_SOCKET_TOKEN_FILE` before registering. A client with a missing or incorrect token is disconnected before registration.

## Single polling owner

Before opening the socket or contacting Telegram, the daemon takes an exclusive non-blocking `flock`.

Without `PI_TELEGRAM_LOCK_FILE`, the lock filename is derived from a SHA-256 fingerprint of the Telegram token plus the local uid in `XDG_RUNTIME_DIR` or the system temporary directory. This prevents two default-config daemons for the same token from using independent state directories accidentally.

A contending daemon exits with:

```text
another Telegram poller owns lock
```

For systemd, set an explicit lock path inside the service `RuntimeDirectory`.

## Health endpoint

The HTTP endpoint binds only to `127.0.0.1`, `::1`, or `localhost`.

```text
GET /healthz
```

Healthy response: HTTP 200. Degraded response: HTTP 503.

Example payload:

```json
{
  "status": "ok",
  "polling": {
    "running": true,
    "lastPollAgeSeconds": 1.42,
    "lastUpdateId": 1234,
    "consecutiveFailures": 0,
    "staleAfterSeconds": 90
  },
  "runtimes": {
    "connected": 2,
    "activeRequests": 1,
    "isolatedProfiles": 1
  }
}
```

Probe command:

```bash
PI_TELEGRAM_HEALTH_HOST=127.0.0.1 \
PI_TELEGRAM_HEALTH_PORT=8765 \
./bin/pi-telegram-healthcheck
```

## Stale polling watchdog

Every successful `getUpdates` response refreshes the polling timestamp, even when Telegram returns no updates, and resets `consecutiveFailures` to zero. Retryable transport failures increment that counter.

The watchdog separates two failure modes:

- one in-flight request older than `PI_TELEGRAM_STALE_POLL_SECONDS` is treated as hung and exits immediately;
- completed retryable failures may exceed the freshness window without restarting the daemon until `PI_TELEGRAM_STALE_FAILURE_THRESHOLD` consecutive failures have occurred.

The defaults are a 90-second freshness window and three consecutive failures for a 30-second Telegram long poll with a 40-second socket I/O timeout. This lets isolated HTTP 502 responses, DNS failures and connect timeouts recover in-process while keeping persistent outages and genuinely hung requests bounded. Health becomes degraded as soon as the successful-poll age exceeds the freshness window, even when the retry budget still keeps the process alive.

Python's standard `socket.create_connection` tries resolved IPv6 and IPv4 addresses sequentially and applies its timeout to each attempt. The transport preserves dual-stack resolution but caps each individual connect attempt at five seconds before trying the next address; the established socket then regains the full 40-second I/O timeout. It does not force IPv4. Network logs expose only a bounded category such as timeout, DNS, TLS, reset or refusal and never include the credential-bearing Bot API URL.

## Shutdown contract

SIGINT, SIGTERM and fatal watchdog errors converge on one single-flight cleanup task. Concurrent callers wait for the same cleanup, and cancelling one caller does not cancel the cleanup itself:

1. stop/cancel polling and watchdog tasks;
2. cancel in-flight update handlers;
3. close the health listener;
4. terminate isolated workers;
5. close runtime socket clients and remove the Unix socket;
6. close the Telegram transport;
7. remove the socket token;
8. release the polling lock.

Urllib requests run in dedicated daemon threads so a cancelled long-poll cannot make interpreter shutdown wait for the HTTP timeout. Supervised isolated workers receive SIGTERM in parallel with a three-second grace period, then SIGKILL with a one-second reap bound. Subprocess tests require both SIGTERM and fatal stale-poll exits to finish within five seconds, including with an attached runtime client and a blocked real urllib request.

The lock file may remain for diagnostics, but its advisory lock is released and can be acquired by the replacement process immediately.

## Tool result visibility

Telegram tool cards always show an explicit completion state (`✅`, a tool-specific success icon such as `⏰`, or `❌`), but successful result bodies remain private by default. The daemon never generically renders `output.tool_end.result`: shell output, Gmail bodies, Calendar payloads and unknown extension data may contain private, untrusted or oversized content. Safe extracted fields are grouped in an escaped monospace block for readability.

A small explicit allowlist may extract bounded operation metadata from known tool-result shapes. The v1 allowlist exposes only:

```text
create_reminder → reminder ID
cancel_reminder → reminder ID and recognized status
```

Identifiers are format-validated before rendering, statuses use a fixed enum, and every rendered label/value is HTML-escaped. Known reminder operations use a product-facing card with a localized date, bounded text and explicit channels instead of exposing the technical tool name or raw arguments JSON. Adding another visible result requires a code-reviewed extractor and negative tests proving that unrelated result fields remain suppressed. Assistant prose is not the source of truth for these identifiers: the tool card keeps them visible even when the final model response omits them.

## Logging and secrets

The daemon never includes the bot token in health output. Structured log formatting redacts common token assignments, and transport diagnostics classify failures without rendering exception text that may contain the credential-bearing request URL. Worker processes inherit model-provider credentials when supplied by the service environment, but `TELEGRAM_BOT_TOKEN` is explicitly removed before workers are spawned.
