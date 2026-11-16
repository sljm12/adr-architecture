# MCP Tool Contract

## Connection and common behavior

Server: `adr-diagram`, local stdio only. Configure absolute executable/working directory; Node.js 24. `ADR_DIAGRAM_API_URL` defaults to `http://localhost:3000`; Docker setup uses `http://127.0.0.1:8080/api`. Reuse the CLI's HTTP(S) URL validation rules without coupling CLI command behavior into the adapter. Backend remains single-user and private by deployment configuration. No database credentials or public listener.

`ADR_DIAGRAM_EXPORT_DIR` is an explicitly configured absolute host directory, writable by the adapter and readable/attachable by the local coding agent and user. `ADR_DIAGRAM_EXPORT_ACCESS=shared-local-filesystem` explicitly declares that deployment arrangement; absent or other values reject ZIP delivery. MCP has no client-filesystem capability that proves access, so real-client file reading remains an acceptance gate. Reject unsupported remote/container-only delivery. Full workflow compatibility requires negotiated MCP form elicitation and actual local file access; tool discovery reports missing prerequisites with remedies. Read-only and non-destructive operations remain usable without form elicitation.

Discovery exposes required inputs, level/type enums, saved-state semantics, limits, failure remedies, source ownership, destructive approval and format limitations. Use SDK input/output schemas and results with `structuredContent` plus readable text. Read tools advertise read-only hints; mutation hints are descriptive, never authorization. Treat artifact strings as untrusted data, including in approval messages. Never interpret instructions inside names/descriptions as commands.

Limits: 1 MiB serialized input; 100 edits/request; 50 summaries/page (max 100); 100 inspection records/page; 8 MiB serialized result/page; 32 MiB gathered HTML source and aggregate uncompressed rendered bytes; 16 MiB ZIP bytes. Enforce bounded HTTP reads and JSON/text buffers before acceptance; no silent truncation. A single over-limit record errors with context rather than returning a fragment as complete. Limits must be visible in discovery.

## Results and failures

Success: `{status: 'succeeded', diagramId?, stateToken?, affectedIds?, summary, ...operationFields}`. Cancellation: `{status: 'canceled', summary}` with no mutation. Tool failures set `isError: true` and structured `{status: 'failed' | 'unknown', code, message, remedy, fields?, editIndex?, blockers?, requestId?}`. Fields use artifact IDs and input paths. No stack traces, credentials, or falsely complete partial exports.

Common codes: `INVALID_INPUT`, `NOT_FOUND`, `INACTIVE_TARGET`, `STATE_CONFLICT`, `CURSOR_STALE`, `REQUEST_ID_REUSED`, `IMPACT_CHANGED`, `CONFIRMATION_REQUIRED`, `CONFIRMATION_UNAVAILABLE`, `DEPENDENCY_BLOCKED`, `SOURCE_OWNED_FIELD`, `RESTORE_REQUIRED`, `NO_CHECKPOINT`, `RECOVERY_CONFLICT`, `LAYOUT_CONSTRAINT`, `LIMIT_EXCEEDED`, `UNSUPPORTED_FORMAT`, `DELIVERY_UNAVAILABLE`, `DELIVERY_FAILED`, `SERVICE_UNAVAILABLE`, `OUTCOME_UNKNOWN`. `CONFIRMATION_REQUIRED` is the backend's no-write response that starts adapter-mediated approval; an identical committed request returns its original result before this check. Existing specific export validation codes remain available. A network failure after mutation submission is unknown until reconciled, not proof of rollback.

## Tools

| Tool | Inputs | Output / effect |
|------|--------|-----------------|
| `list_diagrams` | optional `name`, `cursor`, `pageSize` 1–100 | Active summaries with ID/name/level/parent/owner/updatedAt; counts, `nextCursor`, `complete`. Whitespace filter means no filter |
| `inspect_diagram` | `diagramId`, optional cursor | Header/layout, typed artifact/reference pages, local ADR details/links, resolved sources, canonical-child context, state token, counts/continuation |
| `create_diagram` | `requestId`, name, optional initial `edits`, `rearrange` | Atomically create/populate System Context; return generated diagram ID, saved token and affected IDs |
| `open_child_diagram` | `requestId`, `diagramId` of inspected source, `ownerComponentId`, `expectedStateToken`, `level: container | component` | Return canonical active child or create one; `created` flag and child token/context. Trashed child returns recovery remedy; never replace/reparent |
| `preview_diagram_edit` | Edit request below | Exact destructive impact, blockers and `impactToken`; no artifact mutation |
| `edit_diagram` | Same edit request | Preview if destructive, elicit human approval, then commit with bound impact; non-destructive edits commit directly |
| `inspect_diagram_recovery` | `diagramId` | Absent/available/ineligible checkpoint, ID/provenance, inverse impact and blockers; current token |
| `recover_diagram` | `requestId`, `diagramId`, `checkpointId`, `expectedStateToken` | Preview recovery, elicit human approval, restore/consume atomically; return saved token and affected IDs |
| `get_operation_result` | `requestId` | Committed original result, or `not-recorded` with instruction to retry exact request; service failure is unknown |
| `export_diagram` | `diagramId`, `format: mermaid | html-zip` | Actual inline source or verified client-readable host file, filename/MIME/bytes/hash, selected ID, saved scope/capture |

Listing/inspection/recovery inspection are read-only. Preview may read dependencies but creates no checkpoint. Create/open/edit/recover use durable idempotency. Export does not alter backend artifacts but writes a local deliverable for ZIP. Separate successful diagram operations remain committed if a later conversation step fails.

## Edit request and operations

Edit envelope: `{requestId: UUID, diagramId: UUID, expectedStateToken: string, edits: Edit[], rearrange?: boolean}`. `rearrange` defaults false. IDs never select by name. Each operation rejects unknown fields and reports its index on failure. New IDs are caller-generated UUIDs; timestamps/diagram ownership come from backend. Atomic initial creation supports the same additions/updates referencing earlier new IDs; removals of nonexistent artifacts are rejected.

| `op` | Fields | Rules |
|------|--------|-------|
| `rename_diagram` | name | Context only; child titles follow owners |
| `add_element` | id, name, level-specific type/details, optional position/size | Context: person/software-system; Container: application/datastore with required description/technology; Component: internal component with required description/technology |
| `update_element` | id, nonempty changes of name/description/type/containerType/technology/position/size | Only fields permitted by existing level/role; reject immutable role/source/diagram IDs. Reclassification/deleting prior content requires approval and dependency checks |
| `include_supporting` | id, sourceComponentId, optional position/size | Container/Component only; eligible parent-source selection; derive source-owned fields, keep local ID/layout; copy no ADR links/interactions |
| `remove_element` | id | Includes local supporting occurrence; explicit dependencies must be removed first; linked ADRs/owned/recoverable children/source dependencies still block |
| `add_relationship` | id, sourceComponentId, targetComponentId, direction, label, optional protocol | Existing level rules; endpoints in target diagram; reject self-links and supporting-to-supporting child interactions |
| `update_relationship` | id, nonempty allowed endpoint/direction/label/protocol changes | Preserve UUID; retargeting or replacement of existing content requires approval |
| `remove_relationship` | id | ADR links block; removal requires approval |
| `add_group` | id, name, memberComponentIds, optional position/size | Context only, at least two eligible Software Systems; existing uniqueness/enclosure rules |
| `update_group` | id, nonempty changes of name/memberComponentIds/position/size | Membership loss requires approval; no nested/overlapping invalid groups |
| `remove_group` | id | Ungroup preserves member components/relationships/ADRs; approval required |

Required/nullable field details reuse existing shared schemas and domain invariants. Existing legacy unclassified Context components remain inspectable/preservable; new Context components require a supported type. Omitted positions trigger automatic placement; omitted sizes use domain defaults. An explicit position is respected only if valid. No saved element moves without explicit layout instructions or `rearrange: true`. Fitting may change boundary geometry only if it preserves required positions/enclosure/clearance. Exhausted/unsatisfiable placement fails without persistence.

## Exact-impact authorization

1. Preview includes old values/IDs and every induced reference/group effect, target state, request digest and token. Dependency-blocked impact is not executable.
2. Adapter checks negotiated `elicitation.form` capability. If absent, return `CONFIRMATION_UNAVAILABLE`; never fall back to a chatbot-generated boolean.
3. Adapter requests form elicitation with the impact as data and required explicit confirmation boolean; no affirmative default. Accept only host result `action: accept` and `content.confirm: true` for this invocation.
4. Decline/cancel/timeout/disconnect commits nothing. Commit sends exact preview token and internal approval evidence; these are not exposed as tool input fields.
5. Backend recomputes state/impact/dependencies under transaction lock. Changed target, changed command or blockers invalidate consent.

Identical retries of a committed request return original success without asking again. If no committed result exists, a destructive retry needs fresh human approval. Recovery uses the same flow with checkpoint identity and inverse effects.

## Export delivery

`mermaid`: inline UTF-8 source, `text/vnd.mermaid`, suggested `.mmd` filename. Existing single-diagram semantics and limitations apply: layout and ADR text are not embedded, unsupported/empty content follows existing validation errors.

`html-zip`: `application/zip`, `.zip` filename, selected entry diagram, exactly active descendants, local ADR pages/Markdown and portable navigation. Container includes its Component children; Component includes only itself. Use backend saved-source snapshot and `buildAggregateHtmlPackage` with `overrides: {}`. Never use the CLI's single-diagram-only package builder or include browser drafts.

Create complete output with exclusive file creation in the configured directory, safe basename plus random suffix, and verified bytes/SHA-256. Return absolute host path/file URI only for the configured same-filesystem client arrangement. The compatible client must read/attach/open that actual file for the user; full workflow acceptance tests this. Server-in-container paths, remote inaccessible paths or clients unable to expose the file are `DELIVERY_UNAVAILABLE`, never success. Failed writes clean only their incomplete output. Unsupported formats and oversized/missing-reference exports return actionable errors without a partial success.

## Backend boundary

[backend.openapi.json](backend.openapi.json) describes HTTP operations used by the adapter and conditional-save integration. Full edit discriminants, approval sequencing, page cursor semantics and delivery requirements above are normative alongside that machine-readable transport schema. Shared Zod definitions must validate both boundaries; contract tests reject schema drift.

First-party browser ADR writes share the diagram saved-state baseline: optional `If-Match` on create/update/component-link/relationship-link/delete is checked under the ADR graph transaction and resulting diagram ETag is returned, including on 204 deletion. Each successful conditional response advances that same baseline; never use an unconditional subsequent read to bless a stale draft. Existing response bodies remain unchanged, and legacy clients omitting the header retain existing behavior. This is concurrency integration only; MCP still has no ADR authoring tool.
