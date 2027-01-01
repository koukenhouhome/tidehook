import { serve } from './transport.ts';

// An empty host would listen on every interface, so treat empty as unset.
const host = process.env.TIDEHOOK_HOST || '127.0.0.1';
const port = Number(process.env.TIDEHOOK_PORT || 18059);
const server = await serve({ host, port });
console.log(`Lobby listening on ws://${host}:${server.port}/ws`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
