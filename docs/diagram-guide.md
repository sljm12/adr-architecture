# Diagram editing and C4 hierarchy

[Back to README](../README.md)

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
[OpenAPI 1.2.0](../specs/009-c4-container-diagrams/contracts/openapi.yaml).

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
