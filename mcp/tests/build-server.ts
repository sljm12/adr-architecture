import { buildSync } from 'esbuild';

export function buildStdioServer() {
  buildSync({ entryPoints: ['mcp/src/main.ts'], bundle: true, platform: 'node', format: 'esm', packages: 'external', target: 'node24', outfile: 'mcp/build/main.mjs' });
}
