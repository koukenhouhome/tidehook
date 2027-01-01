import { afterEach, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '@tidehook/protocol';
import { serve } from '../src/transport.ts';

const version = 1;
/** Slow machines pause for a while now and then. */
const patient = { timeout: 4000 };
type Server = Awaited<ReturnType<typeof serve>>;
let server: Server | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function open(options = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${server!.port}/ws`, options);
  const inbox: ServerMessage[] = [];
  socket.on('message', (data) => inbox.push(JSON.parse(data.toString()) as ServerMessage));
  socket.on('error', () => {});
  await new Promise((resolve) => socket.once('open', resolve));
  return {
    socket,
    inbox,
    say: (message: ClientMessage) => socket.send(JSON.stringify(message)),
    until: <T extends ServerMessage['type']>(type: T) =>
      expect.poll(() => inbox.some((message) => message.type === type), patient).toBe(true),
    closed: () => expect.poll(() => socket.readyState, patient).toBe(WebSocket.CLOSED),
  };
}
async function pair() {
  const host = await open();
  host.say({ version, type: 'create' });
  await host.until('seat');
  const seat = host.inbox.find((message) => message.type === 'seat')!;
  const guest = await open();
  guest.say({ version, type: 'join', code: seat.code });
  await guest.until('lobby');
  return { host, guest };
}

it('starts the same round on two real connections', async () => {
  server = await serve({ port: 0 });
  const { host, guest } = await pair();
  for (const peer of [host, guest, host, guest]) peer.say({ version, type: 'ready', ready: true });
  await host.until('start');
  await guest.until('start');
  const starts = [host, guest].map(({ inbox }) => inbox.filter((m) => m.type === 'start'));
  expect(starts[0]).toHaveLength(1);
  expect(starts[1]).toEqual(starts[0]);
});

it('runs the round and applies shots over real connections', async () => {
  server = await serve({ port: 0, countdownMs: 50 });
  const { host, guest } = await pair();
  for (const peer of [host, guest]) peer.say({ version, type: 'ready', ready: true });
  await host.until('delta');
  const start = host.inbox.find((message) => message.type === 'start')!;
  const { tick } = host.inbox.findLast((message) => message.type === 'delta')!;
  const serverTime = start.startsAt + (tick * 1000) / 60;
  guest.say({ version, type: 'fire', round: 1, seq: 1, serverTime });
  await host.until('event');
  expect(host.inbox.find((message) => message.type === 'event')).toMatchObject({
    kind: 'fire',
    seat: 1,
  });
});

it('survives binary, oversized and flooding clients', async () => {
  server = await serve({ port: 0 });
  const binary = await open();
  binary.socket.send(Buffer.from('{"version":1,"type":"create"}'));
  await binary.closed();
  const large = await open();
  large.socket.send('x'.repeat(2000));
  await large.closed();
  const flood = await open();
  for (let i = 0; i < 100; i++) flood.say({ version, type: 'ping', sentAt: i });
  await flood.closed();
  await pair();
});

it(
  'notices a silent phone, keeps its seat and drops idle connections',
  { timeout: 15_000 },
  async () => {
    server = await serve({ port: 0, heartbeatMs: 400 });
    const idle = await open();
    const host = await open();
    host.say({ version, type: 'create' });
    await host.until('seat');
    const seat = host.inbox.find((message) => message.type === 'seat')!;
    const silent = await open({ autoPong: false });
    silent.say({ version, type: 'join', code: seat.code });
    await silent.until('lobby');
    await expect
      .poll(() => host.inbox.at(-1), patient)
      .toMatchObject({ type: 'presence', online: [true, false] });
    const ticket = silent.inbox.find((message) => message.type === 'seat')!;
    const back = await open();
    back.say({ version, type: 'resume', code: ticket.code, token: ticket.token });
    await back.until('seat');
    await expect
      .poll(() => host.inbox.at(-1), patient)
      .toMatchObject({ type: 'presence', online: [true, true] });
    await idle.closed();
    expect(host.socket.readyState).toBe(WebSocket.OPEN);
  },
);

it('accepts pages from its own host only', async () => {
  server = await serve({ port: 0 });
  const url = `ws://127.0.0.1:${server.port}/ws`;
  await open({ origin: `http://127.0.0.1:${server.port}` });
  for (const origin of ['https://evil.example', 'null']) {
    const socket = new WebSocket(url, { origin });
    const error = await new Promise<Error>((resolve) => socket.once('error', resolve));
    expect(error.message).toContain('401');
  }
});

it('reports a port that is already in use', async () => {
  server = await serve({ port: 0 });
  await expect(serve({ port: server.port })).rejects.toThrow('EADDRINUSE');
});
