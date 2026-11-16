import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { componentTestDatabase, postgresEnabled } from './component-test-database';
import { mutationFixture } from '../chat-mutation-fixture';
import { DiagramService } from '../../src/services/diagram-service';
import { AdrService } from '../../src/services/adr-service';
import { GraphTransaction } from '../../src/persistence/graph-transaction';
import { completeAdrPayload } from '../fixtures';
import { buildApp } from '../../src/api/app';

describe.skipIf(!postgresEnabled)('all-writer saved state preconditions', () => {
  it.each(['browser-save', 'save-and-revert', 'adr', 'component-link', 'relationship-link', 'child', 'trash-restore', 'archive'] as const)('invalidates inspection after %s and keeps rejected writes atomic', async writer => {
    const db = await componentTestDatabase();
    try {
      const f = await mutationFixture(db.diagrams, db.adrs), diagrams = new DiagramService(db.diagrams, db.adrs), adrs = new AdrService(db.adrs, db.diagrams);
      let initial = await f.chat.readSavedState(f.created.diagramId);
      if (writer === 'component-link' || writer === 'relationship-link') {
        await adrs.create(initial.document.id, completeAdrPayload); initial = await f.chat.readSavedState(initial.document.id);
      }
      if (writer === 'browser-save' || writer === 'save-and-revert') {
        await diagrams.save(initial.document.id, { ...initial.document, name: 'Changed' });
        if (writer === 'save-and-revert') await diagrams.save(initial.document.id, initial.document);
      } else if (writer === 'adr') await adrs.create(initial.document.id, completeAdrPayload);
      else if (writer === 'component-link') await adrs.replaceLinks((await adrs.listFull(initial.document.id))[0].id, { componentIds: [f.a] });
      else if (writer === 'relationship-link') await adrs.replaceRelationshipLinks((await adrs.listFull(initial.document.id))[0].id, { relationshipIds: [f.relationship] });
      else if (writer === 'child') await f.chat.openChild({ requestId: randomUUID(), diagramId: initial.document.id, ownerComponentId: f.a, expectedStateToken: initial.stateToken, level: 'container' });
      else if (writer === 'trash-restore') { await db.diagrams.trash(initial.document.id); await db.diagrams.restore(initial.document.id); }
      else if (writer === 'archive') { const graph = new GraphTransaction(db.diagrams, db.adrs), rows = await graph.readArchiveSnapshot(); rows.diagrams[0].name = 'Imported'; rows.diagrams[0].deletionRevision = '0'; await graph.applyArchiveRows(rows); }
      const current = await f.chat.readSavedState(initial.document.id);
      expect(current.stateToken).not.toBe(initial.stateToken);
      const revision = await db.diagrams.getDeletionRevision(initial.document.id);
      await expect(f.chat.edit({ requestId: randomUUID(), diagramId: initial.document.id, expectedStateToken: initial.stateToken, edits: [{ op: 'rename_diagram', name: 'Must not overwrite' }] })).rejects.toMatchObject({ detail: { code: 'STATE_CONFLICT' } });
      expect((await f.chat.readSavedState(initial.document.id)).stateToken).toBe(current.stateToken);
      expect(await db.diagrams.getDeletionRevision(initial.document.id)).toBe(revision);
    } finally { await db.close(); }
  }, 20000);

  it('binds browser ADR step responses and child source hydration to the exact transaction state', async () => {
    const db = await componentTestDatabase(), app = buildApp(db.diagrams, db.adrs);
    try {
      const f = await mutationFixture(db.diagrams, db.adrs), child = await f.chat.openChild({ requestId: randomUUID(), diagramId: f.created.diagramId, ownerComponentId: f.a, expectedStateToken: f.created.stateToken, level: 'container' });
      const selected = await f.chat.readSavedState(child.diagramId), owner = await f.chat.readSavedState(f.created.diagramId);
      await f.chat.edit({ requestId: randomUUID(), diagramId: owner.document.id, expectedStateToken: owner.stateToken, edits: [{ op: 'update_element', id: f.a, changes: { name: 'Renamed owner' } }] });
      expect((await f.chat.readSavedState(child.diagramId)).stateToken).not.toBe(selected.stateToken);
      expect((await db.diagrams.get(child.diagramId))!.name).toBe('Renamed owner');
      const loaded = await app.inject(`/diagrams/${owner.document.id}`);
      const adr = await app.inject({ method: 'POST', url: `/diagrams/${owner.document.id}/adrs`, headers: { 'If-Match': loaded.headers.etag }, payload: completeAdrPayload });
      expect(adr.statusCode, adr.body).toBe(201);
      const state = await f.chat.readSavedState(owner.document.id);
      await f.chat.edit({ requestId: randomUUID(), diagramId: owner.document.id, expectedStateToken: state.stateToken, edits: [{ op: 'rename_diagram', name: 'Intervening chat' }] });
      const stale = await app.inject({ method: 'PUT', url: `/adrs/${adr.json().id}/components`, headers: { 'If-Match': adr.headers.etag }, payload: { componentIds: [f.a] } });
      expect(stale.json().code).toBe('STATE_CONFLICT');
      expect((await db.adrs.get(adr.json().id))!.componentIds).toEqual([]);
    } finally { await app.close(); await db.close(); }
  }, 20000);
});
