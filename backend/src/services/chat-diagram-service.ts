import { createHash } from 'node:crypto';
import { ZodError } from 'zod';
import { uuidSchema, type ChatError } from '../../../shared/src/index';
import { GraphTransaction, type GraphTransactionContext } from '../persistence/graph-transaction';
import type { AdrRepositoryLike } from '../persistence/adr-repository';
import type { DiagramRepositoryLike } from '../persistence/diagram-repository';
import { ContainerContextService } from './container-context';
import { ComponentContextService } from './component-context';
import { ApiConflictError, ApiValidationError } from '../api/errors';

// Snapshot collections are sets; command edit ordering never passes through this function.
function canonical(value: unknown, key = ''): string {
  if (Array.isArray(value)) return `[${value.map(item => canonical(item, key)).sort().join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([field, item]) => `${JSON.stringify(field)}:${canonical(item, field)}`).join(',')}}`;
  if (typeof value === 'string' && (key === 'id' || /Ids?$/.test(key)) && uuidSchema.safeParse(value).success) return JSON.stringify(value.toLowerCase());
  if ((key === 'epoch' || key === 'deletionRevision') && (typeof value === 'string' || typeof value === 'bigint')) return JSON.stringify(BigInt(value).toString());
  return JSON.stringify(value);
}

export function deriveChatStateToken(evidence: unknown): string {
  return createHash('sha256').update(canonical(evidence)).digest('hex');
}

export class ChatDiagramError extends Error {
  constructor(readonly statusCode: number, readonly detail: ChatError) {
    super(detail.message);
    this.name = 'ChatDiagramError';
  }
}

export class ChatDiagramService {
  private readonly graph: GraphTransaction;
  constructor(private readonly diagrams: DiagramRepositoryLike, adrs: AdrRepositoryLike) {
    this.graph = new GraphTransaction(diagrams, adrs);
  }

  async readSavedState(input: string) {
    const parsed = uuidSchema.safeParse(input);
    if (!parsed.success) throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'Invalid diagram UUID.', remedy: 'Use the stable diagram UUID from discovery.' });
    const id = parsed.data.toLowerCase();
    if (!await this.diagrams.getGraphMembership(id)) throw this.missing();
    try {
      return await this.graph.run(id, [], context => this.readSavedStateInTransaction(id, context));
    } catch (error) {
      if (error instanceof ChatDiagramError) throw error;
      if (error instanceof ApiConflictError || error instanceof ApiValidationError || error instanceof ZodError)
        throw new ChatDiagramError(409, { code: 'DEPENDENCY_BLOCKED', message: 'Saved diagram references or content cannot be resolved.', remedy: 'Repair the diagram, owner and source references in the editor before inspecting again.' });
      throw error;
    }
  }

  /** Reuse the same snapshot reader inside chat commits, without nesting transactions. */
  async readSavedStateInTransaction(id: string, context: GraphTransactionContext) {
    const { diagrams } = context;
    const saved = await diagrams.get(id);
    if (!saved) throw this.missing();
    if (saved.status !== 'active') throw new ChatDiagramError(409, { code: 'INACTIVE_TARGET', message: 'The saved diagram is in Trash.', remedy: 'Restore it through the application before inspecting it.' });
    const containers = new ContainerContextService(diagrams);
    const components = new ComponentContextService(diagrams);
    const resolved = saved.kind === 'component'
      ? await components.contextFromRepository(saved, diagrams)
      : saved.kind === 'container' ? await containers.contextFromRepository(saved, diagrams) : null;
    const document = saved.kind === 'component'
      ? await components.hydrateAndValidateDocument(saved, diagrams)
      : await containers.hydrateAndValidateDocument(saved, diagrams);
    const graphIds = [context.rootDiagramId, ...(await diagrams.findDescendants(context.rootDiagramId)).map(member => member.id)];
    const records = await this.graph.readArchiveRows(context, graphIds);
    const local = await this.graph.readArchiveRows(context, [id]);
    const sourceIds = new Set(resolved?.sources.map(source => source.id) ?? []);
    if (saved.scope && 'softwareSystemId' in saved.scope) sourceIds.add(saved.scope.softwareSystemId);
    if (saved.scope && 'containerId' in saved.scope) sourceIds.add(saved.scope.containerId);
    // Follow immediate occurrence references to the canonical Context source.
    for (let depth = 0; depth < 3; depth++) for (const component of records.components)
      if (sourceIds.has(component.id) && component.sourceComponentId) sourceIds.add(component.sourceComponentId);
    const localIds = new Set([...local.components, ...local.relationships, ...local.adrs].map(row => row.id));
    const groupIds = new Set(local.systemGroups.map(row => row.id));
    const ancestors = await diagrams.findAncestors(id);
    const evidence = {
      local,
      provenance: await diagrams.getTrashProvenance(id),
      deletionRevision: await diagrams.getDeletionRevision(id) ?? '0',
      epoch: await diagrams.getConfirmationEpoch(id),
      ancestors: await Promise.all(ancestors.map(async member => ({
        id: member.id, status: member.status, parentDiagramId: member.parentDiagramId,
        ownerComponentId: member.ownerComponentId, epoch: await diagrams.getConfirmationEpoch(member.id),
      }))),
      resolved: resolved ? { scope: resolved.scope, sources: resolved.sources } : null,
      rawSources: records.components.filter(row => sourceIds.has(row.id)),
      children: await diagrams.findChildMembership(id),
      references: {
        components: records.components.filter(row => row.sourceComponentId && localIds.has(row.sourceComponentId)),
        relationships: records.relationships.filter(row => localIds.has(row.sourceComponentId) || localIds.has(row.targetComponentId)),
        members: records.systemGroupMembers.filter(row => localIds.has(row.componentId) || groupIds.has(row.groupId)),
        componentLinks: records.adrComponentLinks.filter(row => localIds.has(row.componentId)),
        relationshipLinks: records.adrRelationshipLinks.filter(row => localIds.has(row.relationshipId)),
        replacements: records.adrs.filter(row => row.replacementAdrId && localIds.has(row.replacementAdrId)),
      },
    };
    return { document, stateToken: deriveChatStateToken(evidence), evidence, resolved: evidence.resolved };
  }

  private missing() {
    return new ChatDiagramError(404, { code: 'NOT_FOUND', message: 'Saved diagram not found.', remedy: 'Discover diagrams again and use an active diagram UUID.' });
  }
}
