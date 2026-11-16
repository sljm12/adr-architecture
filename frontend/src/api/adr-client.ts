import type { AdrComponentsWritePayload, AdrRelationshipsWritePayload, AdrSummary, ArchitectureDecisionRecord, AdrWritePayload, ComponentAdrCount, ComponentAdrSummary, RelationshipAdrSummary } from '../../../shared/src/index';
import { architectureDecisionRecordSchema, architectureDecisionRecordListSchema, componentAdrCountListSchema, componentAdrSummaryListSchema, relationshipAdrSummaryListSchema } from '../../../shared/src/index';
import { DiagramApiError } from './diagram-client';
import { savedBaseline, conditionalHeaders, advanceSavedBaseline } from '../state/saved-baseline';

export class AdrApiError extends DiagramApiError { constructor(message: string, status: number, details: Record<string, unknown> = {}) { super(message, status, details); this.name = 'AdrApiError'; } }
const json = async (response: Response) => { const body = await response.json().catch(() => ({})); if (!response.ok) throw new AdrApiError(body.message ?? 'ADR request failed', response.status, body); return body; };
async function write(diagramId: string | undefined, path: string, method: string, payload?: unknown) {
  const baseline = diagramId ? savedBaseline(diagramId) : undefined;
  const response = await fetch(path, { method, headers: { ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...conditionalHeaders(baseline) }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  const body = response.status === 204 && response.ok ? undefined : architectureDecisionRecordSchema.parse(await json(response));
  if (body && diagramId && body.diagramId !== diagramId) throw new AdrApiError('ADR response belongs to a different diagram. Reload and reconcile.', 502);
  const target = path.match(/^\/api\/adrs\/([^/]+)/)?.[1];
  if (body && target && body.id !== target) throw new AdrApiError('ADR response identity does not match the request.', 502);
  if (diagramId) advanceSavedBaseline(diagramId, baseline, response);
  return body;
}

export const adrClient = {
  list: (diagramId: string) => fetch(`/api/diagrams/${diagramId}/adrs`).then(json) as Promise<AdrSummary[]>,
  listFull: async (diagramId: string): Promise<ArchitectureDecisionRecord[]> => architectureDecisionRecordListSchema.parse(await fetch(`/api/diagrams/${diagramId}/adrs/full`).then(json)),
  componentAdrCounts: async (diagramId: string): Promise<ComponentAdrCount[]> => componentAdrCountListSchema.parse(await fetch(`/api/diagrams/${diagramId}/component-adr-counts`).then(json)),
  get: (id: string) => fetch(`/api/adrs/${id}`).then(json) as Promise<ArchitectureDecisionRecord>,
  create: (diagramId: string, payload: AdrWritePayload) => write(diagramId, `/api/diagrams/${diagramId}/adrs`, 'POST', payload) as Promise<ArchitectureDecisionRecord>,
  update: (id: string, payload: AdrWritePayload, diagramId?: string) => write(diagramId, `/api/adrs/${id}`, 'PATCH', payload) as Promise<ArchitectureDecisionRecord>,
  replaceLinks: (id: string, payload: AdrComponentsWritePayload, diagramId?: string) => write(diagramId, `/api/adrs/${id}/components`, 'PUT', payload) as Promise<ArchitectureDecisionRecord>,
  replaceRelationshipLinks: (id: string, payload: AdrRelationshipsWritePayload, diagramId?: string) => write(diagramId, `/api/adrs/${id}/relationships`, 'PUT', payload) as Promise<ArchitectureDecisionRecord>,
  componentSummaries: async (diagramId: string, componentId: string): Promise<ComponentAdrSummary[]> => componentAdrSummaryListSchema.parse(await fetch(`/api/diagrams/${diagramId}/components/${componentId}/adrs`).then(json)),
  relationshipSummaries: async (diagramId: string, relationshipId: string): Promise<RelationshipAdrSummary[]> => relationshipAdrSummaryListSchema.parse(await fetch(`/api/diagrams/${diagramId}/relationships/${relationshipId}/adrs`).then(json)),
  remove: async (id: string, diagramId?: string) => { await write(diagramId, `/api/adrs/${id}`, 'DELETE'); },
};
