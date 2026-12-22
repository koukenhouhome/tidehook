export const LOCAL_TICK_RATE = 60;

/** Convert a monotonic clock in milliseconds to a cumulative local tick target. */
export function createFixedStepClock() {
  let elapsedMs = 0;
  let elapsedBeforeSegment = 0;
  let segmentStart: number | undefined;
  let lastTimestamp: number | undefined;

  return {
    get elapsedMs() {
      return elapsedMs;
    },

    update(nowMs: number): number {
      if (!Number.isFinite(nowMs) || (lastTimestamp !== undefined && nowMs < lastTimestamp)) {
        throw new RangeError('Expected a finite, monotonic timestamp in milliseconds');
      }

      segmentStart ??= nowMs;
      lastTimestamp = nowMs;
      elapsedMs = elapsedBeforeSegment + (nowMs - segmentStart);
      return Math.floor((elapsedMs * LOCAL_TICK_RATE) / 1000);
    },

    /** End the current segment. The next update establishes the new time origin. */
    suspend(): void {
      elapsedBeforeSegment = elapsedMs;
      segmentStart = undefined;
    },
  };
}
