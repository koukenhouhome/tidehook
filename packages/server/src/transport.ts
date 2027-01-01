import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { COUNTDOWN_MS, Lobby, type Session } from './lobby.ts';

interface Options {
  readonly host?: string;
  /** 0 picks a free port. */
  readonly port?: number;
  readonly heartbeatMs?: number;
  readonly countdownMs?: number;
}

const maxConnections = 64;
const maxMessagesPerSecond = 40;
// The largest client message is a resume, well under 1 KiB.
const maxPayload = 1024;

/**
 * Browsers name the page that opens a socket. Other sites must not use their visitors to fill our
 * rooms, so that page has to come from the host it connects to. Other clients send no origin.
 */
function isSameOrigin({ headers: { origin, host } }: IncomingMessage): boolean {
  return origin === undefined || (URL.canParse(origin) && new URL(origin).host === host);
}

/** Serve the lobby on `/ws`. TLS ends at the gateway in front of this process (ADR 0007). */
export async function serve({
  host = '127.0.0.1',
  port = 18059,
  heartbeatMs = 10_000,
  countdownMs = COUNTDOWN_MS,
}: Options = {}) {
  const lobby = new Lobby(() => performance.now(), countdownMs);
  const server = new WebSocketServer({
    host,
    port,
    path: '/ws',
    maxPayload,
    verifyClient: ({ req }: { req: IncomingMessage }) => isSameOrigin(req),
  });
  const live = new Map<WebSocket, { session: Session; answered: boolean; idle: boolean }>();

  server.on('connection', (socket, request) => {
    // Without a listener, a malformed frame would bring the process down. `close` follows.
    socket.on('error', () => {});
    if (live.size >= maxConnections) return socket.close(1013);

    const session = lobby.connect(request.socket.remoteAddress ?? 'unknown', {
      send: (message) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
      },
      close: () => socket.close(1008),
    });
    const entry = { session, answered: true, idle: false };
    live.set(socket, entry);

    let windowEnds = 0;
    let received = 0;
    socket.on('message', (data, isBinary) => {
      const now = performance.now();
      if (now >= windowEnds) {
        windowEnds = now + 1000;
        received = 0;
      }
      if (++received > maxMessagesPerSecond) return socket.terminate();
      session.receive(isBinary ? '' : data.toString());
    });
    socket.on('pong', () => {
      entry.answered = true;
    });
    socket.on('close', () => {
      live.delete(socket);
      session.disconnect();
    });
  });

  // A phone that loses its network never closes the socket, so ask, and drop it when silent.
  // Connections that hold no seat for a whole interval are dropped too.
  const heartbeat = setInterval(() => {
    for (const [socket, entry] of live) {
      if (!entry.answered || (entry.idle && !entry.session.seated)) {
        socket.terminate();
        continue;
      }
      entry.answered = false;
      entry.idle = !entry.session.seated;
      socket.ping();
    }
  }, heartbeatMs);

  // One loop runs every round (ADR 0007). Its rhythm only decides how soon news goes out.
  const rounds = setInterval(() => lobby.advance(), 1000 / 60);

  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', (error) => {
      clearInterval(rounds);
      clearInterval(heartbeat);
      reject(error);
    });
  });

  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(rounds);
        clearInterval(heartbeat);
        for (const socket of server.clients) socket.terminate();
        server.close(() => resolve());
      }),
  };
}
