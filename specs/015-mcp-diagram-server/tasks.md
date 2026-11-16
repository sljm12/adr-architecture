# Tasks: MCP Diagram Server

**Feature**: `015-mcp-diagram-server` | **Branch**: `main` | **Generated**: 2026-11-15

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [MCP tool contract](contracts/mcp-tools.md), [HTTP contract](contracts/backend.openapi.json), [quickstart.md](quickstart.md) and `.specify/memory/constitution.md`.

**Tests**: Included because the specification explicitly requires validation of persistence, client discovery/delivery, identity/reference integrity, stale/retry/confirmation/recovery behavior, geometry and exports. Write story contract tests first and verify they expose the missing behavior; run them after the implementation they cover. Opt-in PostgreSQL tests and real-client checks must actually execute before their acceptance tasks are completed.

**Organization**: Seven phases, one phase per user story in priority order. All tasks start unchecked; this document authorizes no claim that implementation or acceptance checks have already passed.

## Format and path conventions

Each checklist line has a sequential task ID, optional `[P]`, a required story label inside story phases, and exact repository-relative file paths. `[P]` marks work that can run alongside the other marked work in its stated phase after prerequisites; it does not bypass dependencies or permit concurrent edits to the same file. New paths below are intended implementation files. Use existing helpers rather than creating parallel domain or export implementations.

Keep `.specify/feature.json` on this feature. Preserve unrelated working-tree changes. No authentication, accounts, hosted transport, new export formats, general history or chat ADR authoring.

## Phase 1: Setup (Shared Infrastructure)

**Goal**: Add the local adapter to the existing root-managed TypeScript/build structure without creating npm workspaces or a new service.

- [X] T001 Create the adapter package and TypeScript project in `mcp/package.json` and `mcp/tsconfig.json`, following `cli/` conventions, and add its reference to root `tsconfig.json`; keep Node.js 24 and shared domain imports compatible with the planned ESM bundle.
- [X] T002 Add the tested stable v1 MCP SDK to root `package.json`/`package-lock.json`, verify compatibility with installed Zod 3, and add development `mcp` plus production `build:mcp` scripts producing `mcp/build/main.mjs`; include the adapter in the existing root build without adding another lockfile.

**Checkpoint**: Root dependency/build configuration is ready for the adapter; no new public transport or database credentials are introduced.

## Phase 2: Foundational (Blocking Prerequisites)

**Goal**: Establish shared command contracts, coherent saved-state tokens, bounded transport and the stdio lifecycle before exposing story handlers.

- [X] T003 Specify strict command/result validation in `shared/tests/chat-validation.test.ts` against `specs/015-mcp-diagram-server/contracts/mcp-tools.md` and `specs/015-mcp-diagram-server/contracts/backend.openapi.json`: UUIDs, all edit discriminants, immutable/unknown fields, level details, request counts, result/error shapes, cursors and approval fields excluded from public tool arguments.
- [X] T004 Implement the shared command/result types, schemas and fixed limits in `shared/src/chat/types.ts` and `shared/src/chat/validation.ts`, exporting them through `shared/src/index.ts`; reuse existing domain/ADR validators and preserve legacy Context artifact readability.
- [X] T005 Add behavior tests for coherent inspection tokens in `backend/tests/contract/chat-state.test.ts`: persisted content plus revision/epoch, ADR/link and resolved owner/source changes invalidate state, while repeated reads do not; use existing repository/graph fixtures.
- [X] T006 Implement coordinated saved-snapshot reading and canonical state-token derivation in `backend/src/services/chat-diagram-service.ts`, using `backend/src/persistence/graph-transaction.ts` and existing revision/epoch reads; include raw reference evidence, normalize UUIDs/counters, exclude transient read timestamps, and expose actionable typed failures.
- [X] T007 Implement configured REST access in `mcp/src/api-client.ts`: validate `ADR_DIAGRAM_API_URL` using existing CLI rules, bound streamed input/output bytes before parsing, validate responses with shared schemas, redact internal errors, and distinguish availability failures from unknown mutation outcomes; permit the separate documented HTML-source byte limit.
- [X] T008 Implement the server factory and executable lifecycle in `mcp/src/server.ts` and `mcp/src/main.ts`, using official SDK stdio, schema-driven tools/results, stderr diagnostics, negotiated capabilities and clean shutdown; add a reusable spawned-client harness in `mcp/tests/stdio-harness.ts` that asserts stdout stays valid protocol traffic.

**Checkpoint**: All foundational tasks must complete before story work. Artifact schemas, token derivation and transport rules are shared; no placeholder mutation handler may claim success.

**Phase 1–2 validation (2026-11-15, `feature/015-phase-1-2`)**: T001–T008 complete. Root `npm run build` (including the production MCP ESM bundle), `npm run lint`, and `git diff --check` passed. `vitest run shared/tests backend/tests/contract mcp/tests` passed 535 tests with one opt-in PostgreSQL test skipped. All 29 focused chat/MCP tests also passed on Node.js 24.22.3. The SDK 1.32.2 uses the installed Zod 3.25.76. Spawned production-bundle tests cover initialization, truthful empty discovery, EOF shutdown, stderr-only startup diagnostics and complete Unicode protocol frames. Story handlers, database integration and real-client workflow acceptance belong to later phases; no placeholder tools are registered. No extension hooks are configured.

## Phase 3: User Story 1 — Find and inspect architecture diagrams from chat (Priority: P1)

**Goal**: Deliver saved-state discovery and complete paginated inspection without changing artifacts.

**Independent test**: Against fixtures with 100 active diagrams, duplicate names, trash and a three-level hierarchy, a spawned/connected client lists every active ID, filters correctly, follows all inspection pages and distinguishes empty data from errors without opening the editor.

### Tests

- [X] T009 [P] [US1] Add REST read contracts in `backend/tests/contract/chat-discovery.test.ts` for all levels/hierarchy, stable ordering, case-insensitive and whitespace filters, pagination/completeness, stale cursors, full ADR/source/layout inspection, malformed/inactive IDs, empty diagrams and unchanged saved rows.
- [X] T010 [P] [US1] Add spawned stdio contracts in `mcp/tests/discovery.test.ts` for read-tool discovery/input-output schemas, required saved-state descriptions/limits, structured plus readable results, actionable failures, large pages, instruction-like/Unicode artifact content treated as data and clean stdout.

### Implementation and integration

- [X] T011 [US1] Implement active-summary filtering/pagination and state-bound typed inspection pages in `backend/src/services/chat-diagram-service.ts`; include header/boundary, exact counts, complete local ADR/link details, canonical child/source ownership and continuation, with explicit single-record/response limits.
- [X] T012 [US1] Create GET list/inspection routes in `backend/src/api/chat-diagram-routes.ts` and register the service in `backend/src/api/app.ts`; enforce path/query validation, coherent snapshots and shared error responses without changing existing REST bodies.
- [X] T013 [US1] Wire `list_diagrams` and `inspect_diagram` through `mcp/src/api-client.ts` and `mcp/src/server.ts`, including level/type/format explanations and read-only metadata; register only implemented handlers, and reserve the all-ten-tools discovery assertion for the final release gate.
- [X] T014 [US1] Document a runnable read-only local stdio setup and list/inspect example in `README.md`, including direct development and Docker `/api` base URLs, absolute executable paths, saved-state scope and connection/protocol failures; verify the story tests pass.

**Checkpoint**: US1 is a usable read-only MVP. It is not the complete mutation/export release; full capability-discovery coverage is checked again after all stories.

**Phase 3 validation (2026-11-15)**: T009–T014 complete. REST and spawned SDK client tests cover 100 active diagrams, duplicate/filtered names, Trash exclusion, hierarchy/owner metadata, all inspection pages, source/ADR freshness, byte-limited complete records, oversized-record errors, Unicode/instruction-like content and unchanged saved rows. Shared/backend contract/MCP regression suites passed 540 tests with one opt-in PostgreSQL test skipped; all 34 focused tests passed on Node.js 24.22.3. Root build and lint passed. The server advertises only the two implemented read tools. No extension hooks are configured; later-phase mutation/export and real-client release acceptance remain unchecked.

## Phase 4: User Story 2 — Create architecture at the right level (Priority: P1)

**Goal**: Create/populate Context diagrams, open canonical children, and populate child diagrams through atomic additive edits with durable retry outcomes and automatic placement.

**Independent test**: From the stdio client create a Context with identified elements/relationships/group, open its Container child with Application/Datastore content, then its Component child with two internal Components; use no coordinates, retry lost responses, and reopen all saved content in the existing editor.

### Tests

- [X] T015 [P] [US2] Add deterministic geometry tests in `shared/tests/chat-layout.test.ts` for omitted coordinates, actual/default sizes, Context groups, scoped internal/supporting placement, boundary clearance, stable request ordering and explicit invalid geometry; assert complete valid enclosure and non-overlapping bodies.
- [X] T016 [P] [US2] Add creation/additive-edit contracts in `backend/tests/contract/chat-create.test.ts` for atomic Context create/populate, stale source tokens, correct canonical child ownership/titles, eligible source-chain resolution, invalid/inactive owners, recoverable-child errors and late-invalid additive rollback.
- [X] T017 [P] [US2] Add opt-in PostgreSQL migration/retry contracts in `backend/tests/persistence/chat-create.test.ts` for upgrading populated 0009 data, concurrent same-key creation/opening, canonical-owner races, changed-payload key conflicts, lost responses/restarts, and rollback of both content and operational rows.

### Implementation and integration

- [X] T018 [US2] Add `backend/drizzle/0010_mcp_diagram_server.sql` and matching tables in `backend/src/persistence/schema.ts` for versioned committed operation results and one per-diagram recovery checkpoint; preserve artifact IDs/old migrations, clean checkpoints on target purge, retain historical results, and update `backend/tests/persistence/component-test-database.ts` plus other fixture migration lists that construct a latest-schema database.
- [X] T019 [US2] Implement transaction-scoped operation/checkpoint persistence in `backend/src/persistence/chat-repository.ts` and coordinate it through `backend/src/persistence/graph-transaction.ts`; provide PostgreSQL uniqueness/replay and equivalent in-memory reservation/rollback so no committed pending row, duplicate side effect or query in an aborted transaction is possible.
- [X] T020 [US2] Implement bounded deterministic placement in `shared/src/domain/chat-layout.ts` and export it through `shared/src/index.ts`; reuse existing sizes/group/container geometry, place omitted coordinates with 24-unit gaps, protect saved positions unless explicitly rearranged, and return actionable `LAYOUT_CONSTRAINT` rather than silently relocating protected elements.
- [X] T021 [US2] Implement the additive subset of ordered edits in `backend/src/services/chat-diagram-service.ts`: add internal elements, supporting occurrences, relationships and Context groups with client UUIDs; resolve source-owned details without copying ancestor ADRs/interactions, validate final domain content, compare mandatory expected state and record one saved result atomically.
- [X] T022 [US2] Implement Context creation plus all initial content in one collection transaction in `backend/src/services/chat-diagram-service.ts`; reserve the request key before artifact writes, return the committed replay before freshness checks, generate only diagram/timestamp metadata, and leave no empty/partial diagram on failure.
- [X] T023 [US2] Implement idempotent canonical child open/create in `backend/src/services/chat-diagram-service.ts` using `backend/src/services/container-context.ts` and existing `DiagramService` child operations; revalidate the inspected owner/source under graph coordination, preserve active/recoverable uniqueness and return the canonical child with its saved token and `created` flag.
- [X] T024 [US2] Expose Context creation, child open/create, additive edit commit and request-result lookup in `backend/src/api/chat-diagram-routes.ts`; validate path/body identity and shared schemas, enforce the 1 MiB/100-edit limits before writes, and distinguish committed from not-recorded outcomes.
- [X] T025 [US2] Wire `create_diagram`, `open_child_diagram`, additive `edit_diagram` and `get_operation_result` in `mcp/src/api-client.ts` and `mcp/src/server.ts`; retain request IDs across transport uncertainty, reconcile identical requests without duplicates, and report each completed diagram operation independently.
- [X] T026 [US2] Add the client-to-saved-editor workflow in `mcp/tests/create.test.ts` and `e2e/tests/mcp-create.spec.ts` using existing C4 fixtures; prove coordinate-free creation/population at all levels, stable UUIDs, canonical child reopen, unchanged parent content and persistence after restart, then run the story's focused suites.

**Checkpoint**: US2 can create the complete three-level hierarchy without US3: child population uses the additive edit subset delivered here. US3 extends the same service/tool with updates, approval and recovery.

**Phase 4 implementation/validation (2026-11-16)**: T015–T016 and T018–T025 implemented. Added deterministic protected placement, migration 0010, transaction-bound versioned operation results/checkpoint storage, additive creation/editing, canonical child opening, REST limits/errors and six implemented MCP tools. Collection coordination reserves mutation execution before artifact writes; identical replays return committed results before freshness checks. Memory tests cover concurrent requests and artifact/operational rollback, checkpoint purge cleanup and historical-result retention. Spawned stdio tests create all three levels, populate supporting occurrences, reopen canonical children and replay after adapter/API restart. The Playwright saved-editor workflow passed with the real HTTP API and memory repositories. Root build and lint passed; the full default suite passed 1,031 tests with 222 opt-in tests skipped, and the latest focused creation checks passed. Tests ran on the available Node.js 22.17.1 runtime; Node.js 24 remains the production requirement.

**Phase 4 acceptance completed (2026-11-16)**: T017 and T026 now pass against PostgreSQL 17.4 using isolated test schemas. Applied only pending migration `0010_mcp_diagram_server.sql` to the configured application's `public` schema in one transaction; before/after counts and content fingerprints verified that all existing architecture rows were unchanged (30 diagrams, 67 components, 42 relationships, 8 groups, 19 memberships, 28 ADRs, 18 component links, 12 relationship links and 4 confirmation epochs). PostgreSQL coverage now includes populated-0009 upgrade, same-key retries, different-key races for unopened owners, stale-token refusal, service recreation, checkpoint/artifact/result rollback, checkpoint purge cleanup and retained historical results. Corrected two workflow assertions to compare component UUID sets independently of repository row order. All 49 focused shared/REST/PostgreSQL/MCP tests passed on Node.js 24.22.3; the PostgreSQL-backed Playwright saved-editor workflow also passed on Node.js 24.22.3, including all three levels, reload and UUID preservation. The broader PostgreSQL persistence suite passed 299 tests on Node.js 22.17.1, with only the separately enabled `RUN_ARCHIVE_SCALE` performance test skipped; the two additional chat persistence cases passed in the final focused run. Lint and whitespace checks passed. No extension hooks are configured. All Phase 4 tasks are complete; later phases remain out of scope.

## Phase 5: User Story 3 — Modify saved diagrams at any supported level (Priority: P1)

**Goal**: Support all permitted edits, exact-impact human approval and one durable recoverable destructive edit while preserving newer work, source ownership and browser interoperability.

**Independent test**: On pre-saved fixtures at each level add/rename/revise/move elements and relationships, edit valid Context groups, and include supporting occurrences; cancel and then approve an eligible removal, restart the services, confirm recovery, and verify identities/ADRs. Reject stale, blocked or partially invalid requests without changes.

### Tests

- [X] T027 [P] [US3] Add edit/preview contracts in `backend/tests/contract/chat-edits.test.ts` for every update/removal/group operation, level rules, explicit source-owned-field rejection, immutable identity/scope, child-title synchronization, destructive field replacements and ordered dependency removal with late-failure rollback.
- [X] T028 [P] [US3] Add PostgreSQL recovery tests in `backend/tests/persistence/chat-recovery.test.ts` for atomic edit/checkpoint/result writes, replacement only on successful destructive edits, restart durability, consumed-checkpoint retries, current reference/identity conflicts, later saved work and failed recovery leaving all rows unchanged.
- [X] T029 [P] [US3] Add spawned-client approval/retry contracts in `mcp/tests/confirmation.test.ts` for exact edit/recovery impact, accept/decline/cancel/timeout/disconnect, absent form capability, changed target while awaiting approval, injected artifact instructions, forged confirmation arguments and committed retries requiring no second approval.
- [X] T030 [P] [US3] Add browser state/client tests in `frontend/tests/mcp-save-conflicts.test.ts` for separate saved tokens, retained/in-flight drafts, token-bearing load/create/child/save/remove/restore responses, conditional ADR/link writes including 204 deletion, same-browser ADR saves without false conflicts, and a chat race between ADR save steps.

### Implementation and integration

- [X] T031 [US3] Extend ordered edit application in `backend/src/services/chat-diagram-service.ts` using transaction-scoped `backend/src/services/diagram-service.ts` for field/type/technology/size/position/relationship/group updates and removals; preserve UUIDs/unrelated rows, reject local source-owned changes with owner guidance, and retain ADR/source/active-or-recoverable-child blockers.
- [X] T032 [US3] Implement destructive classification and exact-impact preview in `backend/src/services/chat-diagram-service.ts`; include removed/replaced values, IDs, endpoint/membership/reference effects and blockers, bind token to the normalized request/current state, and never persist a checkpoint during preview.
- [X] T033 [US3] Implement approved destructive commit in `backend/src/services/chat-diagram-service.ts` and `backend/src/persistence/chat-repository.ts`: recheck state/impact/dependencies under lock, apply ordered edits, atomically replace only this diagram's raw pre-edit checkpoint and save its post-token/result; ordinary edits retain any old checkpoint without making it eligible again.
- [X] T034 [US3] Implement checkpoint inspection and recovery-impact preview in `backend/src/services/chat-diagram-service.ts`; distinguish absent/available/ineligible, validate snapshot schema/provenance and current reference evidence, bind approval to checkpoint/current state, and reject later work or new blockers without writing.
- [X] T035 [US3] Implement confirmed restoration in `backend/src/services/chat-diagram-service.ts` and `backend/src/persistence/chat-repository.ts`: restore only the selected diagram's permitted content with original identities/creation metadata, retain ADR text/lifecycle/links and children/ancestors, advance current counters/timestamps, consume checkpoint and record the idempotent recovery result in one transaction.
- [X] T036 [US3] Finish edit preview/commit and recovery inspect/preview/commit in `backend/src/api/chat-diagram-routes.ts`, including conditional approval requirements, target/request/checkpoint binding, unchanged-content failures and shared actionable errors matching the HTTP contract.
- [X] T037 [US3] Implement host-mediated form elicitation in `mcp/src/server.ts` for destructive edit and recovery: show full impact as data, accept only explicit human `accept` plus `confirm: true` with no affirmative default, hold no DB lock while waiting and never accept approval from tool inputs or stored text; cancellation commits nothing.
- [X] T038 [US3] Complete `preview_diagram_edit`, full `edit_diagram`, `inspect_diagram_recovery` and `recover_diagram` in `mcp/src/server.ts` and `mcp/src/api-client.ts`; perform committed-result reconciliation before obsolete token/capability/approval checks and report unknown outcomes without inventing rollback.
- [X] T039 [US3] Add optional graph-locked `If-Match` handling in `backend/src/services/diagram-service.ts` and existing `backend/src/api/diagram-routes.ts`/`backend/src/api/recovery-routes.ts`; emit matching saved-state ETags on load/create/save/component-or-relationship removal/restore and `backend/src/api/container-diagram-routes.ts`/`backend/src/api/component-diagram-routes.ts` child responses, preserving legacy bodies and no-header behavior.
- [X] T040 [US3] Add optional `If-Match` checks inside existing ADR graph writes in `backend/src/services/adr-service.ts` and return resulting diagram ETags from create/update/component-link/relationship-link/delete in `backend/src/api/adr-routes.ts`, including unchanged 204 deletion bodies; never refresh state through an unrelated later read.
- [X] T041 [US3] Carry saved baseline tokens outside the domain document in `frontend/src/api/diagram-client.ts` and `frontend/src/state/diagram-store.ts`; send conditional save/removal requests, update baselines only from matching successful saved responses, retain unsaved/in-flight edits on conflict and use existing accessible status feedback consistent with `DESIGN.md`.
- [X] T042 [US3] Share that exact baseline with `frontend/src/api/adr-client.ts` and `frontend/src/state/adr-store.ts`; chain each successful conditional ADR/link response token, including delete, while preserving existing per-call save behavior and drafts; an intervening chat change must fail the next write instead of being blessed by an unconditional GET.
- [X] T043 [US3] Add real PostgreSQL stale-state coverage in `backend/tests/persistence/chat-state-conflicts.test.ts` for browser/ADR/link saves, save-and-revert, owner/source hydration, canonical child changes, trash/restore/purge and archive replacement with older revisions; verify edits/checkpoints cannot overwrite newer saved content and counters are never rewound.
- [X] T044 [US3] Integrate checkpoint cleanup with existing permanent purge in `backend/src/persistence/diagram-repository.ts` and add `backend/tests/persistence/chat-archive-recovery.test.ts` proving changed archive imports invalidate recovery, operational tables are excluded from portable archives, and historical request results replay without recreating purged targets.
- [X] T045 [US3] Add saved-editor integration in `e2e/tests/mcp-edit-recovery.spec.ts` for all levels: UUID/ADR lifecycle and link preservation, owner-derived child titles with unchanged child content, ordered dependency removals, real persisted recovery, browser draft conflicts and same-browser ADR-to-diagram saves; run focused backend/MCP/frontend suites.
- [X] T046 [US3] Add service-boundary geometry cases in `backend/tests/contract/chat-layout.test.ts` for additions around fixed existing elements/supporting occurrences/groups, changing sizes, explicit rearrangement and an unsatisfiable protected-position fixture; assert pairwise body non-overlap, valid enclosure/clearance and atomic failure without moving saved positions.

**Phase 5 implementation and validation (2026-11-16)**: T027–T046 complete. Ordered edits now cover every permitted element/relationship/Context-group update and removal, immutable scope/source rules, canonical source-owner guidance, deterministic protected geometry and child-title derivation. Read-only previews show exact values and dependency evidence; destructive commits require state/request-bound human form acceptance and atomically save one raw pre-edit checkpoint with the durable result. Recovery validates current provenance, references and global UUID availability, restores original identities and creation precision without rewinding counters or rewriting ADRs/children, and consumes its checkpoint atomically. Failed commits/recoveries roll back artifacts, checkpoints and results. The adapter advertises nine implemented tools and reconciles committed retries before approval/capability checks; export remains a later-phase tool.

Browser load/create/child/save/removal/restore responses carry coherent ETags captured inside the write transaction. Diagram and ADR writes share a separate conditional saved baseline, including each step of ADR/link saves and 204 deletion. Conflicts preserve drafts and edits made during an in-flight save. REST bodies and no-header callers remain compatible. `README.md` documents the available editing/recovery flows; the recovery HTTP envelope permits omitted approval only for replay reconciliation, while new recovery still requires approval. Linux validation also exposed two test portability issues: MCP bundle fixtures now use esbuild's API, and legacy contract hash assertions normalize line endings before checking their existing CRLF fingerprint.

Validation used Node.js **24.22.3**. The focused feature/PostgreSQL/MCP/browser-state run passed **55 tests**; a subsequent affected-contract/recovery run passed **24 tests**, including the added microsecond timestamp/group-membership recovery case and injected failure after recovery writes/checkpoint consumption. The full default `npm test` run passed **1,053 tests**, with **238 opt-in tests skipped**; skipped tests are not counted as PostgreSQL evidence. Actual PostgreSQL tests used UUID-named isolated schemas for creation/retries, conditional writes, save-and-revert, owner hydration, child creation, trash/restore, older-revision archive replacement, identity conflicts, durable recovery, rollback, checkpoint replacement/cleanup and historical replay after purge. The PostgreSQL-backed Playwright run passed **3 workflows**: prior three-level creation, all-level edit/recovery across API/adapter restarts with ADR lifecycle/link preservation and owner-derived titles, and same-browser ADR saves followed by diagram saves plus chat-versus-draft conflicts. Root lint/build and whitespace checks passed. No application migrations or customer artifact rows were changed during this phase. `.specify/feature.json` points to spec 015. No extension hooks are configured.

**Checkpoint**: US3 passes destructive approval, durable recovery and browser safety checks together. Spawned SDK-client form tests cover acceptance, decline, cancel, host timeout/error, disconnect, missing capability, stale approval, instruction-like artifact data and forged tool arguments. Actual human form support in a real coding agent remains the Phase 7 release check; Phase 6 exports and Phase 7 acceptance remain unchecked.

## Phase 6: User Story 4 — Export architecture from chat (Priority: P2)

**Goal**: Deliver usable saved Mermaid source and complete offline hierarchy ZIPs through the configured local client.

**Independent test**: Export pre-saved fixtures at each level through a compatible local client, read Mermaid source, obtain actual ZIP bytes, relocate/extract the package and browse all included diagram/ADR links offline; compare exact scope/content with existing saved-state export.

### Tests

- [X] T047 [P] [US4] Add export contracts in `mcp/tests/export.test.ts` for Mermaid parity, hierarchy ZIP entry/membership and local ADRs, saved-only scope, empty/unsupported/broken-reference errors, source/render/ZIP limits and no partial success.
- [X] T048 [P] [US4] Add offline acceptance cases in `e2e/tests/mcp-export.spec.ts` using existing `e2e/tests/html-package-fixtures.ts` and package navigation/portability patterns; verify exact active descendants at all entry levels, no ancestor/sibling/trashed destinations, relocated files, escaped Unicode/markup and working ADR/diagram links with network blocked.

### Implementation and integration

- [X] T049 [US4] Add bounded saved Mermaid and aggregate HTML-source retrieval to `mcp/src/api-client.ts` using existing backend export endpoints, validating source/capture identity and the separate 32 MiB source limit; retain specific existing export failures and never read/save browser drafts.
- [X] T050 [US4] Implement export assembly in `mcp/src/export.ts` using existing Mermaid output, `shared/src/export/html-package.ts` aggregate builder with `overrides: {}` and installed JSZip Node buffers; enforce rendered-byte/ZIP limits and all-member validation without reusing the CLI's single-diagram package scope or adding a renderer.
- [X] T051 [US4] Implement safe host delivery in `mcp/src/export.ts`: validate configured absolute `ADR_DIAGRAM_EXPORT_DIR`, contain sanitized random-suffixed filenames, create exclusively, verify completed bytes/SHA-256, return usable file metadata and clean only this invocation's incomplete output on error; never overwrite user files or report inaccessible remote/container paths as delivered.
- [X] T052 [US4] Register `export_diagram` in `mcp/src/server.ts` with source/file results, suggested filename/MIME, saved-state/entry-scope/format limitations and explicit delivery failure handling; require the configured same-filesystem client arrangement for ZIP delivery and return Mermaid source inline.
- [X] T053 [US4] Add actual filesystem/delivery tests in `mcp/tests/export-delivery.test.ts` for client-readable bytes/hash, no overwrite/path escape, invalid/unwritable output directory, interrupted write cleanup, unsupported client arrangement and no completed-export claim on failure; exercise the production bundle rather than only mocks.
- [X] T054 [US4] Complete `README.md`, `docs/docker.md` and `specs/015-mcp-diagram-server/quickstart.md` with manual migration/upgrade, absolute local client configuration, list-inspect-create-edit-recover-export examples, consent/saved-state/retry/limit/connection guidance and verified host file delivery; ignore the configured example `.local-exports/` directory in `.gitignore` without adding a Docker/MCP listener.

**Checkpoint**: Both formats match existing saved export semantics; final acceptance still requires the connected human client to read/attach the actual local file.

**Phase 6 validation (2026-11-16)**: T047–T054 complete. Production stdio tests
verify inline saved Mermaid, UTF-8 filenames, exact active hierarchy ZIP scope,
local ADRs, byte limits, verified actual file bytes/hash, exclusive contained names,
unavailable delivery and partial-write cleanup. The Node 24 offline browser test
passed at every entry level, including relocated packages, escaped Unicode/markup,
keyboard ADR links and exclusion of an actual unsaved browser draft. ZIP delivery
requires the explicit shared-filesystem setting documented in README/quickstart.

## Phase 7: Polish & Cross-Cutting Concerns

**Goal**: Prove full-contract coverage and record actual implementation acceptance evidence without expanding product scope.

- [X] T055 [P] Extend `mcp/tests/discovery.test.ts` and `backend/tests/contract/openapi.test.ts` to cover all ten tool names/schemas/metadata, the nineteen HTTP operations in `specs/015-mcp-diagram-server/contracts/backend.openapi.json`, strict shared-schema agreement, limits, mutation hints and approval exclusion; update contracts only for justified final implementation details.
- [ ] T056 [P] Execute the complete connected-client scenarios from `specs/015-mcp-diagram-server/quickstart.md` in one real local coding agent and record its name/version/OS/configuration in `specs/015-mcp-diagram-server/validation.md`; capture discovery, actual human approval/cancel, keyboard-accessible feedback, server restart/recovery and client-read/attached ZIP bytes. Record unsupported/missing capabilities as failed or unavailable, not passed.
- [X] T057 Add an explicitly invoked spec-sized workload in `mcp/tests/performance.test.ts` using 100 active diagrams and selected 100-element/200-relationship fixtures; verify completed persistence/results/bytes, measure list/inspection paging, edits and both exports including real backend work, and record sample counts, p95, cold/warm environment and failures against 3-second/30-second targets in `specs/015-mcp-diagram-server/validation.md`.
- [X] T058 Run focused feature suites followed by `npm run lint`, `npm run build` and `npm test`; smoke-test `mcp/build/main.mjs` as a spawned client executable and record exact outcomes in `specs/015-mcp-diagram-server/validation.md`, fixing introduced failures without unrelated refactoring.
- [ ] T059 Run the real PostgreSQL persistence/concurrency/migration suites with `RUN_POSTGRES_TESTS=1` and a disposable `DATABASE_URL`, then `npm run test:e2e` for saved-editor/offline exports; record executed, skipped and unavailable checks in `specs/015-mcp-diagram-server/validation.md`, never counting skipped opt-in tests as evidence.
- [X] T060 Reconcile all FR-001–FR-022 and SC-001–SC-008 with the evidence in `specs/015-mcp-diagram-server/validation.md`, including the ten-minute authoring workflow excluding model/install time; update final `specs/015-mcp-diagram-server/quickstart.md` and `plan.md` status, recheck constitution gates and keep `.specify/feature.json` pointing to spec 015. Leave incomplete acceptance checks explicitly open.

**Checkpoint**: Feature completion requires passing evidence for every required acceptance surface. No accounts, hosted chatbot transport, new formats, ADR authoring, general history or unrelated refactors.

**Phase 7 status (2026-11-16)**: T055, T057, T058 and T060 complete. All ten tool
schemas and nineteen HTTP operations are covered. Lint/build pass; final Node 24
Vitest run passed 1,063 tests with 239 opt-in skips. The real PostgreSQL workload
completed 20 samples for all thirteen operation/level groups with zero errors and
all p95 targets met; raw samples are in `performance.json`. T056 remains open for
actual human/client approval, attachment and timed workflow acceptance. T059
remains open because the full browser run reported 116 passed and seven failures.
The broad PostgreSQL run reported 314 passed, one existing deletion-scale timeout
and one separately gated archive-scale skip; all chat persistence suites passed.
All 18 chat-specific PostgreSQL tests also passed on Node 24 with zero skipped.
Exact database outcomes, failures and requirement/constitution reconciliation are
recorded in `validation.md`; no failed or unavailable acceptance is marked passed.

## Dependencies and execution order

```mermaid
flowchart LR
  S["Setup T001–T002"] --> F["Foundation T003–T008"]
  F --> U1["US1: discovery T009–T014"]
  U1 --> U2["US2: creation T015–T026"]
  U2 --> U3["US3: edits/recovery T027–T046"]
  U1 --> U4["US4: export T047–T054"]
  U3 --> G["Release checks T055–T060"]
  U4 --> G
```

Default execution follows task ID order. The graph shows the supported alternative: US4 can be developed after US1 against existing saved fixtures while mutation work proceeds, provided shared-file integrations are serialized.

| Work | Prerequisite / reason |
|------|-----------------------|
| All stories | T008 completes the shared schema, snapshot and transport foundation |
| US1 service/routes/tools | Write T009–T010, then implement T011–T013; T014 documents the verified read-only increment |
| US2 durable writes | T018 and T019 precede T021–T025; graph/collection locks and ledger writes must share one transaction |
| US2 child population | T021 provides additive edits before the US2 workflow test; no dependency on US3 updates/removal/recovery |
| US3 destructive tools | T032, T033, T034, T035, T036 and T037 must all be ready before enabling destructive/recovery behavior in T038 |
| US3 browser baseline | T039 and T040 precede T041/T042; complete both client paths before treating browser concurrency as verified |
| US4 | Needs US1 selection/inspection and existing export services, not US2/US3-generated content; T050 and T051 precede export tool/delivery acceptance |
| Release | All four stories complete before T055–T060; serialize tasks writing `validation.md`, and repeat a gate only after a relevant change/failure |

Tests use independently seeded saved fixtures at every level. They must not depend on another story's test having run or a prior natural-language conversation. Stop at checkpoints to validate the increment; a partial feature must not advertise unfinished handlers as successful capabilities.

### Parallel opportunities and per-story examples

- **US1**: T009 (`backend/tests/contract/chat-discovery.test.ts`) and T010 (`mcp/tests/discovery.test.ts`) can be authored together after foundation.
- **US2**: T015, T016 and T017 can be authored together in separate shared/contract/PostgreSQL test files. Their service integration waits for the migration, repository and layout tasks.
- **US3**: T027, T028, T029 and T030 can be authored together in separate files. Backend conditional ADR work (T040) can also be developed alongside frontend diagram work (T041) after agreeing the returned token shape, but their integration remains ordered.
- **US4**: T047 and T048 can be authored together. The standalone `mcp/src/export.ts` work can proceed alongside mutation-specific backend work once source contracts are fixed.
- **Final checks**: T055 and T056 use separate outputs and can run together after implementation settles. T057–T060 share `validation.md` and should be serialized.

There are **13 explicitly marked parallel tasks**. Do not run US2/US3/US4 edits to `mcp/src/server.ts` or `mcp/src/api-client.ts` concurrently, or split ownership of `chat-diagram-service.ts` while its transaction contract is changing.

## Requirement traceability

| Requirement | Primary tasks |
|-------------|---------------|
| FR-001 discover/invoke capabilities | T004, T008, T010, T013, T025, T038, T052, T055 |
| FR-002 complete active listing/filtering | T009, T011, T012, T013 |
| FR-003 full saved inspection/freshness | T005, T006, T009, T011, T043 |
| FR-004 atomic Context creation | T016, T018–T022, T024–T026 |
| FR-005 canonical Container/Component children | T016, T017, T023, T026 |
| FR-006 all permitted edits/groups/layout | T021, T027, T031, T038, T046 |
| FR-007 supporting occurrences/source ownership | T021, T027, T031, T045 |
| FR-008 stable IDs/ADRs/owner titles | T026, T031, T035, T045 |
| FR-009 single-diagram atomicity | T017, T019, T021, T022, T027, T033, T035 |
| FR-010 stale protection/browser drafts | T006, T021, T039–T043, T045 |
| FR-011 exact-impact human consent/recoverability | T029, T032, T033, T036–T038 |
| FR-012 durable retry/reconciliation | T017, T019, T024, T025, T028, T038 |
| FR-013 actionable outcomes/affected IDs | T004, T007, T012, T024, T036, T038 |
| FR-014 format discovery/Mermaid | T047, T049, T050, T052, T055 |
| FR-015 validated saved export | T047, T049, T050, T052 |
| FR-016 exact hierarchy/offline ADR package | T048, T050, T059 |
| FR-017 actual source/file delivery | T051, T052, T053, T056 |
| FR-018 saved compatibility/no new accounts | T018, T026, T031, T044, T045, T059 |
| FR-019 local setup/complete guided workflow | T008, T014, T054, T056 |
| FR-020 stored text as data/explicit limits | T004, T007, T010, T024, T029, T047, T049, T051 |
| FR-021 one restart-safe consumed checkpoint | T018, T019, T028, T033–T035, T043, T044 |
| FR-022 automatic/protected placement | T015, T020, T021, T026, T046 |

| Success criterion | Evidence tasks |
|-------------------|----------------|
| SC-001 100-diagram discovery | T009, T010, T056 |
| SC-002 documented real-client workflow | T054, T056 |
| SC-003 timed three-level workflow/geometry | T015, T026, T046, T056, T060 |
| SC-004 identity/retry/reopen integrity | T017, T026, T045 |
| SC-005 unchanged failures/durable recovery | T027–T029, T043, T044, T046, T059 |
| SC-006 export parity/offline links | T047, T048, T053, T056 |
| SC-007 p95 real-work targets | T057 |
| SC-008 honest failures/delivery/authority | T007, T029, T047, T053, T056 |

## Implementation strategy

1. **Read-only MVP**: Complete Setup/Foundation and US1 (T001–T014); validate list/inspect independently. Full mutation/export discovery remains a release requirement rather than a fake MVP handler.
2. **First authoring increment**: Complete US2 (T015–T026); deliver coordinate-free three-level creation and additive population with durable retry safety.
3. **Safe refinement increment**: Complete US3 (T027–T046) as one safety unit; updates/removals must not ship ahead of confirmation, durable checkpoint/recovery and browser baseline handling.
4. **Sharing increment**: Complete US4 (T047–T054); prove source/actual host-file delivery against pre-saved fixtures. This branch can start after US1 if shared-file integration is coordinated.
5. **Release evidence**: Complete T055–T060. Real-client approval/download, PostgreSQL concurrency, geometry, saved-editor and offline browsing evidence are required; no compilation-only substitute.

## Generation checks

Generated **60 tasks**: setup 2, foundation 6, US1 6, US2 12, US3 20, US4 8, final checks 6. Each task has one sequential unique ID, the required checkbox/story labels and concrete file paths. All 22 functional requirements and eight success criteria have task coverage. No extension configuration was present for before/after task hooks. Task generation does not execute the implementation, apply migrations or mark acceptance evidence passed.
