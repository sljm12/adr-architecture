import { createHash } from 'node:crypto';
import { z, ZodError } from 'zod';
import {
  uuidSchema, getDiagramOwnerId, chatListInputSchema, chatInspectInputSchema,
  chatListResultSchema, chatInspectionResultSchema, architectureDecisionRecordSchema,
  componentSchema, relationshipSchema, CHAT_MAX_RESULT_BYTES, CHAT_DEFAULT_PAGE_SIZE, CHAT_MAX_PAGE_SIZE,
  type ChatError, type DiagramSummary, type ChatListResult, type ChatInspectionResult,
  chatCreateRequestSchema, chatChildRequestSchema, chatEditRequestSchema, chatMutationResultSchema,
  validateChatEditsForLevel, placeChatComponents, ChatLayoutError, DEFAULT_COMPONENT_SIZE, calculateGroupBounds,
  assertDiagramInvariants, diagramDocumentSchema, isMemberWithinGroup,
  type ChatEdit, type DiagramDocument, type ChatMutationResult,
} from '../../../shared/src/index';
import { GraphTransaction, type GraphTransactionContext, type CollectionTransactionContext } from '../persistence/graph-transaction';
import { graphRoot } from '../persistence/diagram-repository';
import { DiagramService } from './diagram-service';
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

  async operationResult(input: string) {
    const requestId = uuidSchema.parse(input).toLowerCase();
    return this.graph.runCollection(async ({ chat }) => {
      const entry = await chat.get(requestId);
      return entry ? { requestId, status: 'committed' as const, result: entry.result }
        : { requestId, status: 'not-recorded' as const, remedy: 'Retry the identical request with this request ID; another transaction may still be in flight.' };
    });
  }

  private async mutation(requestId: string, operation: string, request: unknown, action: (context: CollectionTransactionContext) => Promise<ChatMutationResult>) {
    // Object keys are normalized, but ordered edits must retain their order in the digest.
    const ordered = (value: unknown): unknown => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => compare(a, b)).map(([key, item]) => [key, ordered(item)])) : value;
    const digest = createHash('sha256').update(JSON.stringify(ordered({ operation, request }))).digest('hex');
    return this.graph.runCollection(async context => {
      const prior = await context.chat.get(requestId);
      if (prior) {
        if (prior.operation !== operation || prior.inputDigest !== digest) throw new ChatDiagramError(409, { code: 'REQUEST_ID_REUSED', message: 'This request ID already committed different input.', remedy: 'Use the original request unchanged or generate a new request ID.' });
        return prior.result;
      }
      const result = chatMutationResultSchema.parse(await action(context));
      await context.chat.commit(requestId, operation, digest, result);
      return result;
    });
  }

  private async saved(id: string, context: CollectionTransactionContext) {
    if (!await context.diagrams.getGraphMembership(id)) throw this.missing();
    return this.readSavedStateInTransaction(id, { ...context, rootDiagramId: (await graphRoot(context.diagrams, id)).id });
  }

  private checkState(actual: string, expected: string) {
    if (actual !== expected) throw new ChatDiagramError(409, { code: 'STATE_CONFLICT', message: 'Saved state changed since inspection.', remedy: 'Inspect again and submit a new request with the current state token.' });
  }

  async create(input: unknown) {
    const request = chatCreateRequestSchema.parse(input);
    return this.mutation(request.requestId, 'create', request, async context => {
      const now = new Date().toISOString();
      const document: DiagramDocument = { id: crypto.randomUUID(), name: request.name, kind: 'general', status: 'active', scope: null, boundary: null, createdAt: now, updatedAt: now, trashedAt: null, components: [], relationships: [], groups: [] };
      const populated = await this.additions(document, request.edits, context, request.rearrange);
      await context.diagrams.create(populated);
      const saved = await this.saved(document.id, context);
      return { status: 'succeeded', diagramId: document.id, stateToken: saved.stateToken, affectedIds: [document.id, ...request.edits.flatMap(edit => 'id' in edit ? [edit.id] : [])], created: true, summary: 'Created and saved Context diagram.' };
    });
  }

  async edit(input: unknown) {
    const request = chatEditRequestSchema.parse(input);
    return this.mutation(request.requestId, 'edit', request, async context => {
      const saved = await this.saved(request.diagramId, context);
      this.checkState(saved.stateToken, request.expectedStateToken);
      const document = await this.additions(saved.document, request.edits, context, request.rearrange);
      await context.diagrams.replace(document);
      const after = await this.saved(request.diagramId, context);
      return { status: 'succeeded', diagramId: document.id, stateToken: after.stateToken, affectedIds: request.edits.flatMap(edit => 'id' in edit ? [edit.id] : []), summary: 'Saved all additive edits atomically.' };
    });
  }

  async openChild(input: unknown) {
    const request = chatChildRequestSchema.parse(input);
    return this.mutation(request.requestId, 'open-child', request, async context => {
      const saved = await this.saved(request.diagramId, context);
      this.checkState(saved.stateToken, request.expectedStateToken);
      const opened = request.level === 'container'
        ? await new ContainerContextService(context.diagrams).createOrOpen(request.diagramId, request.ownerComponentId)
        : await new DiagramService(context.diagrams, context.adrs).createOrOpenComponentDiagram(request.diagramId, request.ownerComponentId);
      const child = await this.saved(opened.document.id, context);
      return { status: 'succeeded', diagramId: child.document.id, stateToken: child.stateToken, affectedIds: [child.document.id], created: opened.created, summary: opened.created ? 'Created canonical child diagram.' : 'Opened canonical saved child diagram.' };
    });
  }

  private async additions(original: DiagramDocument, edits: ChatEdit[], context: CollectionTransactionContext, rearrange: boolean) {
    validateChatEditsForLevel(edits, original.kind ?? 'general');
    const document = structuredClone(original), automatic = new Set<string>(), newGroups = new Map<string, Extract<ChatEdit, { op: 'add_group' }>>();
    const records = await this.graph.readArchiveRows(context);
    const used = new Set([...records.diagrams, ...records.components, ...records.relationships, ...records.systemGroups, ...records.adrs].map(row => row.id));
    const now = new Date().toISOString(), scoped = document.kind === 'container' || document.kind === 'component';
    for (const [editIndex, edit] of edits.entries()) {
      if (!['add_element', 'include_supporting', 'add_relationship', 'add_group'].includes(edit.op)) throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'Only additive edits are available in this phase.', remedy: 'Use add_element, include_supporting, add_relationship or add_group.', editIndex });
      if (!('id' in edit)) continue;
      if (used.has(edit.id)) throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'Artifact UUID already exists.', remedy: 'Generate a new UUID for each new artifact.', editIndex });
      used.add(edit.id);
      const metadata = { id: edit.id, diagramId: document.id, createdAt: now, updatedAt: now };
      if (edit.op === 'add_element' || edit.op === 'include_supporting') {
        if (!edit.position) automatic.add(edit.id);
        let details: { name: string; description: string | null; type: string | null; containerType?: string | null; technology?: string | null };
        if (edit.op === 'include_supporting') {
          const sources = document.kind === 'component'
            ? (await new ComponentContextService(context.diagrams).contextFromRepository(document, context.diagrams)).sources
            : (await new ContainerContextService(context.diagrams).contextFromRepository(document, context.diagrams)).sources;
          const source = sources.find(source => source.id === edit.sourceComponentId);
          if (!source) throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'Supporting source is not eligible at this level.', remedy: 'Inspect eligible sources and use their immediate source UUID.', editIndex });
          details = source;
        } else details = { name: edit.name, description: edit.description ?? null, type: edit.type, containerType: edit.containerType ?? null, technology: edit.technology ?? null };
        document.components.push({ ...metadata, name: details.name, description: details.description, type: details.type,
          containerType: (details.containerType ?? null) as 'application' | 'datastore' | null, technology: details.technology ?? null,
          role: edit.op === 'include_supporting' ? 'external' : scoped ? document.kind as 'container' | 'component' : 'element',
          sourceComponentId: edit.op === 'include_supporting' ? edit.sourceComponentId : null,
          position: edit.position ?? { x: 0, y: 0 }, size: edit.size ?? { ...DEFAULT_COMPONENT_SIZE } });
      } else if (edit.op === 'add_relationship') {
        if (![edit.sourceComponentId, edit.targetComponentId].every(id => document.components.some(c => c.id === id))) throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'Relationship endpoints must exist before this edit.', remedy: 'Add both endpoints earlier in the request.', editIndex });
        document.relationships.push({ ...metadata, sourceComponentId: edit.sourceComponentId, targetComponentId: edit.targetComponentId, direction: edit.direction, label: edit.label, protocol: edit.protocol ?? null });
      } else if (edit.op === 'add_group') {
        if (!edit.memberComponentIds.every(id => document.components.some(c => c.id === id))) throw new ChatDiagramError(400, { code: 'INVALID_INPUT', message: 'Group members must exist before this edit.', remedy: 'Add the members earlier in the request.', editIndex });
        newGroups.set(edit.id, edit);
        document.groups.push({ ...metadata, name: edit.name, memberComponentIds: edit.memberComponentIds, position: edit.position ?? { x: 0, y: 0 }, size: edit.size ?? { width: 1, height: 1 } });
      }
    }
    if (rearrange) for (const component of document.components) automatic.add(component.id);
    try {
      const layout = placeChatComponents(document.components, automatic, scoped);
      document.components = layout.components; document.boundary = layout.boundary;
      for (const group of document.groups) {
        const added = newGroups.get(group.id), members = document.components.filter(c => group.memberComponentIds.includes(c.id));
        if (added || rearrange) { const bounds = calculateGroupBounds(members); group.position = added?.position ?? bounds.position; group.size = added?.size ?? bounds.size; }
        if (!members.every(c => isMemberWithinGroup(group, c.position, c.size))) throw new ChatLayoutError();
      }
    } catch (error) {
      if (error instanceof ChatLayoutError) throw new ChatDiagramError(400, { code: 'LAYOUT_CONSTRAINT', message: error.message, remedy: 'Provide valid positions, sizes and group enclosure, or explicitly request rearrangement.' });
      throw error;
    }
    const validated = diagramDocumentSchema.parse(document) as DiagramDocument;
    try { assertDiagramInvariants(validated); }
    catch (error) { throw new ApiValidationError({}, error instanceof Error ? error.message : 'Invalid final diagram content.'); }
    return document.kind === 'component' ? new ComponentContextService(context.diagrams).hydrateAndValidateDocument(validated, context.diagrams)
      : new ContainerContextService(context.diagrams).hydrateAndValidateDocument(validated, context.diagrams);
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
