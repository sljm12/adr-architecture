import { randomUUID } from 'node:crypto';
import { ChatDiagramService } from '../src/services/chat-diagram-service';
import type { DiagramRepositoryLike } from '../src/persistence/diagram-repository';
import type { AdrRepositoryLike } from '../src/persistence/adr-repository';

export const approveImpact = (impact: { impactToken: string }) => ({ impactToken: impact.impactToken, channel: 'mcp-form-elicitation' as const, accepted: true as const });
export async function mutationFixture(diagrams: DiagramRepositoryLike, adrs: AdrRepositoryLike) {
  const chat = new ChatDiagramService(diagrams, adrs), a = randomUUID(), b = randomUUID(), relationship = randomUUID();
  const created = await chat.create({ requestId: randomUUID(), name: 'Recovery fixture', edits: [
    { op: 'add_element', id: a, name: 'A', type: 'software-system' },
    { op: 'add_element', id: b, name: 'B', type: 'software-system' },
    { op: 'add_relationship', id: relationship, sourceComponentId: a, targetComponentId: b, direction: 'directed', label: 'calls' },
  ] });
  const removal = { requestId: randomUUID(), diagramId: created.diagramId, expectedStateToken: created.stateToken, edits: [{ op: 'remove_relationship', id: relationship }, { op: 'remove_element', id: b }] };
  return { chat, a, b, relationship, created, removal };
}
