# Private snapshot storage — agents#145

## Scope

`src/snapshot-cache.ts` supplies the storage API introduced by #145. It was deliberately delivered without UI integration in that issue. **#146 now wires it into loading/TUI**; see [cached loading](cached-loading.md) for identity binding, fresh/stale display, forced `R`, cancellation and action invalidation. No cache is created just by loading the extension. #147 still owns performance certification; the historical #145 storage-only evidence is not runtime speed certification.

Default directory approved by the owner: `~/.cache/pi-work-graph/`. No repository files or Pi transcripts are used for storage. Tests use private temporary directories, removed afterwards. There are no network calls or credential reads in this module.

## Identity and integration requirements

`CacheContext` is deliberately **not** the authenticated `Config` object. Passing extra fields such as `token` is refused. The SHA-256 namespace includes:

- canonical HTTPS forge (including installation path), server-authenticated numeric account ID;
- `authorizationRevision`: **non-secret** revision of the authentication source, never a token, token hash or login alias. It must change when credentials/profile change;
- primary repository, ordered authorized repositories, project/federated mode;
- maxItems and exact mapping, retaining category/alias precedence.

Every consumer must establish these facts before cache access. The #146 consumer implements this contract; its exact source assumptions and ephemeral fallback are documented in [cached loading](cached-loading.md). On a new process this may require an authenticated `/user` read; a Tea login name alone does not establish a principal. For a Tea file, source metadata checked before/after credential resolution can provide a revision only if the rotation workflow reliably changes it (high-resolution mtime/ctime plus file identity, not a coarse timestamp alone). Otherwise persistent reuse must remain disabled. Environment-only credentials without a trusted non-secret revision must **not** silently use a shared persistent namespace. Such a consumer must disable persistent reuse or arrange an explicit revision. Credential/permission changes must not fall back to a previous namespace. The resolver is implemented by #146 in `auth-source.ts` and `loading-controller.ts`, not by this storage module.

Example once the caller has a verified context and a validated fresh loader snapshot:

```ts
const cache = new SnapshotCache();
const stored = await cache.write(verifiedContext, snapshot);
const cached = await cache.read(verifiedContext);
// cached.hit: snapshot, source (memory/disk), savedAt.
// Snapshot.loadedAt is acquisition time. savedAt is NOT fresh-data time.
```

Snapshots retain private issue titles, bodies and labels **in plaintext**, protected by filesystem permissions, not encryption. Technical auth/config/transport fields are rejected, not serialized. Arbitrary issue text may itself contain sensitive material: this is not a secret-redaction engine. The key is an opaque hash of non-secret identity/configuration metadata, not a credential fingerprint.

## Format, validation, freshness

Version 1 envelope: `version`, opaque `key`, `savedAt`, `snapshot`, SHA-256 `digest` of identity/time/payload. Digest verification catches accidental valid-JSON corruption; it is not an authenticity signature against a same-user editor. Invalid UTF-8 is rejected rather than repaired. Strict field allowlists, scalar/enumeration checks, unique qualified item identities, scope consistency, bound counts, same-forge item URLs, mandatory relation-read state, known relation endpoints, type compatibility and cycle checks precede use. Corrupt, foreign, mismatched, incompatible or oversized data is a miss, never a partial fallback parse. Unknown future fields require a reviewed format update.

Both complete and incomplete snapshots can be stored. **No promotion to complete/ready** occurs: warnings, repository scope, project members and relation flags survive JSON round trips. Every read returns a new object; callers cannot mutate stored memory through a returned snapshot.

Default maximum acquisition age is seven days, **not** the proposed 60-second UI freshness TTL. Old acquisition times are not refreshed by rewriting the cache. Future timestamps/clock rollback are refused. #146 must derive freshness from `snapshot.loadedAt`, revalidate it when displaying, and label cached/partial data honestly. Cached state cannot authorize a mutation or bypass current native action verification.

## POSIX privacy and publication

- Target: local macOS/Linux filesystems. Unsupported Windows privacy/NOFOLLOW semantics refuse disk storage rather than claiming POSIX guarantees.
- Cache directory: own UID and exactly `0700`. Immediate parent: own UID, no symlink or group/world write permission. Unsafe existing directories are not chmodded or repaired.
- Cache records: own UID, regular file, one hard link, exactly `0600`, `O_NOFOLLOW|O_NONBLOCK`, bounded reads even if file size changes. FIFO/nonregular nodes and symlinks are refused.
- Writes: unique same-directory temporary file, `O_CREAT|O_EXCL|O_NOFOLLOW`, `0600`, full write + file sync + close, then rename. Readers do not read temporary files or partially published JSON. This is atomic publication on the targeted local POSIX filesystems, **not** a transactional durable database or a promise against power failure/NFS behavior.
- Operations are serialized **within one cache instance**, not across Pi processes. Cross-process writers use separate temporary names and atomic replacement; there is no cross-process CAS or newest-snapshot-wins guarantee. #146 must protect generations and display acquisition age.
- The default path relies on trusted home-directory ancestors. An override must point into a dedicated private directory with trusted ancestors; immediate-parent checks are not a sandbox against a malicious same-UID process swapping directories, ACL changes or root access.

Read failures return bounded reasons without paths/raw exceptions/content. `memoryOnly:true` selects explicit no-filesystem storage using the same validation/age/LRU rules; reads, writes and invalidation never touch disk in this mode. The #146 runtime uses it for unrevisioned sources. `write().stored=false` means publication plus required maintenance was not fully acknowledged; an already renamed valid record can remain after a later I/O failure. `invalidate()` reports success/failure, clears that memory key, and disables disk fallback for the instance if deletion cannot be confirmed. It is not a business rollback or permission to replay an action. Callers must handle failure, not claim successful invalidation.

## Bounds and cleanup

Defaults: at most **20 snapshots**, **4 MiB per envelope**, hence at most **80 MiB of managed records** per store. Memory uses bounded LRU strings. Overrides are limited to 100 entries, 16 MiB per envelope, and 30 days. Disk writes prune oldest published JSON records by file mtime/total bytes. Recent temporary files are excluded from entry/byte eviction, even if another writer uses larger limits; their descriptors may still be open. Only temporaries older than the retention age are eligible for opportunistic cleanup. This is an age policy, not proof that the owning process has exited. No global bound on space used by concurrent recent temporaries is claimed. Expired managed records are removed opportunistically on later writes. No daemon or guaranteed deletion while Pi is stopped. The deletion age is file age; independent acquisition-age validation may refuse a snapshot sooner. No recursive deletion, glob outside the dedicated directory, or deletion of unrecognized filenames.

Only owned regular single-link names matching the fixed hash/UUID format participate in cleanup. Metadata/deletion errors propagate to `write().stored=false, reason: io`; only `ENOENT` is benign (another writer already removed the entry). Memory eviction follows confirmed deletion/absence, and deleting a stale temporary never deletes the corresponding published memory entry. Foreign files remain untouched and are outside the managed-size guarantee. Deleting the dedicated cache directory manually loses no authoritative Gitea data. Do not point cleanup at an unrelated directory.

## Verification

Authority read before implementation: [Node.js 22 filesystem API](https://nodejs.org/download/release/latest-jod/docs/api/fs.html) (`O_NOFOLLOW`, `O_EXCL`, file sync, mkdir and rename; Windows/NFS caveats). Search and browser excerpt: `/tmp/agents145-node-fs-authority.json`.

Tests: `tests/snapshot-cache.test.ts`, including real separate Node-process reading, loader-output project/federated round trips, deep-copy isolation, acquisition age, context changes, invalid fields/flags/versions, private permissions, symlinks/hardlinks/FIFO, bounded records, interrupted-temp simulation, rename failure, serialized writes and explicit failed invalidation. Watchdog regressions additionally cover open temporary preservation under quotas/different writer budgets, failed quota/expired-record/temp cleanup and metadata reads, benign `ENOENT`, and retained published memory after stale-temp cleanup. No actual OS power-cut or adversarial same-UID race certification.

Live SDK GET-only check in a temporary private store: 135 GETs (existing 134 graph reads plus authenticated identity), 69 items/38 relations, seven warnings and `complete=false` preserved. Memory and new-instance disk hits equal the loaded JSON projection. No personal cache created, no SDK config changed, no owner process reloaded. A single approximately 45 ms write/read round trip is smoke evidence, **not** a performance target or distribution. Receipt: `/tmp/agents145-live-cache.json`.
