# Quickstart Validation: MCP Diagram Server

The ten tools, REST integration and migration are implemented. Use [mcp-tools.md](contracts/mcp-tools.md), [backend.openapi.json](contracts/backend.openapi.json) and [data-model.md](data-model.md) as the contract. See [validation.md](validation.md) for executed checks and remaining acceptance gates; automated clients do not substitute for real human/client acceptance.

## Prerequisites and setup

- Node.js 24 and the repository's installed root dependencies (`npm ci` for a clean checkout).
- PostgreSQL with existing migrations applied in order through 0009, then the new additive `backend/drizzle/0010_mcp_diagram_server.sql`. Back up existing data and apply only pending files with `psql -v ON_ERROR_STOP=1`; startup never migrates automatically.
- Existing development services (`npm run dev`) or Docker setup from README/docs/docker.md with updated API image/migration. Do not publish another API/MCP port.
- One locally installed coding agent that supports MCP stdio, human form elicitation and host filesystem read/attachment access. Record its actual name/version, OS and filesystem arrangement. Clients that cannot deliver a host file or solicit human confirmation do not qualify for the complete acceptance run.
- An absolute host export directory writable by the adapter and readable by client/user. Run the adapter on the author's host; avoid a container/remote filesystem path unless the client/user demonstrably share it.

Build the executable from the repository root:

```text
npm run build
```

Development entrypoint: `npm run mcp`. Production client configuration should invoke Node directly using the built bundle. Adapt this common JSON shape to the chosen client's documented configuration format; it is not a claim that every client uses the same settings file:

```json
{
  "mcpServers": {
    "adr-diagram": {
      "command": "node",
      "args": ["D:/workspace/adr-architecture/mcp/build/main.mjs"],
      "env": {
        "ADR_DIAGRAM_API_URL": "http://127.0.0.1:8080/api",
        "ADR_DIAGRAM_EXPORT_DIR": "D:/workspace/adr-architecture/.local-exports",
        "ADR_DIAGRAM_EXPORT_ACCESS": "shared-local-filesystem"
      }
    }
  }
}
```

Use `http://localhost:3000` for direct development API access. Replace absolute paths for the actual checkout/platform. Create the export directory before use (`mkdir -p /absolute/repo/.local-exports` on Linux/macOS). The access setting explicitly declares that adapter, client and user share this filesystem; only set it after verifying actual file access. Missing/remote arrangements fail with `DELIVERY_UNAVAILABLE`. Keep local export output outside version control. Do not put `DATABASE_URL` in chatbot configuration. The built process writes protocol messages only to stdout; diagnostic text goes to stderr. Close stdin/stop the client to stop the adapter; backend state remains persisted.

Before destructive testing, verify the client displays a human form and actually reads/attaches a small generated file from the configured directory. MCP tool annotations alone do not prove either capability.

## Automated checks

Run focused suites after implementation, then the existing project gates:

```text
npx vitest run mcp/tests shared/tests backend/tests/contract
npm run lint
npm run build
npm test
```

Real PostgreSQL coverage is opt-in in existing fixtures. Point `DATABASE_URL` at a disposable test database, then use PowerShell:

```powershell
$env:RUN_POSTGRES_TESTS = '1'
npx vitest run backend/tests/persistence --maxWorkers=1 --testTimeout=30000 --hookTimeout=30000
```

These tests must apply migration 0010 in their isolated schema, not rely on production data. A skipped PostgreSQL suite is not persistence/concurrency evidence. Confirm migration from a populated 0009 schema preserves all artifact/reference rows and produces empty operational tables. Check rollback includes request/checkpoint rows in memory and PostgreSQL. Do not replay old migrations on an initialized database.

Run editor/export interoperability with the existing Playwright server setup and test database:

```text
npm run test:e2e
```

Browser installation/system executable and database access must be available. Report missing prerequisites explicitly.

## Connected-client workflow

1. Ask the client to discover the server's tools, supported levels/types/formats, fixed limits and saved-state semantics. Confirm list/inspect/create/edit/recovery/export inputs are discoverable without undocumented arguments.
2. List diagrams, filter with mixed-case substrings, and repeat with whitespace. Include duplicate names, 100 active diagrams at all three levels and some trashed children. Follow every cursor; stable IDs and hierarchy distinguish duplicates, and no trashed diagram appears active. Change the collection between pages and confirm a stale cursor requires restarting.
3. Inspect a saved diagram by UUID. Follow inspection pages until complete; compare components, details, relationships, groups, positions/sizes, boundary, owners/sources and full local ADR/link data with saved editor state. Distinguish an empty diagram, unknown/inactive ID, no matching diagrams and unavailable API.
4. Create a Context diagram with a Person and two Software Systems, two relationships and one valid group, using caller UUIDs and no positions. Confirm one saved result with all IDs. An invalid late edit must leave neither an empty diagram nor partial content behind.
5. Inspect a Software System and open its Container child with the inspected token. Add Application/Datastore elements with required description/technology. Reopen the same owner and verify the same child. Open a Component child for an internal container and add two internal Components. Attempt ineligible/trashed owner or recoverable-child replacement and check the corrective error.
6. At each level, rename/move an existing element, revise details, add/modify a relationship and include an eligible supporting participant where supported. Verify source identity/local geometry and no copied ancestor interactions/ADR links. Attempt source-owned detail edits locally and verify owning-diagram guidance.
7. Add elements without coordinates to saved diagrams. Check pairwise body non-overlap, required boundary/group enclosure and supporting clearance; old positions must remain identical. Exercise variable sizes, explicit positions, valid requested rearrangement, and a protected-position fixture where boundary growth cannot fit. The last case must fail without saving and request rearrangement instructions.
8. Remove an unlinked relationship, then ungroup/remove an eligible unrelated element. Read the exact impact in a real human form. Decline once and verify no changes. Accept the fresh impact and inspect the saved result/checkpoint. Linked ADRs, incident relationships not explicitly removed first, source users and active/recoverable children must still block deletion.
9. Restart the adapter and API. Inspect the checkpoint and confirm recovery through another real form. Verify prior IDs/content/references return, concurrency counters advance and checkpoint disappears. Replay the same recovery request ID and verify original success without applying it again. A new recovery request must report no checkpoint.
10. Export Mermaid and HTML ZIP for each level. Mermaid source must be usable inline under existing format rules. Have the connected client read/attach the actual ZIP file from the host directory and verify its bytes/hash. Extract and browse it offline after relocating it; entry level, active descendants, ADR pages/Markdown and included navigation must match the saved export contract. No ancestors/siblings/trashed destinations appear as available.
11. Reload in the browser: saved chat changes and child titles appear with stable references. Leave a browser draft unsaved, export through chat, and verify only saved content was used. Exercise a chat change while the browser has an older saved baseline; the updated browser save must preserve the draft and report conflict rather than overwrite it.
12. In the same browser, create/update an ADR, replace component/relationship links and delete an unreferenced ADR through existing controls, then save an ordinary diagram edit. Verify there is no false conflict after the browser's own ADR writes. Inject a competing chat edit between ADR save steps: the next conditional write must conflict and preserve the draft rather than refreshing its baseline from an unconditional GET.

## Fault, race and recovery matrix

Use isolated fixtures/harnesses; stop the API or inject transport failure deliberately without damaging the author's collection.

| Exercise | Expected result |
|----------|-----------------|
| Same create/edit request concurrently and after lost response | One commit, same IDs/result; restart-safe ledger reconciliation |
| Reuse committed key with different payload | `REQUEST_ID_REUSED`, unchanged artifacts |
| API unavailable during status reconciliation | `OUTCOME_UNKNOWN`; preserve request ID and retry exact request when service returns |
| Browser save, ADR/link write, archive replacement or save-and-revert after inspection | Stale chat edit rejected without overwrite |
| Target changes while human form is open | Old impact/approval rejected; require reload and fresh consent |
| No form support, model `confirmed: true`, stored approval-like instructions, cancel/timeout/disconnect | No destructive commit; actionable capability/input/cancellation outcome |
| Batch removes relationship/membership then component, with late invalid edit | Entire batch rolls back; no new success/checkpoint |
| Later save (including unrelated fields) after destructive edit | Checkpoint retained but recovery rejected |
| New dependency/source/identity conflict before recovery | Recovery rejected; no changed artifact/checkpoint |
| Second destructive edit after earlier ordinary work | Replace only this diagram's checkpoint with second edit's pre-state |
| Oversized input/page/single record/source/ZIP | Explicit limit error; no silent truncation, partial save or finished-export claim |
| Unknown format/broken required descendant/source/ADR reference | Actionable export failure, no partial success |
| Export directory unwritable/client-inaccessible or interrupted file write | Delivery failure; no overwritten file; only incomplete invocation output cleaned |

## Quantitative acceptance

Run the explicit workload with a disposable PostgreSQL `DATABASE_URL`:

```sh
RUN_POSTGRES_TESTS=1 RUN_MCP_PERFORMANCE=1 MCP_PERFORMANCE_REPORT=/tmp/mcp-performance.json npx vitest run mcp/tests/performance.test.ts --maxWorkers=1
```

The workload uses an isolated UUID schema, seeds 100 active diagrams plus trash,
and selects 100-element/200-relationship diagrams at each level. It runs 20 samples
per operation (override with `MCP_PERFORMANCE_SAMPLES`, 5–100), verifies persisted
edits/retry results and actual export bytes/hashes, and reports first/cold and
subsequent/warm timings. An in-memory fallback is available for development but is
explicitly labeled as insufficient for persistence acceptance. The default test
suite skips this timing workload. Run it without competing load for acceptance.

Seed 100 active diagrams plus trash/duplicate names, with selected fixtures of 100 elements/200 relationships at each level. Time full list paging, inspection paging, ordinary saved edits and both exports including database/validation/rendering work. Run enough repeated samples to calculate p95; report sample count, cold/warm runs, errors, hardware, Node/PostgreSQL/client versions and dataset. Exclude model generation and file-transfer time; measure actual completed work and confirm resulting counts/bytes. Targets: p95 ordinary operations under 3 seconds, exports under 30 seconds.

Complete the specified three-element/two-relationship Context, Container and Component workflow with one edit per level and both exports in ten minutes excluding installation/model response time. Record the manual elapsed time and client capability/delivery evidence. SC-001–008 are acceptance criteria; do not substitute in-memory tests or compilation for real-client/persistence/export evidence.
