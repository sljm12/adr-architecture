import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { buildApp } from '../../backend/src/api/app';
import { diagramDeletionFixture } from '../../backend/tests/component-recovery-fixture';
import { buildStdioServer } from '../../mcp/tests/build-server';
import { spawnStdioServer } from '../../mcp/tests/stdio-harness';
import { chatExportResultSchema } from '../../shared/src/index';
import { activateOfflineTextLink, disableOfflinePackageNetwork, extractHtmlPackageArchive, openOfflinePackagePage, relocateOfflinePackage } from './html-package-fixtures';
import { openLibraryDiagram } from './library-controls';

test('MCP ZIPs relocate and retain exact hierarchy, escaped Unicode and keyboard ADR navigation offline at every level', async ({ page, context }) => {
  buildStdioServer();
  const fixture = await diagramDeletionFixture();
  const child = fixture.repository.get(fixture.ids.child)!;
  child.components[0].name = 'Handler 字 <script> & "quoted"';
  await fixture.repository.replace(child);
  const app = buildApp(fixture.repository, fixture.adrs);
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const output = await mkdtemp(join(tmpdir(), 'mcp-export-browser-'));
  const harness = await spawnStdioServer({ env: { ...process.env, ADR_DIAGRAM_API_URL: address, ADR_DIAGRAM_EXPORT_DIR: output, ADR_DIAGRAM_EXPORT_ACCESS: 'shared-local-filesystem' } });
  try {
    await page.route(/\/api\/(?:diagrams|adrs)(?:\/|$|\?)/, async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: `${address}${url.pathname.replace(/^\/api/, '')}${url.search}` });
      await route.fulfill({ response });
    });
    await page.goto('/'); await openLibraryDiagram(page, fixture.ids.child);
    await page.locator(`.react-flow__node[data-id="${child.components[0].id}"]`).click();
    const inspector = page.getByLabel('Diagram inspector');
    await inspector.getByLabel('Component name').fill('Unsaved browser draft');
    await inspector.getByRole('button', { name: 'Save component', exact: true }).click();
    await expect(page.locator('.react-flow__node').filter({ hasText: 'Unsaved browser draft' })).toBeVisible();
    expect((await fixture.repository.get(fixture.ids.child))!.components[0].name).toBe(child.components[0].name);
    // Leaving the browser draft is deliberate; it never enters the chat export.
    page.on('dialog', dialog => dialog.accept());
    await disableOfflinePackageNetwork(context);
    const network: string[] = [];
    page.on('request', r => { if (/^https?:/.test(r.url())) network.push(r.url()); });
    for (const [entry, members] of [[fixture.ids.context, [fixture.ids.context, fixture.ids.parent, fixture.ids.child]], [fixture.ids.parent, [fixture.ids.parent, fixture.ids.child]], [fixture.ids.child, [fixture.ids.child]]] as const) {
      const result = chatExportResultSchema.parse((await harness.client.callTool({ name: 'export_diagram', arguments: { diagramId: entry, format: 'html-zip' } })).structuredContent);
      if (result.format !== 'html-zip') throw new Error('Expected delivered ZIP');
      const bytes = await readFile(result.hostPath);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(result.sha256);
      const extracted = join(output, entry);
      const { files } = await extractHtmlPackageArchive(bytes, extracted);
      expect(Object.values(files).join()).not.toContain('Unsaved browser draft');
      expect(Object.keys(files).filter(p => p.endsWith('index.html')).sort()).toEqual(members.map(id => id === entry ? 'index.html' : `diagrams/${id}/index.html`).sort());
      for (const excluded of [fixture.ids.unrelated, fixture.ids.datastoreChild, ...[fixture.ids.context, fixture.ids.parent].filter(id => !(members as readonly string[]).includes(id))]) expect(Object.keys(files).join()).not.toContain(excluded);
      const moved = await relocateOfflinePackage(extracted);
      for (const id of members) {
        await openOfflinePackagePage(page, moved, id === entry ? undefined : id);
        await expect(page.locator('h1')).toBeVisible();
        await expect(page.locator('script')).toHaveCount(0);
      }
      await openOfflinePackagePage(page, moved, fixture.ids.child === entry ? undefined : fixture.ids.child);
      await expect(page.locator('body')).toContainText(child.components[0].name);
      const adr = (await fixture.adrs.listFull(fixture.ids.child)).find(a => a.componentIds.length)!;
      await activateOfflineTextLink(page, `#component-${adr.componentIds[0]}`);
      await activateOfflineTextLink(page, `${entry === fixture.ids.child ? '' : '../../'}adrs.html#adr-${adr.id}`, `component-${adr.componentIds[0]}`);
      await expect(page.locator(`#adr-${adr.id}`)).toContainText(adr.decision!);
      const back = `${entry === fixture.ids.child ? '' : `diagrams/${fixture.ids.child}/`}index.html#component-${adr.componentIds[0]}`;
      await activateOfflineTextLink(page, back, `adr-${adr.id}`);
    }
    expect(network).toEqual([]);
  } finally { await harness.close(); await app.close(); await rm(output, { recursive: true, force: true }); }
});
