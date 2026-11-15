import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CHAT_MAX_INPUT_BYTES } from '../../shared/src/index.js';
import { getApiBaseUrl } from './api-client.js';
import { createServer } from './server.js';

async function main() {
  getApiBaseUrl();
  const server = createServer();
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: CHAT_MAX_INPUT_BYTES });
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await server.close();
    process.stdin.pause();
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    process.stdin.removeListener('end', onSignal);
  };
  const onSignal = () => { void shutdown().catch(() => { process.exitCode = 1; }); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  process.stdin.once('end', onSignal);
  server.server.onclose = onSignal;
  server.server.onerror = () => { process.stderr.write('ADR Diagram MCP protocol error. Check the client protocol and input limits.\n'); };
  await server.connect(transport);
}

main().catch(() => {
  process.stderr.write('ADR Diagram MCP could not start. Check ADR_DIAGRAM_API_URL and the local stdio configuration.\n');
  process.exitCode = 1;
});
