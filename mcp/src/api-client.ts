import { z } from 'zod';
import {
  chatErrorSchema, htmlExportSourceSchema, chatListInputSchema, chatInspectInputSchema, chatListResultSchema, chatInspectionResultSchema, CHAT_MAX_INPUT_BYTES,
  CHAT_MAX_RESULT_BYTES, CHAT_MAX_HTML_SOURCE_BYTES, type ChatError,
  chatCreateRequestSchema, chatChildRequestSchema, chatEditRequestSchema, chatMutationResultSchema, chatOperationStatusSchema, uuidSchema,
  chatApprovalSchema, chatImpactSchema, chatRecoveryRequestSchema, chatRecoveryInspectionSchema,
} from '../../shared/src/index.js';

export class ApiClientError extends Error {
  readonly code: string;
  readonly unknownOutcome: boolean;
  constructor(readonly detail: ChatError, unknownOutcome = false) {
    super(detail.message);
    this.name = 'ApiClientError';
    this.code = detail.code;
    this.unknownOutcome = unknownOutcome;
  }
}

function failure(code: string, message: string, remedy: string, unknownOutcome = false) {
  return new ApiClientError({ code, message, remedy }, unknownOutcome);
}
const uncertain = () => failure('OUTCOME_UNKNOWN', 'The mutation outcome is unknown.', 'Look up the original request ID; retry only the identical request with that same ID.', true);

export function getApiBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.ADR_DIAGRAM_API_URL?.trim() || 'http://localhost:3000';
  const invalid = () => failure('INVALID_INPUT', 'ADR_DIAGRAM_API_URL must be an absolute HTTP or HTTPS URL without credentials, query, or fragment.', 'Correct ADR_DIAGRAM_API_URL and restart the adapter.');
  let url: URL;
  try { url = new URL(raw); } catch { throw invalid(); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw invalid();
  return url.toString().replace(/\/$/, '');
}

async function readBounded(response: Response, limit: number): Promise<string> {
  const oversized = () => failure('LIMIT_EXCEEDED', 'The service response exceeds the byte limit.', 'Use a smaller page or reduce the export scope.');
  const length = response.headers.get('content-length');
  if (length && Number(length) > limit) { await response.body?.cancel(); throw oversized(); }
  const reader = response.body?.getReader();
  if (!reader) throw failure('SERVICE_UNAVAILABLE', 'The service returned an empty response.', 'Check the API service and retry the read.');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel(); throw oversized(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, total).toString('utf8');
}

export function createApiClient(options: { baseUrl?: string; fetch?: typeof fetch } = {}) {
  const baseUrl = getApiBaseUrl({ ADR_DIAGRAM_API_URL: options.baseUrl ?? getApiBaseUrl() });
  const fetcher = options.fetch ?? globalThis.fetch;
  async function readExport(path: string, limit: number) {
    let response: Response;
    try { response = await fetcher(baseUrl + path, { headers: { accept: 'application/json, text/vnd.mermaid' }, signal: AbortSignal.timeout(30_000) }); }
    catch { throw failure('SERVICE_UNAVAILABLE', 'Could not reach the ADR Diagram service.', 'Check ADR_DIAGRAM_API_URL and start the backend service.'); }
    let body: string;
    try { body = await readBounded(response, response.ok ? limit : CHAT_MAX_RESULT_BYTES); }
    catch (error) {
      if (error instanceof ApiClientError) throw error;
      throw failure('SERVICE_UNAVAILABLE', 'The export response was interrupted.', 'Retry the saved export.');
    }
    if (!response.ok) {
      const errorSchema = z.object({ message: z.string(), code: z.string().optional(), remedy: z.string().optional(), fields: z.record(z.string()).optional(), field: z.string().optional(), artifactId: z.string().nullable().optional() });
      let data: unknown;
      try { data = JSON.parse(body); } catch { /* handled below without exposing raw bodies */ }
      const parsed = errorSchema.safeParse(data);
      if (parsed.success && response.status < 500) {
        const error = parsed.data;
        throw new ApiClientError({ code: error.code ?? (response.status === 404 ? 'NOT_FOUND' : 'MERMAID_EXPORT_VALIDATION_FAILED'), message: error.message,
          remedy: error.remedy ?? 'Correct the saved diagram fields in the editor and retry the export.',
          ...(error.fields ? { fields: error.fields } : error.field ? { fields: { [error.artifactId ? `${error.artifactId}.${error.field}` : error.field]: error.message } } : {}) });
      }
      throw failure('SERVICE_UNAVAILABLE', 'The service could not export the saved diagram.', 'Check the backend and retry the export.');
    }
    return { body, response };
  }
  async function request<T>(path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: { payload?: unknown; mutation?: boolean } = {}, maxBytes = CHAT_MAX_RESULT_BYTES): Promise<T> {
    if (!path.startsWith('/') || path.startsWith('//')) throw failure('INVALID_INPUT', 'Expected an API-relative path.', 'Use a configured API endpoint.');
    let body: string | undefined;
    try { body = input.payload === undefined ? undefined : JSON.stringify(input.payload); }
    catch { throw failure('INVALID_INPUT', 'The request cannot be serialized as JSON.', 'Correct the request payload.'); }
    if (body && Buffer.byteLength(body) > CHAT_MAX_INPUT_BYTES) throw failure('LIMIT_EXCEEDED', 'Request exceeds the 1 MiB input limit.', 'Reduce the request to at most 100 edits and 1 MiB.');
    let response: Response;
    try {
      response = await fetcher(baseUrl + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body, signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw input.mutation ? uncertain() : failure('SERVICE_UNAVAILABLE', 'Could not reach the ADR Diagram service.', 'Check ADR_DIAGRAM_API_URL and start the backend service.');
    }
    let parsed: unknown;
    try { parsed = JSON.parse(await readBounded(response, maxBytes)); }
    catch (error) {
      if (input.mutation) throw uncertain();
      if (error instanceof ApiClientError) throw error;
      throw failure('SERVICE_UNAVAILABLE', 'The service returned an invalid or interrupted response.', 'Check the backend service and retry the read.');
    }
    if (!response.ok) {
      if (input.mutation && response.status >= 500) throw uncertain();
      const detail = chatErrorSchema.safeParse(parsed);
      if (detail.success && response.status < 500) throw new ApiClientError(detail.data);
      throw input.mutation ? uncertain() : failure('SERVICE_UNAVAILABLE', 'The service could not complete the request.', 'Check the backend service and retry the read.');
    }
    const result = schema.safeParse(parsed);
    if (!result.success) throw input.mutation ? uncertain() : failure('SERVICE_UNAVAILABLE', 'The service response does not match the API contract.', 'Check that the adapter and backend versions match, then retry the read.');
    return result.data;
  }
  async function mutate(path: string, payload: unknown) {
    try { return await request(path, chatMutationResultSchema, { payload, mutation: true }); }
    catch (error) {
      if (!(error instanceof ApiClientError) || !error.unknownOutcome) throw error;
      // Identical replay verifies the input digest as well as reconciling a lost response.
      return request(path, chatMutationResultSchema, { payload, mutation: true });
    }
  }
  return {
    request,
    createDiagram: (input: unknown) => mutate('/chat/diagrams', chatCreateRequestSchema.parse(input)),
    openChildDiagram: (input: unknown) => {
      const payload = chatChildRequestSchema.parse(input);
      return mutate('/chat/diagrams/' + payload.diagramId + '/children', payload);
    },
    editDiagram: (input: unknown, approval?: z.infer<typeof chatApprovalSchema>) => {
      const payload = chatEditRequestSchema.parse(input);
      return mutate('/chat/diagrams/' + payload.diagramId + '/edits', { request: payload, approval });
    },
    previewEdit: (input: unknown) => { const payload = chatEditRequestSchema.parse(input); return request('/chat/diagrams/' + payload.diagramId + '/edit-preview', chatImpactSchema, { payload }); },
    inspectRecovery: (diagramId: string) => request('/chat/diagrams/' + uuidSchema.parse(diagramId) + '/recovery', chatRecoveryInspectionSchema),
    previewRecovery: (input: unknown) => { const payload = chatRecoveryRequestSchema.parse(input); return request('/chat/diagrams/' + payload.diagramId + '/recovery-preview', chatImpactSchema, { payload }); },
    recoverDiagram: (input: unknown, approval?: z.infer<typeof chatApprovalSchema>) => { const payload = chatRecoveryRequestSchema.parse(input); return mutate('/chat/diagrams/' + payload.diagramId + '/recovery', { request: payload, approval }); },
    getOperationResult: async (requestId: string) => {
      const id = uuidSchema.parse(requestId);
      try { return await request('/chat/operations/' + id, chatOperationStatusSchema); }
      catch { throw uncertain(); }
    },
    listDiagrams: (input: unknown) => {
      const query = chatListInputSchema.parse(input);
      const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
      return request('/chat/diagrams?' + params, chatListResultSchema);
    },
    inspectDiagram: (input: unknown) => {
      const query = chatInspectInputSchema.parse(input);
      return request('/chat/diagrams/' + query.diagramId + (query.cursor ? '?cursor=' + encodeURIComponent(query.cursor) : ''), chatInspectionResultSchema);
    },
    getHtmlSource: (path: string) => request(path, htmlExportSourceSchema, {}, CHAT_MAX_HTML_SOURCE_BYTES),
    getSavedHtmlSource: async (diagramId: string) => {
      const id = uuidSchema.parse(diagramId);
      const { body } = await readExport('/diagrams/' + id + '/export/html-source', CHAT_MAX_HTML_SOURCE_BYTES);
      let data: unknown;
      try { data = JSON.parse(body); } catch { throw failure('HTML_EXPORT_VALIDATION_FAILED', 'The HTML source is not valid JSON.', 'Check that the backend and adapter versions match.'); }
      const parsed = htmlExportSourceSchema.safeParse(data);
      if (!parsed.success || parsed.data.entryDiagramId !== id || parsed.data.diagrams[0]?.diagram.id !== id)
        throw failure('HTML_EXPORT_VALIDATION_FAILED', 'The saved HTML capture does not match the selected diagram or source contract.', 'Inspect the selected diagram and check the backend version.');
      return parsed.data;
    },
    getMermaid: async (diagramId: string) => {
      const id = uuidSchema.parse(diagramId);
      const { body, response } = await readExport('/diagrams/' + id + '/export/mermaid', CHAT_MAX_RESULT_BYTES);
      if (!response.headers.get('content-type')?.startsWith('text/vnd.mermaid') || !body.trim())
        throw failure('MERMAID_EXPORT_VALIDATION_FAILED', 'The service did not return usable Mermaid source.', 'Check that the backend and adapter versions match.');
      const disposition = response.headers.get('content-disposition');
      const encodedFilename = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      let filename = disposition?.match(/filename="([^"]+)"/)?.[1] ?? 'architecture-diagram.mmd';
      if (encodedFilename) {
        try { filename = decodeURIComponent(encodedFilename); }
        catch { throw failure('MERMAID_EXPORT_VALIDATION_FAILED', 'The export filename is invalid.', 'Check that the backend and adapter versions match.'); }
      }
      return { source: body, filename, capturedAt: new Date().toISOString() };
    },
  };
}
