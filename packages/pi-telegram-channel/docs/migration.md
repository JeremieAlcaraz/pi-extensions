# Migration from the legacy Pi Telegram extension

This document owns only the legacy cutover and rollback sequence. Use the [operator runbook](operator-runbook.md) for normal installation, runtime creation, health, troubleshooting and removal, and the [runtime contract](runtime.md) for lifecycle guarantees.

The legacy extension at `extensions/pi-telegram/index.ts` polls the Telegram Bot API inside one interactive Pi process. The replacement package keeps polling in one standalone daemon and connects interactive Pi sessions over a local Unix socket.

Never let both implementations poll the same bot token.

## Versioned settings change

`harness/pi/settings.json` now:

1. loads `~/code/agents/harness/pi/packages/pi-telegram-channel` as a Pi package;
2. force-excludes exactly `extensions/pi-telegram/index.ts` from the broad `~/code/agents/harness/pi/extensions` discovery root.

The exact `-extensions/pi-telegram/index.ts` form is intentional. Pi evaluates force-excludes relative to the agent directory (`harness/pi`); a tilde-prefixed glob is not equivalent here.

Changing the file does not mutate an extension instance already loaded in a running Pi process. It takes effect on `/reload` or the next Pi startup.

## Preconditions for a live cutover

Do not perform a real cutover until all of these are true:

- the daemon has a runtime configuration outside Git;
- `TELEGRAM_BOT_TOKEN` and an allowlist are available to the daemon only;
- the daemon and attached extension use the same `PI_TELEGRAM_SOCKET_PATH`;
- the daemon state directory is outside the package checkout;
- no second machine or session is polling the same token.

Issue #111 prepares and validates loading behavior but does not start the real daemon or reload the current Pi session automatically.

## Live cutover order

When the runtime configuration is ready:

1. In the legacy owner session, run `/telegram-status` and confirm it is the current poller.
2. Run `/telegram-disconnect` and confirm `polling: stopped`.
3. Start `pi-telegram-daemon` under its intended supervisor.
4. Check daemon logs for a successful `getMe` and polling start. A Telegram `Conflict` means another poller still exists; stop the daemon and investigate.
5. Run `/reload` in the interactive Pi session, or start a fresh Pi session.
6. Run `/telegram-attached` and confirm `connected`.
7. From Telegram, run `/runtime list`, select the intended runtime if necessary, and send a harmless smoke prompt.

There must be no overlap between steps 2 and 3.

## Verification

Repository check:

```bash
cd ~/code/agents/harness/pi/packages/pi-telegram-channel
npm run test:migration
```

It verifies with Pi's real `DefaultResourceLoader` that:

- the replacement attached connector resolves exactly once;
- the legacy extension does not resolve;
- unrelated extensions remain available;
- the rollback form restores the legacy extension;
- the attached connector contains no Telegram polling call;
- the Python daemon remains the only `getUpdates` owner.

Useful runtime checks after a future live cutover:

```text
Pi:       /telegram-attached
Telegram: /runtime list
Logs:     no Telegram Conflict errors
```

## Rollback

If the new path is unavailable:

1. Stop `pi-telegram-daemon` completely.
2. In `harness/pi/settings.json`, remove:

   ```json
   "~/code/agents/harness/pi/packages/pi-telegram-channel"
   ```

3. Remove:

   ```json
   "-extensions/pi-telegram/index.ts"
   ```

4. Run `/reload` or start a fresh Pi session.
5. Run `/telegram-connect` in exactly one session.
6. Confirm `/telegram-status` reports `polling: running`.

The legacy source and its existing `~/.pi/agent/telegram.json` configuration are deliberately preserved for this rollback.

## Removal boundary

Do not delete `extensions/pi-telegram/` as part of this migration. Deletion can happen only after the new daemon has passed end-to-end operation and rollback is no longer required.
