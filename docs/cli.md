# Command line reference

[Back to README](../README.md)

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
permanent removal. See the [deletion validation guide](../specs/012-cli-delete-diagrams/quickstart.md)
for database, performance and workflow evidence.
