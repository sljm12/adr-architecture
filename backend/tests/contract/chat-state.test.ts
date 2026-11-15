import { describe, expect, it } from 'vitest';
import { ChatDiagramService, deriveChatStateToken } from '../../src/services/chat-diagram-service';
import { AdrRepository } from '../../src/persistence/adr-repository';
import { componentRecoveryFixture } from '../component-recovery-fixture';
import { componentFixtureIds as ids } from '../../../shared/tests/component-fixtures';
import { completeAdrPayload } from '../fixtures';
import { GraphTransaction } from '../../src/persistence/graph-transaction';

function fixture() {
  const diagrams = componentRecoveryFixture(), adrs = new AdrRepository();
  for (const document of diagrams.listAll()) {
    adrs.registerDiagram(document.id);
    document.components.forEach(component => adrs.registerComponent(component));
    document.relationships.forEach(relationship => adrs.registerRelationship(relationship));
  }
  return { diagrams, adrs, service: new ChatDiagramService(diagrams, adrs) };
}

describe('coherent chat saved state', () => {
  it('returns repeatable snapshots without changing saved rows', async () => {
    const { diagrams, adrs, service } = fixture();
    const before = await new GraphTransaction(diagrams, adrs).readArchiveSnapshot();
    const first = await service.readSavedState(ids.child);
    const second = await service.readSavedState(ids.child.toUpperCase());
    expect(first.stateToken).toMatch(/^[a-f0-9]{64}$/);
    expect(second).toEqual(first);
    expect(await new GraphTransaction(diagrams, adrs).readArchiveSnapshot()).toEqual(before);
    expect(JSON.stringify(first.evidence)).not.toContain('capturedAt');
  });

  it('detects saves, save-and-revert, epochs and restarts', async () => {
    const { diagrams, adrs, service } = fixture();
    const first = await service.readSavedState(ids.child);
    const saved = diagrams.get(ids.child)!;
    const edited = structuredClone(saved); edited.components[0].description = 'Changed';
    diagrams.replace(edited);
    const changed = await service.readSavedState(ids.child);
    expect(changed.stateToken).not.toBe(first.stateToken);
    diagrams.replace(saved);
    const reverted = await service.readSavedState(ids.child);
    expect(reverted.stateToken).not.toBe(first.stateToken);
    await diagrams.withCollectionTransaction(async scoped => { await scoped.advanceConfirmationEpochs([ids.child]); });
    const epoch = await service.readSavedState(ids.child);
    expect(epoch.stateToken).not.toBe(reverted.stateToken);
    expect((await new ChatDiagramService(diagrams, adrs).readSavedState(ids.child)).stateToken).toBe(epoch.stateToken);
  });

  it('detects ADR text and both kinds of links independently of diagram counters', async () => {
    const { adrs, service } = fixture();
    const first = await service.readSavedState(ids.child);
    const adr = adrs.create(ids.child, completeAdrPayload);
    const created = await service.readSavedState(ids.child);
    expect(created.stateToken).not.toBe(first.stateToken);
    adrs.update(adr.id, { ...completeAdrPayload, decision: 'Another decision' });
    const edited = await service.readSavedState(ids.child);
    expect(edited.stateToken).not.toBe(created.stateToken);
    adrs.replaceLinks(adr.id, [ids.internal]);
    const linked = await service.readSavedState(ids.child);
    expect(linked.stateToken).not.toBe(edited.stateToken);
    adrs.replaceRelationshipLinks(adr.id, [ids.relationship]);
    expect((await service.readSavedState(ids.child)).stateToken).not.toBe(linked.stateToken);
  });

  it('waits for a coordinated write and reads its content and ADRs together', async () => {
    const { diagrams, adrs, service } = fixture();
    let release!: () => void;
    let started!: () => void;
    const writing = new Promise<void>(resolve => { started = resolve; });
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const writer = new GraphTransaction(diagrams, adrs).run(ids.child, [], async context => {
      const document = (await context.diagrams.get(ids.child))!;
      document.components[0].description = 'Committed content';
      await context.diagrams.replace(document);
      started();
      await barrier;
      await context.adrs!.create(ids.child, completeAdrPayload);
    });
    await writing;
    let completed = false;
    const inspection = service.readSavedState(ids.child).then(value => { completed = true; return value; });
    await Promise.resolve();
    expect(completed).toBe(false);
    release(); await writer;
    const result = await inspection;
    expect(result.document.components[0].description).toBe('Committed content');
    expect(result.evidence.local.adrs).toHaveLength(1);
    expect((await service.readSavedState(ids.child)).stateToken).toBe(result.stateToken);
  });

  it('ignores writes to an unrelated Context graph', async () => {
    const { diagrams, service } = fixture();
    const first = await service.readSavedState(ids.child);
    const document = diagrams.get(ids.context)!;
    document.id = crypto.randomUUID(); document.components = []; document.relationships = [];
    diagrams.create(document);
    document.name = 'Unrelated saved change'; diagrams.replace(document);
    expect((await service.readSavedState(ids.child)).stateToken).toBe(first.stateToken);
  });

  it('resolves owner and canonical source changes in the same snapshot', async () => {
    const { diagrams, service } = fixture();
    const first = await service.readSavedState(ids.child);
    const parent = diagrams.get(ids.parent)!;
    parent.components.find(component => component.id === ids.application)!.technology = 'Rust';
    diagrams.replace(parent);
    const owner = await service.readSavedState(ids.child);
    expect(owner.stateToken).not.toBe(first.stateToken);
    expect(owner.document.scope).toMatchObject({ containerTechnology: 'Rust' });
    const context = diagrams.get(ids.context)!;
    context.components.find(component => component.id === ids.canonicalPerson)!.name = 'Renamed customer';
    diagrams.replace(context);
    const source = await service.readSavedState(ids.child);
    expect(source.stateToken).not.toBe(owner.stateToken);
    expect(source.document.components.find(component => component.id === ids.childPerson)?.name).toBe('Renamed customer');
    expect((await service.readSavedState(ids.child)).stateToken).toBe(source.stateToken);
  });

  it('normalizes counter, UUID and collection representations without normalizing artifact text', () => {
    const id = ids.child;
    expect(deriveChatStateToken({ epoch: '01', rows: [{ id, name: 'A' }, { id: ids.internal, name: 'B' }] }))
      .toBe(deriveChatStateToken({ rows: [{ name: 'B', id: ids.internal.toUpperCase() }, { name: 'A', id: id.toUpperCase() }], epoch: 1n }));
    expect(deriveChatStateToken({ name: id })).not.toBe(deriveChatStateToken({ name: id.toUpperCase() }));
  });

  it('returns actionable failures for invalid, missing and inactive identities', async () => {
    const { diagrams, service } = fixture();
    await expect(service.readSavedState('bad')).rejects.toMatchObject({ detail: { code: 'INVALID_INPUT', remedy: expect.any(String) } });
    await expect(service.readSavedState(crypto.randomUUID())).rejects.toMatchObject({ detail: { code: 'NOT_FOUND' } });
    diagrams.trash(ids.child);
    await expect(service.readSavedState(ids.child)).rejects.toMatchObject({ detail: { code: 'INACTIVE_TARGET' } });
  });
});
