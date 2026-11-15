import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app';
import { AdrRepository } from '../../src/persistence/adr-repository';
import { componentRecoveryFixture } from '../component-recovery-fixture';
import { componentFixtureIds as ids } from '../../../shared/tests/component-fixtures';
import { completeAdrPayload } from '../fixtures';
import { GraphTransaction } from '../../src/persistence/graph-transaction';
import { groupedOwnerParentFixture } from '../../../shared/tests/container-fixtures';

describe('saved chat discovery', () => {
  it('paginates 100 active diagrams with stable names, filters and stale-cursor rejection', async () => {
    const repository = componentRecoveryFixture(), adrs = new AdrRepository();
    const root = repository.get(ids.context)!;
    for (let i = 0; i < 96; i++) repository.create({ ...root, id: crypto.randomUUID(), name: i % 2 ? 'Duplicate' : 'Other', components: [], relationships: [] });
    const trash = repository.create({ ...root, id: crypto.randomUUID(), name: 'Trash', components: [], relationships: [] });
    repository.trash(trash.id);
    const app = buildApp(repository, adrs);
    try {
      const before = await new GraphTransaction(repository, adrs).readArchiveSnapshot();
      const first = (await app.inject('/chat/diagrams')).json();
      expect(first.items).toHaveLength(50);
      expect(first.complete).toBe(false);
      const next = (await app.inject('/chat/diagrams?cursor=' + first.nextCursor)).json();
      expect(next.complete).toBe(true);
      expect(new Set([...first.items, ...next.items].map(item => item.id)).size).toBe(100);
      expect(new Set([...first.items, ...next.items].map(item => item.level))).toEqual(new Set(['system-context', 'container', 'component']));
      const ordered = [...first.items, ...next.items].map(item => item.name.trim().toLowerCase() + '\u0000' + item.id);
      expect(ordered).toEqual([...ordered].sort());
      expect(first.counts.diagrams).toBe(100);
      const filtered = (await app.inject('/chat/diagrams?name=%20DUPLICATE%20')).json();
      expect(filtered.items).toHaveLength(48);
      expect((await app.inject('/chat/diagrams?name=%20%20')).json()).toEqual(first);
      expect((await app.inject('/chat/diagrams?cursor=' + first.nextCursor + '&name=other')).statusCode).toBe(409);
      expect((await app.inject('/chat/diagrams?pageSize=101')).statusCode).toBe(400);
      expect(await new GraphTransaction(repository, adrs).readArchiveSnapshot()).toEqual(before);
      repository.replace({ ...root, name: 'Changed' });
      expect((await app.inject('/chat/diagrams?cursor=' + first.nextCursor)).json().code).toBe('CURSOR_STALE');
    } finally { await app.close(); }
  });

  it('inspects every typed record, local ADR links, layout and canonical sources without writes', async () => {
    const repository = componentRecoveryFixture(), adrs = new AdrRepository();
    repository.replace(groupedOwnerParentFixture());
    for (const document of repository.listAll()) {
      adrs.registerDiagram(document.id);
      document.components.forEach(component => adrs.registerComponent(component));
      document.relationships.forEach(relationship => adrs.registerRelationship(relationship));
    }
    const adr = adrs.create(ids.child, completeAdrPayload);
    adrs.replaceLinks(adr.id, [ids.internal]);
    for (let i = 0; i < 105; i++) adrs.create(ids.child, { ...completeAdrPayload, title: 'Decision ' + i });
    const app = buildApp(repository, adrs);
    try {
      const before = await new GraphTransaction(repository, adrs).readArchiveSnapshot();
      const context = (await app.inject('/chat/diagrams/' + ids.context)).json();
      expect(context.records.some(record => record.kind === 'group')).toBe(true);
      expect(context.records.find(record => record.kind === 'child' && record.data.id === ids.parent).data.ownerComponentId).toBe(ids.system);
      const first = (await app.inject('/chat/diagrams/' + ids.child)).json();
      expect(first.header.boundary).toEqual(repository.get(ids.child)!.boundary);
      expect(first.records).toHaveLength(100);
      expect(first.complete).toBe(false);
      const second = (await app.inject('/chat/diagrams/' + ids.child + '?cursor=' + first.nextCursor)).json();
      expect(second.complete).toBe(true);
      expect(second.header).toBeUndefined();
      const records = [...first.records, ...second.records];
      expect(records.filter(record => record.kind === 'adr')).toHaveLength(106);
      expect(records.find(record => record.kind === 'adr' && record.data.id === adr.id).data.componentIds).toEqual([ids.internal]);
      expect(records.some(record => record.kind === 'source' && record.data.canonicalSourceComponentId === ids.canonicalPerson && record.data.owningDiagramId === ids.context)).toBe(true);
      expect(await new GraphTransaction(repository, adrs).readArchiveSnapshot()).toEqual(before);
      const ancestor = repository.get(ids.context)!;
      ancestor.components.find(component => component.id === ids.canonicalPerson)!.name = 'Current customer';
      repository.replace(ancestor);
      expect((await app.inject('/chat/diagrams/' + ids.child + '?cursor=' + first.nextCursor)).json().code).toBe('CURSOR_STALE');
      adrs.update(adr.id, { ...completeAdrPayload, title: 'Edited' });
      expect((await app.inject('/chat/diagrams/' + ids.child + '?cursor=' + first.nextCursor)).json().code).toBe('CURSOR_STALE');
      expect((await app.inject('/chat/diagrams/bad')).statusCode).toBe(400);
      expect((await app.inject('/chat/diagrams/' + crypto.randomUUID())).statusCode).toBe(404);
      repository.trash(ids.child);
      expect((await app.inject('/chat/diagrams/' + ids.child)).json().code).toBe('INACTIVE_TARGET');
    } finally { await app.close(); }
  });

  it('distinguishes empty saved data from invalid cursors and oversized records', async () => {
    const repository = componentRecoveryFixture(), app = buildApp(repository);
    const root = { ...repository.get(ids.context)!, id: crypto.randomUUID(), components: [], relationships: [] };
    repository.create(root);
    try {
      const empty = (await app.inject('/chat/diagrams/' + root.id)).json();
      expect(empty.records).toEqual([]);
      expect(empty.complete).toBe(true);
      expect((await app.inject('/chat/diagrams/' + root.id + '?cursor=invalid')).statusCode).toBe(400);
      expect((await app.inject('/chat/diagrams?name=nonexistent')).json()).toMatchObject({ items: [], complete: true, nextCursor: null });
      const child = repository.get(ids.child)!;
      child.components[0].description = 'x'.repeat(8_388_608);
      repository.replace(child);
      expect((await app.inject('/chat/diagrams/' + ids.child)).json()).toMatchObject({ code: 'LIMIT_EXCEEDED', fields: expect.any(Object) });
    } finally { await app.close(); }
  });

  it('continues complete records across the response byte limit', async () => {
    const repository = componentRecoveryFixture(), adrs = new AdrRepository();
    adrs.registerDiagram(ids.child);
    for (let index = 0; index < 4; index++) adrs.create(ids.child, { ...completeAdrPayload, context: 'x'.repeat(1_100_000), title: 'Large ' + index });
    const app = buildApp(repository, adrs);
    try {
      const first = (await app.inject('/chat/diagrams/' + ids.child)).json();
      expect(first.complete).toBe(false);
      expect(first.records.length).toBeLessThan(100);
      const second = (await app.inject('/chat/diagrams/' + ids.child + '?cursor=' + first.nextCursor)).json();
      const decisions = [...first.records, ...second.records].filter(record => record.kind === 'adr');
      expect(decisions).toHaveLength(4);
      expect(decisions.every(record => record.data.context.length === 1_100_000)).toBe(true);
      expect(second.complete).toBe(true);
    } finally { await app.close(); }
  });
});
