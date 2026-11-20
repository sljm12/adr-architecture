# ADR Diagram

![C4ADR logo](images/logo.png)

C4ADR (pronounced "Ceeee-Adder") is a browser-based tool for creating software architecture
diagrams and recording Architecture Decision Records (ADRs) linked to diagram components.
Model systems through C4 System Context, Container, and Component diagrams, capture their
relationships and decisions, and share the results through portable exports.

Diagrams and decisions are saved through a REST API to PostgreSQL. Stable UUIDs keep
relationships and ADR links intact when components are renamed or moved.

## What you can do

- Create linked C4 System Context, Container, and Component diagrams.
- Arrange components, labeled relationships, and movable system groups.
- Record ADRs and link decisions to the components they affect.
- Save and reopen diagrams, with clear save status and undo/redo during editing.
- Move diagrams to recoverable Trash and restore them later.
- Export Mermaid diagrams or interactive HTML packages for offline browsing.
- Transfer saved hierarchies using archives with import review and recovery.
- Work with saved diagrams through the command line or a local MCP client.

## Setup

Choose how you want to run the application:

- **Docker:** follow [Docker setup](#docker-setup) to run with bundled PostgreSQL or an existing
  database. The [operations guide](docs/docker.md) covers backups, upgrades, logs, and networking.
- **Local development:** follow [local development setup](#local-development-setup) to run
  the application from source with Node.js, npm, and PostgreSQL.

Database migrations are manual. Follow the instructions for your chosen setup before starting
against a new or upgraded database.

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

Prerequisites: Node.js 24 or newer, npm, and PostgreSQL when using the database deployment.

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

## Usage guides

- [Diagram editing and C4 hierarchy](docs/diagram-guide.md): groups, child diagrams, source
  participants, navigation, and recovery.
- [Exports and archives](docs/exports-and-archives.md): Mermaid, HTML packages, stylesheet
  customization, and archive import/export.
- [Command line](docs/cli.md): list, export, trash, permanently delete, and clear Trash.
- [Local MCP tools](docs/mcp.md): build and configure the adapter, inspect and edit diagrams,
  review destructive changes, recover edits, and deliver exports.

## Project boundaries

The shared domain model is authoritative. React Flow is only a visual adapter, and Mermaid export
consumes validated domain data. This keeps component UUIDs stable for relationships, ADR component
links, and group membership; renaming or repositioning an artifact never rewrites those references.
