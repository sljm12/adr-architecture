import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { componentTestDatabase, postgresEnabled } from './component-test-database';
import { snapshotArchiveDatabase } from './diagram-archive-fixtures';
import { mutationFixture, approveImpact } from '../chat-mutation-fixture';
import { ChatDiagramService } from '../../src/services/chat-diagram-service';
import { ChatRepository } from '../../src/persistence/chat-repository';
import { GraphTransaction } from '../../src/persistence/graph-transaction';
import { DiagramService } from '../../src/services/diagram-service';

describe.skipIf(!postgresEnabled)('durable destructive edits and recovery', () => {
  it('restores group membership and original creation timestamps at database precision', async () => {
    const db = await componentTestDatabase();
    try {
      const f = await mutationFixture(db.diagrams, db.adrs), graph = new GraphTransaction(db.diagrams, db.adrs), group = randomUUID();
      await f.chat.edit({ requestId: randomUUID(), diagramId: f.created.diagramId, expectedStateToken: f.created.stateToken, edits: [{ op: 'add_group', id: group, name: 'Original group', memberComponentIds: [f.a, f.b] }] });
      await db.pool.query("UPDATE components SET created_at='2025-01-01T00:00:00.123456Z' WHERE id=$1", [f.a]);
      await db.pool.query("UPDATE system_group_members SET created_at='2025-01-01T00:00:00.654321Z' WHERE group_id=$1", [group]);
      const before = await graph.readArchiveSnapshot(), state = await f.chat.readSavedState(f.created.diagramId);
      const removal = { requestId: randomUUID(), diagramId: f.created.diagramId, expectedStateToken: state.stateToken, edits: [{ op: 'remove_group', id: group }] };
      await f.chat.edit(removal, approveImpact(await f.chat.previewEdit(removal)));
      const checkpoint = await f.chat.inspectRecovery(f.created.diagramId), recovery = { requestId: randomUUID(), diagramId: f.created.diagramId, checkpointId: checkpoint.checkpointId, expectedStateToken: checkpoint.stateToken };
      await f.chat.recover(recovery, approveImpact(await f.chat.previewRecovery(recovery)));
      const after = await graph.readArchiveSnapshot();
      expect(after.systemGroupMembers).toEqual(before.systemGroupMembers);
      expect(after.components.find(c => c.id === f.a)!.createdAt).toBe(before.components.find(c => c.id === f.a)!.createdAt);
      expect(after.systemGroups[0].id).toBe(group);
    } finally { await db.close(); }
  }, 20000);
  it('rolls back artifact/checkpoint/result together on a late failure, then recovers across service recreation', async () => {
    const db = await componentTestDatabase();
    try {
      const f = await mutationFixture(db.diagrams, db.adrs), before = await snapshotArchiveDatabase(db.pool), impact = await f.chat.previewEdit(f.removal);
      const failure = vi.spyOn(ChatRepository.prototype, 'commit').mockRejectedValueOnce(new Error('Late ledger failure'));
      await expect(f.chat.edit(f.removal, approveImpact(impact))).rejects.toThrow('Late ledger failure'); failure.mockRestore();
      expect(await snapshotArchiveDatabase(db.pool)).toEqual(before);
      expect((await db.pool.query('SELECT * FROM chat_recovery_checkpoints')).rows).toEqual([]);
      expect((await f.chat.operationResult(f.removal.requestId)).status).toBe('not-recorded');
      const committed = await f.chat.edit(f.removal, approveImpact(impact));
      const restarted = new ChatDiagramService(db.diagrams, db.adrs), checkpoint = await restarted.inspectRecovery(committed.diagramId);
      expect(checkpoint.availability).toBe('available');
      const request = { requestId: randomUUID(), diagramId: committed.diagramId, checkpointId: checkpoint.checkpointId, expectedStateToken: checkpoint.stateToken };
      const preview = await restarted.previewRecovery(request), revision = await db.diagrams.getDeletionRevision(committed.diagramId);
      const beforeRecovery = await snapshotArchiveDatabase(db.pool), checkpointRows = (await db.pool.query('SELECT * FROM chat_recovery_checkpoints')).rows;
      const recoveryFailure = vi.spyOn(ChatRepository.prototype, 'commit').mockRejectedValueOnce(new Error('Recovery result failure'));
      await expect(restarted.recover(request, approveImpact(preview))).rejects.toThrow('Recovery result failure'); recoveryFailure.mockRestore();
      expect(await snapshotArchiveDatabase(db.pool)).toEqual(beforeRecovery);
      expect((await db.pool.query('SELECT * FROM chat_recovery_checkpoints')).rows).toEqual(checkpointRows);
      const result = await restarted.recover(request, approveImpact(preview));
      expect(BigInt((await db.diagrams.getDeletionRevision(committed.diagramId))!)).toBeGreaterThan(BigInt(revision!));
      const document = (await db.diagrams.get(committed.diagramId))!;
      expect(document.components.map(c => c.id).sort()).toEqual([f.a, f.b].sort());
      expect(document.relationships[0].id).toBe(f.relationship);
      expect(new Date(document.components.find(c => c.id === f.b)!.createdAt).getTime()).toBe(new Date((before.components as { id: string; createdAt: string }[]).find(c => c.id === f.b)!.createdAt).getTime());
      expect(await new ChatDiagramService(db.diagrams, db.adrs).recover(request, undefined)).toEqual(result);
      expect((await restarted.inspectRecovery(committed.diagramId)).availability).toBe('absent');
    } finally { vi.restoreAllMocks(); await db.close(); }
  }, 20000);

  it('retains old checkpoints through failed/ordinary writes and replaces them only on a successful destructive edit', async () => {
    const db = await componentTestDatabase();
    try {
      const f = await mutationFixture(db.diagrams, db.adrs), graph = new GraphTransaction(db.diagrams, db.adrs);
      const first = await f.chat.edit(f.removal, approveImpact(await f.chat.previewEdit(f.removal)));
      const original = await graph.runCollection(c => c.chat.getCheckpoint(first.diagramId));
      const invalid = { requestId: randomUUID(), diagramId: first.diagramId, expectedStateToken: first.stateToken, edits: [{ op: 'remove_element', id: f.a }, { op: 'remove_element', id: randomUUID() }] };
      await expect(f.chat.edit(invalid)).rejects.toThrow();
      expect(await graph.runCollection(c => c.chat.getCheckpoint(first.diagramId))).toEqual(original);
      const current = (await db.diagrams.get(first.diagramId))!;
      await new DiagramService(db.diagrams, db.adrs).save(current.id, { ...current, name: 'Newer browser work' });
      expect((await f.chat.inspectRecovery(first.diagramId)).availability).toBe('ineligible');
      const state = await f.chat.readSavedState(first.diagramId), second = { requestId: randomUUID(), diagramId: first.diagramId, expectedStateToken: state.stateToken, edits: [{ op: 'remove_element', id: f.a }] };
      await f.chat.edit(second, approveImpact(await f.chat.previewEdit(second)));
      const next = await graph.runCollection(c => c.chat.getCheckpoint(first.diagramId));
      expect(next!.checkpointId).not.toBe(original!.checkpointId);
      expect(next!.beforeSnapshot.diagrams[0].name).toBe('Newer browser work');
    } finally { await db.close(); }
  }, 20000);

  it('refuses restored identity conflicts and later work without changing any rows or consuming the checkpoint', async () => {
    const db = await componentTestDatabase();
    try {
      const f = await mutationFixture(db.diagrams, db.adrs);
      const committed = await f.chat.edit(f.removal, approveImpact(await f.chat.previewEdit(f.removal)));
      const checkpoint = await f.chat.inspectRecovery(committed.diagramId);
      await f.chat.create({ requestId: randomUUID(), name: 'Other graph now owns the UUID', edits: [{ op: 'add_element', id: f.b, name: 'Other', type: 'person' }] });
      const before = await snapshotArchiveDatabase(db.pool), rows = (await db.pool.query('SELECT * FROM chat_recovery_checkpoints')).rows;
      expect((await f.chat.inspectRecovery(committed.diagramId)).availability).toBe('ineligible');
      await expect(f.chat.recover({ requestId: randomUUID(), diagramId: committed.diagramId, checkpointId: checkpoint.checkpointId, expectedStateToken: checkpoint.stateToken }, { impactToken: 'obsolete', channel: 'mcp-form-elicitation', accepted: true })).rejects.toMatchObject({ detail: { code: 'RECOVERY_CONFLICT' } });
      expect(await snapshotArchiveDatabase(db.pool)).toEqual(before);
      expect((await db.pool.query('SELECT * FROM chat_recovery_checkpoints')).rows).toEqual(rows);
    } finally { await db.close(); }
  }, 20000);
});
