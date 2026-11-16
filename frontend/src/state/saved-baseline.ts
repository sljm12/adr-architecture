import type { DiagramDocument } from '../../../shared/src/index';

// Saved provenance is deliberately outside diagram artifacts, drafts and undo history.
const baselines = new Map<string, string>();
const responses = new WeakMap<DiagramDocument, string>();
export const savedBaseline = (id: string) => baselines.get(id);
export const conditionalHeaders = (token: string | undefined): Record<string, string> => token ? { 'If-Match': token } : {};
export function rememberSavedResponse(document: DiagramDocument, response: Response) {
  const token = response.headers?.get('etag');
  if (token) responses.set(document, token);
  return document;
}
export function adoptSavedResponse(document: DiagramDocument) {
  const token = responses.get(document);
  if (token) baselines.set(document.id, token);
  else baselines.delete(document.id);
}
export function advanceSavedBaseline(id: string, expected: string | undefined, response: Response) {
  const token = response.headers?.get('etag');
  if (token && baselines.get(id) === expected) baselines.set(id, token);
}
export function invalidateSavedBaselines(ids: string[]) { for (const id of ids) baselines.delete(id); }
