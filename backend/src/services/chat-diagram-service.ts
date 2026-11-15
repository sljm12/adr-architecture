import { createHash } from 'node:crypto';
import { z, ZodError } from 'zod';
import {
  uuidSchema, getDiagramOwnerId, chatListInputSchema, chatInspectInputSchema,
  chatListResultSchema, chatInspectionResultSchema, architectureDecisionRecordSchema,
  componentSchema, relationshipSchema, CHAT_MAX_RESULT_BYTES, CHAT_DEFAULT_PAGE_SIZE, CHAT_MAX_PAGE_SIZE,
  type ChatError, type DiagramSummary, type ChatListResult, type ChatInspectionResult,
} from '../../../shared/src/index';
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

  async list(input: unknown) {
    const query = chatListInputSchema.parse(input);
    const filter = query.name?.trim().toLowerCase() ?? '';
    const pageSize = query.pageSize ?? CHAT_DEFAULT_PAGE_SIZE;
    return this.graph.runCollection(async context => {
      const summaries = await new ContainerContextService(context.diagrams).summaries('active');
      const items = summaries.filter(item => item.name.toLowerCase().includes(filter)).map(summary)
        .sort((a, b) => compare(a.name.trim().toLowerCase(), b.name.trim().toLowerCase()) || compare(a.id, b.id));
      const raw = await context.diagrams.readArchiveRows(items.map(item => item.id));
      const epochs = await Promise.all(items.map(async item => ({ id: item.id, epoch: await context.diagrams.getConfirmationEpoch(item.id) })));
      const snapshot = deriveChatStateToken({ items, diagrams: raw.diagrams, epochs });
      const key = JSON.stringify([filter, pageSize]);
      const offset = readCursor(query.cursor, 'list', key, snapshot, items.length);
      const base: ChatListResult = { savedState: true, complete: true, nextCursor: null, items: [], counts: { diagrams: items.length } };
      return chatListResultSchema.parse(page(base, items, offset, pageSize, 'items', 'list', key, snapshot));
    });
  }

  async inspect(input: unknown) {
    const query = chatInspectInputSchema.parse(input);
    if (!await this.diagrams.getGraphMembership(query.diagramId)) throw this.missing();
    return this.graph.run(query.diagramId, [], async context => {
      const saved = await this.readSavedStateInTransaction(query.diagramId, context);
      const { document, stateToken, evidence, resolved } = saved;
      const records: ChatInspectionResult['records'] = [];
      for (const component of document.components) records.push({ kind: 'component', data: componentSchema.parse(component) });
      for (const relationship of document.relationships) records.push({ kind: 'relationship', data: relationshipSchema.parse(relationship) });
      for (const group of document.groups) records.push({ kind: 'group', data: group });
      for (const adr of evidence.local.adrs) records.push({ kind: 'adr', data: architectureDecisionRecordSchema.parse({
        ...adr, componentIds: evidence.local.adrComponentLinks.filter(link => link.adrId === adr.id).map(link => link.componentId),
        relationshipIds: evidence.local.adrRelationshipLinks.filter(link => link.adrId === adr.id).map(link => link.relationshipId),
      }) });
      for (const source of resolved?.sources ?? []) {
        const immediate = evidence.rawSources.find(component => component.id === source.id)!;
        const canonicalId = 'canonicalSourceComponentId' in source ? source.canonicalSourceComponentId : source.id;
        const canonicalSource = evidence.rawSources.find(component => component.id === canonicalId)!;
        const component = await context.diagrams.get(immediate.diagramId);
        const projected = component?.components.find(component => component.id === source.id);
        if (!projected || !canonicalSource) throw new ApiConflictError('A saved supporting source cannot be resolved.', 'DIAGRAM_REFERENCE_BROKEN');
        records.push({ kind: 'source', data: { id: source.id, canonicalSourceComponentId: canonicalId, owningDiagramId: canonicalSource.diagramId, component: componentSchema.parse({ ...projected, ...source, id: projected.id, diagramId: projected.diagramId }) } });
      }
      for (const child of await context.diagrams.findChildren(document.id)) {
        if (child.status === 'active') records.push({ kind: 'child', data: summary(child) });
      }
      records.sort((a, b) => compare(a.kind, b.kind) || compare(a.data.id, b.data.id));
      const counts: Record<string, number> = {};
      for (const kind of ['component', 'relationship', 'group', 'adr', 'source', 'child']) counts[kind] = records.filter(record => record.kind === kind).length;
      const offset = readCursor(query.cursor, 'inspect', document.id, stateToken, records.length);
      const { components: _components, relationships: _relationships, groups: _groups, trashedAt: _trashed, ...header } = document;
      const base: ChatInspectionResult = {
        savedState: true, complete: true, nextCursor: null, diagramId: document.id, stateToken, counts, records: [],
        ...(offset === 0 ? { header: { ...header, kind: document.kind ?? 'general', scope: document.scope ?? null, boundary: document.boundary ?? null,
          permittedOperations: document.kind === 'container' || document.kind === 'component' ? ['inspect', 'include_supporting', 'edit_internal_elements', 'edit_relationships'] : ['inspect', 'rename_diagram', 'edit_elements', 'edit_relationships', 'edit_groups'] } } : {}),
      };
      return chatInspectionResultSchema.parse(page(base, records, offset, CHAT_MAX_PAGE_SIZE, 'records', 'inspect', document.id, stateToken));
    });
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

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const summary = (document: DiagramSummary) => ({
  id: document.id, name: document.name, level: document.kind === 'container' || document.kind === 'component' ? document.kind : 'system-context' as const,
  parentDiagramId: document.scope?.parentDiagramId ?? null,
  ownerComponentId: getDiagramOwnerId(document), updatedAt: document.updatedAt,
});
const cursorSchema = z.object({ kind: z.enum(['list', 'inspect']), key: z.string(), snapshot: z.string(), offset: z.number().int().positive() }).strict();
function readCursor(value: string | undefined, kind: string, key: string, snapshot: string, length: number) {
  if (!value) return 0;
  let parsed: z.infer<typeof cursorSchema>;
  try {
    if (value.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
    parsed = cursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
  } catch { throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'Invalid continuation cursor.', remedy: 'Start a new list or inspection without a cursor.' }); }
  if (parsed.kind !== kind || parsed.key !== key || parsed.snapshot !== snapshot || parsed.offset >= length)
    throw new ChatDiagramError(409, { code: 'CURSOR_STALE', message: 'The saved page context changed.', remedy: 'Start again without a cursor and follow the new continuation pages.' });
  return parsed.offset;
}
function page<T extends ChatListResult | ChatInspectionResult, R>(base: T, rows: R[], offset: number, limit: number, field: 'items' | 'records', kind: string, key: string, snapshot: string): T {
  const selected: R[] = [];
  const result = (end: number) => ({ ...base, [field]: selected, complete: end === rows.length,
    nextCursor: end === rows.length ? null : Buffer.from(JSON.stringify({ kind, key, snapshot, offset: end })).toString('base64url') });
  const fits = (value: unknown) => {
    const text = JSON.stringify(value);
    return Buffer.byteLength(JSON.stringify({ structuredContent: value, content: [{ type: 'text', text }] })) <= CHAT_MAX_RESULT_BYTES - 4096;
  };
  while (offset + selected.length < rows.length && selected.length < limit) {
    selected.push(rows[offset + selected.length]);
    if (!fits(result(offset + selected.length))) {
      selected.pop();
      if (!selected.length) throw new ChatDiagramError(413, { code: 'LIMIT_EXCEEDED', message: 'A saved record cannot fit in one complete result page.', remedy: 'Reduce the oversized artifact text in the editor before inspecting again.', fields: { [field + '[' + offset + ']']: 'Record exceeds the result byte limit.' } });
      break;
    }
  }
  const output = result(offset + selected.length);
  if (!fits(output)) throw new ChatDiagramError(413, { code: 'LIMIT_EXCEEDED', message: 'Page metadata exceeds the result byte limit.', remedy: 'Reduce the saved metadata before inspecting again.' });
  return output;
}
