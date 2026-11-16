# Spec 015 implementation validation

Date: 2026-11-16. Phases 6 and 7. Phase 6 and automated discovery/contracts are
implemented; **release acceptance remains open**. Do not interpret scripted MCP
form responses as actual human approval or host-file metadata as a client attachment.

## Environment and prerequisites

- Linux 7.1.9-arch1-2 x64; Intel Core i7-9750H @ 2.60 GHz, 12 logical CPUs.
- Release-runtime checks: Node.js 24.22.3. Initial development checks/build also used
  Node.js 26.7.0. SDK 1.32.2, Zod 3.25, installed JSZip and repository lockfile.
- PostgreSQL 17.11 in the existing local `postgres17` container. Tests create only
  UUID-named disposable databases/schemas, apply migrations through 0010 and remove
  their own data. No application database was migrated or replaced.
- Browser: installed Chromium selected by the repository Playwright configuration.
- `.specify/feature.json` still selects `specs/015-mcp-diagram-server`.
  PowerShell is unavailable (`pwsh: command not found`); the prerequisite script
  was attempted, then its required files were verified directly in
  `/home/ste/adr-architecture/specs/015-mcp-diagram-server`. Available context:
  plan, tasks, research, data model, contracts and quickstart. All were read.
- Existing Git/Docker/ESLint ignores were verified. Export output is ignored by
  Git and Docker. Packages remain private; no publishing ignore file is needed.
- No `.specify/extensions.yml` exists; before/after implementation hooks do not apply.
- Requirements checklist markers were inspected without changes:

| Checklist | Total | Checked | Unchecked | Status |
|-----------|-------|---------|-----------|--------|
| requirements.md | 16 | 16 | 0 | PASS |

## Implemented export boundary

`export_diagram` returns saved single-diagram Mermaid source or a verified local
HTML ZIP containing exactly the selected entry and its active descendants. It
reuses the existing saved export endpoints and aggregate HTML builder with empty
overrides. All members validate before packaging. HTML source/rendered files are
bounded to 32 MiB, compressed ZIPs to 16 MiB and protocol results to 8 MiB.

ZIP delivery requires an existing absolute `ADR_DIAGRAM_EXPORT_DIR` and explicit
`ADR_DIAGRAM_EXPORT_ACCESS=shared-local-filesystem`. This added setting declares
the supported deployment arrangement; MCP has no capability proving client
filesystem access. Real client reading/attachment remains mandatory acceptance.
Exclusive random filenames, sanitized stems, completed-byte/hash readback and
identity-checked partial-file cleanup protect existing files. No listener was added.

The Unicode regression test exposed an existing HTTP header failure for Mermaid
filenames. The backend now sends an ASCII fallback plus RFC 5987 UTF-8 filename;
the adapter decodes it. The workload also exposed repeated full parent reads for
every eligible source on every inspection page. A transaction-local cache now
reads each source document once per inspection, without caching across requests.

JSZip documentation was resolved and fetched with the required Context7 CLI
(`/stuk/jszip`). Its `generateNodeStream` uses a legacy readable stream; the adapter
wraps that stream for bounded native async iteration. The existing renderer and
domain model remain authoritative.

## Executed automated checks

| Check | Actual result |
|-------|---------------|
| `npm run lint` | PASS after all product code edits |
| `npm run build` | PASS; includes API, frontend, CLI and `mcp/build/main.mjs` |
| Node 24 focused MCP/shared validation/HTTP contracts | 50 passed, 2 intentionally skipped opt-in cases |
| Inspection/source freshness after optimization | 13 passed |
| `npm test -- --maxWorkers=2` on Node 24 | 162 files passed, 25 skipped; **1,063 tests passed, 239 skipped**, 105.46 s |
| Final Node 24 offline MCP export acceptance, standalone | **1 passed**, 7.6 s; all three entry levels, explicit unsaved browser draft excluded |
| Full `npm run test:e2e -- --workers=2` with disposable PostgreSQL | **116 passed, 7 failed**, 9.6 min |
| Real PostgreSQL persistence suite on Node 26, one worker, 30 s default test/hook bounds | **314 passed, 1 failed, 1 skipped** across 36 files; 1466.15 s |
| Final chat-specific PostgreSQL checks on Node 24 | **18 passed, zero skipped** across create/retry, checkpoint/recovery, archive/purge and all-writer conflict suites; 18.47 s + 16.56 s |
| Explicit PostgreSQL performance workload on Node 24 | PASS: 20 samples for each of 13 operation/level combinations, zero failures, all p95 targets met |
| Whitespace check | `git diff --check` passed |

Initial high-concurrency runs are not passing evidence: the focused suite had one
existing Component scale timeout; the first full suite had that timeout and the
new export integration test's original 5 s timeout. The export integration test
now has a 20 s bound. Serial Node 24 rechecks passed both files (6 tests), and the
complete final suite passed. The initial unrestricted PostgreSQL run had widespread
timeouts and was stopped before rerunning serially. No skipped PostgreSQL tests
from the ordinary suite count as database evidence.

The complete serial PostgreSQL run passed all chat create/retry, checkpoint,
recovery, archive compatibility, migration and concurrency contracts. Its one
failure was the existing `diagram-deletion-scale.test.ts` 1,000-element/
1,000-relationship/100-ADR deletion workload exceeding its explicit 300 s test
timeout. The separately gated `diagram-archive-scale.test.ts` was skipped. This
is an additional open broad-suite gate; it is not a failure of the completed
spec 015 100-element/200-relationship performance workload. The disposable database
was removed after the run. Final chat-specific PostgreSQL rechecks on Node 24.22.3
passed all 18 tests, with zero skipped. Logs are
`/tmp/spec015-chat-postgres-node24.log` and
`/tmp/spec015-chat-state-postgres-node24.log`; their disposable databases were removed.

Production-bundle tests verify ten tools, exact strict shared input schemas,
required metadata/limits, mutation/read hints, approval exclusion, structured and
readable output, complete protocol frames, inline source, actual readable ZIP
bytes/SHA-256, restart-retained files, path containment, no overwrite, invalid or
unwritable directories, remote/missing arrangement rejection and partial-write
cleanup. HTTP contract tests verify all nineteen documented operations, strict
request keys/required fields/discriminants/limits and conditional-write headers.

The full browser run passed `mcp-create.spec.ts`, both cases in
`mcp-edit-recovery.spec.ts` and `mcp-export.spec.ts`. This covers editor reopening,
all-level edits/recovery across service restarts, ADR identities, same-browser ADR
tokens, stale draft preservation and relocated offline files with keyboard links.
The final standalone offline test additionally opened a real browser draft and
verified that its unsaved name appeared in none of the delivered package files.

The seven full-browser failures are retained as open acceptance evidence:

| Existing case | Observed failure |
|---------------|------------------|
| `adr-component-tagging.spec.ts:5` | Expected Saved feedback missing |
| `adr-component-tagging.spec.ts:20` | Expected Saved feedback missing |
| `adr-component-tagging.spec.ts:48` | Expected ADR form not opened |
| `c4-system-groups.spec.ts:294` | Group boundary size change assertion failed |
| `component-diagram-recovery.spec.ts:67` | Restore-dialog button wait timed out |
| `container-diagrams.spec.ts:613` | Keyboard geometry expected x=110, observed x=100 |
| `performance.spec.ts:125` | Existing browser scale workload exceeded 240 s |

These cases do not pass merely because the new MCP cases passed. No unrelated UI
behavior was changed to hide them. The six functional failures were also rerun
serially on Node 24 and all six reproduced (`/tmp/spec015-browser-recheck.log`).
Local logs are under `/tmp/spec015-*.log`;
Playwright traces/error contexts are under ignored `test-results/`.

## Measured performance

The production stdio client completed 260 measured operation groups over real
HTTP/PostgreSQL, including full list/inspection paging, committed edit readback
and durable-result reconciliation, both exports and actual file bytes/hashes.
There were 100 active diagrams plus trash, with selected diagrams at all three
levels each containing 100 elements and 200 relationships. These are backend
saved fixtures with representative grid geometry. Process startup/fixture setup,
model generation and transfer to an external user are outside the measurements.

[performance.json](performance.json) retains every warm sample, first/cold sample,
versions, hardware, fixture and failure list. First/cold means first invocation
after seeding and startup, not a flushed operating-system/disk cache. PostgreSQL
regression checks shared the host during this run; this is a measured local
environment result, not a guarantee for every machine.

| Operation | Entry level | First sample ms | p95 ms | Target ms |
|-----------|-------------|-----------------|--------|-----------|
| Full list paging | collection | 219 | 109 | 3000 |
| Full inspection paging | Context | 1051 | 1287 | 3000 |
| Full inspection paging | Container | 1129 | 1482 | 3000 |
| Full inspection paging | Component | 1532 | 1875 | 3000 |
| Edit plus saved/result verification | Context | 866 | 866 | 3000 |
| Edit plus saved/result verification | Container | 874 | 1105 | 3000 |
| Edit plus saved/result verification | Component | 836 | 1192 | 3000 |
| Mermaid | Context | 328 | 357 | 30000 |
| Mermaid | Container | 246 | 371 | 30000 |
| Mermaid | Component | 314 | 402 | 30000 |
| HTML ZIP plus byte/hash read | Context | 915 | 803 | 30000 |
| HTML ZIP plus byte/hash read | Container | 529 | 642 | 30000 |
| HTML ZIP plus byte/hash read | Component | 419 | 602 | 30000 |

The pre-optimization workload exceeded its former 300 s overall harness timeout;
partial readings included inspections above 3 s and are not passing evidence.
The parent-read cache was validated with 13 inspection/freshness contract tests
before the complete successful 20-sample run. The opt-in harness now allows 600 s
for fixture setup and all 260 groups while retaining the individual p95 targets.

## Connected human/client acceptance: unavailable

T056 remains unchecked. No real local coding-agent connection was configured for
human form interaction and user-visible file attachment in this session. The SDK
harness identifies itself as `adr-diagram-test-client` 1.0.0 on this Linux host;
it is an automated protocol client, **not** a qualifying real-client acceptance run.
The parent test process reads actual delivered bytes and the browser opens actual
relocated ZIP contents. Neither proves a desktop coding agent presents a file to
the user or displays an accessible real human consent dialog.

Record the chosen real client's name/version, OS, absolute executable/export
configuration, shared filesystem arrangement and actual approval, cancel,
restart/recovery and file-read/attachment evidence using the quickstart. The
ten-minute three-level authoring workflow excluding installation/model time has
not been timed in that client. SC-002 and that portion of SC-003 remain open.

## Requirement and success-criterion reconciliation

| Requirement | Evidence and remaining limits |
|-------------|-------------------------------|
| FR-001 | Ten-tool production discovery, exact shared inputs and metadata; real-client discovery open |
| FR-002 | 100 active diagrams, duplicate/filter/cursor contracts; no trash in results |
| FR-003 | Paged saved inspection, layout/ADRs/source/hierarchy freshness contracts |
| FR-004 | Atomic create/populate contracts, durable ledger and saved-editor workflow |
| FR-005 | Canonical child/source ownership contracts and three-level editor workflow |
| FR-006 | All edit discriminants, ordered atomic edits and group/layout contracts |
| FR-007 | Source-owned-field guards, eligible sources and identity-preserving supporting occurrences |
| FR-008 | Stable IDs, ADRs and owner-derived titles in contracts and MCP browser workflows |
| FR-009 | Invalid late edits roll back; real PostgreSQL chat atomicity contracts pass |
| FR-010 | Freshness across writers, ADR baselines, in-flight drafts and MCP stale-browser test |
| FR-011 | SDK exact-impact approval/cancel/retry tests; actual human form/accessibility open |
| FR-012 | Real PostgreSQL durable operation reconciliation/restart/retry contracts pass |
| FR-013 | Shared actionable failure/result validation and production stdio tests |
| FR-014 | Both format enums/limitations in discovery; Mermaid saved-source parity |
| FR-015 | Saved endpoint only, empty overrides, required-member/reference/limit validation |
| FR-016 | Exact active descendant/ADR ZIP scope at all levels; relocated offline browser links |
| FR-017 | Readback-verified real files/hash and explicit deployment declaration; actual agent attachment open |
| FR-018 | Migration/archive/identity contracts and saved-editor MCP cases; full browser gate has failures |
| FR-019 | README/Docker/quickstart setup and workflow examples; real-client setup execution open |
| FR-020 | Stored instructions treated as data, strict inputs, byte limits and no partial success |
| FR-021 | Real PostgreSQL one-checkpoint approval/recovery/restart/consumption contracts pass |
| FR-022 | Deterministic/protected geometry contracts and three-level authoring cases |

| Criterion | Status |
|-----------|--------|
| SC-001 | Automated 100-diagram discovery verified; real-client exercise open |
| SC-002 | OPEN: qualifying connected local agent workflow unavailable |
| SC-003 | Automated three-level authoring/geometry covered; real-client ten-minute timing OPEN |
| SC-004 | Automated identity, retry, reopen and ADR cases pass, including real PostgreSQL chat contracts |
| SC-005 | Automated stale/invalid/approval/recovery cases pass; real human acceptance and full browser gate OPEN |
| SC-006 | Saved-format parity and actual offline packages verified at every level; real-agent presentation OPEN |
| SC-007 | PASS in the recorded real PostgreSQL/Node 24 environment: all 13 p95 targets, 20 samples each, zero errors |
| SC-008 | Automated failure/limit/instruction/delivery cases pass; real-client delivery OPEN |

## Constitution review

I–II: stable domain UUIDs, links and first-class ADR contents are retained. III:
bounded validated exports, exclusive verified delivery and existing exact-impact
approval/recovery are preserved; actual human acceptance remains open. IV: shared,
HTTP, production MCP, persistence and browser boundaries have executable coverage;
failed/unavailable gates are explicit. V: existing renderer/navigation are reused,
keyboard offline journeys pass and no account, hosted transport, new format,
general history or chat ADR authoring was introduced. No constitution exception.
