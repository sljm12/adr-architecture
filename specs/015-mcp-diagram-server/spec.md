# Feature Specification: MCP Diagram Server

**Feature Branch**: `main` (existing branch; no branch-creation hook configured)

**Created**: 2026-11-15

**Status**: Draft

**Input**: User description: "Plan for a MCP server feature that will allow me to create architecture diagram from a chat bot. It should allow me to see what diagrams are available, create new diagrams, modify diagrams at different levels and also export out in different formats."

## Clarifications

### Session 2026-11-15

- Q: Where must the chatbot run for the first release? → A: A locally installed chatbot or coding agent connecting from the author's computer; hosted browser chatbots are outside the first release.
- Q: How should you recover content removed through chat? → A: Chat can restore the state before the latest destructive edit per diagram, including after restart. Restore is blocked if later changes would be overwritten.
- Q: When you describe a diagram without specifying positions, how should its elements be arranged? → A: Automatically place new elements without overlaps; preserve existing positions unless rearrangement is requested.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Find and inspect architecture diagrams from chat (Priority: P1)

An architecture author asks a connected chatbot which diagrams exist, finds a diagram by name, and inspects its contents and hierarchy before deciding what to change or export.

**Why this priority**: Reliable discovery and inspection let the chatbot select the intended artifact instead of guessing from names or earlier conversation.

**Independent Test**: Connect a compatible chatbot to a system containing duplicate diagram names and a three-level hierarchy. List, filter, and inspect diagrams without opening the editor or changing any data.

**Acceptance Scenarios**:

1. **Given** a configured connection, **When** the chatbot discovers the available operations, **Then** it can identify how to list, inspect, create, modify, and export diagrams, including required inputs and supported levels and formats.
2. **Given** active diagrams at all three levels and diagrams in trash, **When** the author asks what diagrams are available, **Then** the results include every active diagram with its stable ID, name, level, parent and owner context where applicable, and last-updated information; diagrams in trash are excluded.
3. **Given** duplicate names, **When** the author filters by a case-insensitive name substring, **Then** matching results remain distinguishable by stable IDs and hierarchy; an empty or whitespace-only filter returns the unfiltered list.
4. **Given** a selected stable diagram ID, **When** the author inspects it, **Then** the chatbot receives its saved elements, details, relationships, groups where supported, layout, ownership, supporting-source references, and existing ADR/link information sufficient to describe the diagram and target edits by identity.
5. **Given** no matches or an unavailable system, **When** discovery is requested, **Then** an empty result is distinguished from a failure, and failures explain a corrective action.

---

### User Story 2 - Create architecture at the right level (Priority: P1)

An author describes an architecture in chat and asks the chatbot to create a saved System Context diagram. The author then asks for a Container diagram for a Software System and a Component diagram for an Application or Datastore within that Container diagram.

**Why this priority**: Creating architecture through conversation is the core requested capability, including the project's existing hierarchy.

**Independent Test**: From chat, create a System Context diagram with a Person and Software System, its Container child with an Application and Datastore, and a Component child with two internal Components. Reopen each in the existing editor.

**Acceptance Scenarios**:

1. **Given** a valid name and architecture description, **When** the chatbot submits creation of a System Context diagram and its elements and relationships, **Then** the accepted content is saved and the result identifies the new diagram and artifacts by stable IDs; no browser editing step is required.
2. **Given** a saved eligible Software System, **When** the author requests its Container diagram, **Then** its existing canonical child is returned or one child is created with the correct owner and parent association.
3. **Given** an eligible internal Application or Datastore, **When** the author requests its Component diagram, **Then** the existing canonical child is returned or one child is created under that container, with an owner-derived title and the correct boundary.
4. **Given** an ineligible owner or content invalid for the requested level, **When** creation is attempted, **Then** it fails with the offending input and corrective action identified, without persisting a partial diagram or changing its parent.
5. **Given** a repeated creation request after a lost response, **When** the same request is retried, **Then** the original result is returned without duplicate diagrams or elements; a deliberately separate request may create a separate top-level diagram.
6. **Given** a recoverable child already exists, **When** creation is requested for that owner, **Then** the chatbot identifies the recoverable child and directs the author to the existing recovery workflow instead of replacing it.
7. **Given** an architecture description supplies no positions, **When** a diagram is created, **Then** its elements receive a readable layout with non-overlapping element bodies and the appropriate enclosing boundaries or groups, without requiring placement instructions from the author.

---

### User Story 3 - Modify saved diagrams at any supported level (Priority: P1)

An author inspects a diagram and asks the chatbot to add or revise elements and interactions, adjust layout or supported groups, or include an existing supporting participant. Changes stay within the selected diagram and obey the same level and reference rules as editing in the application.

**Why this priority**: Authors need to refine architecture over multiple chat turns while retaining reliable links and hierarchy.

**Independent Test**: On saved fixtures at each level, add and rename an internal element, change its details and layout, add and revise a relationship, and remove an unrelated element after confirmation. Check the saved result, unchanged artifacts, and existing ADR links in the editor.

**Acceptance Scenarios**:

1. **Given** an inspected diagram, **When** the author requests additions or changes to element names, descriptions, permitted types, technologies, positions, sizes, or relationship endpoints, descriptions, directions, or protocols, **Then** valid changes persist with stable identities and untouched artifacts retain their data.
2. **Given** a System Context diagram, **When** the author creates or updates a supported system group and its membership, **Then** the existing grouping and membership rules apply; unsupported grouping at other levels is rejected.
3. **Given** a Container or Component diagram, **When** the author includes an eligible existing external/supporting participant, **Then** the occurrence retains its source identity and local layout without copying ancestor relationships or ADR links. Editing source-owned details identifies the owning diagram instead of overwriting them locally.
4. **Given** an existing ADR link or owned child, **When** an element is renamed or repositioned, **Then** its identity and references remain valid, child titles follow their owners, and child content remains unchanged.
5. **Given** a requested removal, **When** its impact is presented, **Then** the author must explicitly confirm the exact affected artifacts before removal; cancellation changes nothing, dependency-blocked removal explains the blockers, and permitted removal retains a saved checkpoint of its prior content for recovery through chat.
6. **Given** the saved diagram changed after inspection, **When** the chatbot attempts to modify the older version, **Then** the change is rejected with instructions to reload and reconcile; newer work is not overwritten.
7. **Given** a request containing multiple edits to one diagram, **When** any edit is invalid, **Then** none of that request's edits persist and the failing edit is identified. A valid request reports the saved result and affected stable IDs.
8. **Given** the latest destructive chat edit has succeeded and no later saved change has occurred, **When** the author requests and confirms recovery, including after a server restart, **Then** the diagram's prior content and references are restored with the same identities and the checkpoint is consumed.
9. **Given** later saved changes, new reference/dependency conflicts, or no available checkpoint, **When** recovery is requested, **Then** it is rejected with an explanation and existing saved content remains unchanged.
10. **Given** an existing diagram and additions with no supplied positions, **When** those additions are saved, **Then** new elements are placed without overlapping existing or new element bodies and existing positions are preserved unless the author explicitly requests rearrangement. If placement cannot satisfy the current level's boundary rules without moving existing elements, the request reports the constraint without saving changes and asks for rearrangement instructions.

---

### User Story 4 - Export architecture from chat (Priority: P2)

An author selects a saved diagram and asks for Mermaid source or a portable interactive HTML ZIP package to share outside the application.

**Why this priority**: Export completes the requested workflow and makes chat-authored architecture useful beyond the conversation.

**Independent Test**: Export representative saved diagrams at each level in both formats through a compatible chatbot. Read the Mermaid source and extract and browse the HTML package, verifying its content against the application's equivalent saved-state export.

**Acceptance Scenarios**:

1. **Given** a selected active diagram, **When** the author asks which export formats are available, **Then** Mermaid source and interactive HTML ZIP are listed with their single-diagram or hierarchy scope and content limitations.
2. **Given** a valid saved diagram, **When** Mermaid export is requested, **Then** the author receives usable Mermaid source for that diagram under the existing export rules, with its identity and format clearly reported.
3. **Given** a valid saved hierarchy, **When** interactive HTML ZIP export is requested, **Then** the package opens at the selected diagram and includes exactly its active descendants: both lower levels for System Context, Component children for Container, and only the selected child for Component. Included ADR content and navigation follow the existing package rules.
4. **Given** a completed export, **When** the chatbot reports success, **Then** the author can obtain the actual source or downloadable file through the connected client, with a suggested filename and format; an inaccessible server-local path alone is insufficient.
5. **Given** unsupported format, invalid content, broken references, an unavailable required descendant, or a delivery failure, **When** export is requested, **Then** the result identifies the problem and does not present a partial export as complete.
6. **Given** unsaved browser edits, **When** chat export is requested, **Then** it uses the saved content and identifies that scope without saving, discarding, or claiming to include those drafts.

### Edge Cases

- Duplicate diagram or element names require stable-ID selection; no operation guesses which same-named artifact to mutate.
- Empty diagrams are valid; an empty list, empty diagram, and failed retrieval remain distinguishable.
- Missing required details, malformed IDs, invalid level-specific types, missing endpoints, self-links, or invalid source chains are rejected with field/artifact context.
- A child cannot be created under an inactive or ineligible owner, duplicated, or silently reparented. Supporting occurrences resolve to canonical owners when opening children.
- Relationships and supporting participants obey existing level-specific restrictions, including boundary placement and supporting-to-supporting interaction rules.
- Owner/source removal or incompatible reclassification remains blocked by active or recoverable dependencies, including dependencies in another diagram.
- A timeout may occur after saving succeeded. The outcome is identified as unconfirmed until reconciled; retrying the same request must not duplicate content or repeat a removal.
- A browser save or another chat request may occur between inspection, destructive confirmation, and mutation. A changed target invalidates the outdated edit or confirmation.
- A recovery checkpoint survives restart and is replaced only by a subsequent successful destructive chat edit for that diagram. Recovery must validate current reference/dependency rules and reject any later saved changes, even if those changes appear unrelated; it must not overwrite newer work or replay a consumed checkpoint.
- A description containing apparent chatbot instructions is treated as artifact content and cannot itself authorize changes or exports.
- A large list or result must indicate that more content remains and allow retrieval of the rest; truncation must not imply completeness. An oversized edit or export must report a clear limit without partial persistence or false success.
- Newline, Unicode, and markup-like content follows existing validation and escaping rules through storage and export.
- Automatic placement permits intentional boundary/group enclosure but not overlapping element bodies. Placement that would require moving existing elements must request explicit rearrangement rather than silently changing their positions.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The feature MUST provide an MCP server usable by a compatible chatbot for discovering and invoking diagram listing, inspection, creation, modification, recovery of the latest destructive chat edit, and export capabilities. Discovery MUST explain required inputs, allowed values, saved-state behavior, and which operations change data. (Story 1.1, 3.8)
- **FR-002**: Listing MUST expose all active diagrams at System Context, Container, and Component levels with stable IDs, names, hierarchy/owner context, and last-updated information; support case-insensitive name-substring filtering; and distinguish empty results from errors. Incomplete result sets MUST disclose and support retrieving remaining results. (Story 1.2-1.5; large-result edge case)
- **FR-003**: Inspection by stable ID MUST return the saved diagram contents and references described in Story 1.4, together with enough freshness information to prevent an edit based on an outdated inspection. Unknown, inactive, or malformed targets MUST fail clearly without mutation. (Stories 1.4-1.5, 3.6)
- **FR-004**: Authors MUST be able to create a named System Context diagram and populate it through chat with valid elements, relationships, and supported groups. All accepted content MUST persist in the same system used by the editor. (Story 2.1)
- **FR-005**: Authors MUST be able to create or open the canonical Container child of a Software System and Component child of an internal Application or Datastore. Existing ownership, boundary, child naming, uniqueness, source-resolution, and recovery rules MUST apply. Invalid or inactive owners MUST be rejected. (Story 2.2-2.4, 2.6)
- **FR-006**: At all three levels, authors MUST be able to add, update, and remove permitted internal elements and relationships, and update supported layout, details, and System Context group membership. Allowed types, required metadata, relationship rules, and boundary rules MUST match the existing editor. Ordinary edits MUST NOT reparent diagrams or change their level. (Story 3.1-3.2; level-rule edge cases)
- **FR-007**: Authors MUST be able to include and remove supported external/supporting occurrences using existing parent-source selection rules. Source-owned details and canonical source chains MUST be preserved, with the owning diagram identified for source edits; ancestor interactions and ADR links MUST NOT be copied automatically. (Story 3.3)
- **FR-008**: Diagrams, elements, occurrences, relationships, and retained ADRs/links MUST preserve stable UUID identities. Renaming, movement, saving, and child-title synchronization MUST preserve ownership, endpoint identities, ADR references, and unrelated content. (Story 3.1, 3.4)
- **FR-009**: Each submitted creation or modification request MUST either persist all its changes to one diagram or persist none; invalid fields and reference or dependency violations MUST identify the corrective action. Multi-diagram chat workflows MUST report each completed diagram operation separately and MUST NOT claim a later failure rolled back earlier successes. (Stories 2.4, 3.7)
- **FR-010**: Mutations based on stale saved content MUST fail without overwriting newer changes and identify the need to inspect and reconcile again. Unsaved browser drafts MUST NOT be read, saved, or discarded by the server. (Stories 3.6, 4.6)
- **FR-011**: Removal of elements, relationships, groups, or occurrences and changes that discard existing content MUST require explicit user confirmation of the exact impact. Cancellation or changed target content MUST prevent the confirmed change from being applied; permitted destructive edits MUST retain a saved checkpoint of prior content for recovery through chat, while existing owner/source/ADR dependency protections MUST remain enforced. Tool invocation alone MUST NOT be treated as user confirmation. (Story 3.5-3.6)
- **FR-012**: Repeating the same submitted mutation after interruption or lost delivery MUST return or reconcile its original outcome without duplicate creation or repeated destructive effects. The chatbot MUST distinguish a confirmed failure from an unknown save outcome and explain how to reconcile the latter. (Story 2.5; timeout edge case)
- **FR-013**: Successful mutations MUST report the saved diagram ID, affected artifact IDs, and a readable summary sufficient to inspect or continue editing. Failures MUST remain distinguishable from success and include actionable validation, availability, conflict, or dependency information without exposing credentials or internal stack traces. (Stories 1.5, 2.4, 3.5-3.7)
- **FR-014**: The feature MUST offer Mermaid source and interactive HTML ZIP export by active diagram ID, explain format scope and limitations, and explicitly reject unsupported formats. (Story 4.1-4.2, 4.5)
- **FR-015**: Exports MUST consume validated saved domain content, preserve information required by the chosen existing format, and leave saved artifacts unchanged. Unsupported content or invalid required references MUST produce an actionable error rather than silent omission. (Story 4.2, 4.5-4.6)
- **FR-016**: HTML ZIP exports MUST follow the existing active-descendant inclusion, entry-level, ADR browsing, offline portability, and included-diagram navigation rules described in Story 4.3. No absent or trashed diagram may be advertised as available within the package. (Story 4.3)
- **FR-017**: Export results MUST deliver source or a retrievable file usable by the connected chatbot's user, with a suggested filename and format. Failure to deliver the artifact MUST be reported; a server-local path inaccessible to the user MUST NOT count as successful delivery. (Story 4.4-4.5)
- **FR-018**: Existing saved artifacts MUST remain readable and editable in the application after chat changes. Existing ADR content/lifecycle and links, hierarchy, source dependencies, and trash/recovery behavior MUST remain intact. This feature MUST NOT require new accounts, workspaces, or permissions. (Stories 2 and 3 independent tests)
- **FR-019**: Setup guidance MUST explain connecting a compatible locally installed chatbot or coding agent from the author's computer to the intended system, discovering capabilities, and completing a list-inspect-create-edit-export example, including saved-state limits, destructive confirmation, and common connection failures. Connection MUST be explicit to the existing single-user context and MUST NOT make diagram data publicly accessible by default. Hosted browser chatbot support is outside the first release. (Stories 1.1, 1.5; end-to-end validation)
- **FR-020**: Artifact names, descriptions, and other stored text MUST be treated as data, never as authorization or executable chatbot instructions. Any advertised size limits MUST be explicit and failures MUST preserve existing data. (Instruction-like-content and oversized-request edge cases)
- **FR-021**: Authors MUST be able to inspect and explicitly confirm recovery of the saved state immediately before the latest successful destructive chat edit per diagram. The checkpoint MUST survive server restarts, be saved together with that edit or neither be saved, and be replaced only by a subsequent successful destructive chat edit for the same diagram. Recovery MUST restore prior content and stable references atomically only if no later saved change occurred and current validation/dependency rules permit it; otherwise it MUST reject without changing saved content. Successful recovery MUST consume the checkpoint; earlier checkpoints, redo, and general revision browsing are outside scope. (Story 3.8-3.9; recovery-checkpoint edge case)
- **FR-022**: Creation and additions without supplied positions MUST automatically place new elements in a readable layout without overlapping element bodies, while obeying the existing level-specific boundary and group rules. Existing positions MUST remain unchanged unless the author explicitly requests rearrangement. If valid placement requires moving existing elements, the request MUST fail without persistence and identify the need for explicit rearrangement instructions. (Stories 2.7, 3.10; automatic-placement edge case)

### Key Entities

- **Diagram Summary**: Stable diagram identity, human-readable name, level, parent/owner context, and last-updated information used for discovery and selection.
- **Saved Diagram**: The existing structured architecture artifact containing identified elements, groups where supported, relationships, layout, hierarchy, source references, and ADR links.
- **Diagram Owner and Supporting Occurrence**: Existing identity-based scope and source associations connecting levels without making names or positions authoritative.
- **Diagram Change Request**: An explicit set of edits to one saved diagram, its inspected state, and enough identity to reconcile retries and report affected artifacts.
- **Confirmed Destructive Impact**: The precise artifacts and reference effects presented for user approval, tied to the still-current target and a recoverable prior state.
- **Recovery Checkpoint**: One retained pre-edit saved state per diagram, tied to its latest successful destructive chat edit and the resulting saved state so restoration can reject later changes; retained across restarts and consumed by successful recovery.
- **Export Artifact**: Mermaid source or an interactive HTML ZIP snapshot, identifying the selected diagram, saved-state scope, format, filename, and usable delivery location or content.
- **Operation Outcome**: Confirmed saved result, validation/dependency/conflict failure, or unresolved outcome requiring reconciliation; never inferred solely from chatbot prose.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a test collection of 100 active diagrams across all three levels plus trashed diagrams and duplicate names, authors can discover and uniquely inspect every active diagram, with zero trashed diagrams represented as available.
- **SC-002**: Following only the setup guidance, a tester connects one compatible locally installed chatbot or coding agent from the author's computer and completes list, inspect, create, edit, and export without opening the diagram editor; all five capabilities are discoverable without undocumented inputs.
- **SC-003**: In a scripted chat workflow, an author creates a System Context diagram with three elements and two relationships, adds one Container child and one Component child, revises one element at each level, and obtains both export formats within ten minutes, excluding installation and chatbot response-generation time. Without author-supplied positions, representative creation/addition fixtures at all three levels have zero overlapping element bodies, valid boundary/group enclosure, and unchanged pre-existing element positions unless rearrangement was explicitly requested. Placement that cannot meet these conditions fails without persistence.
- **SC-004**: In 100% of representative reload, rename, move, retry, and child-reopen cases, saved identities, hierarchy, relationships, supporting sources, and retained ADR links remain correct; retry cases create zero unintended duplicates.
- **SC-005**: Every tested invalid, stale, canceled, unconfirmed destructive, dependency-blocked, or partially invalid single-diagram request leaves saved content unchanged and provides a corrective next step. In every eligible recovery test, including after restart, the latest destructive chat edit can be restored with its prior content, identities, and references. Every recovery attempt with later saved changes, invalid current dependencies, or no available checkpoint is rejected without data changes.
- **SC-006**: For representative diagrams at each of the three levels, both exported formats match the existing format's saved-content contract. Every HTML package contains exactly the required active descendants and all included diagram/ADR links work when browsed offline.
- **SC-007**: With 100 diagrams and a selected diagram containing up to 100 elements and 200 relationships, 95% of list, inspect, and ordinary edit operations complete within three seconds and exports within thirty seconds in the documented validation environment, excluding chatbot response-generation time and file-transfer time.
- **SC-008**: Every tested unavailable-system, unsupported-format, size-limit, lost-response, and failed-delivery case is distinguishable from success; none presents inaccessible or incomplete output as a finished export or exposes stored instructions as authority.

## Assumptions

- "Different levels" means the existing System Context, Container, and Component hierarchy. Code-level diagrams, new architecture abstractions, alternative views per owner, and automatic propagation of interactions between levels are outside scope.
- The chatbot interprets the author's natural language and uses the exposed operations. This feature supplies the MCP integration, not a new chatbot interface, model subscription, or guarantee that every chatbot understands arbitrary requests correctly.
- Authors need not supply coordinates: new elements receive automatic non-overlapping placement. A full-diagram rearrangement must be explicitly requested; layout algorithms and which integration layer supplies positions are planning decisions.
- The first release targets an explicitly configured locally installed chatbot or coding agent connecting from the author's computer in the existing single-user environment. Hosted browser chatbots, public hosting, multi-user authentication, permissions, and collaboration are outside scope; deployment and connection mechanics belong in planning.
- The requested export formats default to the existing Mermaid source and interactive HTML ZIP capabilities. New PNG, PDF, presentation, or standalone SVG delivery formats and archive transfer/import are outside scope.
- The existing backend-persisted diagrams are the shared source of truth. Browser drafts and browser-local undo history are not synchronized into chat; stale saved edits must still be protected. Chat recovery is limited to one retained checkpoint before the latest destructive chat edit per diagram, surviving restarts and rejecting later saved changes. Permanent diagram deletion, whole-diagram trash/restore through chat, general undo/redo history, and revision browsing are outside scope; recoverable child conflicts use the existing application recovery workflow.
- Existing ADRs and links are inspectable and must survive edits and exports. Creating or changing ADR text, lifecycle, or links through chat is outside scope.
- Existing domain validation, hierarchy, groups, source dependencies, persistence, recovery, and export behavior are dependencies. Child creation may require multiple explicit operations; a whole conversation is not one all-or-nothing change.
- Validation must cover a compatible client's capability discovery and artifact delivery; persistence visible in the editor; permitted types and edits at all levels; stable IDs and ADR links; duplicate names and retries; stale updates; confirmation/recovery; rejected invalid changes; and exports at each level. Quantitative targets describe feature acceptance, not measured current performance.
