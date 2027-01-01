import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { createLocalVoyage, initLevel, type LocalRoundAction } from '@tidehook/core';
import { decodeServer, type ClientMessage, type ServerMessage } from '@tidehook/protocol';
import { COUNTDOWN_MS, HOLD_MS, Lobby } from '../src/index.ts';

const version = 1;
const frameMs = 1000 / 60;
type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
type Input = [frame: number, player: 0 | 1];
/** One gold round for each of the ten levels, shared with the same-screen voyage. */
const fixtures: readonly Input[][] = JSON.parse(
  readFileSync(new URL('../../core/test/fixtures/voyage-inputs.json', import.meta.url), 'utf8'),
);

let time: number;
let lobby: Lobby;
beforeEach(() => {
  time = 1000;
  lobby = new Lobby(() => time);
});

function connect() {
  const inbox: ServerMessage[] = [];
  const session = lobby.connect('test', {
    send(message) {
      if (message.type !== 'delta') {
        expect(decodeServer(JSON.stringify(message))).toEqual({ ok: true, message });
      }
      inbox.push(message);
    },
    close() {},
  });
  const all = <T extends ServerMessage['type']>(type: T) =>
    inbox.filter((message): message is Of<T> => message.type === type);
  return {
    session,
    all,
    last: <T extends ServerMessage['type']>(type: T) => all(type).at(-1),
    say: (message: ClientMessage) => session.receive(JSON.stringify(message)),
  };
}
type Player = ReturnType<typeof connect>;
type Players = [Player, Player];

function pair(): Players {
  const host = connect();
  host.say({ version, type: 'create' });
  const guest = connect();
  guest.say({ version, type: 'join', code: host.last('seat')!.code });
  return [host, guest];
}
const configure = (player: Player, length: 3 | 10) =>
  player.say({ version, type: 'configure', length });

/** Get both players ready and play one round with these inputs. */
function play(players: Players, inputs: readonly Input[]) {
  for (const player of players) player.say({ version, type: 'ready', ready: true });
  const { round, startsAt } = players[0].last('start')!;
  const seqs = [0, 0];
  const until = (target: number) => {
    while (time < target) {
      time = Math.min(target, time + 16);
      lobby.advance();
    }
  };
  for (const [frame, seat] of inputs) {
    until(startsAt + (frame + 0.5) * frameMs);
    const seq = ++seqs[seat]!;
    players[seat].say({ version, type: 'fire', round, seq, serverTime: time });
  }
  const ended = () => players[0].last('snapshot')!.state.mode === 'done';
  while (!ended()) until(time + 100);
}

it.each([3, 10] as const)('plays the same %i-level voyage as the same screen', (length) => {
  const local = createLocalVoyage(length);
  for (let level = 1; level <= length; level++) {
    let next = 0;
    const inputs = fixtures[level - 1]!;
    for (let frame = 0; local.game.mode !== 'done'; frame++) {
      const actions: LocalRoundAction[] = frame === 0 ? [{ type: 'start' }] : [];
      while (inputs[next]?.[0] === frame) {
        actions.push({ type: 'fire', player: inputs[next++]![1] });
      }
      local.advance(actions);
    }
    if (level < length) local.advance([{ type: 'start' }]);
  }

  const players = pair();
  configure(players[0], length);
  const tools = new Set<string>();
  for (let level = 1; level <= length; level++) {
    expect(players[0].last('voyage')).toMatchObject({ length, level, finished: false });
    play(players, fixtures[level - 1]!);
    for (const player of players) expect(player.last('start')!.level).toBe(level);
    const first = players[1].all('snapshot').findLast(({ tick }) => tick === 0)!;
    expect(first.state.items).toEqual(initLevel(level).items);
    for (const { k } of first.state.items) tools.add(k);
  }
  for (const player of players) {
    const voyage = player.last('voyage')!;
    expect(voyage.finished).toBe(true);
    expect(voyage.results.map(({ level, ...rest }) => ({ levelId: level, ...rest }))).toEqual(
      local.results,
    );
    expect(voyage.results.every(({ medal }) => medal === 'gold')).toBe(true);
  }
  expect(tools).toContain('ring');
  expect(tools).toContain('drill');

  // Getting ready again begins a new voyage of the same length.
  play(players, []);
  expect(players[0].last('start')!.level).toBe(1);
  expect(players[0].last('voyage')).toMatchObject({ length, level: 1, results: [] });
});

it('repeats a level below the quota and never counts a round twice', () => {
  const players = pair();
  play(players, []);
  expect(players[1].last('voyage')).toMatchObject({ level: 1, results: [] });
  play(players, fixtures[0]!);
  const { results, level } = players[1].last('voyage')!;
  expect(level).toBe(2);
  expect(results).toHaveLength(1);
  // More ticks and one-sided readiness change nothing.
  for (let i = 0; i < 50; i++) {
    time += 100;
    lobby.advance();
  }
  players[0].say({ version, type: 'ready', ready: true });
  expect(players[1].last('voyage')).toMatchObject({ level: 2, results });
  expect(players[1].all('start')).toHaveLength(2);
});

it('keeps the progress for a player who reconnects between two levels', () => {
  const players = pair();
  play(players, fixtures[0]!);
  const before = players[0].last('voyage')!;
  const { code, token } = players[1].last('seat')!;
  players[1].session.disconnect();
  time += HOLD_MS - 1000;
  lobby.advance();
  const back = connect();
  back.say({ version, type: 'resume', code, token });
  expect(back.last('voyage')).toEqual(before);
  play([players[0], back], fixtures[1]!);
  expect(back.last('voyage')).toEqual(players[0].last('voyage'));
  expect(back.last('voyage')).toMatchObject({ level: 3, results: [{ level: 1 }, { level: 2 }] });
});

it('lets only the left player choose the length, and only when nothing would be lost', () => {
  const [host, guest] = pair();
  expect(guest.last('voyage')).toMatchObject({ length: 3, level: 1 });
  configure(guest, 10);
  expect(guest.last('error')).toMatchObject({ reason: 'INVALID_STATE' });
  guest.say({ version, type: 'ready', ready: true });
  configure(host, 10);
  expect(guest.last('voyage')).toMatchObject({ length: 10 });
  expect(guest.last('lobby')).toMatchObject({ ready: [false, false] });

  const count = guest.all('voyage').length;
  configure(host, 10);
  expect(guest.all('voyage')).toHaveLength(count);

  for (const player of [host, guest]) player.say({ version, type: 'ready', ready: true });
  configure(host, 3);
  expect(host.last('error')).toMatchObject({ reason: 'INVALID_STATE' });
  time += COUNTDOWN_MS + 100_000;
  lobby.advance();
  play([host, guest], fixtures[0]!);
  configure(host, 3);
  expect(host.last('voyage')).toMatchObject({ length: 10, level: 2 });
});

it('starts over with a new partner', () => {
  const players = pair();
  configure(players[0], 10);
  play(players, fixtures[0]!);
  players[1].say({ version, type: 'leave' });
  expect(players[0].last('voyage')).toMatchObject({ length: 10, level: 1, results: [] });
  const next = connect();
  next.say({ version, type: 'join', code: players[0].last('seat')!.code });
  expect(next.last('voyage')).toEqual(players[0].last('voyage'));
});
