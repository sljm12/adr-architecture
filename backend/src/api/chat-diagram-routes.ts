import type { FastifyInstance, FastifyReply } from 'fastify';
import { ZodError } from 'zod';
import { chatErrorSchema, chatListInputSchema, chatInspectInputSchema, chatChildRequestSchema, chatEditCommitSchema, chatEditRequestSchema, chatRecoveryRequestSchema, chatRecoveryCommitSchema, CHAT_MAX_INPUT_BYTES } from '../../../shared/src/index';
import { ChatDiagramError, ChatDiagramService } from '../services/chat-diagram-service';
import { ApiConflictError, ApiValidationError } from './errors';

function sendChatError(reply: FastifyReply, error: unknown) {
  if (error instanceof ChatDiagramError) return reply.code(error.statusCode).send(chatErrorSchema.parse(error.detail));
  if (error instanceof Error && 'code' in error && error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.code(413).send({ code: 'LIMIT_EXCEEDED', message: 'Chat input exceeds 1 MiB.', remedy: 'Reduce the request to 1 MiB and at most 100 edits.' });
  if (error instanceof Error && 'statusCode' in error && error.statusCode === 400) return reply.code(400).send({ code: 'INVALID_INPUT', message: 'Malformed JSON input.', remedy: 'Send a valid JSON request.' });
  if (error instanceof Error && ['DiagramNotFoundError', 'ContainerContextNotFoundError'].includes(error.name)) return reply.code(404).send({ code: 'NOT_FOUND', message: 'The selected diagram or owner was not found.', remedy: 'Inspect the source diagram and select an eligible owner UUID.' });
  if (error instanceof ZodError) return reply.code(400).send({
    code: 'INVALID_INPUT', message: 'Invalid chat request or artifact content.', remedy: 'Check required fields, UUIDs and level rules; remove unknown fields.',
    fields: Object.fromEntries(error.issues.map(issue => [issue.path.join('.'), issue.message])),
  });
  if (error instanceof ApiConflictError || error instanceof ApiValidationError) return reply.code(error instanceof ApiValidationError ? 400 : 409).send({
    code: error instanceof ApiConflictError && error.code === 'RESTORE_REQUIRED' ? 'RESTORE_REQUIRED' : 'DEPENDENCY_BLOCKED', message: error.message, remedy: 'Repair or restore the parent, owner and source references in the editor.',
  });
  return reply.code(503).send({ code: 'SERVICE_UNAVAILABLE', message: 'Saved diagram data is unavailable.', remedy: 'Check backend availability and retry the read.' });
}

export function registerChatDiagramRoutes(app: FastifyInstance, service: ChatDiagramService) {
  app.register(async app => {
  app.setErrorHandler((error, _request, reply) => sendChatError(reply, error));
  app.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });
  app.post('/chat/diagrams', { bodyLimit: CHAT_MAX_INPUT_BYTES }, async (request, reply) => {
    try { return await service.create(request.body); } catch (error) { return sendChatError(reply, error); }
  });
  app.post<{ Params: { diagramId: string } }>('/chat/diagrams/:diagramId/children', { bodyLimit: CHAT_MAX_INPUT_BYTES }, async (request, reply) => {
    try {
      const input = chatChildRequestSchema.parse(request.body);
      assertPath(request.params.diagramId, input.diagramId);
      return await service.openChild(input);
    } catch (error) { return sendChatError(reply, error); }
  });
  app.post<{ Params: { diagramId: string } }>('/chat/diagrams/:diagramId/edits', { bodyLimit: CHAT_MAX_INPUT_BYTES }, async (request, reply) => {
    try {
      const input = chatEditCommitSchema.parse(request.body);
      assertPath(request.params.diagramId, input.request.diagramId);
      return await service.edit(input.request, input.approval);
    } catch (error) { return sendChatError(reply, error); }
  });
  app.post<{ Params: { diagramId: string } }>('/chat/diagrams/:diagramId/edit-preview', { bodyLimit: CHAT_MAX_INPUT_BYTES }, async (request, reply) => {
    try { const input = chatEditRequestSchema.parse(request.body); assertPath(request.params.diagramId, input.diagramId); return await service.previewEdit(input); }
    catch (error) { return sendChatError(reply, error); }
  });
  app.get<{ Params: { diagramId: string } }>('/chat/diagrams/:diagramId/recovery', async (request, reply) => {
    try { return await service.inspectRecovery(request.params.diagramId); } catch (error) { return sendChatError(reply, error); }
  });
  app.post<{ Params: { diagramId: string } }>('/chat/diagrams/:diagramId/recovery-preview', { bodyLimit: CHAT_MAX_INPUT_BYTES }, async (request, reply) => {
    try { const input = chatRecoveryRequestSchema.parse(request.body); assertPath(request.params.diagramId, input.diagramId); return await service.previewRecovery(input); }
    catch (error) { return sendChatError(reply, error); }
  });
  app.post<{ Params: { diagramId: string } }>('/chat/diagrams/:diagramId/recovery', { bodyLimit: CHAT_MAX_INPUT_BYTES }, async (request, reply) => {
    try { const input = chatRecoveryCommitSchema.parse(request.body); assertPath(request.params.diagramId, input.request.diagramId); return await service.recover(input.request, input.approval); }
    catch (error) { return sendChatError(reply, error); }
  });
  app.get<{ Params: { requestId: string } }>('/chat/operations/:requestId', async (request, reply) => {
    try { return await service.operationResult(request.params.requestId); } catch (error) { return sendChatError(reply, error); }
  });
  app.get('/chat/diagrams', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      const input = chatListInputSchema.parse({ ...query, ...(typeof query.pageSize === 'string' ? { pageSize: /^\d+$/.test(query.pageSize) ? Number(query.pageSize) : NaN } : {}) });
      return await service.list(input);
    } catch (error) { return sendChatError(reply, error); }
  });
  app.get<{ Params: { diagramId: string } }>('/chat/diagrams/:diagramId', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      if ('diagramId' in query) throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'diagramId belongs in the URL path.', remedy: 'Remove diagramId from the query.' });
      return await service.inspect(chatInspectInputSchema.parse({ ...query, diagramId: request.params.diagramId }));
    } catch (error) { return sendChatError(reply, error); }
  });
  });
}

function assertPath(path: string, body: string) {
  if (path.toLowerCase() !== body) throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'Path and body diagram IDs disagree.', remedy: 'Use the same UUID in the URL and request.' });
}
