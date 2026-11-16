import { z } from 'zod';
import {
  uuidSchema, componentNameSchema, positionSchema, groupSizeSchema, groupMemberIdsSchema,
  relationshipDirectionSchema, containerTypeSchema,
  componentSchema, relationshipSchema, systemGroupSchema, architectureDecisionRecordSchema,
  diagramSummarySchema, boundaryLayoutSchema,
} from '../validation/schemas';
import { CHAT_MAX_EDITS, CHAT_MAX_PAGE_SIZE } from './types';

const name = componentNameSchema.max(200);
const token = z.string().min(1);
const cursor = z.string().min(1);
const uuid = uuidSchema.transform(value => value.toLowerCase());
const ids = z.array(uuid).refine(value => new Set(value).size === value.length, 'IDs must be unique');
const position = positionSchema.strict();
const size = groupSizeSchema.strict();
const details = {
  name, description: z.string().nullable(), type: z.enum(['person', 'software-system', 'container', 'component']),
  containerType: containerTypeSchema.nullable(), technology: z.string().trim().max(200).nullable(),
  position, size,
};
const groupDetails = { name, memberComponentIds: groupMemberIdsSchema.transform(values => values.map(value => value.toLowerCase())).pipe(groupMemberIdsSchema), position, size };
const relationshipDetails = {
  sourceComponentId: uuid, targetComponentId: uuid, direction: relationshipDirectionSchema,
  label: z.string().trim().nullable(), protocol: z.string().trim().max(200).nullable(),
};
const nonempty = <S extends z.ZodRawShape>(shape: S) => z.object(shape).partial().strict()
  .refine(value => Object.values(value).some(item => item !== undefined), 'Provide at least one changed field');
const remove = <T extends string>(op: T) => z.object({ op: z.literal(op), id: uuid }).strict();

export const chatEditSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('rename_diagram'), name }).strict(),
  z.object({ op: z.literal('add_element'), ...details, id: uuid,
    description: details.description.optional(), containerType: details.containerType.optional(),
    technology: details.technology.optional(), position: position.optional(), size: size.optional(),
  }).strict(),
  z.object({ op: z.literal('update_element'), id: uuid, changes: nonempty(details) }).strict(),
  z.object({ op: z.literal('include_supporting'), id: uuid, sourceComponentId: uuid, position: position.optional(), size: size.optional() }).strict(),
  remove('remove_element'),
  z.object({ op: z.literal('add_relationship'), ...relationshipDetails, id: uuid, protocol: relationshipDetails.protocol.optional() }).strict(),
  z.object({ op: z.literal('update_relationship'), id: uuid, changes: nonempty(relationshipDetails) }).strict(),
  remove('remove_relationship'),
  z.object({ op: z.literal('add_group'), ...groupDetails, id: uuid, position: position.optional(), size: size.optional() }).strict(),
  z.object({ op: z.literal('update_group'), id: uuid, changes: nonempty(groupDetails) }).strict(),
  remove('remove_group'),
]).superRefine((edit, ctx) => {
  if (edit.op !== 'add_element') return;
  const fail = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message });
  if (edit.type === 'container' || edit.type === 'component') {
    if (!edit.description?.trim()) fail('description', 'Internal elements require a description.');
    if (!edit.technology?.trim()) fail('technology', 'Internal elements require technology.');
    if (edit.type === 'container' && edit.containerType == null) fail('containerType', 'Choose application or datastore.');
    if (edit.type === 'component' && edit.containerType != null) fail('containerType', 'Internal Components have no containerType.');
  } else {
    if (edit.containerType != null) fail('containerType', 'Context elements have no containerType.');
    if (edit.technology != null) fail('technology', 'Context elements have no technology field.');
  }
});

/** Saved legacy types remain readable; only newly authored elements use these level rules. */
export function validateChatEditsForLevel(edits: z.infer<typeof chatEditSchema>[], level: 'general' | 'container' | 'component') {
  return z.array(chatEditSchema).superRefine((items, ctx) => items.forEach((edit, index) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', path: [index], message });
    if ((edit.op === 'rename_diagram' || edit.op.endsWith('_group')) && level !== 'general') fail('Diagram names and groups can only be edited in System Context.');
    if (edit.op === 'include_supporting' && level === 'general') fail('Supporting occurrences require a Container or Component diagram.');
    if (edit.op !== 'add_element') return;
    if (level === 'general') {
      if (!['person', 'software-system'].includes(edit.type) || edit.containerType != null || edit.technology != null) fail('Context elements require person or software-system type without container details.');
    } else {
      if (edit.type !== (level === 'container' ? 'container' : 'component') || !edit.description?.trim() || !edit.technology?.trim()) fail('Internal elements require the level type, a description and technology.');
      if (level === 'container' ? edit.containerType == null : edit.containerType != null) fail('Only Container elements require application or datastore containerType.');
    }
  })).parse(edits);
}

export const chatListInputSchema = z.object({ name: z.string().optional(), cursor: cursor.optional(), pageSize: z.number().int().min(1).max(CHAT_MAX_PAGE_SIZE).optional() }).strict();
export const chatInspectInputSchema = z.object({ diagramId: uuid, cursor: cursor.optional() }).strict();
export const chatCreateRequestSchema = z.object({ requestId: uuid, name, edits: z.array(chatEditSchema).max(CHAT_MAX_EDITS).default([]), rearrange: z.boolean().default(false) }).strict();
export const chatChildRequestSchema = z.object({ requestId: uuid, diagramId: uuid, ownerComponentId: uuid, expectedStateToken: token, level: z.enum(['container', 'component']) }).strict();
export const chatEditRequestSchema = z.object({ requestId: uuid, diagramId: uuid, expectedStateToken: token, edits: z.array(chatEditSchema).min(1).max(CHAT_MAX_EDITS), rearrange: z.boolean().default(false) }).strict();
export const chatRecoveryRequestSchema = z.object({ requestId: uuid, diagramId: uuid, checkpointId: uuid, expectedStateToken: token }).strict();
export const chatApprovalSchema = z.object({ impactToken: token, channel: z.literal('mcp-form-elicitation'), accepted: z.literal(true) }).strict();
export const chatEditCommitSchema = z.object({ request: chatEditRequestSchema, approval: chatApprovalSchema.optional() }).strict();
export const chatRecoveryCommitSchema = z.object({ request: chatRecoveryRequestSchema, approval: chatApprovalSchema.optional() }).strict();

export const chatToolInputSchemas = {
  list_diagrams: chatListInputSchema,
  inspect_diagram: chatInspectInputSchema,
  create_diagram: chatCreateRequestSchema,
  open_child_diagram: chatChildRequestSchema,
  preview_diagram_edit: chatEditRequestSchema,
  edit_diagram: chatEditRequestSchema,
  inspect_diagram_recovery: z.object({ diagramId: uuid }).strict(),
  recover_diagram: chatRecoveryRequestSchema,
  get_operation_result: z.object({ requestId: uuid }).strict(),
  export_diagram: z.object({ diagramId: uuid, format: z.enum(['mermaid', 'html-zip']) }).strict(),
};
export const chatCommandSchema = z.union([
  chatListInputSchema.extend({ command: z.literal('list_diagrams') }),
  chatInspectInputSchema.extend({ command: z.literal('inspect_diagram') }),
  chatCreateRequestSchema.extend({ command: z.literal('create_diagram') }),
  chatChildRequestSchema.extend({ command: z.literal('open_child_diagram') }),
  chatEditRequestSchema.extend({ command: z.literal('preview_diagram_edit') }),
  chatEditRequestSchema.extend({ command: z.literal('edit_diagram') }),
  chatToolInputSchemas.inspect_diagram_recovery.extend({ command: z.literal('inspect_diagram_recovery') }),
  chatRecoveryRequestSchema.extend({ command: z.literal('recover_diagram') }),
  chatToolInputSchemas.get_operation_result.extend({ command: z.literal('get_operation_result') }),
  chatToolInputSchemas.export_diagram.extend({ command: z.literal('export_diagram') }),
]);

const evidence = z.record(z.unknown());
export const chatErrorSchema = z.object({
  code: token, message: token, remedy: token, fields: z.record(z.string()).optional(),
  editIndex: z.number().int().nonnegative().optional(), blockers: z.array(evidence).optional(), requestId: uuid.optional(),
}).strict();
export const chatMutationResultSchema = z.object({
  status: z.literal('succeeded'), diagramId: uuid, stateToken: token, affectedIds: ids, summary: z.string(), created: z.boolean().optional(),
}).strict();
export const chatImpactSchema = z.object({
  diagramId: uuid, expectedStateToken: token, impactToken: token, destructive: z.boolean(),
  effects: z.array(evidence), blockers: z.array(evidence),
}).strict();
const pagination = { savedState: z.literal(true), complete: z.boolean(), nextCursor: cursor.nullable() };
const coherentPage = (value: { complete: boolean; nextCursor: string | null }) => value.complete === (value.nextCursor === null);
export const chatSummarySchema = z.object({
  id: uuid, name, level: z.enum(['system-context', 'container', 'component']),
  parentDiagramId: uuid.nullable(), ownerComponentId: uuid.nullable(), updatedAt: z.string(),
}).strict();
export const chatListResultSchema = z.object({
  ...pagination, items: z.array(chatSummarySchema).max(CHAT_MAX_PAGE_SIZE), counts: z.record(z.number().int().nonnegative()),
}).strict().refine(coherentPage, 'Complete must agree with the continuation cursor');
export const chatInspectionRecordSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('component'), data: componentSchema.strict() }).strict(),
  z.object({ kind: z.literal('relationship'), data: relationshipSchema.strict() }).strict(),
  z.object({ kind: z.literal('group'), data: systemGroupSchema.strict() }).strict(),
  z.object({ kind: z.literal('adr'), data: architectureDecisionRecordSchema }).strict(),
  z.object({ kind: z.literal('source'), data: z.object({ id: uuid, canonicalSourceComponentId: uuid, owningDiagramId: uuid, component: componentSchema.strict() }).strict() }).strict(),
  z.object({ kind: z.literal('child'), data: chatSummarySchema }).strict(),
]);
export const chatInspectionResultSchema = z.object({
  ...pagination, diagramId: uuid, stateToken: token, counts: z.record(z.number().int().nonnegative()),
  header: diagramSummarySchema.innerType().extend({ boundary: boundaryLayoutSchema.nullable(), permittedOperations: z.array(z.string()) }).strict().optional(), records: z.array(chatInspectionRecordSchema).max(CHAT_MAX_PAGE_SIZE),
}).strict().refine(coherentPage, 'Complete must agree with the continuation cursor');
export const chatRecoveryInspectionSchema = z.object({
  diagramId: uuid, stateToken: token, availability: z.enum(['absent', 'available', 'ineligible']),
  checkpointId: uuid.optional(), impact: chatImpactSchema.optional(), blockers: z.array(evidence).optional(),
}).strict().refine(value => value.availability === 'absent' ? value.checkpointId === undefined : value.checkpointId !== undefined, 'Checkpoint identity must match availability');
export const chatOperationStatusSchema = z.discriminatedUnion('status', [
  z.object({ requestId: uuid, status: z.literal('committed'), result: chatMutationResultSchema }).strict(),
  z.object({ requestId: uuid, status: z.literal('not-recorded'), remedy: token }).strict(),
]);
export const chatFailureResultSchema = chatErrorSchema.extend({ status: z.enum(['failed', 'unknown']) });
const exportMetadata = {
  status: z.literal('succeeded'), diagramId: uuid, savedState: z.literal(true), capturedAt: z.string().datetime(),
  filename: token, bytes: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/), summary: token,
};
export const chatExportResultSchema = z.discriminatedUnion('format', [
  z.object({ ...exportMetadata, format: z.literal('mermaid'), mimeType: z.literal('text/vnd.mermaid'), source: token }).strict(),
  z.object({ ...exportMetadata, format: z.literal('html-zip'), mimeType: z.literal('application/zip'), hostPath: token, fileUri: z.string().url() }).strict(),
]);
export const chatResultSchema = z.union([
  chatMutationResultSchema, chatExportResultSchema, z.object({ status: z.literal('canceled'), summary: z.string() }).strict(), chatFailureResultSchema,
]);
