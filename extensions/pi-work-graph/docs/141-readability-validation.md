# #141 — Multi-repository readability validation

Local implementation for [agents #141](https://host.tailnet.example/jeremiealcaraz/agents/issues/141), 2026-10-14. Not committed, published, accepted or installed/reloaded in the owner's Pi session by this task.

## Delivered scope

- Container titles carry bold repository badges. External containers also use `↗` plus a muted accent; owner-qualified badges disambiguate equal repository names. References and status colors stay separate.
- Presentation traverses container descendants as well as tasks. Accounting still filters to ordinary, non-cancelled issues and counts each identity once. Searching a child epic no longer removes its umbrella ancestor.
- Snapshot metadata records the primary repository, configured repositories, missing scope hints, failed inventories and global item bound. The header distinguishes Multi-repos and labels loaded elements, not an assumed total.
- Repository-list failures retain explicitly partial data, with technical warnings and `+`; cycles/malformed relations still refuse. An unsuccessful refresh marks retained data stale/partial without mutating the prior complete snapshot object.
- Canonical managed same-forge child backlinks are diagnostic scope hints only. Missing repositories trigger a warning, not an authenticated read of those children or inferred parentage. Without such hints the extension cannot guess an undeclared repository.
- Epic Plan now systematically proposes the Work Graph configuration at umbrella review: declared lot repositories only, exact local diff, existing settings preserved, explicit consent and reread before/after. **This is an agent procedure, not automatic configuration generation or a new batch writeback implementation.** Batch `--writeback` still changes only Factory bindings. No write at skill loading/dry-run, no credentials or implicit Pi activation.

Files owned by this task: `src/model.ts`, `src/gitea.ts`, `src/panel.ts`, `tests/cross-repository.test.ts`, the two partial-inventory expectations in `tests/umbrella-e2e.test.ts`, this document, README; plus Epic Plan SKILL and its umbrella/workflow/batch references under `packages/pi-gitea`.

## Verified evidence

| Check | Result |
| --- | --- |
| Functional extension suite | **47/47**, including eight new #141 regressions |
| Full observed extension suite | **53/53**; six additional tests belong to the concurrent performance task, not #141 |
| Typecheck | Pass in shared checkout and frozen test copy |
| Gitea package suite | **977/977** |
| Package/skill discovery checks | Pass from package cwd; six skills, no installation or owner reload |
| JSON settings regression | Existing mapping, maxItems321, unrelated keys and file bytes preserved by actual readConfig; repositories deduplicated |
| Four-repo fixture | Twenty hierarchy objects, fifteen unique tasks, counters0/15 and0/9+0/2+0/2+0/2 |
| Negative fixtures | Missing configured child repository,403, repeated pages, item bound, failed refresh; explicit incomplete scope, no leaked canary credential |
| Search/identity | Child epic keeps ancestors in tree and organization graph; equal numbers and equal repository names across owners remain distinct |
| Rendering | Keyboard navigation, no-color semantic text, widths30/50/94 fit |
| Real isolated TUI | Pi1.1.0, actual configured SDK checkout and real Gitea; source copied to a fixed `/tmp` snapshot |
| Live search regression | `/mimirelation#118` shows both `[ai-chat-sdk]` ancestor and `[mimirelation]` child with its reference; no false empty tree |
| Live counters/scope | Four badges/branches,244 loaded elements, complete scope,0/15 total; tasks/statuses untouched |
| R/reopen/resize | Three full loads; real PTY140×60 →50×25 →140×60; reopen restores repository-wide Open view as Multi-repos |
| HTTP audit | **1,377 GET**, all200, zero writes/blocked attempts |

Evidence: `/tmp/agents-141-check/proof.json` pins copied source and captured frame SHA-256 values; `/tmp/agents-141-check/http.jsonl`, `search.txt`, `tree.txt`, `tree-tail.txt`, `refresh.txt`, `narrow.txt`, `reopened.txt`, and ANSI captures. Frozen functional suite uses the four existing functional test files plus `cross-repository.test.ts`. These temporary files may disappear; this document preserves the bounded summary.

Production permissions and issues were not mutated to generate negative scenarios. The configuration-proposal workflow is documented/validated as a skill procedure; no real creation batch or approved config write was replayed to certify it. No model request, browser opening, business data probe, deployment or owner-session reload was used for the TUI verification.

## Concurrent work and limitations

The performance task actively added `src/metrics.ts`, loading/metrics tests, scripts and instrumentation in `index.ts`, `gitea.ts`, `panel.ts` while #141 was running. Those additions were preserved, not authored or claimed here. The frozen TUI copy contains that observed instrumentation with `PI_WORK_GRAPH_METRICS` unset. This verifies the pinned observed combination, not future edits by the other agent. Publication of intertwined files requires scoped review/coordination; no broad staging or commit has occurred for #141. `_factory/epic-work-graph-performance/` is unrelated and remains untouched by this task.

The first test run retained three failures: an incorrect fixture expectation of12 rather than11 loaded SDK objects, and two older tests expecting thrown list errors. The fixture count was corrected; the two tests now explicitly assert incomplete snapshots, exact failed repositories, technical warnings and `+`, matching #141's intended partial-data presentation. Cycle tests remain refusal tests. No integrity guard was relaxed to declare partial data complete.

Two package diagnostics initially failed because invoking `npm --prefix <package>` also changed the diagnostic's runtime-prefix environment. They pass when invoked from the package cwd (`npm run check:package`, `npm run check:discovery`). No runtime installation or package-check code was changed to hide that error.

## Follow-up — configuration rehearsal and publication preparation

After the watchdog review, Jérémie explicitly requested the proposed finishing work. A disposable recipe at `/tmp/agents-141-config-recipe.mjs` rehearses the documented local procedure against fictional files, with no network calls or writes to real project configuration. Receipt: `/tmp/agents-141-config-recipe-result.json`, binding the exact umbrella guide hash.

**Nine scenarios pass:** exact proposal preserves settings and adds only `owner/app` (not implicit current repo, contextual repo or duplicates); no approval preserves bytes/inode/mtime; concurrent modification refuses and preserves new content; a positive control applies only the reviewed addition with synthetic fixture approval; already configured is no-op; absent configuration without approval creates no directory/file; concurrent creation of an absent destination refuses; invalid JSON remains untouched; symlink destination refuses without changing its target.

This is a procedural rehearsal with temporary reference code and simulated approval, **not a production writer, model-driven skill execution, real human-consent proof, or transactional/concurrency guarantee for arbitrary agents**. No permanent generator/runner was added. Future real writes still require the documented exact review, real owner authorization and anti-drift reread. The rehearsal adds evidence of the procedure's concrete file effects; it does not turn instructions into automatically enforced runtime guards.

The performance work has since been committed separately (`7e69304`, closure documentation `13ce38c`). A #141-only publication candidate can therefore be prepared against that newer HEAD without including its metrics/index/scripts/tests again. Only the explicit #141 file allowlist belongs in that candidate; concurrent Android policy, Factory, Epic-spec generator and other edits remain excluded. The candidate is retained as `/tmp/agents-141-publication/candidate.patch`, an 11-file allowlisted delta, applied successfully to an archived base without a Git branch or changes to the real index. Extension tests **53/53** and typecheck pass on that isolated candidate. An initial partial archive lacked harness/lifecycle fixtures (two failures retained). The full archived candidate passes **976/977** Gitea tests: one relocated harness-discovery test reports legacy `gitea-tea-repo`. The same test fails identically on an **unmodified archived base**, confirming an existing relocation limitation rather than a #141 regression. In the real checkout, all **1,035** current Gitea tests and package/discovery checks pass; the extra tests include unrelated concurrent Epic-spec work and are not attributed to #141. No harness settings, exclusions or tests were altered to suppress the relocation failure. Patch/base/file digests and excluded concurrent paths are retained in `/tmp/agents-141-publication/manifest.json`.

No commit/push, issue closure, branch creation or owner reload is authorized by this finishing step. Before a later publication, reread HEAD and all candidate files against that manifest; any drift requires review, not blind application. The already published performance work is a base dependency, not included again in #141's patch.
