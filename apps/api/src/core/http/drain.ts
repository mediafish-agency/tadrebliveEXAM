// Copied from ECMS Pro apps/api/src/core/http/drain.ts (commit 22554e87), unchanged.
/**
 * Graceful HTTP shutdown: app.close() lets every ordinary request in flight finish, and never waits for an idle
 * keep-alive connection (Node's server.close() closes the idle ones only once, when it is called; a connection that
 * becomes idle afterwards would otherwise hold the close for its whole keep-alive timeout).
 *
 * Once the server starts closing (Nest's adapter calls server.close() after the destroy hooks, where the notification
 * hub already ended every live stream):
 *  - responses not started yet answer with `Connection: close`, so their socket ends with them;
 *  - each response that completes closes the connections that are idle by then;
 *  - connections that never sent a byte (pre-opened by a client or proxy pool) are closed at once: Node's
 *    closeIdleConnections() does not count them as idle, and they would hold the close until the client gives up.
 * Live notification streams are ended by the hub before this (bye shutdown, then their sockets are destroyed after a
 * short grace), so they never hold a deploy back. systemd's TimeoutStopSec bounds a request that hangs.
 */
import type { Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';

const installed = new WeakSet<Server>();

export function drainOnClose(server: Server): void {
  if (installed.has(server)) return;
  installed.add(server);
  const inflight = new Set<ServerResponse>();
  const sockets = new Set<Socket>();
  let draining = false;
  const closeConnection = (res: ServerResponse) => {
    if (!res.headersSent) res.setHeader('Connection', 'close');
  };

  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  server.on('request', (_req, res: ServerResponse) => {
    if (draining) closeConnection(res);
    inflight.add(res);
    res.on('close', () => {
      inflight.delete(res);
      if (draining) server.closeIdleConnections();
    });
  });

  const close = server.close.bind(server);
  server.close = ((callback?: (err?: Error) => void) => {
    draining = true;
    for (const res of inflight) closeConnection(res);
    for (const socket of sockets) if (socket.bytesRead === 0) socket.destroy(); // never carried a request
    return close(callback);
  }) as Server['close'];
}
