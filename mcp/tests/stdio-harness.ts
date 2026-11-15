import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { JSONRPCMessageSchema, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { CHAT_MAX_RESULT_BYTES } from '../../shared/src/index';

export class SpawnedTransport implements Transport {
  child?: ChildProcessWithoutNullStreams;
  stderr = '';
  messages: JSONRPCMessage[] = [];
  errors: Error[] = [];
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  private pending = Buffer.alloc(0);
  private exited?: Promise<[number | null, NodeJS.Signals | null]>;

  constructor(private readonly command: string, private readonly args: string[], private readonly env = process.env) {}

  async start() {
    const child = this.child = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'pipe'], env: this.env, windowsHide: true });
    this.exited = new Promise(resolve => child.once('close', (code, signal) => resolve([code, signal])));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { this.stderr += chunk; });
    child.stdout.on('data', (chunk: Buffer) => {
      this.pending = Buffer.concat([this.pending, chunk]);
      try {
        let newline: number;
        while ((newline = this.pending.indexOf(10)) !== -1) {
          if (newline > CHAT_MAX_RESULT_BYTES) throw new Error('Oversized stdout protocol frame');
          const line = this.pending.subarray(0, newline).toString('utf8');
          this.pending = this.pending.subarray(newline + 1);
          const message = JSONRPCMessageSchema.parse(JSON.parse(line));
          this.messages.push(message);
          this.onmessage?.(message);
        }
        if (this.pending.byteLength > CHAT_MAX_RESULT_BYTES) throw new Error('Unbounded stdout protocol frame');
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        this.errors.push(failure); this.onerror?.(failure);
      }
    });
    child.once('close', () => this.onclose?.());
    child.on('error', error => { this.errors.push(error); this.onerror?.(error); });
    await once(child, 'spawn');
  }

  async send(message: JSONRPCMessage) {
    if (!this.child) throw new Error('Transport has not started');
    const child = this.child;
    await new Promise<void>((resolve, reject) => child.stdin.write(JSON.stringify(message) + '\n', error => error ? reject(error) : resolve()));
  }

  async close() {
    const child = this.child;
    if (!child) return;
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 10000);
    try { await this.exited; }
    finally { clearTimeout(timer); }
  }

  assertClean() {
    if (this.errors.length) throw new Error('Invalid stdout protocol traffic: ' + this.errors.map(error => error.message).join('; '));
    if (this.pending.byteLength) throw new Error('Incomplete stdout protocol frame');
    if (this.child?.exitCode !== 0) throw new Error('Server did not exit cleanly: ' + this.stderr);
  }
}

export async function spawnStdioServer(options: { command?: string; args?: string[]; env?: NodeJS.ProcessEnv; form?: boolean } = {}) {
  const transport = new SpawnedTransport(options.command ?? process.execPath, options.args ?? ['mcp/build/main.mjs'], options.env);
  const client = new Client({ name: 'adr-diagram-test-client', version: '1.0.0' }, {
    capabilities: options.form ? { elicitation: { form: {} } } : {},
  });
  try { await client.connect(transport); }
  catch (error) { await transport.close(); throw error; }
  return { client, transport, async close() { await client.close(); transport.assertClean(); } };
}
