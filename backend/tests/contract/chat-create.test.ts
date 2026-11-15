import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app';
import { DiagramRepository } from '../../src/persistence/diagram-repository';
import { AdrRepository } from '../../src/persistence/adr-repository';
import { ChatDiagramService } from '../../src/services/chat-diagram-service';
import { componentRecoveryFixture } from '../component-recovery-fixture';
import { componentFixtureIds as ids } from '../../../shared/tests/component-fixtures';
import { GraphTransaction } from '../../src/persistence/graph-transaction';

describe('atomic chat creation', () => {
  it('rolls back operational rows with artifacts and removes checkpoints on purge while retaining results', async () => {
    const diagrams = new DiagramRepository(), adrs = new AdrRepository(), service = new ChatDiagramService(diagrams, adrs);
    const requestId = randomUUID(), created = await service.create({ requestId, name: 'Checkpoint owner' });
    const graph = new GraphTransaction(diagrams, adrs), failedId = randomUUID();
    const checkpoint = { diagramId: created.diagramId, checkpointId: randomUUID(), destructiveRequestId: randomUUID(), schemaVersion: 1 as const, beforeSnapshot: await graph.readArchiveSnapshot(), expectedAfterToken: created.stateToken, createdAt: new Date().toISOString() };
    await expect(graph.runCollection(async context => {
      await context.chat.putCheckpoint(checkpoint);
      await context.chat.commit(failedId, 'edit', 'digest', created);
      throw new Error('late failure');
    })).rejects.toThrow('late failure');
    expect(await service.operationResult(failedId)).toMatchObject({ status: 'not-recorded' });
    await graph.runCollection(async context => {
      expect(await context.chat.getCheckpoint(created.diagramId)).toBeUndefined();
      await context.chat.putCheckpoint(checkpoint);
      expect(await context.chat.getCheckpoint(created.diagramId)).toEqual(checkpoint);
      await context.diagrams.purge([created.diagramId]);
      expect(await context.chat.getCheckpoint(created.diagramId)).toBeUndefined();
    });
    expect(await service.operationResult(requestId)).toMatchObject({ status: 'committed', result: created });
  });
  it('creates, replays before freshness, rejects changed keys, opens children and rolls back invalid batches', async () => {
    const diagrams = new DiagramRepository(), app = buildApp(diagrams, new AdrRepository());
    const owner = randomUUID(), request = { requestId: randomUUID(), name: 'Architecture', edits: [{ op: 'add_element', id: owner, name: 'System', type: 'software-system' }] };
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload });
    try {
      const created = await post('/chat/diagrams', request);
      expect(created.statusCode, created.body).toBe(200);
      const result = created.json();
      expect((await post('/chat/diagrams', request)).json()).toEqual(result);
      expect((await post('/chat/diagrams', { ...request, name: 'Different' })).json().code).toBe('REQUEST_ID_REUSED');
      const childRequest = { requestId: randomUUID(), diagramId: result.diagramId, ownerComponentId: owner, expectedStateToken: result.stateToken, level: 'container' };
      const child = await post(`/chat/diagrams/${result.diagramId}/children`, childRequest);
      expect(child.statusCode, child.body).toBe(200);
      expect(child.json().created).toBe(true);
      expect((await post(`/chat/diagrams/${result.diagramId}/children`, childRequest)).json()).toEqual(child.json());
      const newOwner = randomUUID(), failedId = randomUUID();
      const invalid = await post('/chat/diagrams', { ...request, requestId: failedId, edits: [{ ...request.edits[0], id: newOwner }, { op: 'add_relationship', id: randomUUID(), sourceComponentId: newOwner, targetComponentId: randomUUID(), label: null, direction: 'directed' }] });
      expect(invalid.statusCode).toBe(400);
      expect(diagrams.list()).toHaveLength(2);
      expect((await app.inject(`/chat/operations/${failedId}`)).json().status).toBe('not-recorded');
      expect((await app.inject(`/chat/operations/${request.requestId}`)).json().result).toEqual(result);
      expect((await post(`/chat/diagrams/${result.diagramId}/edits`, { request: { requestId: randomUUID(), diagramId: result.diagramId, expectedStateToken: result.stateToken, edits: request.edits } })).json().code).toBe('STATE_CONFLICT');
    } finally { await app.close(); }
  }, 15000);
  it('resolves source-chain owners, preserves canonical titles and refuses recoverable/inactive owners', async () => {
    const diagrams = componentRecoveryFixture(), service = new ChatDiagramService(diagrams, new AdrRepository());
    const open = async (diagramId: string, ownerComponentId: string, level: string) => service.openChild({ requestId: randomUUID(), diagramId, ownerComponentId, level, expectedStateToken: (await service.readSavedState(diagramId)).stateToken });
    expect(await open(ids.child, ids.siblingOccurrence, 'component')).toMatchObject({ diagramId: ids.datastoreChild, created: false });
    expect(await open(ids.parent, ids.systemOccurrence, 'container')).toMatchObject({ created: true });
    const child = diagrams.get(ids.child)!;
    expect(child.name).toBe(diagrams.get(ids.parent)!.components.find(c => c.id === ids.application)!.name);
    await diagrams.trash(ids.datastoreChild);
    await expect(open(ids.child, ids.siblingOccurrence, 'component')).rejects.toMatchObject({ code: 'RESTORE_REQUIRED' });
    await expect(open(ids.context, ids.canonicalPerson, 'container')).rejects.toThrow();
    await diagrams.trash(ids.parent);
    await expect(service.readSavedState(ids.parent)).rejects.toMatchObject({ detail: { code: 'INACTIVE_TARGET' } });
  });

  it('arbitrates concurrent requests and rolls back a late-invalid additive edit without changing saved data', async () => {
    const diagrams = new DiagramRepository(), adrs = new AdrRepository(), service = new ChatDiagramService(diagrams, adrs);
    const request = { requestId: randomUUID(), name: 'Atomic' };
    const [a, b] = await Promise.all([service.create(request), new ChatDiagramService(diagrams, adrs).create(request)]);
    expect(a).toEqual(b); expect(diagrams.list()).toHaveLength(1);
    const before = await new GraphTransaction(diagrams, adrs).readArchiveSnapshot();
    const element = randomUUID(), failedId = randomUUID();
    await expect(service.edit({ requestId: failedId, diagramId: a.diagramId, expectedStateToken: a.stateToken, edits: [
      { op: 'add_element', id: element, name: 'New', type: 'person' },
      { op: 'add_relationship', id: randomUUID(), sourceComponentId: element, targetComponentId: element, label: null, direction: 'directed' },
    ] })).rejects.toThrow();
    expect(await new GraphTransaction(diagrams, adrs).readArchiveSnapshot()).toEqual(before);
    expect(await service.operationResult(failedId)).toMatchObject({ status: 'not-recorded' });
  });

  it('rejects path mismatches, malformed JSON, oversized input and non-additive operations before writes', async () => {
    const diagrams = new DiagramRepository(), app = buildApp(diagrams, new AdrRepository());
    try {
      const id = randomUUID();
      expect((await app.inject({ method: 'POST', url: `/chat/diagrams/${id}/children`, payload: { requestId: randomUUID(), diagramId: randomUUID(), ownerComponentId: randomUUID(), level: 'container', expectedStateToken: 'saved' } })).json().code).toBe('INVALID_INPUT');
      expect((await app.inject({ method: 'POST', url: '/chat/diagrams', headers: { 'content-type': 'application/json' }, payload: '{' })).json().code).toBe('INVALID_INPUT');
      expect((await app.inject({ method: 'POST', url: '/chat/diagrams', payload: { requestId: id, name: 'x'.repeat(1_048_576) } })).json().code).toBe('LIMIT_EXCEEDED');
      expect((await app.inject({ method: 'POST', url: '/chat/diagrams', payload: { requestId: id, name: 'Test', edits: [{ op: 'remove_element', id }] } })).statusCode).toBe(400);
      expect(diagrams.list()).toEqual([]);
    } finally { await app.close(); }
  });
});
