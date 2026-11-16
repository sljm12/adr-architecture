import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { buildApp } from '../../backend/src/api/app';
import { DiagramRepository } from '../../backend/src/persistence/diagram-repository';
import { AdrRepository } from '../../backend/src/persistence/adr-repository';
import { ChatDiagramService } from '../../backend/src/services/chat-diagram-service';
import { AdrService } from '../../backend/src/services/adr-service';
import { componentTestDatabase, postgresEnabled } from '../../backend/tests/persistence/component-test-database';
import { completeAdrPayload } from '../../backend/tests/fixtures';
import { buildStdioServer } from '../../mcp/tests/build-server';
import { spawnStdioServer } from '../../mcp/tests/stdio-harness';
import { createHierarchy } from '../../mcp/tests/create-workflow';
import { chatMutationResultSchema, chatRecoveryInspectionSchema, getDiagramOwnerId } from '../../shared/src/index';
import { openLibraryDiagram } from './library-controls';
import { fillAdrForm } from './adr-fixtures';

test('edits and recovers every C4 level across API/adapter restarts with stable identities and ADR links', async ({ page }) => {
  test.setTimeout(90000); buildStdioServer();
  const database = postgresEnabled ? await componentTestDatabase() : undefined;
  const diagrams = database?.diagrams ?? new DiagramRepository(), adrs = database?.adrs ?? new AdrRepository();
  let app = buildApp(diagrams, adrs), address = await app.listen({ port: 0, host: '127.0.0.1' });
  let harness = await spawnStdioServer({ env: { ...process.env, ADR_DIAGRAM_API_URL: address }, form: true });
  const accept = () => harness.client.setRequestHandler(ElicitRequestSchema, async () => ({ action: 'accept', content: { confirm: true } })); accept();
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await harness.client.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return chatMutationResultSchema.parse(result.structuredContent);
  };
  try {
    const hierarchy = await createHierarchy(harness.client);
    await page.route(/\/api\/(?:diagrams|adrs)(?:\/|$|\?)/, async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: `${address}${url.pathname.replace(/^\/api/, '')}${url.search}` }); await route.fulfill({ response });
    });
    for (const [diagramId, type] of [[hierarchy.context.diagramId, 'software-system'], [hierarchy.parent.diagramId, 'container'], [hierarchy.child.diagramId, 'component']] as const) {
      const chat = new ChatDiagramService(diagrams, adrs), adrService = new AdrService(adrs, diagrams), initial = (await diagrams.get(diagramId))!;
      const descendantId = type === 'software-system' ? hierarchy.parent.diagramId : type === 'container' ? hierarchy.child.diagramId : null;
      const descendant = descendantId ? (await diagrams.get(descendantId))! : null;
      const owned = initial.components.find(c => descendant ? c.id === getDiagramOwnerId(descendant) : c.type === type && c.role !== 'external')!;
      const adr = await adrService.create(diagramId, { ...completeAdrPayload, status: 'accepted' }); await adrService.replaceLinks(adr.id, { componentIds: [owned.id] });
      await adrService.create(diagramId, { ...completeAdrPayload, title: 'Rejected option', status: 'rejected' });
      await adrService.create(diagramId, { ...completeAdrPayload, title: 'Superseded option', status: 'superseded', replacementAdrId: adr.id });
      const decisions = await adrService.listFull(diagramId), temporary = randomUUID(), relationship = randomUUID();
      await call('edit_diagram', { requestId: randomUUID(), diagramId, expectedStateToken: (await chat.readSavedState(diagramId)).stateToken, rearrange: true, edits: [
        { op: 'update_element', id: owned.id, changes: { name: `Edited ${type}` } },
        { op: 'add_element', id: temporary, name: 'Recoverable temporary element', type, ...(type === 'software-system' ? {} : { description: 'Temporary details', technology: 'TypeScript', ...(type === 'container' ? { containerType: 'application' } : {}) }) },
        { op: 'add_relationship', id: relationship, sourceComponentId: owned.id, targetComponentId: temporary, direction: 'directed', label: 'Temporary call' },
      ] });
      if (descendantId) {
        const currentChild = (await diagrams.get(descendantId))!;
        expect(currentChild.name).toBe(`Edited ${type}`);
        expect(currentChild.components).toEqual(descendant!.components);
        expect(currentChild.relationships).toEqual(descendant!.relationships);
      }
      const before = (await diagrams.get(diagramId))!;
      await call('edit_diagram', { requestId: randomUUID(), diagramId, expectedStateToken: (await chat.readSavedState(diagramId)).stateToken, edits: [{ op: 'remove_relationship', id: relationship }, { op: 'remove_element', id: temporary }] });
      expect((await diagrams.get(diagramId))!.components.some(c => c.id === temporary)).toBe(false);
      await harness.close(); await app.close(); app = buildApp(diagrams, adrs); address = await app.listen({ port: 0, host: '127.0.0.1' });
      harness = await spawnStdioServer({ env: { ...process.env, ADR_DIAGRAM_API_URL: address }, form: true }); accept();
      const checkpoint = chatRecoveryInspectionSchema.parse((await harness.client.callTool({ name: 'inspect_diagram_recovery', arguments: { diagramId } })).structuredContent);
      expect(checkpoint.availability, JSON.stringify({ type, checkpoint })).toBe('available');
      await call('recover_diagram', { requestId: randomUUID(), diagramId, checkpointId: checkpoint.checkpointId, expectedStateToken: checkpoint.stateToken });
      const restored = (await diagrams.get(diagramId))!;
      expect(restored.components.map(c => c.id).sort()).toEqual(before.components.map(c => c.id).sort());
      expect(restored.relationships.map(r => r.id).sort()).toEqual(before.relationships.map(r => r.id).sort());
      expect(await adrService.listFull(diagramId)).toEqual(decisions);
      await page.goto('/'); await openLibraryDiagram(page, diagramId);
      await expect(page.locator('.react-flow__node').filter({ hasText: `Edited ${type}` }).first()).toBeVisible();
    }
  } finally { await harness.close(); await app.close(); await database?.close(); }
});

test('shares same-browser ADR tokens and preserves a draft when chat changes saved state', async ({ page }) => {
  const database = postgresEnabled ? await componentTestDatabase() : undefined;
  const diagrams = database?.diagrams ?? new DiagramRepository(), adrs = database?.adrs ?? new AdrRepository(), chat = new ChatDiagramService(diagrams, adrs), app = buildApp(diagrams, adrs);
  const address = await app.listen({ port: 0, host: '127.0.0.1' }), element = randomUUID();
  try {
    const created = await chat.create({ requestId: randomUUID(), name: 'Browser baseline', edits: [{ op: 'add_element', id: element, name: 'API', type: 'software-system' }] });
    await page.route(/\/api\/(?:diagrams|adrs)(?:\/|$|\?)/, async route => { const url = new URL(route.request().url()); const response = await route.fetch({ url: `${address}${url.pathname.replace(/^\/api/, '')}${url.search}` }); await route.fulfill({ response }); });
    await page.goto('/'); await openLibraryDiagram(page, created.diagramId);
    await page.getByRole('button', { name: 'Decision', exact: true }).click();
    const workspace = page.getByLabel('ADR workspace'); await workspace.getByRole('button', { name: 'New decision' }).click(); await fillAdrForm(page); await workspace.getByRole('button', { name: 'Save decision' }).click();
    await expect(workspace.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
    await page.getByRole('group', { name: /^Component API,/ }).click();
    const inspector = page.getByLabel('Diagram inspector');
    await inspector.getByLabel('Component name').fill('Browser renamed'); await inspector.getByRole('button', { name: 'Save component', exact: true }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(async () => (await diagrams.get(created.diagramId))!.components[0].name).toBe('Browser renamed');
    await inspector.getByLabel('Component name').fill('Preserve this draft'); await inspector.getByRole('button', { name: 'Save component', exact: true }).click();
    const current = await chat.readSavedState(created.diagramId);
    await chat.edit({ requestId: randomUUID(), diagramId: created.diagramId, expectedStateToken: current.stateToken, edits: [{ op: 'update_element', id: element, changes: { description: 'Chat saved details' } }] });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/Saved content changed.*draft is preserved/)).toBeVisible();
    await expect(page.locator('.react-flow__node').filter({ hasText: 'Preserve this draft' })).toBeVisible();
    expect((await diagrams.get(created.diagramId))!.components[0].name).toBe('Browser renamed');
  } finally { await app.close(); await database?.close(); }
});
