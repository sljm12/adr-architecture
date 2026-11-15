import { randomUUID } from 'node:crypto';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { chatMutationResultSchema, chatInspectionResultSchema } from '../../shared/src/index';

/** Exercises the public stdio tools, returning stable IDs for saved-editor assertions. */
export async function createHierarchy(client: Client) {
  const call = async (name: string, args: Record<string, unknown>) => chatMutationResultSchema.parse((await client.callTool({ name, arguments: args })).structuredContent);
  const person = randomUUID(), system = randomUUID(), other = randomUUID(), application = randomUUID(), datastore = randomUUID();
  const createRequest = { requestId: randomUUID(), name: 'Chat architecture', edits: [
    { op: 'add_element', id: person, name: 'Customer', type: 'person' },
    { op: 'add_element', id: system, name: 'Commerce', type: 'software-system' },
    { op: 'add_element', id: other, name: 'Payments', type: 'software-system' },
    { op: 'add_relationship', id: randomUUID(), sourceComponentId: person, targetComponentId: system, direction: 'directed', label: 'Uses' },
    { op: 'add_relationship', id: randomUUID(), sourceComponentId: system, targetComponentId: other, direction: 'directed', label: 'Pays' },
    { op: 'add_group', id: randomUUID(), name: 'Platform', memberComponentIds: [system, other] },
  ] };
  const context = await call('create_diagram', createRequest);
  const parent = await call('open_child_diagram', { requestId: randomUUID(), diagramId: context.diagramId, ownerComponentId: system, expectedStateToken: context.stateToken, level: 'container' });
  const parentEdit = await call('edit_diagram', { requestId: randomUUID(), diagramId: parent.diagramId, expectedStateToken: parent.stateToken, edits: [
    { op: 'add_element', id: application, name: 'Web API', type: 'container', containerType: 'application', description: 'Handles requests', technology: 'TypeScript' },
    { op: 'add_element', id: datastore, name: 'Database', type: 'container', containerType: 'datastore', description: 'Stores orders', technology: 'PostgreSQL' },
    { op: 'include_supporting', id: randomUUID(), sourceComponentId: person },
  ] });
  const child = await call('open_child_diagram', { requestId: randomUUID(), diagramId: parent.diagramId, ownerComponentId: application, expectedStateToken: parentEdit.stateToken, level: 'component' });
  const elements = [randomUUID(), randomUUID()];
  const editRequest = { requestId: randomUUID(), diagramId: child.diagramId, expectedStateToken: child.stateToken, edits: elements.map((id, index) => ({ op: 'add_element', id, name: ['Controller', 'Repository'][index], type: 'component', description: 'Handles orders', technology: 'TypeScript' })) };
  const populated = await call('edit_diagram', editRequest);
  const inspection = chatInspectionResultSchema.parse((await client.callTool({ name: 'inspect_diagram', arguments: { diagramId: parent.diagramId } })).structuredContent);
  const reopened = await call('open_child_diagram', { requestId: randomUUID(), diagramId: parent.diagramId, ownerComponentId: application, expectedStateToken: inspection.stateToken, level: 'component' });
  return { context, parent, child: populated, reopened, elements, createRequest, editRequest };
}
