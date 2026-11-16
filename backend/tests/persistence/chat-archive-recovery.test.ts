import { describe, expect, it } from 'vitest';
import { componentTestDatabase, postgresEnabled } from './component-test-database';
import { mutationFixture, approveImpact } from '../chat-mutation-fixture';
import { GraphTransaction } from '../../src/persistence/graph-transaction';

describe.skipIf(!postgresEnabled)('archive and purge recovery provenance', () => {
  it('excludes operational rows from portable data, rejects changed archive recovery, and replays results after purge', async () => {
    const db = await componentTestDatabase();
    try {
      const f = await mutationFixture(db.diagrams, db.adrs), graph = new GraphTransaction(db.diagrams, db.adrs);
      const result = await f.chat.edit(f.removal, approveImpact(await f.chat.previewEdit(f.removal)));
      const portable = await graph.readArchiveSnapshot();
      expect(Object.keys(portable).sort()).toEqual(['diagrams', 'components', 'relationships', 'systemGroups', 'systemGroupMembers', 'adrs', 'adrComponentLinks', 'adrRelationshipLinks'].sort());
      expect(JSON.stringify(portable)).not.toContain('checkpointId');
      portable.diagrams[0].name = 'Imported older content'; portable.diagrams[0].deletionRevision = '0';
      await graph.applyArchiveRows(portable);
      expect((await f.chat.inspectRecovery(result.diagramId)).availability).toBe('ineligible');
      await graph.runCollection(async c => { await c.diagrams.purge([result.diagramId]); expect(await c.chat.getCheckpoint(result.diagramId)).toBeUndefined(); });
      expect(await f.chat.edit(f.removal)).toEqual(result);
      expect(await db.diagrams.get(result.diagramId)).toBeUndefined();
    } finally { await db.close(); }
  }, 20000);
});
