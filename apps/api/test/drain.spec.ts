// Copied from ECMS Pro apps/api/test/core/drain.spec.ts (commit 22554e87), unchanged.
/**
 * drainOnClose (core/http/drain.ts) on a bare Node HTTP server: server.close() waits for the request in flight (it
 * completes with 200 and `Connection: close`), and for nothing else — not an idle keep-alive connection, not a
 * connection that never sent a request.
 */
import { createServer, request, type Server } from 'node:http';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { drainOnClose } from '../src/core/http/drain.js';

function get(port: number, path: string, agent?: import('node:http').Agent): Promise<{ status: number; body: string; connection?: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, agent }, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => (body += c.toString()));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, connection: res.headers['connection'] }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('drainOnClose', () => {
  it('close() waits for the request in flight only', async () => {
    const server: Server = createServer((req, res) => {
      if (req.url === '/slow') setTimeout(() => res.end('slow done'), 600);
      else res.end('fast');
    });
    server.keepAliveTimeout = 5_000;
    drainOnClose(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    const { Agent } = await import('node:http');
    const keepAlive = new Agent({ keepAlive: true });

    expect(await get(port, '/fast', keepAlive)).toMatchObject({ status: 200, body: 'fast' }); // leaves an idle keep-alive socket
    const silent = connect(port, '127.0.0.1'); // a pre-opened connection that never sends a request
    await new Promise((r) => silent.once('connect', r));
    const slow = get(port, '/slow', keepAlive);
    await new Promise((r) => setTimeout(r, 100));

    const started = Date.now();
    await new Promise<void>((r) => server.close(() => r()));
    const took = Date.now() - started;
    expect(await slow).toEqual({ status: 200, body: 'slow done', connection: 'close' });
    expect(took).toBeGreaterThanOrEqual(400);
    expect(took).toBeLessThan(1_500); // not the 5 s keep-alive timeout
    silent.destroy();
    keepAlive.destroy();
  });
});
