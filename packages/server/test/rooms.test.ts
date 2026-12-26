import { expect, it } from 'vitest';
import { decodeServer, type ServerMessage } from '@tidehook/protocol';
import { RoomDirectory } from '../src/index.ts';
function seat(m: ServerMessage) {
  if (m.type !== 'seat') throw Error('expected a seat');
  expect(decodeServer(JSON.stringify(m))).toEqual({ ok: true, message: m });
  return m;
}
it('allocates the last seat once under concurrent requests', async () => {
  const rooms = new RoomDirectory();
  const host = seat(rooms.create('a'));
  const results = await Promise.all(
    ['b', 'c'].map((source) => Promise.resolve().then(() => rooms.join(source, host.code))),
  );
  const guest = seat(results.find((r) => r.type === 'seat')!);
  expect(guest.seat).toBe(1);
  expect(guest.code).toBe(host.code);
  expect(guest.token).not.toBe(host.token);
  expect(results.filter((r) => r.type === 'error')).toEqual([
    expect.objectContaining({ reason: 'ROOM_FULL' }),
  ]);
  expect(rooms.occupied(host.code)).toEqual([true, true]);
});
it('expires empty rooms exactly five minutes after the final leave', () => {
  let t = 0;
  const rooms = new RoomDirectory(() => t);
  const a = seat(rooms.create('a'));
  const b = seat(rooms.join('b', a.code));
  expect(rooms.leave(a)).toBe(true);
  t = 400000;
  expect(rooms.occupied(a.code)).toEqual([false, true]);
  expect(rooms.leave(b)).toBe(true);
  t += 299999;
  expect(rooms.leave(b)).toBe(false);
  expect(rooms.occupied(a.code)).toEqual([false, false]);
  t++;
  expect(rooms.join('c', a.code)).toMatchObject({ reason: 'ROOM_GONE' });
  expect(rooms.occupied(a.code)).toBeUndefined();
});
it('does not let a stale ticket release a replacement or extend the old timer', () => {
  let t = 0;
  const rooms = new RoomDirectory(() => t);
  const a = seat(rooms.create('a'));
  rooms.leave(a);
  t = 290000;
  const b = seat(rooms.join('b', a.code));
  expect(b.seat).toBe(a.seat);
  expect(rooms.leave(a)).toBe(false);
  expect(rooms.leave({ ...b, token: b.code })).toBe(false);
  t += 300000;
  expect(rooms.occupied(a.code)).toEqual([true, false]);
});
it('throttles creation and guesses independently, then restores quotas', () => {
  let t = 0;
  const rooms = new RoomDirectory(() => t);
  for (let i = 0; i < 3; i++) seat(rooms.create('a'));
  expect(rooms.create('a')).toMatchObject({ reason: 'RATE_LIMITED' });
  for (let i = 0; i < 12; i++)
    expect(rooms.join('a', 'invalid')).toMatchObject({ reason: 'ROOM_GONE' });
  expect(rooms.join('a', 'invalid')).toMatchObject({ reason: 'RATE_LIMITED' });
  seat(rooms.create('b'));
  t = 60000;
  seat(rooms.create('a'));
});
it('enforces the pilot cap without displacing existing rooms', () => {
  let t = 0;
  const rooms = new RoomDirectory(() => t);
  const hosts = Array.from({ length: 10 }, (_, i) => seat(rooms.create(String(i))));
  expect(new Set(hosts.map((h) => h.code)).size).toBe(10);
  expect(rooms.create('new')).toMatchObject({ reason: 'BUSY' });
  rooms.leave(hosts[0]!);
  t = 300000;
  rooms.sweep();
  seat(rooms.create('new'));
  seat(rooms.join('other', hosts[1]!.code));
});
it('reclaims expired source windows without resetting newer limits', () => {
  let t = 0;
  const rooms = new RoomDirectory(() => t);
  for (let i = 0; i < 12; i++) rooms.join('old', 'missing');
  t = 1000;
  for (let i = 0; i < 12; i++) rooms.join('new', 'missing');
  t = 60000;
  expect(rooms.join('old', 'missing')).toMatchObject({ reason: 'ROOM_GONE' });
  expect(rooms.join('new', 'missing')).toMatchObject({ reason: 'RATE_LIMITED' });
});
