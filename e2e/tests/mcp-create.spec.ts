import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { buildApp } from '../../backend/src/api/app';
import { DiagramRepository } from '../../backend/src/persistence/diagram-repository';
import { AdrRepository } from '../../backend/src/persistence/adr-repository';
import { spawnStdioServer } from '../../mcp/tests/stdio-harness';
import { createHierarchy } from '../../mcp/tests/create-workflow';
import { openLibraryDiagram } from './library-controls';
import { componentTestDatabase, postgresEnabled } from '../../backend/tests/persistence/component-test-database';

test('opens the three-level architecture authored through stdio in the saved editor', async ({ page }) => {
  execFileSync(process.execPath, ['node_modules/esbuild/bin/esbuild', 'mcp/src/main.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--target=node24', '--outfile=mcp/build/main.mjs']);
  const database = postgresEnabled ? await componentTestDatabase() : undefined;
  const diagrams = database?.diagrams ?? new DiagramRepository(), app = buildApp(diagrams, database?.adrs ?? new AdrRepository());
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const harness = await spawnStdioServer({ env: { ...process.env, ADR_DIAGRAM_API_URL: address } });
  try {
    const result = await createHierarchy(harness.client);
    const parentBefore = await diagrams.get(result.parent.diagramId);
    await page.route(/\/api\/(?:diagrams|adrs)(?:\/|$|\?)/, async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: `${address}${url.pathname.replace(/^\/api/, '')}${url.search}` });
      await route.fulfill({ response });
    });
    await page.goto('/');
    for (const [id, labels] of [[result.context.diagramId, ['Customer', 'Commerce', 'Payments']], [result.parent.diagramId, ['Web API', 'Database']], [result.child.diagramId, ['Controller', 'Repository']]] as const) {
      await openLibraryDiagram(page, id);
      for (const label of labels) await expect(page.locator('.react-flow__node').filter({ hasText: label }).first()).toBeVisible();
    }
    await page.reload();
    await openLibraryDiagram(page, result.child.diagramId);
    await expect(page.locator('.react-flow__node').filter({ hasText: 'Controller' })).toBeVisible();
    expect((await diagrams.get(result.child.diagramId))?.components.map(c => c.id).sort()).toEqual([...result.elements].sort());
    expect(await diagrams.get(result.parent.diagramId)).toEqual(parentBefore);
  } finally { await harness.close(); await app.close(); await database?.close(); }
});
