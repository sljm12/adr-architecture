import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { buildApp } from '../../backend/src/api/app';
import { diagramDeletionFixture } from '../../backend/tests/component-recovery-fixture';
import { ExportService } from '../../backend/src/services/export-service';
import { componentPackageInput } from '../../shared/tests/component-package-input';
import { CHAT_MAX_HTML_SOURCE_BYTES, CHAT_MAX_ZIP_BYTES } from '../../shared/src/index';
import { createApiClient } from '../src/api-client';
import { assembleHtmlZip, zipHtmlFiles } from '../src/export';
import { randomBytes } from 'node:crypto';

describe('saved export contracts', () => {
  it('returns identical saved Mermaid and exact active hierarchy membership at every entry level', async () => {
    const fixture = await diagramDeletionFixture();
    const root = (await fixture.repository.get(fixture.ids.context))!;
    await fixture.repository.replace({ ...root, name: 'Architecture 字' });
    const app = buildApp(fixture.repository, fixture.adrs);
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const api = createApiClient({ baseUrl: address });
    const before = await fixture.repository.listAll();
    try {
      for (const [id, members] of [
        [fixture.ids.context, [fixture.ids.context, fixture.ids.parent, fixture.ids.child]],
        [fixture.ids.parent, [fixture.ids.parent, fixture.ids.child]],
        [fixture.ids.child, [fixture.ids.child]],
      ] as const) {
        expect((await api.getMermaid(id)).source).toBe((await new ExportService(fixture.repository).exportMermaid(id)).source);
        const source = await api.getSavedHtmlSource(id);
        expect(source.diagrams.map(m => m.diagram.id).sort()).toEqual([...members].sort());
        const bytes = await assembleHtmlZip(source);
        const zip = await JSZip.loadAsync(bytes);
        const files = Object.keys(zip.files).filter(p => !zip.files[p].dir);
        expect(files.filter(p => p.endsWith('index.html')).sort()).toEqual(members.map(member => member === id ? 'index.html' : `diagrams/${member}/index.html`).sort());
        for (const adr of await fixture.adrs.listFull(fixture.ids.child)) {
          expect(await zip.file(`adrs/${adr.id}.md`)!.async('string')).toContain(adr.decision!);
        }
        expect(files.join()).not.toContain(fixture.ids.datastoreChild);
        expect(files.join()).not.toContain(fixture.ids.unrelated);
      }
      expect(await fixture.repository.listAll()).toEqual(before);
      expect(await fixture.adrs.listFull(fixture.ids.child)).toEqual(fixture.before.adrs);
      await expect(api.getMermaid(fixture.ids.datastoreChild)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(api.getMermaid(fixture.ids.unrelated)).rejects.toMatchObject({ code: 'MERMAID_EXPORT_VALIDATION_FAILED' });
    } finally { await app.close(); }
  }, 20000);

  it('validates identity, required descendants and references before producing any ZIP', async () => {
    const { source } = componentPackageInput();
    source.diagrams.pop();
    await expect(assembleHtmlZip(source)).rejects.toMatchObject({ code: 'HTML_EXPORT_VALIDATION_FAILED' });
    const wrong = componentPackageInput().source;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(wrong)));
    await expect(createApiClient({ fetch: fetcher }).getSavedHtmlSource(crypto.randomUUID())).rejects.toMatchObject({ code: 'HTML_EXPORT_VALIDATION_FAILED' });
    const broken = componentPackageInput('component').source;
    broken.diagrams[0].adrs[0].componentIds = [crypto.randomUUID()];
    await expect(assembleHtmlZip(broken)).rejects.toMatchObject({ code: 'HTML_EXPORT_VALIDATION_FAILED' });
  });

  it('retains specific empty/invalid export failures and redacts internal failures', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ code: 'EMPTY_COMPONENT_MERMAID', message: 'Add a Component.', fields: { document: 'Empty' } }), { status: 422 }));
    const api = createApiClient({ fetch: fetcher });
    await expect(api.getMermaid(crypto.randomUUID())).rejects.toMatchObject({ code: 'EMPTY_COMPONENT_MERMAID', detail: { fields: { document: 'Empty' }, remedy: expect.any(String) } });
    fetcher.mockResolvedValue(new Response(JSON.stringify({ code: 'HTML_EXPORT_INCOMPLETE', message: 'Required child missing.', remedy: 'Repair child.' }), { status: 409 }));
    await expect(api.getSavedHtmlSource(crypto.randomUUID())).rejects.toMatchObject({ code: 'HTML_EXPORT_INCOMPLETE' });
    fetcher.mockResolvedValue(new Response(JSON.stringify({ message: 'password=secret' }), { status: 500 }));
    await expect(api.getMermaid(crypto.randomUUID())).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('bounds streamed source, rendered UTF-8 files and compressed ZIP without returning partial output', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(CHAT_MAX_HTML_SOURCE_BYTES)); c.enqueue(new Uint8Array(1)); }, cancel });
    await expect(createApiClient({ fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response(body)) }).getSavedHtmlSource(crypto.randomUUID())).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    expect(cancel).toHaveBeenCalled();
    await expect(zipHtmlFiles({ 'index.html': '字'.repeat(Math.ceil(CHAT_MAX_HTML_SOURCE_BYTES / 3)) })).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    await expect(zipHtmlFiles({ 'index.html': randomBytes(CHAT_MAX_ZIP_BYTES + 100_000).toString('base64') })).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  }, 20000);
});
