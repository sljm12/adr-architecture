# ADR Diagram

## Local MCP diagram tools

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
delivery acceptance is tracked in [spec 015 validation](specs/015-mcp-diagram-server/validation.md).

![Alt text](images/logo.png)
C4ADR (Pronouced Ceeee-Adder, bad pun in know) is a browser-based editor for structured software architecture diagrams. Components,
relationships, ADR links, and system groups have stable UUIDs, changes can be explicitly saved
through the REST API, and validated diagrams can be downloaded as Mermaid files.

## Developed features

- Create and name architecture diagrams in a browser-based editor.
- Add, move, and remove software architecture components with stable UUIDs.
- Create C4 System Context components as Person or Software System artifacts, while keeping older
  unclassified components readable.
- Create/reopen one C4 container diagram per Software System and model Application/Datastore
  containers with source-linked external participants.
- Create/reopen one Component diagram per Application or Datastore, with internal Components,
  supporting participants, local interactions and ADR links across the three-level hierarchy.
- Connect components with labeled directed or undirected relationships.
- Group two or more Software Systems inside a labeled, movable boundary without rearranging their
  existing positions.
- Review, rename, remove membership from, or confirm ungrouping of a system group while preserving
  component, relationship, and ADR identities.
- Browse saved diagrams and load a selected diagram back into the editor.
- Preserve diagram names, C4 types, component positions, group membership/layout, relationship
  endpoints, labels, and metadata in PostgreSQL.
- Show clear saved, unsaved, saving, and failed-save states.
- Undo and redo diagram edits during the active editing session.
- Check component dependencies before deletion and prevent removal when relationships still exist.
- Move diagrams to recoverable trash and restore them later.
- Export validated diagrams as downloadable Mermaid files.
- Escape supported Mermaid-reserved characters and report actionable export validation errors.
- Provide keyboard-accessible controls, readable labels, and accessible status feedback.

## Docker setup

Use Linux containers and Docker Compose v2.20 or later with Docker Engine/Desktop or a compatible
engine such as Podman. Commands below use `docker-compose`; a host Node.js installation is not
required. Run commands from the repository root and choose one setup per installation.
Database migrations are manual in both modes.

When starting containers with the `.env` files below, do not set `DATABASE_URL` in your
shell or system environment. Unset any existing value before running the commands; a shell
value takes precedence over `--env-file` values in external database mode. Bundled mode
constructs the URL automatically; external mode reads it from `.env.docker.external`.

To clear it in the current shell:

```powershell
# PowerShell
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
```

```sh
# Bash / Zsh
unset DATABASE_URL
```

### Run everything with bundled PostgreSQL

1. For a new installation, copy the example configuration:

   ```text
   cp docker/.env.bundled.example .env.docker
   ```

   Edit `.env.docker` and replace `POSTGRES_PASSWORD` with a long random password containing
   only letters, digits, hyphens, or underscores. Keep this file private. Optionally change
   `WEB_PORT` (default `8080`).

2. Validate the configuration and start PostgreSQL:

   ```text
   docker-compose --env-file .env.docker config --quiet
   docker-compose --env-file .env.docker up -d --wait db
   ```

3. **On a new, empty database only**, explicitly apply all supplied migrations in order:

   ```sh
   docker-compose --env-file .env.docker exec -T db sh -ec 'for file in /migrations/*.sql; do psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f "$file"; done'
   ```

   Do not repeat this loop on an initialized database or after a partially failed attempt.
   Record successful migrations and apply only pending files for an upgrade. Startup never
   applies migrations automatically.

4. Build and start the application:

   ```text
   docker-compose --env-file .env.docker up -d --build --wait
   docker-compose --env-file .env.docker ps
   ```

### Connect to an existing PostgreSQL database

1. Back up the database and apply only pending migrations from `backend/drizzle/` in order,
   through `0010_mcp_diagram_server.sql`, using `psql -v ON_ERROR_STOP=1` or your migration tooling.
   Preserve previously applied migrations; do not replay them.
2. Copy the external configuration:

   ```text
   cp docker/.env.external.example .env.docker.external
   ```

   Set `DATABASE_URL` in `.env.docker.external` to the existing database's connection URL,
   including provider-required TLS settings. Percent-encode reserved characters in credentials.
   For a database on the Docker Desktop host, use `host.docker.internal` rather than `localhost`.
   Keep this file private.

3. Validate, build, and start the frontend and API:

   ```text
   docker-compose --env-file .env.docker.external -f compose.external-db.yaml config --quiet
   docker-compose --env-file .env.docker.external -f compose.external-db.yaml up -d --build --wait
   docker-compose --env-file .env.docker.external -f compose.external-db.yaml ps
   ```

   This mode starts no database service. The two Compose files are standalone alternatives;
   do not combine them.

### Verify and stop

Open <http://127.0.0.1:8080> (or your configured port). Check
<http://127.0.0.1:8080/api/diagrams> returns a JSON array, then create, save, and reopen a diagram.
`/api/health` checks the API process only; it does not prove database/schema readiness.

To stop and remove the containers, run the command matching your setup from the repository root.

Bundled PostgreSQL:

```text
docker-compose --env-file .env.docker down
```

External PostgreSQL:

```text
docker-compose --env-file .env.docker.external -f compose.external-db.yaml down
```

Ordinary shutdown retains the bundled database volume, and external mode leaves your external
database running. **Adding `--volumes` deletes the bundled database's saved data.**
Only the frontend port is published, bound to `127.0.0.1` by default.

See the [Docker operations guide](docs/docker.md) for logs, backups, restore, upgrades, and
network/TLS configuration. [Validation results](specs/014-docker-deployment/validation.md)
record successful standalone `docker-compose` builds and live tests of both modes.

## Local development setup

Prerequisites: Node.js (current LTS), npm, and PostgreSQL when using the database deployment.

```text
npm install
npm run build
npm run dev
```

The frontend is available at `http://localhost:5173`; the Fastify API runs at
`http://localhost:3000`. Set `DATABASE_URL` in the environment of the API process for a PostgreSQL
deployment; the current server does not automatically load `backend/.env`. Apply additive migrations
in order with your PostgreSQL migration runner before deploying the corresponding runtime:

```text
psql "$DATABASE_URL" -f backend/drizzle/0001_initial.sql
psql "$DATABASE_URL" -f backend/drizzle/0002_adrs.sql
psql "$DATABASE_URL" -f backend/drizzle/0003_system_groups.sql
psql "$DATABASE_URL" -f backend/drizzle/0004_component_dimensions.sql
psql "$DATABASE_URL" -f backend/drizzle/0005_c4_container_diagrams.sql
psql "$DATABASE_URL" -f backend/drizzle/0006_container_component_types.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/drizzle/0007_c4_component_diagrams.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/drizzle/0008_diagram_deletion_revision.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/drizzle/0009_diagram_archive.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/drizzle/0010_mcp_diagram_server.sql
```

Migration `0003_system_groups.sql` adds `system_groups` and normalized
`system_group_members` rows. It does not cascade group deletion into components, relationships, or
ADR links.

Preserve an already-applied `0005_c4_container_diagrams.sql` and apply only pending migrations.
Migration 0006 adds `container_type` and backfills **Application only for existing internal
containers**, including trashed children. General/external elements retain null subtypes and
original types; UUIDs, creation times, metadata, geometry, relationships and ADR links remain
unchanged. It never infers Datastore from metadata. Apply 0006 before deploying runtime validation
that requires subtype; authors can then change existing data stores to Datastore. New internal
writes missing a subtype fail validation.

Migration 0007 widens the existing diagram/scope/role constraints for Component documents and
requires valid child boundary values. It adds no tables, columns or backfill. Apply it after
0001–0006; retain applied migrations and apply only pending migrations on existing deployments.

Apply migration `0008_diagram_deletion_revision.sql` after 0007 and **before starting the updated
API runtime**. It adds an internal saved-state revision counter with a zero default, preserving
existing artifacts and identities. The counter detects edits made after a deletion preview,
including ADR-only edits and edits subsequently reverted; it is not an editable document field.

Apply only pending migration `0009_diagram_archive.sql` to an installation already at 0008,
before starting the updated API. It preserves artifact values, adds durable local confirmation
epochs, and keeps source uniqueness immediate for ordinary writes while allowing atomic import swaps.
Do not replay applied migrations. Epochs remain local and survive permanent deletion.

## Diagram archives

Choose **Export diagram archive** in the workspace, or **Archive** on a saved or Trash row.
Review the expanded scope before downloading the `.adr.json` file: selecting any child includes
its complete top-level hierarchy, every active and trashed descendant, and required dependency
hierarchies. The file contains saved data; unsaved diagram or decision edits offer Save and review
again, Continue with saved data, or Cancel.

Choose **Import diagram archive**, also available in an empty library, to review the exact file
and all additions, UUID matches, replacements and removals. Matching identities require explicit
whole-file override, even for an unchanged reimport. Changed existing contents additionally require
downloading the recovery archive and acknowledging that you saved it. Import replaces the included
diagrams' complete owned contents atomically; destination-only diagrams remain. Affected drafts
offer Save and review again, Discard and import, or Cancel. Unrelated drafts stay available.

Import the recovery file through the same workflow to restore overwritten contents and metadata.
Recovery keeps diagrams added by the original import. References from retained diagrams can block
replacement or recovery; resolve the reported dependencies before reviewing again. Changed file
bytes or relevant saved state invalidate consent and require a new review.

Version 1 archives retain all eight artifact collections and 69 fields, original UUIDs, raw text,
microsecond UTC timestamps, exact bigint revisions, and finite binary64 layout including negative
zero. Files are UTF-8 JSON without BOM, at most 8 MiB with nesting at most 64; unsupported versions,
unknown fields, duplicate keys/identities and invalid references are refused without saved changes.
Generated recovery files have the same size boundary. Deployment settings, credentials and browser
undo/viewport state are excluded.

If an import response is lost, its outcome is uncertain: refresh saved diagrams and inspect saved
data before reviewing another import. The application never retries a commit automatically. If
import success was confirmed but refresh failed, **Retry import refresh** refreshes the view without
importing again. Archives complement the existing Mermaid/HTML presentation exports; the CLI scope
is unchanged. See [Spec 013 validation](specs/013-diagram-archive-transfer/validation.md).

## Tests

Run `npm run lint` to check TypeScript across the repository and React/React Hooks rules in the
frontend. Run `npm run lint:fix` to apply available automatic fixes.

```text
npm test
npm run test:e2e
```

`npm test` runs domain, validation, persistence, API contract, adapter, compatibility, and export
tests. `npm run test:e2e` starts the frontend and API together and runs the browser workflows.
For release validation, configure a dedicated migrated `DATABASE_URL` and set
`RUN_POSTGRES_TESTS=1`; skipped database tests do not establish migration, rollback or race safety.
See the [container quickstart](specs/009-c4-container-diagrams/quickstart.md) and
[validation evidence](specs/009-c4-container-diagrams/validation.md) for commands and outstanding gates.
The [Component quickstart](specs/010-c4-component-diagrams/quickstart.md) includes the three-level
journeys, disposable PostgreSQL setup, real HTTP/database workflow, offline browser matrix and
scale checks. [Spec 010 evidence](specs/010-c4-component-diagrams/validation.md) records results
and pending product-browser/usability acceptance; Playwright WebKit does not establish Safari acceptance.

## Mermaid preview

Create a diagram with at least one component and relationship, choose **Export Mermaid**, and open
the downloaded `.mmd` file in a Mermaid-compatible previewer such as Mermaid Live. Export validates
the complete domain document first; invalid content produces an actionable message and no file.
Person and Software System nodes use distinct Mermaid shapes, and each system group is emitted as a
labeled `subgraph`. Mermaid preserves group meaning and membership, but not exact canvas positions.

## Interactive HTML package

Choose **Export HTML package** to download the active diagram, its active descendants and their local ADRs as a ZIP. Extract
the ZIP and open `index.html` directly to browse the diagram offline. The package also includes
`adrs.html`, an editable `diagram.svg`, and one UUID-named Markdown file per ADR under `adrs/`.
Its links are relative, so the extracted folder can be moved as a unit. Edit `--component-outline`
and `--component-fill` near the top of `styles.css` to recolor component shapes in the HTML pages.
System Context, Container and Component diagrams share a centered hierarchy: prominent names,
smaller types/roles, regular responsibility text, and monospace technology/protocol text.
The stylesheet is readable and documented. Change its font, color, field-size and page-spacing
variables, or add rules in the **User overrides** section at the bottom. For example:

```css
.component-name { font-weight: 700; }
.component-technology { font-family: Consolas, monospace; }
.component-description { fill: #333333; }
.diagram-level-component .component-technology { font-style: italic; }
```

Reload any HTML page after editing; root and nested pages all use the same `styles.css`.
SVG text uses `fill` for color. Wrapping and SVG coordinates are calculated when exporting, so
large manual font-size/family changes can require manual SVG adjustments. Standalone `diagram.svg`
files embed matching default rules with resolved values for vector-editor compatibility; edit
their `<style>` independently. New exports contain the default styles, not edits to older packages.
The exact package paths and navigation contract are documented in
[`package-format.md`](specs/007-export-interactive-html/contracts/package-format.md).

## Command line diagram list and export

Run the CLI from the repository checkout with Node.js dependencies installed. It reads saved data
from the REST API and defaults to `http://localhost:3000`; set `ADR_DIAGRAM_API_URL` to another
absolute HTTP or HTTPS service URL when needed.

```text
npm run cli -- --help
npm run cli -- diagrams list
npm run cli -- diagrams list --name payments
npm run cli -- diagrams list --format json
npm run cli -- diagrams export 00000000-0000-4000-8000-000000000001 --output .\architecture.zip
```

The list shows each diagram's stable UUID, name, and timestamps. Name filtering ignores case, and
JSON output is an array suitable for scripts. Export uses the persisted diagram and its full ADR set
to create a selected-diagram-only portable package, including for Component diagrams. Browser
exports include the active subtree and retained drafts; CLI exports use saved data for the selected
diagram and its ADRs. The output path must end in `.zip`,
its parent directory must already exist, and an existing file is never replaced.

Successful commands exit with status `0`. Service, validation, and file errors exit with status `1`;
invalid command syntax exits with status `2`. Diagnostics are written to standard error.

The list table also identifies diagram level, parent and owner. JSON remains a flat
array with `kind` and resolved `scope`. Container exports retain the child's own name, canonical scope,
Application/Datastore subtypes, responsibilities, technologies, protocols and local ADR links.

Component width and height are stored with the diagram and default to 180 by 72 when an older
document is read. Apply `backend/drizzle/0004_component_dimensions.sql` before running against an
existing PostgreSQL database so saved resizes are retained.

## Command line diagram deletion

Use exactly one explicit selector and one explicit mode. Name matching compares the complete saved
name, including case and whitespace; it differs from the list command's substring filter. Container
and Component names follow their saved owners. A UUID-shaped name is still a name with `--name`.

```text
npm run cli -- diagrams delete --name "Payments" --trash
npm run cli -- diagrams delete --id 00000000-0000-4000-8000-000000000001 --trash
npm run cli -- diagrams delete --id 00000000-0000-4000-8000-000000000001 --permanent
npm run cli -- diagrams delete --name "Disposable example" --trash --yes
npm run cli -- diagrams delete --name "Payments" --all-matches --trash
npm run cli -- diagrams delete --name "Payments" --all-matches --permanent --yes
npm run cli -- diagrams clear-trash --yes
```

Each invocation previews the root and affected descendants with names, UUIDs and statuses. Trash
moves the active subtree and its contained artifacts/ADRs to recoverable Trash; independently
trashed descendants retain their previous recovery batches. Restore through the existing browser
recovery workflow. **Permanent deletion is irreversible**: it removes the entire selected subtree,
including previously trashed descendants, components, relationships, groups, ADRs and links.
Selecting a child preserves its ancestors, siblings and outside owner. Outside dependencies block
deletion and identify what must be resolved first.

Review the preview and type `yes` (case-insensitive, surrounding whitespace allowed). Refusal, EOF
or interruption cancels without executing deletion. Scripts and redirected input require explicit
`--yes`, which still prints the preview. Choosing a mode alone does not grant consent. Committed
success exits `0`; cancellation, unavailable service, stale confirmation and other failures exit
`1`; invalid selectors/options or missing/conflicting modes exit `2`. Diagnostics use stderr.

Duplicate exact names refuse selection by default and list candidate UUIDs and statuses; rerun
with `--id` for one root, or `--name` with `--all-matches` for every eligible exact-name match.
`--all-matches` is valid only with `--name` and one explicit mode. Overlapping matching roots and
their descendants appear once in the unique affected total. Disjoint selected Trash subtrees
have separate recovery batches and can be restored independently. All selected hierarchies
commit or roll back together; references entirely within a permanently removed union are allowed.
Trash searches active diagrams; permanent mode searches active diagrams and Trash. No exact match
requires checking the saved name or UUID. Deletion operates only on saved data: unsaved browser
edits are not captured. Save work you want retained first. A later stale browser save fails and
retains the local draft rather than recreating the deleted UUID.

`diagrams clear-trash` permanently removes every saved diagram in Trash across all recovery batches,
including owned artifacts, ADRs, links and recovery metadata. **This is irreversible.** Active
diagrams remain outside the scope; an active descendant or outside dependency blocks the whole
operation without changes. The command accepts only optional `--yes`, with no selector, mode,
`--all-matches` or output flags. Nonempty Trash prints every affected identity and total, then
requires interactive `yes` or explicit scripted `--yes`. Empty Trash reports "Trash is already
empty" with count zero, exits `0`, and sends no execution request or confirmation prompt.

Both new actions use the existing service URL and migration 0008; no new migration or dependency
is required. Preview and execution are separate transactions, so user confirmation holds no locks.
Execution briefly queues supported writers while checking the complete collection and committing.

Saved edits, changes to the eligible exact-name match set, or Trash membership changes between
preview and execution invalidate consent. Review a fresh preview in a new
invocation; the CLI never refreshes consent or retries deletion automatically. If the execution
response is lost or invalid, the operation may already have committed. Verify the root UUID and
descendants (every reviewed UUID for collection actions) in the application's active collection
and Trash before another invocation; use
`diagrams list` to check active saved entries. Absence from the active list alone does not prove
permanent removal. See the [deletion validation guide](specs/012-cli-delete-diagrams/quickstart.md)
for database, performance and workflow evidence.

## C4 system groups

New components use the C4 System Context vocabulary:

- **Person** represents a user, actor, role, or persona interacting with systems.
- **Software System** represents a system shown in the system-context view and is eligible for
  grouping.

Groups contain at least two Software Systems. A component belongs to at most one non-nested group,
and group names are unique after trimming and ignoring capitalization. Creating a group fits a
labeled boundary around the existing member positions; moving or resizing a member automatically
expands, repositions, or shrinks the boundary without changing membership. Moving the boundary
translates all members by the same delta.

Plain clicks select one component for editing. Hold **Shift** while clicking to build a temporary
grouping selection; incompatible Person/Software System selections are rejected with an explanation
and no partial mutation. Ungrouping and membership removal preserve the stable component,
relationship, and ADR references.

Documents created before C4 types or groups remain readable: omitted groups load as `groups: []`,
and a null component type is shown as **Unclassified** until it is classified.

## C4 container diagrams

Save a general diagram containing a Software System, then double-click the system or select/view it
and activate **Create container diagram**. Both entry points reopen the same canonical child after
creation, including grouped systems or systems with identical names. A Person or group cannot
own a child. An external Software System action resolves its parent source identity.
Unsaved parent/ADR work uses Save/Discard/Cancel; failed creation/loading leaves current work visible
and offers retry. A trashed child offers restoration and reserves its identity.

Inside a child, **Add component** and editing offer exactly **Application** and **Datastore**.
Name, responsibilities and technology are required; interactions are directed and require a
description, with an optional protocol. Creation forms reset when switching from a parent, so
Person/Software System drafts cannot become internal containers. **Include external participant**
is a separate workflow for parent People and other Software Systems. Source details are read-only
in the child: edit them in the parent, then reopen or use **Refresh source details**. Local occurrence
positions, relationships and ADR links retain UUIDs independently of parent positions.

The boundary fits internal containers; affected externals move outside with clearance in the same
undoable edit. Invalid overlap leaves previous geometry intact. Save and Save-before-navigation
update the existing child's own ID/name/level/scope. Failed or mismatched save responses retain the
draft for retry. **Return to** uses the persisted parent association and guards diagram/ADR work;
entering through the library or another source never changes ownership.

The library nests children beneath parent UUIDs and shows their own name, level, owner and parent.
Name/date filters match each diagram's own fields: contextual parent headings for matching children
do not inflate counts, and a matching parent does not make unrelated children match. Missing parent
summaries retain context; duplicate names do not merge parents.

Owner deletion/reclassification and unsupported source reclassification are blocked while active or
recoverable children depend on them. `DIAGRAM_DEPENDENCY` names each child/status and identifies
source and occurrence UUIDs. Restore a trashed child if necessary, explicitly resolve its local
relationship/ADR blockers and remove the occurrence before changing the parent source. Rejected
writes preserve sources, occurrences, relationships and ADR links. Supported Person/Software System
changes remain available for sources that do not own a child.

Trash confirmations name the parent and currently active affected children. Restoration previews
the canonical root and exact trash batch through `GET /diagrams/{id}/restore-impact`. Confirm that
ID set and batch against the root restore route; changed previews require refresh/reconfirmation.
When initiated from a child whose parent is trashed, confirmation restores the parent batch first.
A child independently trashed earlier stays trashed and needs separate confirmation after the
parent is active. Cancel changes nothing; failures retain work. Successful recovery followed by a
failed refresh/load offers retry without restoring again. See
[OpenAPI 1.2.0](specs/009-c4-container-diagrams/contracts/openapi.yaml).

Populated children export scope/boundary, subtypes, metadata, externals and interactions. Browser HTML
captures the current diagram and ADR draft, then resolves current parent source metadata without
saving; CLI HTML uses persisted data. Empty children retain their boundary in SVG/HTML; Mermaid
returns `422 EMPTY_CONTAINER_MERMAID` with those alternatives and produces no file. Unsupported
content fails explicitly. Browser Context packages include active Container and Component descendants;
Container packages include active Component children; Component packages contain only that child.
Single-diagram builders and the CLI remain selected-only. Navigation appears only for included
destinations. Extract the ZIP and open `index.html` offline to follow local ADR links.

## C4 Component diagrams

In a saved Container diagram, select an Application or Datastore and activate **Create component
diagram**, or double-click it. Later entry uses **Open component diagram** or **Restore component
diagram** and retains the same UUID and owner. Save-before-first-create must succeed; canceled or
failed saves retain the draft. Retry after a failed load reuses the created child.

Add internal **Components** with name, responsibilities and technology. Container-level forms keep
Application/Datastore choices; Component forms offer only Component. Include sibling containers or
existing Container Person/Software System occurrences as supporting participants. Interactions require
a description and at least one internal endpoint; protocols are optional. Supporting details are
read-only: use **Edit source** to reach the authoritative Container or Context, then reopen or
**Refresh source details**. Moving/resizing local occurrences preserves source layout and identities.

The boundary fits internals and displaces overlapping supporting participants in one undoable edit.
Save/reopen preserves local architecture and ADR links. Titles follow the owner and are read-only;
draft owner renames update library previews before filtering/sorting. The library nests Component
children under their Container and Context UUIDs. **Return to** opens the immediate parent and
selects the exact owner, with Save/Discard/Cancel protection for diagram and ADR drafts.

Owner/source removal is blocked by active or recoverable children. A supporting Person/System retains
its immediate Container occurrence reference and its canonical Context source. Keeping the Context
source does not permit removing that Container occurrence: restore each affected child as needed,
resolve its relationship/ADR blockers and explicitly remove its local occurrence, then remove the
parent occurrence once all dependencies are cleared. No removal cascades or retargets these references.
Changing an owner between Application and Datastore retains its child.

Trash previews list all active affected descendants. Restore confirms the exact recorded batch,
ancestor-first; previously independently trashed descendants stay trashed and need separate
confirmation after their ancestors are active. Changed impact requires a fresh confirmation.

Populated Components export scope, responsibilities, technology, supporting roles, interactions and
local ADRs. Empty SVG/HTML retain the boundary; Mermaid returns `EMPTY_COMPONENT_MERMAID` with the
remedy to add a Component or choose SVG/HTML. Mermaid preserves semantic information rather than
exact canvas geometry. Invalid or unavailable required artifacts fail the entire export.

## Project boundaries

The shared domain model is authoritative. React Flow is only a visual adapter, and Mermaid export
consumes validated domain data. This keeps component UUIDs stable for relationships, ADR component
links, and group membership; renaming or repositioning an artifact never rewrites those references.
