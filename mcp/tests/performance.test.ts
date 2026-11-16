import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, cpus, platform, release } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { buildApp } from '../../backend/src/api/app';
import { diagramDeletionFixture } from '../../backend/tests/component-recovery-fixture';
import { componentTestDatabase, postgresEnabled } from '../../backend/tests/persistence/component-test-database';
import { DiagramRepository } from '../../backend/src/persistence/diagram-repository';
import { AdrRepository } from '../../backend/src/persistence/adr-repository';
import { chatExportResultSchema, chatInspectionResultSchema, chatListResultSchema, chatMutationResultSchema, fitContainerLayout, type DiagramDocument } from '../../shared/src/index';
import { spawnStdioServer } from './stdio-harness';
import { buildStdioServer } from './build-server';

/** Opt-in: real production stdio + HTTP + repositories, never a default timing assertion. */
describe.skipIf(process.env.RUN_MCP_PERFORMANCE !== '1')('spec-sized MCP workload', () => {
  it('verifies completed operations and records cold/warm samples including persistence and actual ZIP bytes', async () => {
    const database = postgresEnabled ? await componentTestDatabase() : undefined;
    const diagrams = database?.diagrams ?? new DiagramRepository(), adrs = database?.adrs ?? new AdrRepository();
    const directory = await mkdtemp(join(tmpdir(), 'mcp-performance-'));
    const app = buildApp(diagrams, adrs);
    const samples: Record<string, number[]> = {};
    const errors: string[] = [];
    const fixture = await diagramDeletionFixture(diagrams, adrs);
    const selected = [fixture.ids.context, fixture.ids.parent, fixture.ids.child];
    try {
      for (const id of selected) {
        const document = (await diagrams.get(id))!;
        const internal = document.components.find(c => c.role !== 'external')!;
        while (document.components.length < 100) document.components.push({ ...internal, id: randomUUID(), name: `Scale ${document.components.length}`, sourceComponentId: null });
        const internalsForLayout = document.components.filter(c => c.role !== 'external');
        internalsForLayout.forEach((c, i) => { c.position = { x: 24 + (i % 10) * 300, y: 68 + Math.floor(i / 10) * 180 }; });
        const externals = document.components.filter(c => c.role === 'external');
        externals.forEach((c, i) => { c.position = { x: 3200, y: i * 180 }; });
        const layout = fitContainerLayout(internalsForLayout, externals);
        document.components = [...internalsForLayout, ...layout.externalComponents];
        document.boundary = document.kind === 'general' ? null : layout.boundary; document.groups = [];
        const internals = document.components.filter(c => c.role !== 'external');
        for (let n = 0; document.relationships.length < 200; n++) {
          const source = internals[Math.floor(n / 100)], target = document.components[n % 100];
          if (source.id === target.id) continue;
          document.relationships.push({ id: randomUUID(), diagramId: id, sourceComponentId: source.id, targetComponentId: target.id,
            direction: 'directed', label: `Scale relationship ${n}`, protocol: null, createdAt: document.createdAt, updatedAt: document.updatedAt });
        }
        await diagrams.replace(document);
      }
      const root = (await diagrams.get(fixture.ids.context))!;
      while ((await diagrams.list()).length < 100) {
        const empty: DiagramDocument = { ...root, id: randomUUID(), name: 'Duplicate scale', components: [], relationships: [], groups: [], boundary: null };
        await diagrams.create(empty);
      }
      buildStdioServer();
      const address = await app.listen({ host: '127.0.0.1', port: 0 });
      const harness = await spawnStdioServer({ env: { ...process.env, ADR_DIAGRAM_API_URL: address, ADR_DIAGRAM_EXPORT_DIR: directory, ADR_DIAGRAM_EXPORT_ACCESS: 'shared-local-filesystem' } });
      const call = async (name: string, args: Record<string, unknown>) => {
        const result = await harness.client.callTool({ name, arguments: args });
        if (result.isError) throw new Error(JSON.stringify(result.structuredContent));
        return result.structuredContent;
      };
      const measure = async (key: string, action: () => Promise<void>) => {
        const started = performance.now();
        try { await action(); (samples[key] ??= []).push(performance.now() - started); }
        catch (error) { errors.push(`${key}: ${String(error)}`); throw error; }
        finally {
          if (process.env.MCP_PERFORMANCE_REPORT) await writeFile(process.env.MCP_PERFORMANCE_REPORT, JSON.stringify({ partial: true, node: process.version, samples, errors }, null, 2));
        }
      };
      const inspect = async (id: string) => {
        let cursor: string | null = null, count = 0, token = '';
        do {
          const page = chatInspectionResultSchema.parse(await call('inspect_diagram', { diagramId: id, ...(cursor ? { cursor } : {}) }));
          expect(page.counts).toMatchObject({ component: 100, relationship: 200 });
          count += page.records.filter(r => r.kind === 'component' || r.kind === 'relationship').length;
          token = page.stateToken; cursor = page.nextCursor;
        } while (cursor);
        expect(count).toBe(300); return token;
      };
      const sampleCount = Number(process.env.MCP_PERFORMANCE_SAMPLES ?? 20);
      if (!Number.isInteger(sampleCount) || sampleCount < 5 || sampleCount > 100) throw new Error('Use 5–100 samples');
      try {
        for (let sample = 0; sample < sampleCount; sample++) {
          await measure('list-all-pages', async () => {
            let cursor: string | null = null; const ids: string[] = [];
            do {
              const page = chatListResultSchema.parse(await call('list_diagrams', cursor ? { cursor } : {}));
              ids.push(...page.items.map(i => i.id)); cursor = page.nextCursor;
            } while (cursor);
            expect(new Set(ids).size).toBe(100); expect(ids).not.toContain(fixture.ids.datastoreChild);
          });
          for (const [level, id] of selected.entries()) {
            let token = '';
            await measure(`inspect-level-${level}`, async () => { token = await inspect(id); });
            const component = (await diagrams.get(id))!.components.find(c => c.role !== 'external')!;
            const name = `Scale rename ${sample}`, requestId = randomUUID();
            await measure(`edit-level-${level}`, async () => {
              const result = chatMutationResultSchema.parse(await call('edit_diagram', { requestId, diagramId: id, expectedStateToken: token, edits: [{ op: 'update_element', id: component.id, changes: { name } }] }));
              expect((await diagrams.get(id))!.components.find(c => c.id === component.id)!.name).toBe(name);
              expect(await call('get_operation_result', { requestId })).toMatchObject({ status: 'committed', result });
            });
            for (const format of ['mermaid', 'html-zip']) await measure(`${format}-level-${level}`, async () => {
              const result = chatExportResultSchema.parse(await call('export_diagram', { diagramId: id, format }));
              const bytes = result.format === 'mermaid' ? Buffer.from(result.source) : await readFile(result.hostPath);
              expect(bytes.length).toBe(result.bytes);
              expect(createHash('sha256').update(bytes).digest('hex')).toBe(result.sha256);
              if (result.format === 'html-zip') await rm(result.hostPath);
            });
          }
        }
      } finally { await harness.close(); }
      const measurements = Object.fromEntries(Object.entries(samples).map(([key, values]) => {
        const sorted = values.slice().sort((a, b) => a - b), p95 = sorted[Math.ceil(sorted.length * .95) - 1];
        const targetMs = /mermaid|html-zip/.test(key) ? 30000 : 3000;
        return [key, { samples: values.length, coldMs: values[0], warmSamplesMs: values.slice(1), p95Ms: p95, targetMs, passed: p95 < targetMs }];
      }));
      const report = { capturedAt: new Date().toISOString(), node: process.version, os: `${platform()} ${release()}`, cpu: cpus()[0]?.model,
        persistence: database ? 'PostgreSQL (isolated schema)' : 'memory (not persistence acceptance)', postgres: database ? (await database.pool.query('SHOW server_version')).rows[0].server_version : null,
        fixture: '100 active diagrams plus trash; selected Context/Container/Component each 100 elements and 200 relationships', measurements, errors };
      const json = JSON.stringify(report, null, 2);
      if (process.env.MCP_PERFORMANCE_REPORT) await writeFile(process.env.MCP_PERFORMANCE_REPORT, json);
      console.log(json);
      expect(errors).toEqual([]);
      expect(Object.values(measurements).every(m => m.passed)).toBe(true);
    } finally { await app.close(); await database?.close(); await rm(directory, { recursive: true, force: true }); }
  }, 600000);
});
