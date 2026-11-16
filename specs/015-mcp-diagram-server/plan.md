# Implementation Plan: MCP Diagram Server

**Branch**: `main` | **Feature selector**: `015-mcp-diagram-server` | **Date**: 2026-11-15 | **Spec**: [spec.md](spec.md)

**Input**: `specs/015-mcp-diagram-server/spec.md`. Setup resolves this directory through `.specify/feature.json`; its `BRANCH` output is the feature selector, not the checked-out Git branch. No branch hook is configured.

## Summary

Provide a local stdio MCP executable that lets a compatible coding agent discover, inspect, create, edit, recover, and export saved diagrams at all three existing C4 levels. Keep PostgreSQL and existing backend services authoritative. Add explicit single-diagram command orchestration, durable retry results, one destructive-edit checkpoint per diagram, and state-bound human confirmation. Reuse domain validation, canonical-child services, graph transactions, Mermaid export, and aggregate HTML packaging.

## Technical Context

**Language/Version**: TypeScript 5.8-compatible project configuration; Node.js 24 runtime matching the production API bundle.

**Primary Dependencies**: Existing Fastify 5, Zod 3.25, Drizzle ORM 0.44, PostgreSQL driver and JSZip 3.10. Add only official `@modelcontextprotocol/sdk` stable v1, pinning the tested version (research used 1.32.2). React 19/Zustand 5 changes only carry saved-state preconditions in existing browser flows.

**Storage**: Existing PostgreSQL plus additive `0010_mcp_diagram_server.sql` for operation results and checkpoints. Reuse deletion revisions and confirmation epochs. Local export files are delivered outputs, not authoritative storage.

**Testing**: Vitest domain, schema, REST/MCP contract and real PostgreSQL concurrency/migration tests; spawned stdio SDK client; Playwright editor interoperability and offline ZIP navigation; manual compatibility run in one local client.

**Target Platform**: Local Windows/macOS/Linux coding-agent host; existing development or Docker-backed API. Loopback access by default; adapter inherits no database credentials.

**Project Type**: Existing browser application and REST API with a small local MCP adapter. Keep root-managed dependencies/lockfile; no npm workspace conversion.

**Performance Goals**: SC-007: p95 ordinary list/inspect/edit under 3 seconds; exports under 30 seconds, excluding model generation/file transfer. Validate 100 diagrams, selected diagrams up to 100 elements/200 relationships. Unmeasured acceptance targets.

**Constraints**: Atomic single-diagram edits, UUID/reference integrity, explicit human destructive approval, restart-safe idempotency and one checkpoint, protected newer saved work/positions, complete artifact delivery and explicit bounded results. Full-workflow clients need form elicitation and read/attachment access to the adapter's host export directory. Browser drafts stay outside chat.

**Scale/Scope**: Single user, three existing levels, Mermaid and interactive HTML ZIP. Limits and pagination are in [contracts/mcp-tools.md](contracts/mcp-tools.md). No unresolved technical clarifications remain; actual client compatibility is a release validation gate.

## Constitution Check

| Gate | Before research | After design / required evidence |
|------|-----------------|----------------------------------|
| I. Linked, versioned artifacts | PASS: reuse UUID domain/ownership | PASS: tokens, durable outcomes/checkpoint provenance; tests preserve artifact and ADR/link identities |
| II. First-class ADRs | PASS: inspect/export ADRs | PASS: no chat ADR writes; reference checks preserve lifecycle, text, replacement references and links |
| III. Protect data | PASS: confirmation/recovery required | PASS: human elicitation, exact impact, atomic checkpoint/restore, freshness checks, complete export; real-client consent/delivery must pass before release |
| IV. Boundary verification | PASS: contract/persistence/export checks identified | PASS: matrix below includes migrations, concurrency, retries, source links, invalid batches, geometry and actual ZIP bytes |
| V. Simplicity/accessibility | PASS: reuse services/adapters | PASS: one dependency, no new renderer/listener/history browser; readable keyboard-operable host approval; existing browser feedback follows `DESIGN.md` |

No constitution exceptions. Design gates pass; implementation and release checks are future work.

## Project Structure

### Documentation (this feature)

```text
specs/015-mcp-diagram-server/
  spec.md
  plan.md
  research.md
  data-model.md
  quickstart.md
  contracts/
    mcp-tools.md
    backend.openapi.json
```

`tasks.md` belongs to the subsequent `$speckit-tasks` workflow.

### Source Code (repository root)

```text
mcp/                                  # new adapter, root-managed dependencies
  package.json
  tsconfig.json
  src/{main,server,api-client,export}.ts
  tests/
backend/
  drizzle/0010_mcp_diagram_server.sql
  src/api/chat-diagram-routes.ts
  src/services/chat-diagram-service.ts
  src/persistence/chat-repository.ts
  src/api/{app,diagram-routes,recovery-routes,adr-routes}.ts
  src/api/{container-diagram-routes,component-diagram-routes}.ts
  src/persistence/{schema,graph-transaction,diagram-repository}.ts
  src/services/{diagram-service,adr-service}.ts
  tests/{contract,persistence}/
shared/
  src/chat/{types,validation}.ts
  src/domain/chat-layout.ts
  src/index.ts
  tests/
frontend/
  src/api/{diagram-client,adr-client}.ts
  src/state/{diagram-store,adr-store}.ts
  tests/
e2e/tests/
```

**Structure Decision**: MCP transport/filesystem concerns stay outside domain/backend services. Command validation and geometry stay independent of React Flow. These are implementation locations, not source files created by planning. Root scripts/TypeScript references/build, fixtures, README and Docker guidance must include the adapter/migration; no new Compose service.

## Phase 0: Research outcome

[research.md](research.md) records decisions, alternatives and current SDK references. Independent research inspected mutation/transaction and export pipelines.

- Existing graph transactions and revision/epoch counters can enforce freshness without another artifact revision field.
- Full-document save cannot perform ordered dependency removals or atomic create-plus-populate alone.
- Form elicitation supplies human approval; model-provided confirmation flags do not.
- Aggregate HTML packaging runs in Node; the CLI's single-diagram ZIP omits required descendants.
- Existing layout fitting can move supporting occurrences; protect saved positions explicitly.

## Phase 1: Design

### Boundary and commands

Translate discovered tools into validated REST requests. Inputs use explicit UUIDs and named edit operations, not guessed names, raw editor state, arbitrary JSON patch or caller timestamps. Clients supply UUIDs for new artifacts so same-request references work; backend generates diagram/checkpoint IDs. Context creation plus initial content is atomic. Child open/create is separate from population; opening an existing child never unexpectedly applies initial content.

`ChatDiagramService` reads saved content, resolved source/owner context and ADR references under graph coordination; validates expected state and all edits; resolves geometry; computes destructive impact; and applies ordered service-level writes. Reject attempts to overwrite source-owned fields with the owning diagram identified. Ordinary edits cannot change kind, parent, owner, role, source identity or ADR data.

### Transactions, confirmation and retry

First look up a committed request result. Otherwise acquire graph coordination (collection coordination for new roots), reserve the request key transactionally, recheck freshness/impact/dependencies, apply edits through transaction-scoped services, upsert any checkpoint, capture final token, persist result, and commit. Identical committed retries return before checking now-obsolete approval/state. Database uniqueness and rollback must handle concurrent identical creation without duplicates or querying an aborted transaction.

For destructive edits: preview -> full impact in host elicitation -> explicit human acceptance -> commit same payload/impact token. Hold no database lock while waiting for the human. Recompute impact after locking; changed state rejects approval. Cancellation changes nothing. Blocked previews explain dependencies rather than invite ineffective confirmation. Content-discarding field replacement, endpoint retargeting, reclassification and membership removal also require approval; pure rename/layout edits preserve content.

Recovery follows a distinct preview/approval flow. Under lock, compare the checkpoint's expected post-edit token, revalidate references/dependencies, restore only selected content with original IDs, advance normal write provenance, consume checkpoint, and store recovery result atomically. Never rewind counters or replace ADR text/children/ancestors. Ordinary writes retain the row but invalidate eligibility; only another successful destructive chat edit replaces it.

### Browser and existing REST callers

Saved document GET/mutation responses expose ETag. Add optional `If-Match` to existing save/removal routes, checked under the same write lock. Updated browser flows carry the saved token outside `DiagramDocument`, send it for saved edits/removals, and retain drafts with a reload/reconcile message on conflict. Load, create, child open, save, removal and restore responses refresh the baseline only from their successful saved response; preserve edits made locally while a save is in flight.

Keep response bodies and legacy no-header REST behavior compatible. MCP tokens are mandatory. Existing ADR, trash/recovery, child and archive writers must invalidate relevant inspections/checkpoints through counters and snapshot values even when they do not use new tools. Test archive replacement and save-and-revert, not just chat writers.

ADR editing in the same browser also changes this token. Add optional graph-locked `If-Match` to existing ADR create/update/component-link/relationship-link/delete writes and return the resulting diagram ETag, including on 204 deletion. The updated ADR client uses the shared saved baseline and advances it only after a successful write against that exact baseline. Chain multi-call ADR saves with each returned token; preserve existing per-call success/failure behavior. Do not refresh the baseline with an unconditional later GET, which could silently bless a concurrent chat edit. Test ordinary ADR editing followed by diagram save, as well as a competing chat edit between ADR save steps. Component removal's conditional check belongs in `recovery-routes.ts`; include canonical-child and restore response headers in their actual existing route modules.

### Layout and export

Place omitted positions deterministically with existing sizes and boundary/group helpers. Reject invalid explicit geometry; preserve saved positions unless `rearrange: true`. Trial geometry stays in memory until a validated result exists. Fail atomically when fitting requires moving protected elements.

Mermaid returns existing saved source inline. HTML gathers the active subtree in one backend snapshot, builds the aggregate package locally with no browser overrides, and writes a verified complete file in the configured host directory. A compatible client must read/present actual bytes; inaccessible paths are errors. No arbitrary output directories or overwriting files.

### Migration and compatibility

Add only request-result/checkpoint tables. Do not change artifact identities, old migrations or archive format. Exclude operational metadata from portable archives; changed imports invalidate tokens via existing epochs. Purging a target cleans its checkpoint; historical results remain replayable without recreating purged artifacts. Extend PostgreSQL fixture migration lists and memory transaction rollback to include new operational state.

Migrations remain manual. Bundle the adapter as Node ESM with existing esbuild and TypeScript checks; add `npm run mcp` for development and adapter build/reference integration. Production clients run `node <absolute-repo-path>/mcp/build/main.mjs`. Shutdown closes adapter resources without stopping the API.

## Validation and requirement coverage

| Requirements / criteria | Required evidence |
|-------------------------|-------------------|
| FR-001–003, 019–020; SC-001–002 | Tool schemas/metadata; all pages of 100 active diagrams plus trash/duplicate names; whitespace filter; full paged inspection; malformed/inactive targets; real client; stored instruction text treated as data |
| FR-004–009, 018; SC-003–004 | Atomic Context create/populate; canonical children/source resolution; permitted edits at each level; source-owned-field errors; ADR retention; late-invalid rollback; ordered removal; editor reload |
| FR-010–013, 021; SC-004–005, 008 | PostgreSQL retries/races/restarts; changed-input key conflict; all-writer freshness; exact-impact human acceptance/cancel/missing capability; durable checkpoint/recovery/consumption; newer changes/dependencies block restore |
| FR-022; SC-003 | Actual-size rectangle checks; enclosure/clearance/groups; preserved saved positions; deterministic additions; rearrangement; unsatisfiable placement rollback |
| FR-014–017; SC-006, 008 | Mermaid parity; exact active subtree ZIP entry/membership; ADR/offline navigation; saved scope; broken refs/empty-export rules; client-readable bytes/hash; permission/size/incomplete-write failures |
| Artifact boundaries | Additive migration from populated 0009; fixtures/contracts; lint/build; focused tests; real PostgreSQL and Playwright |
| SC-007 | Spec-sized workload, p95 and failures/environment recorded; persistence included; no measured-performance claim until executed |

[quickstart.md](quickstart.md) supplies validation stages. Planning checks document links, JSON, feature selection and repository lint; unimplemented scenarios are not reported as passed.

## Implementation status (2026-11-16)

Phases 1–6 are implemented, including saved Mermaid/aggregate HTML ZIP exports and
verified exclusive host delivery. Phase 7 discovery/contracts and automated checks
are implemented; [validation.md](validation.md) records exact executed results and
open release gates. A qualifying real local client's human approval/cancel, file
presentation and timed ten-minute workflow are unavailable. The full browser suite
also has seven explicit failing cases, and the broad PostgreSQL suite has an
existing deletion-scale timeout. All 18 chat-specific PostgreSQL tests pass on
Node 24; the spec-sized workload meets every p95 target. This is not a full
release-acceptance claim.

ZIP setup additionally requires `ADR_DIAGRAM_EXPORT_ACCESS=shared-local-filesystem`
as an explicit deployment declaration, because MCP cannot discover client filesystem
read access. Actual reading/attachment still requires real-client validation.
Unicode Mermaid filenames use standard UTF-8 headers. Spec-sized measurements
identified repeated parent reads during source inspection; a transaction-local
source-document cache preserves freshness while removing those repeated reads.

## Complexity Tracking

No constitution violations. Two operational tables meet explicit restart-safe retry/checkpoint requirements; neither adds general revision history. One adapter and one SDK dependency implement local transport.

## Planning verification

On 2026-11-15, repository lint passed. Artifact checks passed for all six generated design files, local Markdown links/fences, whitespace, OpenAPI JSON/internal references and unique HTTP operation IDs/path parameters, active feature selection, and absence of unresolved template markers. No extension configuration exists, so before/after hooks were skipped. Independent mutation research review was incorporated. Runtime/client, migration, concurrency, layout and export acceptance checks remain for implementation; no application code or tasks were generated.
