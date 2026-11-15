import { execFileSync } from 'node:child_process';
import { beforeAll, expect, it } from 'vitest';
import { buildApp } from '../../backend/src/api/app';
import { DiagramRepository } from '../../backend/src/persistence/diagram-repository';
import { AdrRepository } from '../../backend/src/persistence/adr-repository';
import { spawnStdioServer } from './stdio-harness';
import { createHierarchy } from './create-workflow';
import { componentTestDatabase, postgresEnabled } from '../../backend/tests/persistence/component-test-database';

beforeAll(() => { execFileSync(process.execPath, ['node_modules/esbuild/bin/esbuild', 'mcp/src/main.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--target=node24', '--outfile=mcp/build/main.mjs']); });
it('creates all three levels over stdio and replays saved results after adapter/API restart', async () => {
  const database = postgresEnabled ? await componentTestDatabase() : undefined;
  const diagrams = database?.diagrams ?? new DiagramRepository(), adrs = database?.adrs ?? new AdrRepository();
  let app = buildApp(diagrams, adrs);
  let address = await app.listen({ port: 0, host: '127.0.0.1' });
  let harness = await spawnStdioServer({ env: { ...process.env, ADR_DIAGRAM_API_URL: address } });
  try {
    const result = await createHierarchy(harness.client);
    expect(result.reopened).toMatchObject({ diagramId: result.child.diagramId, created: false });
    expect((await diagrams.get(result.context.diagramId))?.components).toHaveLength(3);
    expect((await diagrams.get(result.context.diagramId))?.relationships).toHaveLength(2);
    expect((await diagrams.get(result.context.diagramId))?.groups).toHaveLength(1);
    expect((await diagrams.get(result.child.diagramId))?.components.map(c => c.id).sort()).toEqual([...result.elements].sort());
    await harness.close(); await app.close();
    app = buildApp(diagrams, adrs);
    address = await app.listen({ port: 0, host: '127.0.0.1' });
    harness = await spawnStdioServer({ env: { ...process.env, ADR_DIAGRAM_API_URL: address } });
    const replay = await harness.client.callTool({ name: 'edit_diagram', arguments: result.editRequest });
    expect(replay.structuredContent).toEqual(result.child);
    const status = await harness.client.callTool({ name: 'get_operation_result', arguments: { requestId: result.createRequest.requestId } });
    expect(status.structuredContent).toMatchObject({ status: 'committed', result: result.context });
  } finally { await harness.close(); await app.close(); await database?.close(); }
}, 30000);
