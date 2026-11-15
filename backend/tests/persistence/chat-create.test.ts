import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { componentTestDatabase, postgresEnabled } from './component-test-database';
import { seedArchiveRows, snapshotArchiveDatabase } from './diagram-archive-fixtures';
import { ChatDiagramService } from '../../src/services/chat-diagram-service';
import { GraphTransaction } from '../../src/persistence/graph-transaction';

describe.skipIf(!postgresEnabled)('chat PostgreSQL atomicity and retries', () => {
  it('creates one canonical child when different request IDs race for an unopened owner', async () => {
    const database = await componentTestDatabase();
    try {
      const service = new ChatDiagramService(database.diagrams, database.adrs), owner = randomUUID();
      const parent = await service.create({ requestId: randomUUID(), name: 'Owner race', edits: [{ op: 'add_element', id: owner, name: 'System', type: 'software-system' }] });
      const request = { diagramId: parent.diagramId, ownerComponentId: owner, expectedStateToken: parent.stateToken, level: 'container' };
      const requests = [{ ...request, requestId: randomUUID() }, { ...request, requestId: randomUUID() }];
      const outcomes = await Promise.allSettled(requests.map(input => new ChatDiagramService(database.diagrams, database.adrs).openChild(input)));
      const winner = outcomes.find(outcome => outcome.status === 'fulfilled');
      expect(winner?.status).toBe('fulfilled');
      expect(outcomes.filter(outcome => outcome.status === 'rejected')).toHaveLength(1);
      for (const [index, outcome] of outcomes.entries()) if (outcome.status === 'rejected') {
        expect(outcome.reason).toMatchObject({ detail: { code: 'STATE_CONFLICT' } });
        expect(await service.operationResult(requests[index].requestId)).toMatchObject({ status: 'not-recorded' });
      }
      const children = await database.diagrams.findChildren(parent.diagramId);
      expect(children).toHaveLength(1);
      if (winner?.status === 'fulfilled') expect(children[0].id).toBe(winner.value.diagramId);
      const refreshed = await service.readSavedState(parent.diagramId);
      expect(await service.openChild({ ...request, requestId: randomUUID(), expectedStateToken: refreshed.stateToken })).toMatchObject({ diagramId: children[0].id, created: false });
    } finally { await database.close(); }
  });
  it('persists checkpoints across service recreation, rolls back operational rows and cleans up on purge', async () => {
    const database = await componentTestDatabase();
    try {
      const service = new ChatDiagramService(database.diagrams, database.adrs);
      const requestId = randomUUID(), created = await service.create({ requestId, name: 'Checkpoint owner' });
      const graph = new GraphTransaction(database.diagrams, database.adrs), failedId = randomUUID();
      const before = await snapshotArchiveDatabase(database.pool);
      const checkpoint = { diagramId: created.diagramId, checkpointId: randomUUID(), destructiveRequestId: randomUUID(), schemaVersion: 1 as const,
        beforeSnapshot: await graph.readArchiveSnapshot(), expectedAfterToken: created.stateToken, createdAt: new Date().toISOString() };
      await expect(graph.runCollection(async context => {
        const document = (await context.diagrams.get(created.diagramId))!;
        await context.diagrams.replace({ ...document, name: 'Must roll back' });
        await context.chat.putCheckpoint(checkpoint);
        await context.chat.commit(failedId, 'edit', 'digest', created);
        throw new Error('injected late failure');
      })).rejects.toThrow('injected late failure');
      expect(await snapshotArchiveDatabase(database.pool)).toEqual(before);
      expect(await service.operationResult(failedId)).toMatchObject({ status: 'not-recorded' });
      await graph.runCollection(async context => {
        expect(await context.chat.getCheckpoint(created.diagramId)).toBeUndefined();
        await context.chat.putCheckpoint(checkpoint);
      });
      await new GraphTransaction(database.diagrams, database.adrs).runCollection(async context => {
        expect(await context.chat.getCheckpoint(created.diagramId)).toEqual(checkpoint);
        await context.diagrams.purge([created.diagramId]);
        expect(await context.chat.getCheckpoint(created.diagramId)).toBeUndefined();
      });
      expect(await new ChatDiagramService(database.diagrams, database.adrs).operationResult(requestId)).toMatchObject({ status: 'committed', result: created });
    } finally { await database.close(); }
  });
  it('upgrades populated 0009 without changing any artifact rows', async () => {
    const database = await componentTestDatabase(true, true, true, false);
    try {
      await seedArchiveRows(database.pool);
      const before = await snapshotArchiveDatabase(database.pool);
      await database.pool.query(await readFile('backend/drizzle/0010_mcp_diagram_server.sql', 'utf8'));
      expect(await snapshotArchiveDatabase(database.pool)).toEqual(before);
      expect((await database.pool.query('SELECT * FROM chat_operation_results')).rows).toEqual([]);
      expect((await database.pool.query('SELECT * FROM chat_recovery_checkpoints')).rows).toEqual([]);
    } finally { await database.close(); }
  });

  it('arbitrates same-key and owner races, survives restart and rolls back failed operational writes', async () => {
    const database = await componentTestDatabase();
    try {
      const service = () => new ChatDiagramService(database.diagrams, database.adrs);
      const owner = randomUUID(), request = { requestId: randomUUID(), name: 'Concurrent', edits: [{ op: 'add_element', id: owner, name: 'Owner', type: 'software-system' }] };
      const results = await Promise.all([service().create(request), service().create(request)]);
      expect(results[0]).toEqual(results[1]);
      expect((await database.diagrams.list()).length).toBe(1);
      expect(await service().create(request)).toEqual(results[0]);
      await expect(service().create({ ...request, name: 'Changed' })).rejects.toMatchObject({ detail: { code: 'REQUEST_ID_REUSED' } });
      const childRequest = { requestId: randomUUID(), diagramId: results[0].diagramId, ownerComponentId: owner, expectedStateToken: results[0].stateToken, level: 'container' };
      const children = await Promise.all([service().openChild(childRequest), service().openChild(childRequest)]);
      expect(children[0]).toEqual(children[1]);
      const current = await service().readSavedState(results[0].diagramId);
      const ownerRace = await Promise.allSettled([service().openChild({ ...childRequest, requestId: randomUUID(), expectedStateToken: current.stateToken }), service().openChild({ ...childRequest, requestId: randomUUID(), expectedStateToken: current.stateToken })]);
      expect(ownerRace.every(result => result.status === 'fulfilled')).toBe(true);
      expect(await database.diagrams.findChildren(results[0].diagramId)).toHaveLength(1);
      expect(await service().operationResult(request.requestId)).toMatchObject({ status: 'committed', result: results[0] });
      // Fail after artifact writes, proving the ledger and content share a transaction.
      await database.pool.query("CREATE FUNCTION reject_chat_result() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected ledger failure'; END $$; CREATE TRIGGER reject_chat_result BEFORE INSERT ON chat_operation_results FOR EACH ROW EXECUTE FUNCTION reject_chat_result()");
      const before = await snapshotArchiveDatabase(database.pool), failedId = randomUUID();
      await expect(service().create({ requestId: failedId, name: 'Must roll back' })).rejects.toThrow();
      expect(await snapshotArchiveDatabase(database.pool)).toEqual(before);
      expect(await service().operationResult(failedId)).toMatchObject({ status: 'not-recorded' });
      expect((await database.pool.query('SELECT * FROM chat_recovery_checkpoints')).rows).toEqual([]);
    } finally { await database.close(); }
  });
});
