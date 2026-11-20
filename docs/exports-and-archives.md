# Exports and archives

[Back to README](../README.md)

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
[`package-format.md`](../specs/007-export-interactive-html/contracts/package-format.md).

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
is unchanged. See [Spec 013 validation](../specs/013-diagram-archive-transfer/validation.md).
