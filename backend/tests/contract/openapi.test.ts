import { describe,expect,it } from 'vitest'; import fs from 'node:fs'; describe('OpenAPI contract',()=>{it('declares diagram endpoints and saved-document summaries',()=>{const s=fs.readFileSync('specs/001-software-architecture-diagrams/contracts/openapi.yaml','utf8');expect(s).toContain('/diagrams/{diagramId}:');expect(s).toContain('DiagramDocument');expect(s).toContain('List active saved-diagram summaries');expect(s).toContain('DiagramSummaryList');});it('declares the complete diagram-scoped ADR read for HTML package export',()=>{const s=fs.readFileSync('specs/007-export-interactive-html/contracts/openapi.yaml','utf8');expect(s).toContain('/diagrams/{diagramId}/adrs/full:');expect(s).toContain('componentIds');expect(s).toContain('relationshipIds');expect(s).toContain('replacementAdrId');});});
import { buildApp } from '../../src/api/app';
import { DiagramRepository } from '../../src/persistence/diagram-repository';
import { AdrRepository } from '../../src/persistence/adr-repository';
import { chatCreateRequestSchema, chatChildRequestSchema, chatEditRequestSchema, chatEditCommitSchema, chatRecoveryRequestSchema, chatRecoveryCommitSchema, chatEditSchema } from '../../../shared/src/index';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { HTTPMethods } from 'fastify';

describe('MCP HTTP contract', () => {
  const contract = JSON.parse(fs.readFileSync('specs/015-mcp-diagram-server/contracts/backend.openapi.json', 'utf8'));
  it('registers all nineteen documented operations and retains conditional-write headers', async () => {
    const app = buildApp(new DiagramRepository(), new AdrRepository());
    try {
      await app.ready();
      const operations = new Set<string>();
      for (const [path, methods] of Object.entries(contract.paths)) for (const [method, operation] of Object.entries(methods as Record<string, { operationId?: string; parameters?: { name: string }[]; responses: Record<string, unknown> }>)) {
        if (!operation.operationId) continue;
        expect(operations.has(operation.operationId)).toBe(false); operations.add(operation.operationId);
        expect(app.hasRoute({ method: method.toUpperCase() as HTTPMethods, url: path.replace(/\{([^}]+)\}/g, ':$1') })).toBe(true);
        if (operation.operationId.endsWith('Conditionally')) {
          expect(operation.parameters?.some(p => p.name === 'If-Match')).toBe(true);
          expect(operation.responses).toHaveProperty('412');
        }
      }
      expect(operations.size).toBe(19);
    } finally { await app.close(); }
  });

  it('keeps strict request keys, required fields, edit discriminants and limits aligned with shared validation', () => {
    const inputs = { CreateRequest: chatCreateRequestSchema, ChildRequest: chatChildRequestSchema, EditRequest: chatEditRequestSchema, EditCommit: chatEditCommitSchema, RecoveryRequest: chatRecoveryRequestSchema, RecoveryCommit: chatRecoveryCommitSchema };
    for (const [name, schema] of Object.entries(inputs)) {
      const generated = zodToJsonSchema(schema) as { properties: Record<string, unknown>; required: string[]; additionalProperties: boolean };
      const declared = contract.components.schemas[name];
      expect(Object.keys(declared.properties).sort()).toEqual(Object.keys(generated.properties).sort());
      expect([...declared.required].sort()).toEqual([...generated.required].sort());
      expect(declared.additionalProperties).toBe(false);
      expect(generated.additionalProperties).toBe(false);
    }
    for (const edit of chatEditSchema.innerType().options) {
      const generated = zodToJsonSchema(edit) as { properties: Record<string, { const?: string }>; required: string[] };
      const declared = Object.values(contract.components.schemas).find(s => (s as { properties?: { op?: { const?: string } } }).properties?.op?.const === generated.properties.op.const) as { properties: Record<string, unknown>; required: string[]; additionalProperties: boolean };
      expect(Object.keys(declared.properties).sort()).toEqual(Object.keys(generated.properties).sort());
      expect(declared.required.slice().sort()).toEqual(generated.required.slice().sort());
      expect(declared.additionalProperties).toBe(false);
    }
    expect(contract.components.schemas.EditRequest.properties.edits).toMatchObject({ minItems: 1, maxItems: 100 });
    expect(contract.components.schemas.CreateRequest.properties.edits.maxItems).toBe(100);
  });
});
describe('HTML source OpenAPI boundary', () => {
  it('declares the scoped source, required full members, context and all safe error responses', () => {
    const source = fs.readFileSync('specs/007-export-interactive-html/contracts/openapi.yaml', 'utf8');
    expect(source).toContain('/diagrams/{diagramId}/export/html-source:');
    expect(source).toContain('required: [entryDiagramId, sourceCapturedAt, diagrams, availability, containerContext]');
    expect(source).toContain('required: [diagram, adrs]');
    expect(source).toContain('required: [message, code, diagramId, artifactKind, field, remedy]');
    for (const status of ['200', '404', '409', '422', '500']) expect(source).toContain(`'${status}':`);
    for (const code of ['HTML_EXPORT_NOT_FOUND', 'HTML_EXPORT_SOURCE_INCOMPLETE', 'HTML_EXPORT_VALIDATION_FAILED', 'HTML_EXPORT_SOURCE_FAILED']) expect(source).toContain(code);
    expect(source).toContain('minItems: 1');
  });
});
