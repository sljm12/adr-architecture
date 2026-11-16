import { containerAvailabilitySchema, containerContextSchema, diagramDocumentSchema, diagramSummaryListSchema, trashImpactSchema, restoreImpactSchema, type RestoreConfirmation, type RestoreImpact, type TrashImpact, type ContainerAvailability, type ContainerContext, type DiagramDocument, type DiagramSummary } from '../../../shared/src/index';
import { componentAvailabilitySchema, componentContextSchema, type ComponentAvailability, type ComponentContext } from '../../../shared/src/index';
import type { TrashConfirmation } from '../../../shared/src/index';
import { savedBaseline, conditionalHeaders, rememberSavedResponse, advanceSavedBaseline } from '../state/saved-baseline';
export class DiagramApiError extends Error { constructor(message: string, readonly status: number, readonly details: Record<string, unknown> = {}) { super(message); this.name = 'DiagramApiError'; } }
export function formatDiagramApiError(error: unknown): string {
  if (!(error instanceof DiagramApiError)) return error instanceof Error ? error.message : 'Request failed';
  const blockers = Array.isArray(error.details.diagramBlockers) ? error.details.diagramBlockers.filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null) : [];
  const details = blockers.map((b) => `${b.name} (${b.status}; child ${b.diagramId}${b.componentId ? `; occurrence/component ${b.componentId}` : ''}${b.sourceComponentId ? `; source ${b.sourceComponentId}` : ''}): ${b.nextAction}`).join(' ');
  const adrBlockers = Array.isArray(error.details.blockers) ? error.details.blockers.filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null).map((b) => `${b.title} (${b.adrId}): ${b.reason}`).join(' ') : '';
  return [error.message, details, adrBlockers].filter(Boolean).join(' ');
}
export type ComponentRemovalResult = { document: DiagramDocument; relationshipCount: number };
export type ComponentRemovalConflict = { message: string; componentId: string; relationshipCount: number; groupIds: string[]; blockers?: unknown[] };
const json = async (response: Response) => { const body = await response.json().catch(() => ({})); if (!response.ok) throw new DiagramApiError(body.message ?? 'Request failed', response.status, body); return body; };
const summaries = async (response: Response): Promise<DiagramSummary[]> => diagramSummaryListSchema.parse(await json(response));
const documentResponse = async (response: Response, id?: string, baseline?: string) => {
  const document = diagramDocumentSchema.parse(await json(response)) as DiagramDocument;
  if (id && document.id !== id) throw new DiagramApiError('Saved response identity does not match the request.', 502);
  rememberSavedResponse(document, response);
  if (id) advanceSavedBaseline(id, baseline, response);
  return document;
};
export const diagramClient = {
  componentAvailability: async (diagramId: string, componentId: string): Promise<ComponentAvailability> => componentAvailabilitySchema.parse(await json(await fetch(`/api/diagrams/${diagramId}/components/${componentId}/component-diagram`))),
  componentContext: async (diagramId: string): Promise<ComponentContext> => componentContextSchema.parse(await json(await fetch(`/api/diagrams/${diagramId}/component-context`))),
  createOrOpenComponentDiagram: async (parentDiagramId: string, containerId: string): Promise<DiagramDocument> => documentResponse(await fetch(`/api/diagrams/${parentDiagramId}/components/${containerId}/component-diagram`, { method: 'POST', headers: conditionalHeaders(savedBaseline(parentDiagramId)) })),
  list: () => fetch('/api/diagrams').then(summaries),
  create: async (name: string) => documentResponse(await fetch('/api/diagrams', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })),
  get: async (id: string) => documentResponse(await fetch(`/api/diagrams/${id}`)),
  save: async (d: DiagramDocument) => { const baseline = savedBaseline(d.id); return documentResponse(await fetch(`/api/diagrams/${d.id}`, { method: 'PUT', headers: { 'content-type': 'application/json', ...conditionalHeaders(baseline) }, body: JSON.stringify(d) }), d.id, baseline); },
  containerAvailability: async (diagramId: string, componentId: string): Promise<ContainerAvailability> => containerAvailabilitySchema.parse(await json(await fetch(`/api/diagrams/${diagramId}/components/${componentId}/container-diagram`))),
  containerContext: async (diagramId: string): Promise<ContainerContext> => containerContextSchema.parse(await json(await fetch(`/api/diagrams/${diagramId}/container-context`))),
  createOrOpenContainerDiagram: async (diagramId: string, componentId: string): Promise<DiagramDocument> => documentResponse(await fetch(`/api/diagrams/${diagramId}/components/${componentId}/container-diagram`, { method: 'POST', headers: conditionalHeaders(savedBaseline(diagramId)) })),
  dependencyCount: (diagramId: string, componentId: string) => fetch(`/api/diagrams/${diagramId}/components/${componentId}/dependencies`).then(json) as Promise<{ relationshipCount: number; groupIds?: string[]; blockers?: unknown[]; diagramBlockers?: unknown[] }>,
  removeComponent: async (diagramId: string, componentId: string): Promise<ComponentRemovalResult> => { const baseline = savedBaseline(diagramId), response = await fetch(`/api/diagrams/${diagramId}/components/${componentId}`, { method: 'DELETE', headers: conditionalHeaders(baseline) }); const body = await json(response); const document = diagramDocumentSchema.parse(body.document) as DiagramDocument; if (document.id !== diagramId) throw new DiagramApiError('Saved response identity mismatch.', 502); advanceSavedBaseline(diagramId, baseline, response); rememberSavedResponse(document, response); return { ...body, document }; },
  removeRelationship: async (diagramId: string, relationshipId: string): Promise<{ document: DiagramDocument }> => { const baseline = savedBaseline(diagramId), response = await fetch(`/api/diagrams/${diagramId}/relationships/${relationshipId}`, { method: 'DELETE', headers: conditionalHeaders(baseline) }); const body = await json(response); const document = diagramDocumentSchema.parse(body.document) as DiagramDocument; if (document.id !== diagramId) throw new DiagramApiError('Saved response identity mismatch.', 502); advanceSavedBaseline(diagramId, baseline, response); rememberSavedResponse(document, response); return { document }; },
  trashImpact: async (id: string): Promise<TrashImpact> => trashImpactSchema.parse(await json(await fetch(`/api/diagrams/${id}/trash-impact`))),
  restoreImpact: async (id: string): Promise<RestoreImpact> => restoreImpactSchema.parse(await json(await fetch(`/api/diagrams/${id}/restore-impact`))),
  trash: async (id: string, confirmation?: TrashConfirmation | string[]): Promise<void> => {
    const body = Array.isArray(confirmation) ? { confirmedDiagramIds: confirmation } : confirmation;
    const response = await fetch(`/api/diagrams/${id}`, { method: 'DELETE', ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    if (!response.ok) await json(response);
  },
  listTrash: () => fetch('/api/diagrams/trash').then(summaries),
  restore: async (id: string, confirmation?: RestoreConfirmation): Promise<DiagramDocument> => documentResponse(await fetch(`/api/diagrams/${id}/restore`, { method: 'POST', ...(confirmation ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(confirmation) } : {}) })),
};
