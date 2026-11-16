import { beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { buildApp } from '../../backend/src/api/app';
import { diagramDeletionFixture } from '../../backend/tests/component-recovery-fixture';
import { chatExportResultSchema } from '../../shared/src/index';
import { buildStdioServer } from './build-server';
import { spawnStdioServer } from './stdio-harness';
import { deliverZip, exportDirectory } from '../src/export';

beforeAll(buildStdioServer);

describe('host export delivery', () => {
  it('delivers client-readable production-bundle bytes/hash, contains names and never overwrites', async () => {
    const fixture = await diagramDeletionFixture(), directory = await fs.mkdtemp(join(tmpdir(), 'mcp-delivery-'));
    const app = buildApp(fixture.repository, fixture.adrs);
    const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    const root = fixture.repository.get(fixture.ids.context)!;
    await fixture.repository.replace({ ...root, name: '../../字 hostile <script> C:\\file' });
    const sentinel = join(directory, 'user-file.zip');
    await fs.writeFile(sentinel, 'user content');
    const env = { ...process.env, ADR_DIAGRAM_API_URL: baseUrl, ADR_DIAGRAM_EXPORT_DIR: directory, ADR_DIAGRAM_EXPORT_ACCESS: 'shared-local-filesystem' };
    const harness = await spawnStdioServer({ env });
    try {
      const outputs: string[] = [];
      for (let i = 0; i < 2; i++) {
        const call = await harness.client.callTool({ name: 'export_diagram', arguments: { diagramId: root.id, format: 'html-zip' } });
        expect(call.isError).not.toBe(true);
        const result = chatExportResultSchema.parse(call.structuredContent);
        if (result.format !== 'html-zip') throw new Error('Expected ZIP');
        expect(isAbsolute(result.hostPath)).toBe(true);
        expect(dirname(result.hostPath)).toBe(directory);
        const bytes = await fs.readFile(new URL(result.fileUri));
        expect(bytes.length).toBe(result.bytes);
        expect(bytes.subarray(0, 2).toString()).toBe('PK');
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(result.sha256);
        outputs.push(result.hostPath);
      }
      expect(new Set(outputs).size).toBe(2);
      expect(await fs.readFile(sentinel, 'utf8')).toBe('user content');
      const mermaid = await harness.client.callTool({ name: 'export_diagram', arguments: { diagramId: fixture.ids.child, format: 'mermaid' } });
      expect(chatExportResultSchema.parse(mermaid.structuredContent)).toMatchObject({ format: 'mermaid', source: expect.stringContaining('flowchart'), savedState: true });
      const unsupported = await harness.client.callTool({ name: 'export_diagram', arguments: { diagramId: root.id, format: 'pdf' } });
      expect(unsupported).toMatchObject({ isError: true, structuredContent: { status: 'failed', code: 'INVALID_INPUT' } });
      await harness.close();
      const restarted = await spawnStdioServer({ env });
      try { for (const path of outputs) expect((await fs.stat(path)).size).toBeGreaterThan(0); }
      finally { await restarted.close(); }
    } finally { await harness.close(); await app.close(); await fs.rm(directory, { recursive: true, force: true }); }
  }, 20000);

  it('reports unsupported/missing/unwritable host arrangement through the production bundle', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'mcp-unavailable-'));
    const file = join(directory, 'file'); await fs.writeFile(file, 'keep');
    try {
      for (const env of [
        { ADR_DIAGRAM_EXPORT_DIR: directory, ADR_DIAGRAM_EXPORT_ACCESS: 'remote-container' },
        { ADR_DIAGRAM_EXPORT_DIR: 'relative', ADR_DIAGRAM_EXPORT_ACCESS: 'shared-local-filesystem' },
        { ADR_DIAGRAM_EXPORT_DIR: file, ADR_DIAGRAM_EXPORT_ACCESS: 'shared-local-filesystem' },
        { ADR_DIAGRAM_EXPORT_DIR: join(directory, 'missing'), ADR_DIAGRAM_EXPORT_ACCESS: 'shared-local-filesystem' },
      ]) {
        const harness = await spawnStdioServer({ env: { ...process.env, ...env } });
        try {
          const result = await harness.client.callTool({ name: 'export_diagram', arguments: { diagramId: crypto.randomUUID(), format: 'html-zip' } });
          expect(result).toMatchObject({ isError: true, structuredContent: { status: 'failed', code: 'DELIVERY_UNAVAILABLE', remedy: expect.any(String) } });
          expect(JSON.stringify(result)).not.toContain('"status":"succeeded"');
        } finally { await harness.close(); }
      }
      await fs.chmod(directory, 0o500);
      if (process.platform !== 'win32' && process.getuid?.() !== 0) await expect(exportDirectory({ ADR_DIAGRAM_EXPORT_DIR: directory, ADR_DIAGRAM_EXPORT_ACCESS: 'shared-local-filesystem' })).rejects.toMatchObject({ code: 'DELIVERY_UNAVAILABLE' });
    } finally { await fs.chmod(directory, 0o700); await fs.rm(directory, { recursive: true, force: true }); }
  }, 20000);

  it('cleans only its own interrupted output after a partial write', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'mcp-interrupted-'));
    const sentinel = join(directory, 'existing.zip'); await fs.writeFile(sentinel, 'keep');
    const open = fs.open.bind(fs);
    const spy = vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const handle = await open(...args);
      if (args[1] === 'wx+') handle.writeFile = async () => { await handle.write(Buffer.from('partial')); throw new Error('simulated disk interruption'); };
      return handle;
    });
    try {
      await expect(deliverZip(Buffer.from('PK complete'), '../../escape', directory)).rejects.toMatchObject({ code: 'DELIVERY_FAILED' });
      expect(await fs.readdir(directory)).toEqual(['existing.zip']);
      expect(await fs.readFile(sentinel, 'utf8')).toBe('keep');
    } finally { spy.mockRestore(); await fs.rm(directory, { recursive: true, force: true }); }
  });
});
