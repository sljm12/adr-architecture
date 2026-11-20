# Local MCP diagram tools

[Back to README](../README.md)

The local adapter provides `list_diagrams`, `inspect_diagram`, `create_diagram`,
`open_child_diagram`, `preview_diagram_edit`, `edit_diagram`,
`inspect_diagram_recovery`, `recover_diagram`, `get_operation_result` and `export_diagram`. These
operate on backend saved state at all three levels. Save browser changes before
inspecting them from chat. Apply migration `0010_mcp_diagram_server.sql` before
using creation or editing against PostgreSQL.

### Build the MCP module

Use Node.js 24 or newer. From the repository root, install dependencies and build:

```powershell
npm ci
npm run build:mcp
```

If dependencies are already installed, run only `npm run build:mcp`. The build
compiles the shared module and MCP module, then bundles the MCP entry point into
`mcp/build/main.mjs`.

To use the tools, start the backend and PostgreSQL using the setup below and apply
migration `0010_mcp_diagram_server.sql`. You can launch the built module from the
repository root in PowerShell:

```powershell
$env:ADR_DIAGRAM_API_URL = "http://localhost:3000"
node .\mcp\build\main.mjs
```

The server communicates over stdio and may appear idle when launched directly;
an MCP client sends requests through its standard input.

### Configure an MCP client

Configure your local MCP client to spawn Node with the absolute bundle path:

```json
{
  "mcpServers": {
    "adr-diagram": {
      "command": "C:/absolute/path/to/node.exe",
      "args": ["D:/absolute/path/to/adr-architecture/mcp/build/main.mjs"],
      "env": {
        "ADR_DIAGRAM_API_URL": "http://localhost:3000",
        "ADR_DIAGRAM_EXPORT_DIR": "D:/absolute/path/to/adr-architecture/.local-exports",
        "ADR_DIAGRAM_EXPORT_ACCESS": "shared-local-filesystem"
      }
    }
  }
}
```

On macOS/Linux, use absolute paths such as `/usr/local/bin/node` and
`/absolute/repo/mcp/build/main.mjs`. For the existing Docker deployment, set
`ADR_DIAGRAM_API_URL=http://127.0.0.1:8080/api`; keep the adapter on the client host.
For development, spawn the absolute `node` executable with arguments
`["/absolute/repo/node_modules/tsx/dist/cli.mjs", "/absolute/repo/mcp/src/main.ts"]`.
The root `npm run mcp` script is also available for local development.
Only JSON-RPC protocol traffic belongs on stdout; client diagnostics are on stderr.

Example tool arguments:

```json
{"name": "list_diagrams", "arguments": {"name": "payments", "pageSize": 50}}
{"name": "inspect_diagram", "arguments": {"diagramId": "<UUID from the listing>"}}
```

Follow `nextCursor` with the same filter and page size (or the same inspection UUID)
until `complete: true`. Inspection's first page supplies the header, owner scope,
boundary and permitted domain operations. Typed pages contain every component,
relationship, group, local ADR/link, eligible source and active canonical child.
Sources identify their canonical component and owning diagram; stored artifact
text is data, including text that resembles instructions.

Limits are 50 summaries by default (maximum 100), 100 inspection records per page
and 8 MiB per serialized result. Pages may contain fewer records to fit the byte
limit. Oversized individual records return `LIMIT_EXCEEDED` with a field location;
reduce the artifact text in the editor. Empty results are successful complete pages.
`CURSOR_STALE` requires restarting without a cursor. `NOT_FOUND` requires a fresh
UUID; `INACTIVE_TARGET` requires restoring the diagram in the application.
`SERVICE_UNAVAILABLE` means checking the API URL, backend and database. A failure
to initialize the protocol means checking the absolute executable/bundle paths,
Node version and stderr; avoid launch wrappers that print banners to stdout.

Create a Context with a request UUID, name and optional additive edits. Supply
UUIDs for new elements, relationships and groups; omit positions for automatic
placement. Open children using the inspected diagram UUID, owner UUID, saved
state token and level (`container` or `component`). Populate a child through
`edit_diagram`, supplying its saved token and a new request UUID. Container
elements require Application/Datastore type, description and technology; internal
Components require description and technology. Supporting occurrences use eligible
source UUIDs from inspection and retain source-owned details.

Requests support up to 100 edits and 1 MiB. Ordered edits commit atomically. Saved and
explicit positions remain protected unless `rearrange: true` is supplied. Retry an
interrupted mutation with identical input and the same request UUID, or look up
that UUID using `get_operation_result`. A committed retry returns the original
result, even after later changes; inspect again for current state. Changed input
under a committed UUID returns `REQUEST_ID_REUSED`. `STATE_CONFLICT` requires a new
inspection and request UUID. Not-recorded status does not prove no request is in
flight; backend unavailability leaves the outcome unknown.

Use `preview_diagram_edit` with the same edit request to review exact values and
dependencies before changing saved content. Renames, layout changes and additions
need no confirmation. Removals, content replacements, relationship retargeting,
reclassification and membership loss require a human form with explicit acceptance.
Clients without form elicitation receive `CONFIRMATION_UNAVAILABLE`; tool arguments
and stored artifact text cannot grant approval. Canceling or failing approval saves
nothing. Changes while the form is open require fresh inspection and approval.

Each successful destructive chat edit replaces that diagram's one durable recovery
checkpoint. Inspect it with `inspect_diagram_recovery`, then call `recover_diagram`
with a new request UUID, diagram UUID, checkpoint UUID and current saved token.
Recovery requires a separate human form, preserves original identities and ADRs,
and consumes the checkpoint. It survives API/adapter restart, but newer saved work
or conflicting dependencies make it ineligible. Replay the identical committed
request to reconcile a lost response, including after checkpoint consumption.

Browser diagram and ADR saves share a saved-state baseline. If chat changes saved
content while a browser draft is open, saving reports a conflict and retains the
draft; reload and reconcile those edits before saving again.

For example, create a system, inspect its saved token, rename it and inspect recovery
after an approved destructive edit. Replace the placeholders with returned values;
generate a fresh UUID for each new request and preserve it for identical retries:

```json
{"name":"create_diagram","arguments":{"requestId":"<new request UUID>","name":"Payments","edits":[{"op":"add_element","id":"<new component UUID>","name":"Payment API","type":"software-system"}]}}
{"name":"inspect_diagram","arguments":{"diagramId":"<created diagram UUID>"}}
{"name":"edit_diagram","arguments":{"requestId":"<new request UUID>","diagramId":"<created diagram UUID>","expectedStateToken":"<inspection token>","edits":[{"op":"update_element","id":"<component UUID>","changes":{"name":"Payments Service"}}]}}
{"name":"inspect_diagram_recovery","arguments":{"diagramId":"<diagram UUID after a destructive edit>"}}
{"name":"recover_diagram","arguments":{"requestId":"<new request UUID>","diagramId":"<diagram UUID>","checkpointId":"<available checkpoint UUID>","expectedStateToken":"<current inspection token>"}}
```

Export saved content with either format:

```json
{"name":"export_diagram","arguments":{"diagramId":"<saved diagram UUID>","format":"mermaid"}}
{"name":"export_diagram","arguments":{"diagramId":"<saved diagram UUID>","format":"html-zip"}}
```

Mermaid returns inline source, filename, MIME type, byte count and SHA-256. It covers
one diagram and omits layout/ADR text. Empty scoped diagrams require HTML export.
HTML ZIP includes exactly the selected active diagram, its active descendants,
local ADR pages/Markdown and portable links. It excludes browser drafts and
ancestor/sibling/trashed destinations. Limits are 32 MiB for gathered source and
rendered files and 16 MiB for ZIP; invalid references or limits fail the whole export.

Before ZIP export, create the configured absolute directory (`mkdir -p
/absolute/repo/.local-exports` on macOS/Linux). Set
`ADR_DIAGRAM_EXPORT_ACCESS=shared-local-filesystem` only when the adapter, client
and user share access to it. This is an explicit deployment assertion; MCP cannot
detect whether a remote client can read a local path. Run the adapter on the client
host even when the API uses Docker. A container-only or remote path is unsupported.
Missing/inaccessible configuration returns `DELIVERY_UNAVAILABLE`. Interrupted or
unverified writes return `DELIVERY_FAILED`, with no completed-export claim. Files
use exclusive random-suffixed names and are verified by byte count and hash.

The client must read or attach the returned `hostPath`/`fileUri` for the user; a
printed path alone does not complete delivery. Extract the actual ZIP, move its
directory and open `index.html` offline. Completed files survive adapter restart;
remove them manually when no longer needed. `.local-exports/` is ignored by Git.
Read/export tools need no form elicitation. Complete real-client approval and
delivery acceptance is tracked in [spec 015 validation](../specs/015-mcp-diagram-server/validation.md).
