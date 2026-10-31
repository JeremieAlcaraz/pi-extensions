# agents#148 — Project-scoped Work Graph

## Status and authorization

Implemented locally for review; the owner subsequently approved scoped commit/push. Issue acceptance/closure and activation are not implied. No owner-session reload, dependency install/upgrade, branch operation or cache implementation. SDK `.pi/work-graph.json` is read unchanged; existing repositories and unknown settings are preserved.

The owner approved the corrective issue/claim/implementation and pausing optimization #142. Missing canonical labels type:bug/status:paused were created and verified; #142 is open/paused, #143/#144 remain done. #148 was created p1/c2/ready. A partial claim left ready+in-progress; explicit owner approval authorized removing only ready and adding the missing acknowledgement. Status reconciliation verified; Execute report comment **45478** verified. Author.comment refused on the assigned issue before writing; no blind claim replay. The corrective bug is independent, not a child execution inside the paused epic.

## Contract

- `mode: project` is the default, including configurations that already list external repositories. That list authorizes targeted reads; it no longer requests all their backlogs. Only the primary repository is inventoried.
- Project hierarchy starts from primary items. Canonical managed same-forge backlinks discover candidate child IDs in configured repositories. Every target identity, own exact parent declaration and parent/child kind is checked before admission. No inferred hierarchy from a mention or backlink alone.
- Umbrella → external epics → their declared tasks remains one tree, with repository badges. Opening a consumer can also resolve its external umbrella and related branches.
- External prerequisite references load only necessary prerequisites and parents, not unrelated successors/fratries or their ancestor's child index. A task whose own parent is a verified project branch can become a branch member. Unconfigured targets receive no direct GET; an already supplied reference DTO remains incomplete/unknown.
- Project member IDs govern initial selection and active banner, with primary active work preferred. Filters/search/history operate on the already scoped snapshot and cannot re-import excluded backlogs.
- `/work-graph all` or explicit `mode: federated` opts into the historical complete-inventory view. Existing federation tests now opt in deliberately; assertions were retained. No automatic config migration or global mode toggle.
- Individual discovery has a per-load budget, item limits and at most maxItems candidate links per container, including malformed targets. Existing six-read HTTP/JSON scheduler, pagination, cancellation/drainage, relation validation and generation guards remain.

### Deliberate completeness limit

Managed backlinks are discovery evidence, **not proof that every external child is indexed**. External branch/umbrella coverage is marked partial with `+` and explanations, even when all declared candidates were read. Reference ancestors never claim their other children were inventoried. No fallback full-repository scan silently repairs that uncertainty. The explicit federation mode remains available when exhaustive configured inventories are wanted.

## Validation

- Extension: **81/81 tests**, zero failures/skips; `npm run typecheck` PASS. This includes 71 retained tests (federated coverage explicitly selected where intended) plus ten project-scope regressions.
- Project cases: four-repository umbrella hierarchy and eight tasks; no unrelated external inventories/issues; primary-from-consumer traversal; external prerequisite/ancestor without siblings; verified branch member discovered by dependency; absent/config-denied/mismatched/fenced/foreign-forge children; query/history/banner/selection; item and candidate budgets; mid-hierarchy cancellation preserving prior snapshot; readConfig default/opt-in/invalid mode and byte preservation.
- Gitea package: **1101/1101** tests pass in the shared checkout at validation time. Concurrent Author changes exist and are excluded from this task; this is not an independently reconstructed package-only candidate. Earlier pass was 1039 tests before those concurrent changes.
- `git diff --check`: PASS. At initial validation no staging or commit had been performed.
- Publication candidate: **83/83 tests and typecheck PASS** in an archive of HEAD overlaid with the exact staged files. This includes the two subsequent creation-date tests. Concurrent border styling/test and Author changes are excluded. Creation uses Gitea `created_at`, displays UTC `JJ/MM/AAAA` without additional GETs, and omits missing/invalid dates.

### Actual SDK profile, GET-only

Fixed owner-approved SDK checkout and existing Tea Pi-Issues credential, no auth overrides. A first load hit the 30-second budget and was cancelled; its failed log is retained. Subsequent measurements:

| Observation | Snapshot ready | GETs | Items | Relations | External inventory GETs |
|---|---:|---:|---:|---:|---:|
| Initial successful check | 3386 ms | 134 | 69 | 38 | 0 |
| Final check | 2764 ms | 134 | 69 | 38 | 0 |

Six repositories are authorized, **only ai-chat-sdk is inventoried**. The SDK umbrella and Home34/Relation118/Job36 are present; Home1/Home13/Relation108 are absent. Peak concurrency six, no request errors in successful runs, zero active reads on return. Seven partial-coverage warnings are expected, not a complete-total claim. Config bytes unchanged.

The user's approximately one-minute observation is not a controlled baseline. Network variability and the retained timeout prevent a guaranteed latency or percentage improvement claim. `freshSnapshotMs` is snapshot availability, not physical terminal paint.

### Real Pi PTY, SDK cwd

Dedicated recipe `scripts/verify-project-scope.py` uses a new child Pi, explicit extension only, no MCP/skills/context/session, a temporary empty agent config/auth and cleared model credential environment. It refuses auth overrides and sends no follow-up keys unless the project-loaded marker was observed. Owner process/configuration are untouched.

Final receipt: project label, ai-chat-sdk#40 and all three external branch references observed; metrics notification observed; SDK config bytes preserved. Readiness observation **3439 ms** after command dispatch (startup excluded); this is a polling observation, not an end-to-end benchmark distribution. No raw terminal transcript stored.

The first PTY attempt inherited the general harness and did not establish readiness; its receipt is **non-probative**, not evidence of correct scope or absent model traffic. The recipe was hardened with a private agent directory and an early stop before follow-up keys. Both subsequent isolated attempts pass. Runtime success criteria were not relaxed. No claim of applying the new code in the owner's existing process.

## Scope and evidence

Runtime: extension index/config/loader/model metadata/panel. Existing full-inventory tests retain their prior expectations under explicit federation. New project regression file and fixed SDK PTY recipe. Documentation: extension README, shared Work Graph contract and Epic Plan proposal guide/SKILL. Factory records #142's actual pause; no child task statuses are changed.

Concurrent Author files (README, issue-author implementation/skills/tests) and a separate label-authorization commit are not part of this work. Preserve them; do not stage the entire package. No local SDK config edits are included.

Evidence/logs:
- `/tmp/agents148-reconcile-status-{plan,receipt}.json`, `/tmp/agents148-reconcile-report-{plan,receipt}.json`;
- `/tmp/agents148-final-tests.log`, `/tmp/agents148-gitea-final.log`;
- `/tmp/agents148-sdk-check.log` (timeout), `/tmp/agents148-sdk-check-final.json` (successful safe metrics);
- `/tmp/agents148-sdk-pty.json` (non-probative initial attempt), `/tmp/agents148-sdk-pty-final.json` (private-profile proof);
- `/tmp/agents148-evidence.json` (fresh path/hash scope).

Temporary evidence may disappear. This report preserves outcomes and limitations, not a certification of CI, owner-session activation, caches or optimization #142. Scoped publication was subsequently authorized by the owner; acceptance/closure and activation still require their own authorization.
