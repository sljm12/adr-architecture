import { create } from 'zustand';
import type { AdrStatus, AdrSummary, AdrWritePayload, ArchitectureDecisionRecord, ComponentAdrCount, ComponentAdrSummary, RelationshipAdrSummary } from '../../../shared/src/index';
import { adrWriteSchema } from '../../../shared/src/index';
import { AdrApiError, adrClient } from '../api/adr-client';
import { BoundedHistory } from './history';

export type AdrSaveStatus = 'idle' | 'loading' | 'unsaved' | 'saving' | 'saved' | 'failed';
export type AdrDeleteStatus = 'idle' | 'deleting' | 'succeeded' | 'failed';
export type AdrDraft = AdrWritePayload & { id?: string; diagramId: string; componentIds: string[]; relationshipIds: string[]; createdAt?: string; updatedAt?: string };
type State = {
  diagramId: string | null;
  records: AdrSummary[];
  recordsStatus: 'idle' | 'loading' | 'loaded' | 'failed';
  recordsError: string | null;
  draft: AdrDraft | null;
  status: AdrSaveStatus;
  savePending: boolean;
  error: string | null;
  fieldErrors: Record<string, string>;
  deleteStatus: AdrDeleteStatus;
  deleteError: string | null;
  deleteBlockers: Array<{ adrId: string; title: string; reason: string }>;
  deleteMessage: string | null;
  componentSummaries: ComponentAdrSummary[];
  componentSummaryComponentId: string | null;
  componentSummaryStatus: 'idle' | 'loading' | 'loaded' | 'failed';
  componentSummaryError: string | null;
  relationshipSummaries: RelationshipAdrSummary[];
  relationshipSummaryRelationshipId: string | null;
  relationshipSummaryStatus: 'idle' | 'loading' | 'loaded' | 'failed';
  relationshipSummaryError: string | null;
  componentAdrCounts: Record<string, number>;
  componentAdrCountsDiagramId: string | null;
  componentAdrCountsStatus: 'idle' | 'loading' | 'loaded' | 'failed';
  componentAdrCountsError: string | null;
  componentAdrCountsRequest: number;
  canUndo: boolean;
  canRedo: boolean;
  load: (diagramId: string) => Promise<void>;
  select: (id: string) => Promise<void>;
  startNew: (diagramId?: string) => void;
  switchDiagram: (diagramId: string) => void;
  retainCurrent: () => void;
  clear: () => void;
  open: (record: ArchitectureDecisionRecord) => void;
  update: (fn: (draft: AdrDraft) => AdrDraft) => void;
  setComponentIds: (componentIds: string[]) => void;
  addComponentLink: (componentId: string) => void;
  removeComponentLink: (componentId: string) => void;
  setRelationshipIds: (relationshipIds: string[]) => void;
  addRelationshipLink: (relationshipId: string) => void;
  removeRelationshipLink: (relationshipId: string) => void;
  undo: () => void;
  redo: () => void;
  save: () => Promise<boolean>;
  retry: () => Promise<boolean>;
  remove: () => Promise<boolean>;
  loadComponentSummary: (diagramId: string, componentId: string) => Promise<void>;
  loadRelationshipSummary: (diagramId: string, relationshipId: string) => Promise<void>;
  loadComponentAdrCounts: (diagramId: string) => Promise<void>;
  invalidateComponentAdrCounts: (diagramId?: string) => void;
};

const history = new BoundedHistory<AdrDraft>();
const retainedAdrs = new Map<string, { draft: AdrDraft; records: AdrSummary[]; history: ReturnType<typeof history.snapshot> }>();
const archiveGenerations = new Map<string, number>();
const archiveGeneration = (id: string | null) => archiveGenerations.get(id ?? '') ?? 0;
/** Only drafts that navigation actually retained are available to export. */
export function getRetainedExportAdrDrafts(): Record<string, AdrDraft> {
  return structuredClone(Object.fromEntries([...retainedAdrs].map(([id, value]) => [id, value.draft])));
}
export function invalidateArchiveAdrs(ids: string[]): void {
  for (const id of ids) { retainedAdrs.delete(id); archiveGenerations.set(id, archiveGeneration(id) + 1); }
  const state = useAdrStore.getState();
  if (!ids.includes(state.diagramId ?? '')) return;
  listRequest++;
  history.reset(emptyDraft(state.diagramId!));
  useAdrStore.setState({ draft: null, records: [], recordsStatus: 'idle', status: 'idle', error: null, fieldErrors: {}, canUndo: false, canRedo: false, componentSummaries: [], componentSummaryComponentId: null, componentSummaryStatus: 'idle', relationshipSummaries: [], relationshipSummaryRelationshipId: null, relationshipSummaryStatus: 'idle' });
  state.invalidateComponentAdrCounts();
}
let listRequest = 0;
let pendingSaves = 0;
const copy = (draft: AdrDraft) => structuredClone(draft);
const historyState = () => ({ canUndo: history.canUndo, canRedo: history.canRedo });
const emptyDraft = (diagramId: string): AdrDraft => ({ diagramId, title: '', context: '', decision: '', consequences: '', alternativesOrConstraints: null, status: 'draft', replacementAdrId: null, componentIds: [], relationshipIds: [] });
const writePayload = (draft: AdrDraft): AdrWritePayload => ({ title: draft.title, context: draft.context, decision: draft.decision, consequences: draft.consequences, alternativesOrConstraints: draft.alternativesOrConstraints ?? null, status: draft.status, replacementAdrId: draft.replacementAdrId ?? null });
const normalizeRecord = (record: ArchitectureDecisionRecord): ArchitectureDecisionRecord => ({ ...record, componentIds: record.componentIds ?? [], relationshipIds: record.relationshipIds ?? [] });
const summary = (record: ArchitectureDecisionRecord): AdrSummary => ({ id: record.id, title: record.title, status: record.status, updatedAt: record.updatedAt, componentCount: record.componentIds.length, relationshipCount: record.relationshipIds.length });
const replaceSummary = (records: AdrSummary[], next: AdrSummary) => records.some(record => record.id === next.id) ? records.map(record => record.id === next.id ? next : record) : [...records, next];
const sameIds = (left: string[], right: string[]) => left.length === right.length && left.every((id, index) => id === right[index]);

export const useAdrStore = create<State>((set, get) => ({
  savePending: false,
  diagramId: null, records: [], recordsStatus: 'idle', recordsError: null, draft: null, status: 'idle', error: null, fieldErrors: {}, deleteStatus: 'idle', deleteError: null, deleteBlockers: [], deleteMessage: null, componentSummaries: [], componentSummaryComponentId: null, componentSummaryStatus: 'idle', componentSummaryError: null, relationshipSummaries: [], relationshipSummaryRelationshipId: null, relationshipSummaryStatus: 'idle', relationshipSummaryError: null, componentAdrCounts: {}, componentAdrCountsDiagramId: null, componentAdrCountsStatus: 'idle', componentAdrCountsError: null, componentAdrCountsRequest: 0, canUndo: false, canRedo: false,
  load: async diagramId => {
    const request = ++listRequest;
    set({ ...(get().diagramId !== diagramId ? { draft: null, status: 'idle' as const, fieldErrors: {} } : {}), diagramId, recordsStatus: 'loading', recordsError: null });
    try {
      const records = await adrClient.list(diagramId);
      if (request !== listRequest || get().diagramId !== diagramId) return;
      set(state => {
        const keepDraft = state.draft?.diagramId === diagramId;
        return { records, recordsStatus: 'loaded', status: keepDraft ? state.status : 'idle', draft: keepDraft ? state.draft : null, fieldErrors: keepDraft ? state.fieldErrors : {}, ...historyState() };
      });
    } catch (error) { if (request === listRequest && get().diagramId === diagramId) set({ recordsStatus: 'failed', recordsError: error instanceof Error ? error.message : 'Could not load ADRs.' }); }
  },
  select: async id => {
    const diagramId = get().diagramId, generation = archiveGeneration(diagramId);
    const current = () => get().diagramId === diagramId && archiveGeneration(diagramId) === generation;
    set({ status: 'loading', error: null, deleteStatus: 'idle', deleteError: null, deleteBlockers: [], deleteMessage: null });
    try { const record = normalizeRecord(await adrClient.get(id)); if (!current()) return; const draft = history.reset({ ...record }); set({ draft, diagramId: record.diagramId, status: 'saved', error: null, fieldErrors: {}, ...historyState() }); }
    catch (error) { if (current()) set({ status: 'failed', error: error instanceof Error ? error.message : 'Could not load ADR.' }); }
  },
  startNew: diagramId => { const id = diagramId ?? get().diagramId; if (!id) return; listRequest++; const switching = get().diagramId !== id; const draft = history.reset(emptyDraft(id)); get().invalidateComponentAdrCounts(id); set({ ...(switching ? { records: [], componentSummaries: [], componentSummaryComponentId: null, componentSummaryStatus: 'idle' as const, relationshipSummaries: [], relationshipSummaryRelationshipId: null, relationshipSummaryStatus: 'idle' as const } : {}), diagramId: id, draft, status: 'idle', error: null, fieldErrors: {}, deleteStatus: 'idle', deleteError: null, deleteBlockers: [], deleteMessage: null, ...historyState() }); },
  retainCurrent: () => { const current = get(); if (current.diagramId && current.status === 'saved' && current.draft) retainedAdrs.set(current.diagramId, { draft: copy(current.draft), records: structuredClone(current.records), history: history.snapshot() }); },
  switchDiagram: diagramId => {
    const current = get();
    if (current.diagramId && current.diagramId !== diagramId) {
      if (current.status === 'saved' && current.draft) retainedAdrs.set(current.diagramId, { draft: copy(current.draft), records: structuredClone(current.records), history: history.snapshot() });
      else retainedAdrs.delete(current.diagramId);
    }
    const retained = retainedAdrs.get(diagramId);
    get().startNew(diagramId);
    if (retained) { history.restore(retained.history); set({ draft: copy(retained.draft), records: structuredClone(retained.records), status: 'saved', ...historyState() }); }
  },
  clear: () => { retainedAdrs.clear(); listRequest++; set({ diagramId: null, draft: null, records: [], status: 'idle', error: null, fieldErrors: {}, canUndo: false, canRedo: false, componentSummaries: [], componentSummaryComponentId: null, componentSummaryStatus: 'idle', relationshipSummaries: [], relationshipSummaryRelationshipId: null, relationshipSummaryStatus: 'idle', componentAdrCounts: {}, componentAdrCountsDiagramId: null, componentAdrCountsStatus: 'idle', componentAdrCountsRequest: get().componentAdrCountsRequest + 1 }); },
  open: record => { const normalized = normalizeRecord(record); const draft = history.reset({ ...normalized }); set({ diagramId: normalized.diagramId, draft, status: 'saved', error: null, fieldErrors: {}, deleteStatus: 'idle', deleteError: null, deleteBlockers: [], deleteMessage: null, ...historyState() }); },
  update: fn => { const current = get().draft; if (!current) return; const draft = history.push(copy(fn(copy(current)))); set({ draft, status: 'unsaved', error: null, fieldErrors: {}, ...historyState() }); },
  setComponentIds: componentIds => { const unique = [...new Set(componentIds)]; get().update(current => ({ ...current, componentIds: unique })); },
  addComponentLink: componentId => { const current = get().draft; if (!current || current.componentIds.includes(componentId)) return; get().setComponentIds([...current.componentIds, componentId]); },
  removeComponentLink: componentId => { const current = get().draft; if (!current || !current.componentIds.includes(componentId)) return; get().setComponentIds(current.componentIds.filter(id => id !== componentId)); },
  setRelationshipIds: relationshipIds => { const unique = [...new Set(relationshipIds)]; get().update(current => ({ ...current, relationshipIds: unique })); },
  addRelationshipLink: relationshipId => { const current = get().draft; if (!current || current.relationshipIds.includes(relationshipId)) return; get().setRelationshipIds([...current.relationshipIds, relationshipId]); },
  removeRelationshipLink: relationshipId => { const current = get().draft; if (!current || !current.relationshipIds.includes(relationshipId)) return; get().setRelationshipIds(current.relationshipIds.filter(id => id !== relationshipId)); },
  undo: () => { const draft = history.undo(); if (draft) set({ draft: copy(draft), status: 'unsaved', error: null, ...historyState() }); },
  redo: () => { const draft = history.redo(); if (draft) set({ draft: copy(draft), status: 'unsaved', error: null, ...historyState() }); },
  save: async () => {
    const draft = get().draft; if (!draft || get().status === 'saving') return false;
    const validation = adrWriteSchema.safeParse(writePayload(draft));
    if (!validation.success) { const fieldErrors = Object.fromEntries(validation.error.issues.map(issue => [issue.path.join('.') || 'form', issue.message])); set({ status: 'failed', error: 'Complete the required ADR fields before saving.', fieldErrors }); return false; }
    const snapshot = draft; pendingSaves++; set({ status: 'saving', savePending: true, error: null, fieldErrors: {} });
    let saved: ArchitectureDecisionRecord | null = null;
    let writeAttempted = false;
    try {
      writeAttempted = true;
      saved = normalizeRecord(snapshot.id ? await adrClient.update(snapshot.id, validation.data, snapshot.diagramId) : await adrClient.create(snapshot.diagramId, validation.data));
      if (!sameIds(snapshot.componentIds, saved.componentIds)) saved = normalizeRecord(await adrClient.replaceLinks(saved.id, { componentIds: snapshot.componentIds }, snapshot.diagramId));
      if (!sameIds(snapshot.relationshipIds, saved.relationshipIds)) saved = normalizeRecord(await adrClient.replaceRelationshipLinks(saved.id, { relationshipIds: snapshot.relationshipIds }, snapshot.diagramId));
      if (get().draft !== snapshot) { set({ status: 'unsaved', error: null }); return false; }
      history.reset({ ...saved }); set(state => ({ draft: saved, status: 'saved', error: null, fieldErrors: {}, records: replaceSummary(state.records, summary(saved!)), ...historyState() })); void get().loadComponentAdrCounts(snapshot.diagramId); if (get().componentSummaryComponentId) void get().loadComponentSummary(snapshot.diagramId, get().componentSummaryComponentId!); return true;
    }
    catch (error) {
      if (get().draft === snapshot) {
        const draft = saved && !snapshot.id ? { ...saved, componentIds: snapshot.componentIds, relationshipIds: snapshot.relationshipIds } : undefined;
        set({ ...(draft ? { draft } : {}), status: 'failed', error: error instanceof Error ? error.message : 'Save failed. Your edits are preserved.' });
      }
      if (writeAttempted) void get().loadComponentAdrCounts(snapshot.diagramId);
      return false;
    }
    finally { pendingSaves--; set({ savePending: pendingSaves > 0 }); }
  },
  retry: async () => get().save(),
  remove: async () => {
    const draft = get().draft;
    if (!draft?.id || get().deleteStatus === 'deleting') return false;
    set({ deleteStatus: 'deleting', deleteError: null, deleteBlockers: [], deleteMessage: null });
    try {
      await adrClient.remove(draft.id, draft.diagramId);
      const deletedId = draft.id;
      const diagramId = draft.diagramId;
      history.reset(emptyDraft(diagramId));
      set(state => ({ records: state.records.filter(record => record.id !== deletedId), draft: null, status: 'idle', error: null, fieldErrors: {}, deleteStatus: 'succeeded', deleteError: null, deleteBlockers: [], deleteMessage: 'Decision deleted successfully.', ...historyState() }));
      void get().loadComponentAdrCounts(diagramId);
      if (get().componentSummaryComponentId) void get().loadComponentSummary(diagramId, get().componentSummaryComponentId!);
      return true;
    } catch (error) {
      const blockers = error instanceof AdrApiError && Array.isArray(error.details.blockers)
        ? error.details.blockers as Array<{ adrId: string; title: string; reason: string }>
        : [];
      set({ deleteStatus: 'failed', deleteError: error instanceof Error ? error.message : 'Could not delete this decision.', deleteBlockers: blockers, deleteMessage: null });
      return false;
    }
  },
  loadComponentSummary: async (diagramId, componentId) => {
    const generation = archiveGeneration(diagramId);
    set({ componentSummaries: [], componentSummaryComponentId: componentId, componentSummaryStatus: 'loading', componentSummaryError: null });
    try {
      const summaries = await adrClient.componentSummaries(diagramId, componentId);
      if (get().componentSummaryComponentId !== componentId || archiveGeneration(diagramId) !== generation) return;
      set({ componentSummaries: summaries, componentSummaryStatus: 'loaded', componentSummaryError: null });
    } catch (error) {
      if (get().componentSummaryComponentId !== componentId || archiveGeneration(diagramId) !== generation) return;
      set({ componentSummaryStatus: 'failed', componentSummaryError: error instanceof Error ? error.message : 'Could not load linked ADRs.' });
    }
  },
  loadRelationshipSummary: async (diagramId, relationshipId) => {
    const generation = archiveGeneration(diagramId);
    set({ relationshipSummaries: [], relationshipSummaryRelationshipId: relationshipId, relationshipSummaryStatus: 'loading', relationshipSummaryError: null });
    try {
      const summaries = await adrClient.relationshipSummaries(diagramId, relationshipId);
      if (get().relationshipSummaryRelationshipId !== relationshipId || archiveGeneration(diagramId) !== generation) return;
      set({ relationshipSummaries: summaries, relationshipSummaryStatus: 'loaded', relationshipSummaryError: null });
    } catch (error) {
      if (get().relationshipSummaryRelationshipId !== relationshipId || archiveGeneration(diagramId) !== generation) return;
      set({ relationshipSummaryStatus: 'failed', relationshipSummaryError: error instanceof Error ? error.message : 'Could not load linked ADRs.' });
    }
  },
  loadComponentAdrCounts: async diagramId => {
    const request = get().componentAdrCountsRequest + 1;
    set({ componentAdrCountsDiagramId: diagramId, componentAdrCountsStatus: 'loading', componentAdrCountsError: null, componentAdrCounts: {}, componentAdrCountsRequest: request });
    try {
      const counts = await adrClient.componentAdrCounts(diagramId);
      if (get().componentAdrCountsRequest !== request || get().componentAdrCountsDiagramId !== diagramId) return;
      set({ componentAdrCounts: Object.fromEntries(counts.map((item: ComponentAdrCount) => [item.componentId, item.count])), componentAdrCountsStatus: 'loaded', componentAdrCountsError: null });
    } catch (error) {
      if (get().componentAdrCountsRequest !== request || get().componentAdrCountsDiagramId !== diagramId) return;
      set({ componentAdrCounts: {}, componentAdrCountsStatus: 'failed', componentAdrCountsError: error instanceof Error ? error.message : 'Could not load decision counts.' });
    }
  },
  invalidateComponentAdrCounts: diagramId => {
    set(state => ({ componentAdrCounts: {}, componentAdrCountsDiagramId: diagramId ?? state.componentAdrCountsDiagramId, componentAdrCountsStatus: diagramId ? 'idle' : 'idle', componentAdrCountsError: null, componentAdrCountsRequest: state.componentAdrCountsRequest + 1 }));
  },
}));

export const adrDraftPayload = writePayload;
export const adrStatuses: AdrStatus[] = ['draft', 'accepted', 'superseded', 'rejected'];
