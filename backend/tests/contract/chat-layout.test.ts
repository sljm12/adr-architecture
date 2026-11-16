import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DiagramRepository } from '../../src/persistence/diagram-repository';
import { AdrRepository } from '../../src/persistence/adr-repository';
import { mutationFixture } from '../chat-mutation-fixture';
import { ChatDiagramService } from '../../src/services/chat-diagram-service';
import { componentRecoveryFixture } from '../component-recovery-fixture';
import { componentFixtureIds as ids } from '../../../shared/tests/component-fixtures';

describe('service-boundary protected placement', () => {
  it('places additions around fixed bodies, rejects conflicting size changes and permits explicit rearrangement', async () => {
    const diagrams = new DiagramRepository(), f = await mutationFixture(diagrams, new AdrRepository());
    const before = diagrams.get(f.created.diagramId)!;
    const request = { requestId: randomUUID(), diagramId: before.id, expectedStateToken: f.created.stateToken, edits: [{ op: 'add_element', id: randomUUID(), type: 'person', name: 'Larger', size: { width: 400, height: 200 } }] };
    const added = await f.chat.edit(request), saved = diagrams.get(before.id)!;
    for (const component of before.components) expect(saved.components.find(c => c.id === component.id)!.position).toEqual(component.position);
    for (const [i, a] of saved.components.entries()) for (const b of saved.components.slice(i + 1)) expect(a.position.x + a.size.width <= b.position.x || b.position.x + b.size.width <= a.position.x || a.position.y + a.size.height <= b.position.y || b.position.y + b.size.height <= a.position.y).toBe(true);
    const resize = { requestId: randomUUID(), diagramId: before.id, expectedStateToken: added.stateToken, edits: [{ op: 'update_element', id: f.a, changes: { size: { width: 1000, height: 200 } } }] };
    await expect(f.chat.edit(resize)).rejects.toMatchObject({ detail: { code: 'LAYOUT_CONSTRAINT' } });
    expect(diagrams.get(before.id)).toEqual(saved);
    await f.chat.edit({ ...resize, requestId: randomUUID(), rearrange: true });
    expect(diagrams.get(before.id)!.components[0].size.width).toBe(1000);
  });

  it('refuses boundary growth into a fixed supporting occurrence and leaves the saved graph unchanged', async () => {
    const diagrams = componentRecoveryFixture(), chat = new ChatDiagramService(diagrams, new AdrRepository());
    const before = await chat.readSavedState(ids.child), internal = before.document.components.find(c => c.role === 'component')!;
    await expect(chat.edit({ requestId: randomUUID(), diagramId: ids.child, expectedStateToken: before.stateToken, edits: [{ op: 'update_element', id: internal.id, changes: { size: { width: 2000, height: 1000 } } }] })).rejects.toMatchObject({ detail: { code: 'LAYOUT_CONSTRAINT' } });
    expect((await chat.readSavedState(ids.child)).stateToken).toBe(before.stateToken);
  });
});
