import { beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { chatListResultSchema } from '../../shared/src/index';
import { createServer } from '../src/server';
import { spawnStdioServer, SpawnedTransport } from './stdio-harness';

const page = { savedState: true, complete: true, nextCursor: null, items: [], counts: {} };

beforeAll(() => {
  execFileSync(process.execPath, ['node_modules/esbuild/bin/esbuild', 'mcp/src/main.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--target=node24', '--outfile=mcp/build/main.mjs']);
});

describe('MCP server foundation', () => {
  it('negotiates stdio, advertises only implemented tools and shuts down on EOF', async () => {
    const harness = await spawnStdioServer();
    try {
      expect(harness.client.getServerVersion()?.name).toBe('adr-diagram');
      expect((await harness.client.listTools()).tools.map(tool => tool.name).sort()).toEqual(['create_diagram', 'edit_diagram', 'get_operation_result', 'inspect_diagram', 'list_diagrams', 'open_child_diagram']);
      expect(harness.transport.messages.length).toBeGreaterThan(0);
    } finally { await harness.close(); }
  });

  it('registers schema-driven results and reports negotiated form capability', async () => {
    let supportsForm = false;
    const server = createServer({ tools: [{
      name: 'list_diagrams', description: 'List saved diagrams.', outputSchema: chatListResultSchema,
      async handler(_input, context) { supportsForm = context.supportsFormElicitation; return page; },
    }] });
    const client = new Client({ name: 'test', version: '1' }, { capabilities: { elicitation: { form: {} } } });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const discovery = await client.listTools();
      expect(discovery.tools[0].inputSchema.additionalProperties).toBe(false);
      expect(discovery.tools[0].outputSchema).toBeDefined();
      expect(discovery.tools[0].description).toContain('1 MiB');
      expect(discovery.tools[0].annotations?.readOnlyHint).toBe(true);
      const result = await client.callTool({ name: 'list_diagrams', arguments: {} });
      expect(result.structuredContent).toEqual(page);
      expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(page) }]);
      expect(supportsForm).toBe(true);
      const rejected = await client.callTool({ name: 'list_diagrams', arguments: { approval: true } });
      expect(rejected.isError).toBe(true);
    } finally { await client.close(); await server.close(); }
  });

  it('redacts unexpected errors and never returns an invalid success', async () => {
    const server = createServer({ tools: [{
      name: 'list_diagrams', description: 'List.', outputSchema: chatListResultSchema,
      async handler() { throw new Error('credentials=secret'); },
    }] });
    const client = new Client({ name: 'test', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport); await client.connect(clientTransport);
    try {
      const result = await client.callTool({ name: 'list_diagrams', arguments: {} });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ status: 'failed', code: 'SERVICE_UNAVAILABLE', remedy: expect.any(String) });
      expect(JSON.stringify(result)).not.toContain('secret');
    } finally { await client.close(); await server.close(); }
  });

  it('keeps startup diagnostics on stderr and rejects invalid configuration', async () => {
    const transport = new SpawnedTransport(process.execPath, ['mcp/build/main.mjs'], { ...process.env, ADR_DIAGRAM_API_URL: 'http://user:secret@localhost' });
    await transport.start();
    await transport.close();
    expect(transport.messages).toHaveLength(0);
    expect(transport.child?.exitCode).toBe(1);
    expect(transport.stderr).toContain('ADR_DIAGRAM_API_URL');
    expect(transport.stderr).not.toContain('secret');
    expect(transport.errors).toEqual([]);
  }, 15000);

  it('makes non-protocol stdout fail the harness', async () => {
    const transport = new SpawnedTransport(process.execPath, ['-e', "process.stdout.write('debug log\\n')"]);
    await transport.start(); await transport.close();
    expect(() => transport.assertClean()).toThrow('Invalid stdout');
  });

  it('parses protocol frames split inside Unicode bytes', async () => {
    const message = { jsonrpc: '2.0', method: 'notifications/message', params: { text: '字' } };
    const script = "const b=Buffer.from(JSON.stringify(" + JSON.stringify(message) + ")+'\\n'); const split=b.indexOf(Buffer.from('字'))+1; process.stdout.write(b.subarray(0,split)); setTimeout(()=>process.stdout.write(b.subarray(split)),20)";
    const transport = new SpawnedTransport(process.execPath, ['-e', script]);
    await transport.start(); await transport.close();
    transport.assertClean();
    expect(transport.messages).toEqual([message]);
  });
});
