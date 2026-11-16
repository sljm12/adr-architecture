import { describe, expect, it } from 'vitest';
import {
  chatCommandSchema, chatEditSchema, chatResultSchema, chatToolInputSchemas,
  chatCreateRequestSchema, chatChildRequestSchema, chatEditRequestSchema, chatEditCommitSchema,
  chatRecoveryRequestSchema, chatRecoveryCommitSchema, chatListResultSchema, chatOperationStatusSchema,
  validateChatEditsForLevel, diagramDocumentSchema, chatExportResultSchema,
} from '../src/index';
import { readFileSync } from 'node:fs';
import { generalParentFixture } from './container-fixtures';

const id = '123e4567-e89b-42d3-a456-426614174000';

describe('chat command contracts', () => {
  it('requires actual format-specific export content and rejects mixed or incomplete delivery', () => {
    const metadata = { status: 'succeeded', diagramId: id, savedState: true, capturedAt: '2026-11-16T00:00:00.000Z', filename: 'diagram.mmd', bytes: 10, sha256: 'a'.repeat(64), summary: 'Saved export' };
    const mermaid = { ...metadata, format: 'mermaid', mimeType: 'text/vnd.mermaid', source: 'flowchart TD' };
    expect(chatResultSchema.parse(mermaid)).toEqual(mermaid);
    expect(chatExportResultSchema.safeParse({ ...mermaid, source: undefined }).success).toBe(false);
    expect(chatExportResultSchema.safeParse({ ...mermaid, hostPath: '/tmp/pretend.zip' }).success).toBe(false);
    const zip = { ...metadata, format: 'html-zip', filename: 'diagram.zip', mimeType: 'application/zip', hostPath: '/tmp/diagram.zip', fileUri: 'file:///tmp/diagram.zip' };
    expect(chatExportResultSchema.parse(zip)).toEqual(zip);
    for (const change of [{ hostPath: undefined }, { fileUri: 'not a URI' }, { bytes: 0 }, { sha256: 'unverified' }, { savedState: false }]) expect(chatExportResultSchema.safeParse({ ...zip, ...change }).success).toBe(false);
  });
  it('accepts strict command inputs but excludes server approval fields', () => {
    expect(chatCommandSchema.safeParse({ command: 'inspect_diagram', diagramId: id }).success).toBe(true);
    expect(chatCommandSchema.safeParse({ command: 'edit_diagram', requestId: id, diagramId: id, expectedStateToken: 'abc', edits: [], confirmed: true }).success).toBe(false);
    expect(chatCommandSchema.safeParse({ command: 'list_diagrams', pageSize: 101 }).success).toBe(false);
  });

  it('accepts all edit discriminants and rejects immutable or unknown fields', () => {
    const edits = [
      { op: 'rename_diagram', name: 'New name' },
      { op: 'add_element', id, name: 'System', type: 'software-system' },
      { op: 'update_element', id, changes: { name: 'Renamed' } },
      { op: 'include_supporting', id, sourceComponentId: id },
      { op: 'add_relationship', id, sourceComponentId: id, targetComponentId: id, direction: 'directed', label: null },
      { op: 'update_relationship', id, changes: { label: 'calls' } },
      { op: 'remove_element', id }, { op: 'remove_relationship', id },
      { op: 'add_group', id, name: 'Group', memberComponentIds: [id, '123e4567-e89b-42d3-a456-426614174001'] },
      { op: 'update_group', id, changes: { name: 'Group 2' } }, { op: 'remove_group', id },
    ];
    for (const edit of edits) expect(chatEditSchema.safeParse(edit).success).toBe(true);
    expect(chatEditSchema.safeParse({ op: 'update_element', id, changes: { diagramId: id } }).success).toBe(false);
    expect(chatEditSchema.safeParse({ op: 'add_element', id, name: 'x', surprise: true }).success).toBe(false);
  });

  it('validates result status and identity fields', () => {
    expect(chatResultSchema.safeParse({ status: 'failed', message: 'Bad input', code: 'INVALID_INPUT', remedy: 'Correct input' }).success).toBe(true);
    expect(chatResultSchema.safeParse({ status: 'succeeded', summary: 'ok', diagramId: 'bad' }).success).toBe(false);
  });

  it('matches the OpenAPI request fields and required inputs', () => {
    const contract = JSON.parse(readFileSync('specs/015-mcp-diagram-server/contracts/backend.openapi.json', 'utf8'));
    for (const [key, schema] of Object.entries({
      CreateRequest: chatCreateRequestSchema, ChildRequest: chatChildRequestSchema,
      EditRequest: chatEditRequestSchema, RecoveryRequest: chatRecoveryRequestSchema,
      EditCommit: chatEditCommitSchema, RecoveryCommit: chatRecoveryCommitSchema,
    })) {
      const expected = contract.components.schemas[key];
      expect(Object.keys(schema.shape).sort()).toEqual(Object.keys(expected.properties).sort());
      const required = Object.entries(schema.shape).filter(([, value]) => !value.isOptional()).map(([key]) => key);
      expect(required.sort()).toEqual([...expected.required].sort());
    }
    const operations = contract.components.schemas.Edit.oneOf.map((entry: { $ref: string }) =>
      contract.components.schemas[entry.$ref.split('/').at(-1)!].properties.op.const);
    expect([...chatEditSchema.innerType().optionsMap.keys()].sort()).toEqual(operations.sort());
  });

  it('keeps approval evidence out of every public tool schema', () => {
    expect(Object.keys(chatToolInputSchemas)).toHaveLength(10);
    for (const schema of Object.values(chatToolInputSchemas)) {
      for (const key of ['approval', 'accepted', 'confirmed', 'impactToken', 'channel'])
        expect(Object.keys(schema.shape)).not.toContain(key);
    }
    const request = { requestId: id, diagramId: id, expectedStateToken: 'snapshot', edits: [{ op: 'rename_diagram', name: 'New' }] };
    expect(chatEditRequestSchema.safeParse({ ...request, approval: { accepted: true } }).success).toBe(false);
    expect(chatEditCommitSchema.safeParse({ request, approval: { impactToken: 'impact', channel: 'mcp-form-elicitation', accepted: true } }).success).toBe(true);
    expect(chatEditCommitSchema.safeParse({ request, approval: { impactToken: 'impact', channel: 'chat', accepted: true } }).success).toBe(false);
  });

  it('bounds edits and cursor inputs and requires nonempty mutable changes', () => {
    const request = { requestId: id, diagramId: id, expectedStateToken: 's', edits: Array.from({ length: 100 }, () => ({ op: 'rename_diagram', name: 'n' })) };
    expect(chatEditRequestSchema.safeParse(request).success).toBe(true);
    expect(chatEditRequestSchema.safeParse({ ...request, edits: [...request.edits, request.edits[0]] }).success).toBe(false);
    expect(chatToolInputSchemas.inspect_diagram.safeParse({ diagramId: id, cursor: '' }).success).toBe(false);
    expect(chatEditSchema.safeParse({ op: 'update_element', id, changes: {} }).success).toBe(false);
    expect(chatEditSchema.safeParse({ op: 'add_element', id: 'wrong', name: 'n', type: 'person' }).success).toBe(false);
    expect(chatEditSchema.safeParse({ op: 'add_group', id, name: 'g', memberComponentIds: [id, id] }).success).toBe(false);
    expect(chatEditSchema.safeParse({ op: 'update_element', id, changes: { technology: 'x'.repeat(201) } }).success).toBe(false);
  });

  it('requires level details without making historical Context data unreadable', () => {
    const add = { op: 'add_element' as const, id, name: 'API', type: 'container' as const };
    expect(() => validateChatEditsForLevel([add], 'container')).toThrow();
    expect(chatEditSchema.safeParse(add).success).toBe(false);
    expect(() => validateChatEditsForLevel([{ ...add, description: 'API', technology: 'TypeScript', containerType: 'application' }], 'container')).not.toThrow();
    expect(() => validateChatEditsForLevel([{ ...add, type: 'component', description: 'Handler', technology: 'TypeScript' }], 'component')).not.toThrow();
    expect(() => validateChatEditsForLevel([add], 'general')).toThrow();
    const legacy = generalParentFixture(); legacy.components[0].type = 'Historical free-form type';
    expect(diagramDocumentSchema.safeParse(legacy).success).toBe(true);
  });

  it('rejects incomplete or contradictory result shapes', () => {
    expect(chatResultSchema.safeParse({ status: 'succeeded', summary: 'ok' }).success).toBe(false);
    expect(chatResultSchema.safeParse({ status: 'unknown', code: 'OUTCOME_UNKNOWN', message: 'Unknown', remedy: 'Reconcile by request ID', requestId: id }).success).toBe(true);
    expect(chatOperationStatusSchema.safeParse({ requestId: id, status: 'committed' }).success).toBe(false);
    expect(chatListResultSchema.safeParse({ savedState: true, complete: true, nextCursor: 'more', items: [], counts: {} }).success).toBe(false);
  });
});
