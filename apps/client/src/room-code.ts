import { CODE_ALPHABET } from '@tidehook/protocol';

/**
 * Read a typed or pasted room code. Phone keyboards in Japanese or Chinese mode produce
 * full-width characters, which NFKC folds to the plain ones.
 */
export function parseRoomCode(input: string): string | undefined {
  const code = input.normalize('NFKC').replace(/\s/g, '').toUpperCase();
  return code.length === 6 && [...code].every((letter) => CODE_ALPHABET.includes(letter))
    ? code
    : undefined;
}
