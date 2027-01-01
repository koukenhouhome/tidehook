import { expect, it } from 'vitest';
import { parseRoomCode } from '../src/room-code.ts';

it.each(['PPU47Z', 'ppu47z', ' PPU 47Z\n', 'ＰＰＵ４７Ｚ', 'ｐｐｕ　４７ｚ'])(
  'reads %j',
  (input) => {
    expect(parseRoomCode(input)).toBe('PPU47Z');
  },
);

it.each(['', 'PPU47', 'PPU47ZZ', 'PPU470', 'PPU47I', 'あいうえおか'])('rejects %j', (input) => {
  expect(parseRoomCode(input)).toBeUndefined();
});
