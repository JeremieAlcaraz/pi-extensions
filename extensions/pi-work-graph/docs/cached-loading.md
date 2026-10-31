# Cached loading — agents#146

## Delivered behavior (source candidate, not an owner-session activation)

`index.ts` shares one `GraphRuntime` across panel lifetimes. Each panel owns a
`GraphSession` and its cancellation/generation/timer state. `demo` is unchanged:
no authentication, network or cache access. Headless/RPC cannot start a panel.

- Fresh means **acquisition age < 60,000 ms**, not file write time. Exactly 60s
  is stale. The current identity proof must also be younger than 60s.
- A same-context fresh memory reopening performs **zero GET**, provided the
  unchanged source and principal have already been verified in this process.
- A new process must authenticate `GET /api/v1/user` **before any disk lookup**.
  It cannot display a private disk cache offline without an established principal.
  A fresh disk hit needs this identity GET, but no graph reads.
- An old cache is shown first, explicitly old/partial, while the graph refreshes.
  Navigation/search remain usable; actions wait for loading to end. Refresh errors
  preserve acquisition time and data, and never produce a fresh/complete badge.
  When an inventory fails and a previous snapshot exists, that snapshot is kept
  instead of replacing it with a newly dated empty/partial inventory. A failed
  refresh marks its key stale for same-runtime reopening even within the TTL.
- `R` skips cache lookup, rechecks the authenticated principal, and rereads the
  graph. It does not replay business mutations.
- Source (Gitea / memory / disk), age, acquisition timestamp UTC, refresh and failure
  are visible. Scope incompleteness, warnings and project members survive caching.
  Age is checked on paint too (including clock rollback); expiry schedules one
  presentation update. **No periodic network polling** is introduced. Reopen or R
  refreshes a panel that has remained open beyond its TTL.
- Selection, expansion, filters and query survive same-context updates when the
  selected item remains eligible. A different configuration/principal clears old
  displayed data before using the new context.

Storage retention is still seven days, NOT seven days of freshness. See
[private storage](private-snapshot-cache.md) for plaintext/private permissions,
format, size limits and filesystem assumptions.

## Authentication binding and limitations

The configured forge must be HTTPS, without URL credentials/query/fragment.
Environment `GITEA_URL` and `GITEA_TOKEN` must be provided together, never mixed
with a Tea credential. `GITEA_LOGIN` and auth environment values are captured once
per resolution. No additional permissions or credentials are created.

A numeric positive safe-integer `id` plus `login` from the authenticated `/user`
response establishes the principal. A Tea alias alone is not a principal. Access
to this endpoint is required; refusal does not silently reuse another account.
No response body/error, profile, token or token hash is used as a cache key or UI
error. A definitive identity refusal (e.g. 401/403 or invalid identity payload)
clears displayed data and the memoized identity, and blocks the known old keys.
An offline/5xx identity refresh keeps the known identity only for displaying old
data; its freshness proof is invalidated, so reopen cannot declare it fresh.

`auth-source.ts` brackets Tea parsing with metadata checks. The revision hashes
only hostname, absolute source path, the exact selection policy (implicit default
is distinct from a profile literally named `default`), device/inode, size,
mtime/ctime/birthtime nanoseconds. It requires a regular single-link file owned
by the current UID with no group/other access. Changed metadata during resolution
refuses. This assumes the credential update workflow changes normal filesystem
metadata; it is not protection against a malicious same-UID process/root or
metadata-recreating backups across machines. Profile selection and source changes
create different namespaces.

Environment-only, symlink/shared/unverifiable Tea sources use a random, per-process
revision and **memory-only storage**, explicitly indicated in the panel. Source
content is never hashed. Changing the token despite an unchanged claimed source
revision also falls back to an ephemeral namespace in that runtime. Two bounded
LRUs are used: up to 20 durable-cache memory entries and 20 memory-only entries
(4 MiB/envelope each); durable disk remains at most 20 managed records/80 MiB.
Principal memos are capped at20, remembered contexts at40. No cache directory is
created at extension/module load, in demo, on a read miss or for memory-only use.

A fresh cache is a bounded local snapshot, **not instantaneous authorization or
ACL certification**. Remote permission changes without a source revision change
cannot be detected during a zero-GET hit. R revalidates identity and repository
reads. Before a mutation, current source/configuration, principal and native issue
state are checked independently; cached ready/status fields never authorize it.
Stored private issue text remains plaintext until cleanup/manual deletion; this
is not revocation-driven encrypted storage.

## Mutation, cancellation and races

The existing `C` + Enter confirmation remains mandatory, without closing children
or setting `done`. The controller invalidates the current cache and already-known
same-forge/account variants before mutation, aborting earlier generations. Current
config and principal must match the displayed snapshot. A native GET verifies the
issue identity/state before the one PATCH; an already closed issue needs no PATCH.
An out-of-configuration reference cannot be closed through this path. URLs are
constructed from current configuration and the stored qualified identity, not
cached `html_url` or caller-modified numeric fields.

Verified closure updates only that item in the displayed old/partial graph; R
rereads relationships. Cache deletion failure is reported and reuse blocked for
that instance; it is never called a successful invalidation. An uncertain close
retains old state without success, blocks another close until a successful graph
read, and never automatically retries PATCH. R reconciles by GET-only loading.
A new manual close also independently checks native state before any PATCH.

New R, close/dispose, session switch/fork and shutdown abort the old generation.
A transport ignoring abort cannot update UI or start cache publication from a
late result. An already-started atomic filesystem write cannot be cancelled, so
invalidation is queued **after that write, before the next generation's cache
operations**. Tests exercise the actual rename boundary. Closed panels ignore all
later observations; timers are cancelled and do not hold the process open.

There is **no cross-process invalidation bus, CAS or global latest-wins lock**.
Refresh-failure memos are also runtime-local: another/new process does not inherit
that error history, and can consider a recently acquired disk snapshot age-fresh
within its TTL after authenticating.
Other Pi processes, or previously stored variants not yet known by this runtime,
may retain an independently acquired snapshot up to the freshness TTL. The current
key is invalidated on action; already-known variants are also invalidated. Do not
interpret this as purge of every historical namespace or permission to skip a
native action check. Source rotation makes the old namespace inaccessible to the
new context, not immediately erased from disk.

## Verification and honest limits

- `tests/loading-controller.test.ts`: 27 tests including real-loader fake HTTP,
  TTL boundary, zero-GET memory, new-runtime identity-before-disk, offline,
  changed principal/source/scope/mapping, rejected identities/origins, late reads,
  actual in-flight rename cancellation, verified/uncertain actions, invalidation
  failure, native already-closed state, busy-action cancellation and TUI/metrics.
- `tests/auth-source.test.ts`: eight tests: private source metadata and rotation,
  implicit/explicit default separation, bracketed source-change refusal, unsafe
  source fallback, environment pairing, bounded YAML errors, memory-only bounds,
  and private HOME as a second fixture isolation barrier.
- Full suite **146/146**, `npm run typecheck`, Node26.7.0. No CI/minimum-Node22
  execution or Windows/NFS certification is claimed.
- Live SDK controller, GET-only, temporary deleted cache: 69 items/38 relations,
  seven warnings/complete=false, primary inventory only; umbrella/consumer branches
  retained, unrelated backlogs absent. Cold135 GET, fresh memory0, new runtime
  disk1(identity only), R135. Controlled-clock + injected offline test retains the
  graph and loadedAt without freshness. This is **simulated outage**, not an actual
  Gitea production outage. Report `/tmp/agents146-live-cache.json`.
- `scripts/verify-cached-loading.py`: real Pi PTY in temporary HOME/agent profile,
  no model credentials/session, no owner reload, SDK configuration unchanged;
  cold, reopen, forced R and actual second Pi process all observed. First usable
  render about4610/43/75/339 ms; R fresh data about2135 ms. Disk reopening performs
  exactly one GET, fresh memory zero, forced R135. Temporary HOME/cache removed,
  no raw terminal content saved. `/tmp/agents146-real-pi-pty.json`.
- A final source recheck also passed controller and real PTY paths, with the two
  GET-only recipes run in parallel. Final PTY memory53ms/0GET, disk1287ms/1GET,
  cold6649ms/135GET and forced-R first paint222ms/fresh7199ms/135GET. These were
  different load conditions, not a controlled performance comparison. Both
  original and final reports are retained as `t04-*.json` and `t04-*-final.json`
  under Factory evidence; no slower observation is discarded.
- These smoke passes are **not** a distribution, SLA or #147 certification. Disk
  first-render samples339ms and1287ms exceed the proposed200ms target. Cold performance is
  network-variable; no certified30% gain, owner-session acceptance or deployment
  is claimed. #142 remains paused, #147 unstarted.

Authorities: installed Pi `docs/extensions.md`, `docs/tui.md` (interaction-owned
components, coalesced rendering, idempotent shutdown); installed harness RUNBOOK;
[official Gitea1.26 authenticated user API](https://docs.gitea.com/api/1.26/operations/user-get-current/)
(`id` is int64, token auth, 200User) read with the browser; Node22 fs authority
retained by #145. `/tmp/agents146-gitea126-authority.json` records the bounded API
excerpt. No dependency or Pi API surface was added.

### Preserved failed checks and security incident

Initial fixtures required fixes: native-loader acquisition time was later than a
frozen test clock; JSON projections omit undefined optional properties; a polling
fixture needed to wait for the real I/O boundary; invalid extra context fields
throw before write rather than return a storage miss. These were fixture errors,
not hidden product regressions. Red logs remain with sensitive values redacted.

More seriously, the first auth-source fixture set `TEA_CONFIG` instead of the
extension's `GITEA_CONFIG_PATH`, so it read the real Tea source. A failed token
comparison printed the real credential into test output and this Pi history.
No network operation was performed by that fixture. Local diagnostic copies were
scrubbed and chmod0600, but received transcript history is not erased. The owner
was informed and credential revocation/replacement recommended; **no rotation was
performed or claimed**. The fixture now sets both the actual override and a private
HOME, restores them afterwards, and uses boolean synthetic-token assertions that
cannot print credential values. This incident is not excused by the final passing
suite and requires separate owner handling.
