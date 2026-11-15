import { describe, expect, it, vi } from 'vitest';
import { createApiClient, getApiBaseUrl } from '../src/api-client';
import {
  chatMutationResultSchema, chatListResultSchema, CHAT_MAX_INPUT_BYTES, CHAT_MAX_RESULT_BYTES,
} from '../../shared/src/index';
import { generalParentFixture } from '../../shared/tests/container-fixtures';

const id = '123e4567-e89b-42d3-a456-426614174000';
const success = { status: 'succeeded', diagramId: id, stateToken: 'snapshot', affectedIds: [], summary: 'Saved' };
const emptyPage = { savedState: true, complete: true, nextCursor: null, items: [], counts: { diagrams: 0 } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('bounded MCP API client', () => {
  it('reconciles a lost mutation response using the identical request UUID and payload', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(json(success));
    const client = createApiClient({ fetch: fetcher });
    expect(await client.createDiagram({ requestId: id, name: 'Architecture' })).toEqual(success);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body);
  });
  it('validates URL configuration without disclosing credentials', () => {
    expect(getApiBaseUrl({})).toBe('http://localhost:3000');
    expect(getApiBaseUrl({ ADR_DIAGRAM_API_URL: ' http://127.0.0.1:8080/api/ ' })).toBe('http://127.0.0.1:8080/api');
    for (const url of ['ftp://localhost', 'bad', 'http://user:secret@localhost', 'http://localhost?q=secret', 'http://localhost/#secret'])
      expect(() => getApiBaseUrl({ ADR_DIAGRAM_API_URL: url })).toThrow(/ADR_DIAGRAM_API_URL/);
    expect(() => createApiClient({ baseUrl: 'file:///private' })).toThrow();
  });

  it('preserves Docker API prefixes and validates results', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(emptyPage));
    const client = createApiClient({ baseUrl: 'http://localhost:8080/api', fetch: fetcher });
    expect(await client.request('/chat/diagrams', chatListResultSchema)).toEqual(emptyPage);
    expect(fetcher.mock.calls[0][0]).toBe('http://localhost:8080/api/chat/diagrams');
    fetcher.mockResolvedValue(json({ completely: 'wrong' }));
    await expect(client.request('/chat/diagrams', chatListResultSchema)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('rejects oversized UTF-8 input before submission', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const client = createApiClient({ fetch: fetcher });
    await expect(client.request('/chat/diagrams', chatMutationResultSchema, { payload: { name: '字'.repeat(CHAT_MAX_INPUT_BYTES / 3) }, mutation: true }))
      .rejects.toMatchObject({ code: 'LIMIT_EXCEEDED', unknownOutcome: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('bounds streamed bytes without trusting Content-Length', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(CHAT_MAX_RESULT_BYTES)); controller.enqueue(new Uint8Array(1)); },
      cancel,
    });
    const client = createApiClient({ fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response(body)) });
    await expect(client.request('/chat/diagrams', chatListResultSchema)).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    expect(cancel).toHaveBeenCalled();
  });

  it('permits the separate 32 MiB HTML source bound', async () => {
    const diagram = generalParentFixture();
    diagram.components[0].description = 'x'.repeat(CHAT_MAX_RESULT_BYTES);
    const source = { entryDiagramId: diagram.id, sourceCapturedAt: diagram.createdAt, diagrams: [{ diagram, adrs: [] }], availability: [], sourceContexts: {} };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(source));
    const client = createApiClient({ fetch: fetcher });
    expect((await client.getHtmlSource('/diagrams/source')).entryDiagramId).toBe(diagram.id);
    await expect(client.request('/chat/diagrams', chatListResultSchema)).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  });

  it('separates read availability from unconfirmed mutation outcomes', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('password=secret stack trace'));
    const client = createApiClient({ fetch: fetcher });
    await expect(client.request('/chat/diagrams', chatListResultSchema)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', unknownOutcome: false });
    await expect(client.request('/chat/diagrams', chatMutationResultSchema, { payload: { requestId: id }, mutation: true }))
      .rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN', unknownOutcome: true });
    for (const response of [new Response('broken'), json({ invalid: true }), json({ message: 'password=secret' }, 500)]) {
      fetcher.mockResolvedValue(response);
      try { await client.request('/chat/diagrams', chatMutationResultSchema, { payload: { requestId: id }, mutation: true }); throw new Error('Expected failure'); }
      catch (error) { expect(error).toMatchObject({ code: 'OUTCOME_UNKNOWN' }); expect(String(error)).not.toContain('secret'); }
    }
  });

  it('returns validated actionable rejections and successful mutations', async () => {
    const detail = { code: 'STATE_CONFLICT', message: 'Saved state changed.', remedy: 'Inspect again.' };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(detail, 409));
    const client = createApiClient({ fetch: fetcher });
    await expect(client.request('/chat/edit', chatMutationResultSchema, { payload: {}, mutation: true })).rejects.toMatchObject({ detail, unknownOutcome: false });
    fetcher.mockResolvedValue(json(success));
    expect(await client.request('/chat/edit', chatMutationResultSchema, { payload: {}, mutation: true })).toEqual(success);
  });
});
