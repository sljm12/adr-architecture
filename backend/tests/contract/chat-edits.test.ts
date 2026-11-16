import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DiagramRepository } from '../../src/persistence/diagram-repository';
import { AdrRepository } from '../../src/persistence/adr-repository';
import { ChatDiagramService } from '../../src/services/chat-diagram-service';
import { GraphTransaction } from '../../src/persistence/graph-transaction';
import { componentRecoveryFixture } from '../component-recovery-fixture';
import { componentFixtureIds as ids } from '../../../shared/tests/component-fixtures';
import { completeAdrPayload } from '../fixtures';
import { buildApp } from '../../src/api/app';

export async function editFixture() {
  const diagrams = new DiagramRepository(), adrs = new AdrRepository(), chat = new ChatDiagramService(diagrams, adrs);
  const a = randomUUID(), b = randomUUID(), relationship = randomUUID();
  const created = await chat.create({ requestId: randomUUID(), name: 'Saved', edits: [
    { op: 'add_element', id: a, name: 'A', type: 'software-system' },
    { op: 'add_element', id: b, name: 'B', type: 'software-system' },
    { op: 'add_relationship', id: relationship, sourceComponentId: a, targetComponentId: b, direction: 'directed', label: 'calls' },
  ] });
  const request = (edits: unknown[]) => ({ requestId: randomUUID(), diagramId: created.diagramId, expectedStateToken: created.stateToken, edits });
  return { diagrams, adrs, chat, a, b, relationship, created, request };
}

describe('ordered saved edits and exact impact', () => {
  it('implements the contracted preview/commit/recovery routes with target-bound approval', async () => {
    const f = await editFixture(), app = buildApp(f.diagrams, f.adrs), url = `/chat/diagrams/${f.created.diagramId}`;
    const request = f.request([{ op: 'remove_relationship', id: f.relationship }, { op: 'remove_element', id: f.b }]);
    const post = (path: string, payload: unknown) => app.inject({ method: 'POST', url: path, payload });
    try {
      const preview = await post(url + '/edit-preview', request);
      expect(preview.statusCode, preview.body).toBe(200);
      expect(preview.json()).toMatchObject({ destructive: true, blockers: [] });
      expect((await post(`/chat/diagrams/${randomUUID()}/edit-preview`, request)).json().code).toBe('INVALID_INPUT');
      expect((await post(url + '/edits', { request })).json().code).toBe('CONFIRMATION_REQUIRED');
      expect((await post(url + '/edits', { request, approval: { accepted: true, channel: 'mcp-form-elicitation', impactToken: 'different' } })).json().code).toBe('IMPACT_CHANGED');
      const committed = await post(url + '/edits', { request, approval: { accepted: true, channel: 'mcp-form-elicitation', impactToken: preview.json().impactToken } });
      expect(committed.statusCode, committed.body).toBe(200);
      const checkpoint = (await app.inject(url + '/recovery')).json();
      expect(checkpoint).toMatchObject({ availability: 'available', impact: { destructive: true } });
      const recovery = { requestId: randomUUID(), diagramId: f.created.diagramId, checkpointId: checkpoint.checkpointId, expectedStateToken: checkpoint.stateToken };
      const inverse = await post(url + '/recovery-preview', recovery);
      expect(inverse.statusCode, inverse.body).toBe(200);
      expect((await post(url + '/recovery', { request: recovery })).json().code).toBe('CONFIRMATION_REQUIRED');
      const restored = await post(url + '/recovery', { request: recovery, approval: { accepted: true, channel: 'mcp-form-elicitation', impactToken: inverse.json().impactToken } });
      expect(restored.statusCode, restored.body).toBe(200);
      expect((await post(url + '/recovery', { request: recovery })).json()).toEqual(restored.json());
      expect((await app.inject(url + '/recovery')).json().availability).toBe('absent');
    } finally { await app.close(); }
  });
  it('creates and updates earlier new identities atomically without requiring a persisted empty diagram', async () => {
    const chat = new ChatDiagramService(new DiagramRepository(), new AdrRepository()), id = randomUUID();
    const created = await chat.create({ requestId: randomUUID(), name: 'Initial', edits: [{ op: 'add_element', id, name: 'Before', type: 'person' }, { op: 'update_element', id, changes: { name: 'After' } }] });
    expect((await chat.readSavedState(created.diagramId)).document.components[0].name).toBe('After');
    expect(created.affectedIds).toEqual([created.diagramId, id]);
  });
  it('honors explicit later geometry and group updates for newly added artifacts', async () => {
    const f = await editFixture(), id = randomUUID(), group = randomUUID();
    const result = await f.chat.edit(f.request([
      { op: 'add_element', id, name: 'New', type: 'software-system' },
      { op: 'update_element', id, changes: { position: { x: 900, y: 0 } } },
      { op: 'add_group', id: group, name: 'Initial', memberComponentIds: [f.a, f.b] },
      { op: 'update_group', id: group, changes: { name: 'Final', memberComponentIds: [f.a, f.b, id] } },
    ]));
    const saved = f.diagrams.get(result.diagramId)!;
    expect(saved.components.find(c => c.id === id)!.position).toEqual({ x: 900, y: 0 });
    expect(saved.groups[0]).toMatchObject({ name: 'Final', memberComponentIds: [f.a, f.b, id] });
  });
  it('updates all permitted fields and Context groups, and preserves child titles/content and source ownership', async () => {
    const f = await editFixture();
    const apply = async (edits: unknown[]) => {
      const request = { ...f.request(edits), expectedStateToken: (await f.chat.readSavedState(f.created.diagramId)).stateToken };
      const preview = await f.chat.previewEdit(request);
      return f.chat.edit(request, preview.destructive ? { impactToken: preview.impactToken, channel: 'mcp-form-elicitation', accepted: true } : undefined);
    };
    const c = randomUUID(), group = randomUUID();
    await apply([{ op: 'add_element', id: c, name: 'C', type: 'software-system' }, { op: 'add_group', id: group, name: 'Team', memberComponentIds: [f.a, f.b, c] }]);
    await apply([{ op: 'update_group', id: group, changes: { name: 'New team', memberComponentIds: [f.a, f.b] } }, { op: 'update_element', id: c, changes: { description: 'New description', type: 'person', position: { x: 800, y: 0 }, size: { width: 200, height: 100 } } }]);
    await apply([{ op: 'update_relationship', id: f.relationship, changes: { targetComponentId: c, protocol: 'HTTPS', direction: 'undirected' } }]);
    await apply([{ op: 'remove_group', id: group }]);
    expect(f.diagrams.get(f.created.diagramId)!.groups).toEqual([]);
    const diagrams = componentRecoveryFixture(), chat = new ChatDiagramService(diagrams, new AdrRepository());
    for (const [diagramId, componentId, changes] of [[ids.context, ids.system, { name: 'Owner renamed' }], [ids.parent, ids.application, { name: 'Application renamed', technology: 'Node.js', containerType: 'datastore' }], [ids.child, ids.internal, { description: 'Revised component', technology: 'TypeScript' }]] as const) {
      const current = await chat.readSavedState(diagramId);
      // Fixture names may differ; stable UUIDs select the exact owned element.
      const request = { requestId: randomUUID(), diagramId, expectedStateToken: current.stateToken, edits: [{ op: 'update_element', id: componentId, changes }] };
      const preview = await chat.previewEdit(request);
      await chat.edit(request, { impactToken: preview.impactToken, channel: 'mcp-form-elicitation', accepted: true });
    }
    const saved = await chat.readSavedState(ids.child);
    const external = saved.document.components.find(c => c.role === 'external')!;
    await expect(chat.edit({ requestId: randomUUID(), diagramId: ids.child, expectedStateToken: saved.stateToken, edits: [{ op: 'update_element', id: external.id, changes: { name: 'Local overwrite' } }] })).rejects.toMatchObject({ detail: { code: 'SOURCE_OWNED_FIELD' } });
  });

  it('publishes coherent ETags and checks browser and every ADR write against the same baseline', async () => {
    const f = await editFixture(), app = buildApp(f.diagrams, f.adrs), url = `/diagrams/${f.created.diagramId}`;
    try {
      const loaded = await app.inject(url); expect(loaded.headers.etag).toBe(`"${f.created.stateToken}"`);
      const adr = await app.inject({ method: 'POST', url: url + '/adrs', headers: { 'If-Match': loaded.headers.etag }, payload: completeAdrPayload });
      expect(adr.statusCode, adr.body).toBe(201); expect(adr.headers.etag).not.toBe(loaded.headers.etag);
      const stale = await app.inject({ method: 'PUT', url, headers: { 'If-Match': loaded.headers.etag }, payload: loaded.json() });
      expect(stale.json().code).toBe('STATE_CONFLICT');
      let etag = adr.headers.etag;
      for (const [method, suffix, payload] of [['PATCH', '', { ...completeAdrPayload, title: 'Updated' }], ['PUT', '/components', { componentIds: [] }], ['PUT', '/relationships', { relationshipIds: [] }]] as const) {
        const write = await app.inject({ method, url: `/adrs/${adr.json().id}${suffix}`, headers: { 'If-Match': etag }, payload });
        expect(write.statusCode, write.body).toBe(200); expect(write.headers.etag).not.toBe(etag); etag = write.headers.etag;
      }
      const removed = await app.inject({ method: 'DELETE', url: `/adrs/${adr.json().id}`, headers: { 'If-Match': etag } });
      expect(removed.statusCode).toBe(204); expect(removed.body).toBe(''); expect(removed.headers.etag).toBeDefined();
      const saved = await app.inject({ method: 'PUT', url, headers: { 'If-Match': removed.headers.etag }, payload: { ...loaded.json(), name: 'Same browser save' } });
      expect(saved.statusCode, saved.body).toBe(200);
      const linked = await app.inject({ method: 'POST', url: url + '/adrs', payload: completeAdrPayload });
      await app.inject({ method: 'PUT', url: `/adrs/${linked.json().id}/relationships`, payload: { relationshipIds: [f.relationship] } });
      const state = await f.chat.readSavedState(f.created.diagramId);
      const blocked = await f.chat.previewEdit({ ...f.request([{ op: 'remove_relationship', id: f.relationship }]), expectedStateToken: state.stateToken });
      expect(blocked.blockers).not.toHaveLength(0);
    } finally { await app.close(); }
  });
  it('previews without writing, requires bound approval, restores identities and replays consumed recovery', async () => {
    const f = await editFixture(), graph = new GraphTransaction(f.diagrams, f.adrs), before = await graph.readArchiveSnapshot();
    const request = f.request([{ op: 'remove_relationship', id: f.relationship }, { op: 'remove_element', id: f.b }]);
    const impact = await f.chat.previewEdit(request);
    expect(impact).toMatchObject({ destructive: true, blockers: [] });
    expect(JSON.stringify(impact.effects)).toContain('calls');
    expect(await graph.readArchiveSnapshot()).toEqual(before);
    await expect(f.chat.edit(request)).rejects.toMatchObject({ detail: { code: 'CONFIRMATION_REQUIRED' } });
    const approval = { impactToken: impact.impactToken, channel: 'mcp-form-elicitation', accepted: true };
    const saved = await f.chat.edit(request, approval);
    expect(f.diagrams.get(saved.diagramId)!.components.map(c => c.id)).toEqual([f.a]);
    expect(await f.chat.edit(request)).toEqual(saved);
    const restarted = new ChatDiagramService(f.diagrams, f.adrs), checkpoint = await restarted.inspectRecovery(saved.diagramId);
    expect(checkpoint.availability).toBe('available');
    const recovery = { requestId: randomUUID(), diagramId: saved.diagramId, checkpointId: checkpoint.checkpointId, expectedStateToken: checkpoint.stateToken };
    const inverse = await restarted.previewRecovery(recovery);
    const restored = await restarted.recover(recovery, { ...approval, impactToken: inverse.impactToken });
    const document = f.diagrams.get(saved.diagramId)!;
    expect(document.components.map(c => c.id).sort()).toEqual([f.a, f.b].sort());
    expect(document.relationships[0].id).toBe(f.relationship);
    expect(document.components.find(c => c.id === f.b)!.createdAt).toBe(before.components.find(c => c.id === f.b)!.createdAt);
    expect(await restarted.recover(recovery, approval)).toEqual(restored);
    expect((await restarted.inspectRecovery(saved.diagramId)).availability).toBe('absent');
  });

  it('retains the entire snapshot and ledger on ordered dependency or late invalid failure', async () => {
    const f = await editFixture(), graph = new GraphTransaction(f.diagrams, f.adrs), before = await graph.readArchiveSnapshot();
    for (const edits of [[{ op: 'remove_element', id: f.b }], [{ op: 'remove_relationship', id: f.relationship }, { op: 'remove_element', id: f.b }, { op: 'update_element', id: randomUUID(), changes: { name: 'Missing' } }]]) {
      const request = f.request(edits);
      await expect(f.chat.edit(request)).rejects.toThrow();
      expect(await graph.readArchiveSnapshot()).toEqual(before);
      expect((await f.chat.operationResult(request.requestId)).status).toBe('not-recorded');
    }
  });

  it('permits rename/layout, classifies content replacements and refuses obsolete consent/newer work', async () => {
    const f = await editFixture();
    const request = f.request([{ op: 'update_relationship', id: f.relationship, changes: { label: 'replaces' } }]);
    const impact = await f.chat.previewEdit(request);
    expect(impact.destructive).toBe(true);
    const renamed = await f.chat.edit(f.request([{ op: 'rename_diagram', name: 'Renamed' }, { op: 'update_element', id: f.a, changes: { name: 'Renamed A' } }]));
    await expect(f.chat.edit(request, { impactToken: impact.impactToken, channel: 'mcp-form-elicitation', accepted: true })).rejects.toMatchObject({ detail: { code: 'STATE_CONFLICT' } });
    request.requestId = randomUUID(); request.expectedStateToken = renamed.stateToken;
    const next = await f.chat.previewEdit(request);
    const changed = await f.chat.edit(request, { impactToken: next.impactToken, channel: 'mcp-form-elicitation', accepted: true });
    await f.chat.edit({ ...f.request([{ op: 'rename_diagram', name: 'Newer work' }]), expectedStateToken: changed.stateToken });
    expect((await f.chat.inspectRecovery(changed.diagramId)).availability).toBe('ineligible');
  });
});
