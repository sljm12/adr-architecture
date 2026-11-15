# Data Model: MCP Diagram Server

## Authoritative artifacts

Keep existing diagrams, components, relationships, groups/members, ADRs and ADR component/relationship links. Stable IDs remain UUIDs. MCP level `system-context` maps to domain `kind: general`; the other levels map directly. Parent, owner and scope come from existing services, never names.

Supporting occurrences have local UUIDs/layout and existing immediate source references. Inspection also resolves canonical source UUID and owning diagram. Source-owned details cannot be overwritten locally. Canonical-child uniqueness includes trashed children, which produce `RESTORE_REQUIRED` rather than replacement.

## StateToken (derived)

Opaque SHA-256 of canonical selected persisted rows, deletion revision, confirmation epoch, local ADR/link rows and resolved owner/source metadata. Sort identified collections by UUID and object keys consistently; serialize bigint counters as decimal strings and normalize UUIDs. Exclude transient read/capture timestamps. Preserve meaningful ordering such as edit order.

Read content and token in one coordinated transaction. Token changes after selected saved writes, including save-and-revert, ADR/link writes and archive replacement; relevant ancestor/source changes also invalidate it. Existing epoch tombstones prevent imported old revisions resurrecting tokens. Independently revalidate dependencies under lock.

Expose token in inspection/results and HTTP ETag, outside `DiagramDocument`. Browser saved baseline stores it separately from draft content. Optional legacy REST `If-Match` checks and mandatory MCP preconditions compare the same state.

The same baseline is shared by diagram and ADR browser writes. Successful ADR create/update/link/delete responses return a resulting diagram ETag after checking the supplied previous baseline in their transaction; deletion retains a 204 body. Advance the client baseline only for its matching conditional response, never by blindly fetching a new token after a write. This avoids false self-conflicts and prevents blessing another client's concurrent changes.

## Discovery and inspection pages

| Field | Meaning |
|-------|---------|
| `items` / `records` | Summary items or typed component/relationship/group/ADR/source/hierarchy records |
| `diagramId`, `stateToken` | Inspection target and saved snapshot |
| `savedState` | Always true |
| `counts` | Complete counts by type |
| `nextCursor` | Opaque continuation or null |
| `complete` | True only if there is no continuation |

First inspection page includes header, boundary, owner/parent and permitted level operations. Full artifact details remain available across pages. Cursors bind filter/target, ordering, offset and snapshot fingerprint; changed sources return `CURSOR_STALE`. Lists sort normalized name then UUID. Empty/whitespace filters mean all active diagrams; other filters are case-insensitive substrings. Unknown/inactive targets are errors, not empty diagrams.

## DiagramChangeRequest (transient)

Fields: request UUID, selected diagram UUID, required expected state token, ordered edits (maximum 100), `rearrange` (default false). Operations are specified in [contracts/mcp-tools.md](contracts/mcp-tools.md). Reject unknown fields. Client supplies UUIDs for new elements/relationships/groups so references can point to existing or earlier-added IDs. Backend generates diagram IDs, timestamps, immutable scope and owner-derived child names.

Validation errors identify edit index and field path. Batches target one diagram and end in a fully valid document. Ordered internal steps remain inside the transaction and retain service dependency checks. No raw full-document overwrite, parent/kind/source/role changes or ADR writes.

## DestructiveImpact (transient)

Fields: diagram UUID, expected state token, normalized command digest, impact token, exact affected/removed IDs and old values, relationship/membership effects, dependency blockers and checkpoint availability. Clearing/replacing existing content, endpoint retargeting, reclassification, membership removal and artifact removal require human approval. Pure name/layout changes and additions do not discard content. Recovery has its own inverse-impact preview bound to checkpoint identity.

Token binds the full normalized request and saved state. Preview changes no artifacts/checkpoints. Approval is scoped to one adapter invocation and exact impact. Commit recomputes impact under lock. A tool argument, artifact text or prior canceled approval is not human authorization.

## chat_operation_results (new durable table)

| Column | Shape / constraint |
|--------|--------------------|
| `request_id` | UUID primary key |
| `operation` | create, open-child, edit or recover |
| `input_digest` | SHA-256 normalized semantic input; includes expected state, edits and rearrangement; excludes transient human-response envelope |
| `diagram_id` | Result target UUID; no cascading FK, so historical results survive purge |
| `result` | Validated, versioned JSONB success: target/token, affected IDs, created flag and summary; no credentials/stack traces |
| `created_at` | Commit timestamp |

Reserve and complete within the artifact transaction. Uncommitted reservations are invisible and cannot survive as stuck pending rows. Database uniqueness arbitrates same-key races; reread the winner or restart after rollback, never query an aborted PostgreSQL transaction. Memory repositories need equivalent arbitration/rollback.

Identical committed retries return the original result even after later target changes; inspect again for current state. Changed semantic input under that key returns `REQUEST_ID_REUSED`. Failed/canceled transactions have no committed result. Status reports committed, not-recorded or transport-level unknown. Not-recorded permits retry with the same request ID; it does not prove no transaction is in flight. Keep results for this release; pruning needs an explicit future retry-retention contract.

## chat_recovery_checkpoints (new durable table)

| Column | Shape / constraint |
|--------|--------------------|
| `diagram_id` | UUID primary key, target FK with permanent-purge cleanup |
| `checkpoint_id` | Unique UUID |
| `destructive_request_id` | Successful destructive request UUID |
| `schema_version` | Initially 1, validate before use |
| `before_snapshot` | JSONB selected raw diagram/component/relationship/group/member rows, original IDs/creation metadata, ADR/link reference evidence |
| `expected_after_token` | Saved post-destructive state token |
| `created_at` | Timestamp |

Snapshot contains selected restorable content and reference evidence, not a multi-diagram archive. Recovery restores those artifact fields/identities; ADR text/lifecycle/links must still match evidence and are not rewritten. Linked-artifact removal remains blocked, so chat cannot delete an artifact requiring ADR reconstruction. Do not persist browser state or accept caller-written snapshots.

| Current state | Event | Result |
|---------------|-------|--------|
| Absent | Successful destructive edit | Available checkpoint |
| Available/ineligible | Successful destructive edit | Atomically replace with this edit's pre-state |
| Available | Ordinary save or relevant ADR/source/archive change | Retain row; token/dependencies make recovery ineligible |
| Available | Confirmed valid recovery | Restore, consume row, save recovery request result |
| Any | Canceled/stale/conflicting/invalid recovery | No changes |
| Any | API/adapter restart | Preserve durable state |
| Any | Target purged through existing workflow | Remove checkpoint, retain historical operation result |

Eligibility is derived, not a stored mutable boolean. Recovery advances normal revisions/current modification timestamps; never restore old concurrency counters or epochs. Original creation metadata and stable IDs remain. A lost recovery response is reconciled by request ID rather than replaying a consumed checkpoint.

## ExportArtifact (host output)

Fields: selected diagram UUID, format (`mermaid` or `html-zip`), saved capture timestamp, suggested filename, MIME type, bytes, SHA-256, and for files absolute host path/file URI. Mermaid includes source. HTML scope is selected active diagram and exactly its active descendants; ancestors only supply context.

Adapter owns configured output directory. Tool arguments cannot choose paths. Exclusive random-suffixed writes prevent overwriting; verify bytes/hash and clean only this invocation's incomplete file. Complete files remain after adapter restart. Client/user access to the same host directory is a prerequisite, not assumed from a remote server path.

## Compatibility

Migration 0010 adds only operational tables/indexes. Artifact UUIDs and archive schema remain unchanged; archive transfer excludes operational tables. Update Drizzle schema, transaction-scoped repositories, memory rollback, test migration lists, shared exports and contracts together. Validate a populated 0009 database including old unclassified Context elements, duplicate names, ADR/source links and trashed descendants.
