import { getLevelInfo, medalFor } from '@tidehook/core';
import { VERSION, type ServerMessage } from '@tidehook/protocol';
import type { Match } from './match.ts';

type Message = Extract<ServerMessage, { type: 'voyage' }>;
export type Length = Message['length'];

/** How far two players have come. The same rules as the same-screen voyage in the core. */
export class Voyage {
  readonly length: Length;
  private level = 1;
  private readonly results: Message['results'] = [];

  constructor(length: Length) {
    this.length = length;
  }

  /** The level to play next. */
  get next() {
    return this.level;
  }
  get finished() {
    return this.results.length === this.length;
  }
  /** Its length can only change while nothing would be lost. */
  get underWay() {
    return this.results.length > 0 && !this.finished;
  }

  /** Call exactly once for each round that was played to its end. */
  settle(match: Match) {
    const { level, score, jointLifts } = match.result;
    if (level !== this.level || this.finished) return;
    const { medals } = getLevelInfo(level);
    const medal = medalFor(medals, score);
    // Below the quota, the same level comes again.
    if (!medal) return;
    this.results.push({ level, score, goal: medals.bronze, medal, jointLifts });
    if (!this.finished) this.level++;
  }

  message(): Message {
    return {
      version: VERSION,
      type: 'voyage',
      length: this.length,
      level: this.level,
      results: [...this.results],
      finished: this.finished,
    };
  }
}
