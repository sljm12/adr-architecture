import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { Readable } from 'node:stream';
import {
  buildAggregateHtmlPackage, HtmlExportError, CHAT_MAX_HTML_SOURCE_BYTES, CHAT_MAX_ZIP_BYTES,
  chatToolInputSchemas, type HtmlExportSource, type HtmlPackageFiles,
} from '../../shared/src/index.js';
import { ApiClientError, createApiClient } from './api-client.js';

const limitError = (what: string) => new ApiClientError({ code: 'LIMIT_EXCEEDED', message: `${what} exceeds the export byte limit.`, remedy: 'Reduce the selected hierarchy or saved artifact text and retry.' });
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export function safeExportStem(name: string) {
  return name.normalize('NFKC').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'architecture-diagram';
}

/** Bound the compressed stream before accumulating a complete Node buffer. */
export async function zipHtmlFiles(files: HtmlPackageFiles): Promise<Buffer> {
  let renderedBytes = 0;
  for (const text of Object.values(files)) {
    renderedBytes += Buffer.byteLength(text);
    if (renderedBytes > CHAT_MAX_HTML_SOURCE_BYTES) throw limitError('Rendered HTML (32 MiB)');
  }
  const zip = new JSZip();
  for (const [path, text] of Object.entries(files)) zip.file(path, text);
  const chunks: Buffer[] = [];
  let bytes = 0;
  // JSZip returns a legacy readable-stream instance, without native async iteration.
  const source = zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE' });
  const stream = new Readable().wrap(source);
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > CHAT_MAX_ZIP_BYTES) { source.pause(); stream.destroy(); throw limitError('ZIP (16 MiB)'); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

export async function assembleHtmlZip(source: HtmlExportSource): Promise<Buffer> {
  if (Buffer.byteLength(JSON.stringify(source)) > CHAT_MAX_HTML_SOURCE_BYTES) throw limitError('HTML source (32 MiB)');
  try {
    // The backend capture is authoritative; browser drafts never enter this adapter.
    return await zipHtmlFiles(buildAggregateHtmlPackage({ entryDiagramId: source.entryDiagramId, capturedAt: source.sourceCapturedAt, overrides: {} }, source));
  } catch (error) {
    if (error instanceof ApiClientError) throw error;
    if (error instanceof HtmlExportError) throw new ApiClientError({ code: 'HTML_EXPORT_VALIDATION_FAILED', message: error.message, remedy: error.remedy,
      fields: { [`${error.artifactId ?? source.entryDiagramId}.${error.field}`]: error.detail } });
    throw new ApiClientError({ code: 'HTML_EXPORT_VALIDATION_FAILED', message: 'The complete HTML package could not be assembled.', remedy: 'Repair the saved diagram references and retry the export.' });
  }
}

export async function exportDirectory(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.ADR_DIAGRAM_EXPORT_DIR;
  if (env.ADR_DIAGRAM_EXPORT_ACCESS !== 'shared-local-filesystem' || !raw || !isAbsolute(raw) || /^(?:\\\\|\/\/)/.test(raw))
    throw new ApiClientError({ code: 'DELIVERY_UNAVAILABLE', message: 'ZIP delivery requires an absolute shared local export directory.', remedy: 'Configure ADR_DIAGRAM_EXPORT_DIR on the client host and ADR_DIAGRAM_EXPORT_ACCESS=shared-local-filesystem only when the client and user can read that directory.' });
  try {
    const directory = await fs.realpath(raw);
    if (!(await fs.stat(directory)).isDirectory()) throw new Error('Not a directory');
    await fs.access(directory, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    return directory;
  } catch {
    throw new ApiClientError({ code: 'DELIVERY_UNAVAILABLE', message: 'The configured export directory is missing or inaccessible.', remedy: 'Create a writable local directory readable by your client and user, then retry.' });
  }
}

/** Only unlink our own exclusive file, including when a write/sync/readback fails. */
export async function deliverZip(bytes: Buffer, name: string, directory: string) {
  if (bytes.byteLength > CHAT_MAX_ZIP_BYTES) throw limitError('ZIP (16 MiB)');
  const filename = `${safeExportStem(name)}-${randomUUID()}.zip`, hostPath = join(directory, filename);
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  let identity: { ino: number; dev: number } | undefined;
  try {
    handle = await fs.open(hostPath, 'wx+', 0o600);
    identity = await handle.stat();
    await handle.writeFile(bytes);
    await handle.sync();
    if ((await handle.stat()).size !== bytes.byteLength) throw new Error('Incomplete file');
    // Read through the pathname as the client will, after closing the writer.
    await handle.close(); handle = undefined;
    const reader = await fs.open(hostPath, 'r');
    try {
      const stat = await reader.stat();
      if (stat.ino !== identity.ino || stat.dev !== identity.dev || stat.size !== bytes.length || await fs.realpath(hostPath) !== hostPath) throw new Error('File changed');
      const actual = createHash('sha256');
      let count = 0;
      for await (const chunk of reader.createReadStream({ autoClose: false })) {
        count += chunk.length;
        if (count > bytes.length) throw new Error('File changed');
        actual.update(chunk);
      }
      if (count !== bytes.length || actual.digest('hex') !== digest(bytes)) throw new Error('Readback mismatch');
    } finally { await reader.close(); }
    return { filename, hostPath, fileUri: pathToFileURL(hostPath).href, bytes: bytes.length, sha256: digest(bytes) };
  } catch {
    await handle?.close().catch(() => {});
    if (identity) {
      const current = await fs.lstat(hostPath).catch(() => undefined);
      if (current?.ino === identity.ino && current.dev === identity.dev) await fs.unlink(hostPath).catch(() => {});
    }
    throw new ApiClientError({ code: 'DELIVERY_FAILED', message: 'The ZIP could not be completely written and verified.', remedy: 'Check directory permissions and free space, then retry. No completed export is available.' });
  }
}

export async function exportDiagram(input: unknown, api = createApiClient(), env: NodeJS.ProcessEnv = process.env) {
  const { diagramId, format } = chatToolInputSchemas.export_diagram.parse(input);
  if (format === 'mermaid') {
    const saved = await api.getMermaid(diagramId), bytes = Buffer.from(saved.source, 'utf8');
    return { status: 'succeeded' as const, savedState: true as const, diagramId, format, capturedAt: saved.capturedAt,
      filename: `${safeExportStem(basename(saved.filename, '.mmd'))}.mmd`, mimeType: 'text/vnd.mermaid' as const,
      source: saved.source, bytes: bytes.length, sha256: digest(bytes), summary: 'Saved single-diagram Mermaid source. Layout and ADR text are not embedded.' };
  }
  const directory = await exportDirectory(env);
  const source = await api.getSavedHtmlSource(diagramId);
  const bytes = await assembleHtmlZip(source);
  const delivered = await deliverZip(bytes, source.diagrams[0].diagram.name, directory);
  return { status: 'succeeded' as const, savedState: true as const, diagramId, format, capturedAt: source.sourceCapturedAt,
    mimeType: 'application/zip' as const, ...delivered, summary: 'Verified saved HTML ZIP on the configured shared local filesystem. Read or attach this actual file for the user; it contains exactly the selected diagram and its active descendants with local ADRs.' };
}
