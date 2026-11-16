import type { FastifyInstance } from 'fastify';
import { DiagramConflictError, DiagramNotFoundError, DiagramService, RelationshipDependencyConflictError } from '../services/diagram-service';
import type { DiagramRepositoryLike } from '../persistence/diagram-repository';
import { sendError } from './errors';

export function registerDiagramRoutes(app: FastifyInstance, repository: DiagramRepositoryLike, service: DiagramService): void {
  const completeDocument = (document: Awaited<ReturnType<DiagramRepositoryLike['get']>>) => document ? { ...document, groups: document.groups ?? [] } : document;
  app.get('/diagrams', async (_request, reply) => {
    try { return await service.listSummaries(); }
    catch (error) { return sendError(reply, error); }
  });

  app.post('/diagrams', async (request, reply) => {
    try { const saved = await service.savedResponse(undefined, undefined, scoped => Promise.resolve(scoped.create((request.body as { name?: unknown } | undefined)?.name as string)), result => result.id); return reply.header('ETag', saved.etag).code(201).send(saved.result); }
    catch (error) { return sendError(reply, error); }
  });

  app.get<{ Params: { diagramId: string } }>('/diagrams/:diagramId', async (request, reply) => {
    try { const saved = await service.savedResponse(request.params.diagramId, undefined, scoped => scoped.load(request.params.diagramId)); return reply.header('ETag', saved.etag).send(completeDocument(saved.result)); }
    catch (error) { if (error instanceof DiagramNotFoundError) return reply.code(404).send({ message: error.message }); return sendError(reply, error); }
  });

  app.put<{ Params: { diagramId: string } }>('/diagrams/:diagramId', async (request, reply) => {
    try { const saved = await service.savedResponse(request.params.diagramId, request.headers['if-match'], scoped => scoped.save(request.params.diagramId, request.body)); return reply.header('ETag', saved.etag).send(saved.result); }
    catch (error) {
      if (error instanceof DiagramNotFoundError) return reply.code(404).send({ message: error.message });
      if (error instanceof Error && error.message === 'Path and document IDs must match') return reply.code(422).send({ message: error.message, fields: { id: 'Must match diagramId' } });
      return sendError(reply, error);
    }
  });

  app.delete<{ Params: { diagramId: string; relationshipId: string } }>('/diagrams/:diagramId/relationships/:relationshipId', async (request, reply) => {
      try { const saved = await service.savedResponse(request.params.diagramId, request.headers['if-match'], scoped => scoped.removeRelationship(request.params.diagramId, request.params.relationshipId)); return reply.header('ETag', saved.etag).send(saved.result); }
      catch (error) {
        if (error instanceof DiagramNotFoundError) return reply.code(404).send({ message: error.message });
      if (error instanceof RelationshipDependencyConflictError) return reply.code(409).send({ message: error.message, code:'DIAGRAM_DEPENDENCY', blockers: error.blockers });
      if (error instanceof DiagramConflictError) return reply.code(409).send({ message: error.message });
      return sendError(reply, error);
    }
  });
}
