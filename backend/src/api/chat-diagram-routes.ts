import type { FastifyInstance, FastifyReply } from 'fastify';
import { ZodError } from 'zod';
import { chatErrorSchema, chatListInputSchema, chatInspectInputSchema } from '../../../shared/src/index';
import { ChatDiagramError, ChatDiagramService } from '../services/chat-diagram-service';
import { ApiConflictError, ApiValidationError } from './errors';

function sendChatError(reply: FastifyReply, error: unknown) {
  if (error instanceof ChatDiagramError) return reply.code(error.statusCode).send(chatErrorSchema.parse(error.detail));
  if (error instanceof ZodError) return reply.code(400).send({
    code: 'INVALID_INPUT', message: 'Invalid discovery or inspection input.', remedy: 'Check the UUID, cursor and pageSize (1–100); remove unknown fields.',
    fields: Object.fromEntries(error.issues.map(issue => [issue.path.join('.'), issue.message])),
  });
  if (error instanceof ApiConflictError || error instanceof ApiValidationError) return reply.code(409).send({
    code: 'DEPENDENCY_BLOCKED', message: 'Saved diagram references cannot be resolved.', remedy: 'Repair the parent, owner and source references in the editor.',
  });
  return reply.code(503).send({ code: 'SERVICE_UNAVAILABLE', message: 'Saved diagram data is unavailable.', remedy: 'Check backend availability and retry the read.' });
}

export function registerChatDiagramRoutes(app: FastifyInstance, service: ChatDiagramService) {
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
}
