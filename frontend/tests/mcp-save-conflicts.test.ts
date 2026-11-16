import { afterEach, describe, expect, it, vi } from 'vitest';
import { diagramClient } from '../src/api/diagram-client';
import { adrClient } from '../src/api/adr-client';
import { useDiagramStore } from '../src/state/diagram-store';
import { adoptSavedResponse, rememberSavedResponse, savedBaseline, invalidateSavedBaselines } from '../src/state/saved-baseline';
import { completeAdrPayload } from '../../backend/tests/fixtures';
import type { DiagramDocument } from '../../shared/src/index';
const diagramFixture: DiagramDocument = { id: '00000000-0000-0000-0000-000000000001', name: 'Saved', kind: 'general', status: 'active', scope: null, boundary: null, components: [], relationships: [], groups: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', trashedAt: null };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); invalidateSavedBaselines([diagramFixture.id]); useDiagramStore.getState().startNew(); });
const response = (body: unknown, token: string, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { ETag: token, 'content-type': 'application/json' } });

describe('shared saved baseline and draft conflicts', () => {
  it('captures load/create/child/restore tokens without silently advancing a retained draft baseline', async () => {
    const loaded = structuredClone(diagramFixture); rememberSavedResponse(loaded, response(loaded, '"old-draft"')); adoptSavedResponse(loaded);
    const fetcher = vi.fn().mockImplementation(async () => response(loaded, '"new-saved"')); vi.stubGlobal('fetch', fetcher);
    for (const read of [() => diagramClient.get(loaded.id), () => diagramClient.create('Saved'), () => diagramClient.createOrOpenContainerDiagram(loaded.id, crypto.randomUUID()), () => diagramClient.createOrOpenComponentDiagram(loaded.id, crypto.randomUUID()), () => diagramClient.restore(loaded.id)]) {
      const saved = await read(); expect(savedBaseline(loaded.id)).toBe('"old-draft"'); adoptSavedResponse(saved); expect(savedBaseline(loaded.id)).toBe('"new-saved"'); adoptSavedResponse(loaded);
    }
  });
  it('keeps provenance out of artifacts and preserves an in-flight draft while advancing its saved baseline', async () => {
    const loaded = structuredClone(diagramFixture);
    rememberSavedResponse(loaded, response(loaded, '"before"'));
    useDiagramStore.getState().open(loaded);
    let finish!: (value: Response) => void;
    const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(resolve => { finish = resolve; })); vi.stubGlobal('fetch', fetcher);
    const saving = useDiagramStore.getState().save();
    useDiagramStore.getState().update(d => ({ ...d, name: 'Typed during save' }));
    finish(response(loaded, '"after"')); await saving;
    expect((fetcher.mock.calls[0][1]!.headers as Record<string, string>)['If-Match']).toBe('"before"');
    expect(savedBaseline(loaded.id)).toBe('"after"');
    expect(useDiagramStore.getState().document!.name).toBe('Typed during save');
    expect(JSON.stringify(useDiagramStore.getState().document)).not.toContain('stateToken');
  });

  it('chains ADR response tokens including 204 and rejects an intervening chat edit without blessing it', async () => {
    const loaded = structuredClone(diagramFixture); rememberSavedResponse(loaded, response(loaded, '"first"')); adoptSavedResponse(loaded);
    const adr = { id: crypto.randomUUID(), diagramId: loaded.id, ...completeAdrPayload, componentIds: [], relationshipIds: [], createdAt: loaded.createdAt, updatedAt: loaded.updatedAt };
    const fetcher = vi.fn().mockResolvedValueOnce(response(adr, '"adr"')).mockResolvedValueOnce(response({ message: 'Saved content changed. Reload and reconcile.', code: 'STATE_CONFLICT' }, '"chat"', 409)).mockResolvedValueOnce(response(null, '"deleted"', 204));
    vi.stubGlobal('fetch', fetcher);
    await adrClient.create(loaded.id, completeAdrPayload);
    expect(savedBaseline(loaded.id)).toBe('"adr"');
    await expect(adrClient.replaceLinks(adr.id, { componentIds: [] }, loaded.id)).rejects.toThrow('Saved content changed');
    expect(savedBaseline(loaded.id)).toBe('"adr"');
    await adrClient.remove(adr.id, loaded.id);
    expect(savedBaseline(loaded.id)).toBe('"deleted"');
    expect(fetcher.mock.calls.map(call => call[1].headers['If-Match'])).toEqual(['"first"', '"adr"', '"adr"']);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('retains the draft and its old baseline after a conditional save conflict', async () => {
    const loaded = structuredClone(diagramFixture); rememberSavedResponse(loaded, response(loaded, '"old"')); useDiagramStore.getState().open(loaded);
    useDiagramStore.getState().update(d => ({ ...d, name: 'My draft' }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ message: 'Saved content changed. Your draft is preserved; reload and reconcile.', code: 'STATE_CONFLICT' }, '"new"', 409)));
    await useDiagramStore.getState().save();
    expect(useDiagramStore.getState()).toMatchObject({ status: 'failed', document: { name: 'My draft' } });
    expect(useDiagramStore.getState().error).toContain('reconcile');
    expect(savedBaseline(loaded.id)).toBe('"old"');
    await expect(diagramClient.save(loaded)).rejects.toThrow();
  });
});
