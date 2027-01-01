import { z } from 'zod';

export const VERSION = 1;
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const code = z
  .string()
  .length(6)
  .regex(new RegExp('^[' + CODE_ALPHABET + ']+$'));
const token = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/);
const seat = z.literal([0, 1]);
const count = z.int().nonnegative();
const id = z.int().positive();
const seq = id.max(0xffffffff);
const version = z.literal(VERSION);
const base = { version };
const inRound = { version, round: id };
const ready = z.tuple([z.boolean(), z.boolean()]);
const clock = z.number().nonnegative();
const level = z.int().min(1).max(10);
const item = z.strictObject({
  id: count,
  k: z.enum(['ore', 'gold', 'gem', 'rock', 'heart', 'clock', 'lens', 'boost', 'ring', 'drill']),
  x: z.number(),
  y: z.number(),
  r: z.number().positive(),
  state: z.enum(['free', 'wait', 'lift', 'pair', 'gone']),
});
const hook = z.strictObject({
  x: z.number(),
  p: z.number(),
  a: z.number(),
  s: z.enum(['aim', 'out', 'wait', 'back', 'pair']),
  d: clock,
  id: z.int().min(-1),
  hold: clock,
  shots: count,
  hits: count,
  flash: z.string().max(128),
  until: clock,
});
const state = z.strictObject({
  time: clock,
  t: clock,
  score: count,
  guide: z.boolean(),
  fast: clock,
  paired: z.boolean(),
  jointLifts: count.optional(),
  ring: z.literal(true).optional(),
  drill: z.literal(true).optional(),
  joint: z.strictObject({ start: clock, id: count }).optional(),
  mode: z.enum(['ready', 'play', 'closing', 'done']),
  notice: z.string().max(128),
  until: clock,
  hooks: z.tuple([hook, hook]),
  items: z
    .array(item)
    .min(1)
    .max(256)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length),
});
const length = z.literal([3, 10]);
const client = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('create') }),
  z.strictObject({ ...base, type: z.literal('join'), code }),
  z.strictObject({ ...base, type: z.literal('leave') }),
  z.strictObject({ ...base, type: z.literal('resume'), code, token }),
  z.strictObject({ ...base, type: z.literal('configure'), length }),
  z.strictObject({ ...base, type: z.literal('ready'), ready: z.boolean() }),
  z.strictObject({ ...base, type: z.literal('ping'), sentAt: clock }),
  z.strictObject({ ...inRound, type: z.literal('fire'), seq, serverTime: clock }),
  z.strictObject({ ...inRound, type: z.literal('resync') }),
]);
const reason = z.enum([
  'INVALID_MESSAGE',
  'UNSUPPORTED_VERSION',
  'ROOM_FULL',
  'ROOM_GONE',
  'SEAT_EXPIRED',
  'RATE_LIMITED',
  'BUSY',
  'INVALID_STATE',
  'STALE_INPUT',
]);
const server = z
  .discriminatedUnion('type', [
    z.strictObject({ ...base, type: z.literal('seat'), seat, code, token }),
    z.strictObject({ ...base, type: z.literal('lobby'), occupied: ready, ready }),
    // Whose connection is up. Unlike `lobby`, this also arrives during a round and does not end it.
    z.strictObject({ ...base, type: z.literal('presence'), online: ready }),
    // `level` is the one to play next; after the last it stays there and `finished` is true.
    z.strictObject({
      ...base,
      type: z.literal('voyage'),
      length,
      level,
      finished: z.boolean(),
      results: z
        .array(
          z.strictObject({
            level,
            score: count,
            goal: id,
            medal: z.enum(['bronze', 'silver', 'gold']),
            jointLifts: count,
          }),
        )
        .max(10),
    }),
    z.strictObject({ ...base, type: z.literal('pong'), sentAt: clock, serverTime: clock }),
    z.strictObject({
      ...inRound,
      type: z.literal('start'),
      level,
      layout: id,
      goal: id,
      phases: z.tuple([z.number(), z.number()]),
      speed: z.literal([0.8, 1, 1.2]),
      startsAt: clock,
    }),
    z.strictObject({ ...inRound, type: z.literal('snapshot'), tick: count, state }),
    z.strictObject({
      ...inRound,
      type: z.literal('delta'),
      from: count,
      tick: count,
      // Omission preserves a field. Null removes an optional property from the baseline.
      changes: state
        .partial()
        .extend({
          ring: state.shape.ring.nullable(),
          drill: state.shape.drill.nullable(),
          joint: state.shape.joint.nullable(),
          jointLifts: state.shape.jointLifts.nullable(),
        })
        .refine((v) => Object.keys(v).length > 0),
    }),
    z.strictObject({
      ...inRound,
      type: z.literal('event'),
      eventId: id,
      kind: z.enum(['fire', 'hit', 'joint', 'score', 'end']),
      tick: count,
      seat: seat.optional(),
      item: count.optional(),
    }),
    z.strictObject({ ...base, type: z.literal('error'), reason, supported: version }),
  ])
  .refine((m) => m.type !== 'delta' || m.tick > m.from);
export type ClientMessage = z.infer<typeof client>;
export type ServerMessage = z.infer<typeof server>;
export type ErrorReason = z.infer<typeof reason>;
export type Result<T> =
  { ok: true; message: T } | { ok: false; reason: 'INVALID_MESSAGE' | 'UNSUPPORTED_VERSION' };

// Validate before dispatch. Sequence freshness and room ownership require session state.
function decode<T>(schema: z.ZodType<T>, wire: string): Result<T> {
  const invalid = { ok: false, reason: 'INVALID_MESSAGE' } as const;
  if (wire.length > 65536) return invalid;
  let value: unknown;
  try {
    value = JSON.parse(wire);
  } catch {
    return invalid;
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('version' in value) ||
    !Number.isSafeInteger(value.version)
  )
    return invalid;
  if (value.version !== VERSION) return { ok: false, reason: 'UNSUPPORTED_VERSION' };
  const result = schema.safeParse(value);
  return result.success ? { ok: true, message: result.data } : invalid;
}
export function decodeClient(wire: string): Result<ClientMessage> {
  return decode(client, wire);
}
export function decodeServer(wire: string): Result<ServerMessage> {
  return decode(server, wire);
}
