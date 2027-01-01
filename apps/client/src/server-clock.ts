/** Probes needed before the estimate is trusted enough to get ready. */
export const PROBES_TO_SYNC = 5;
const keep = 8;

/**
 * Estimates the server's clock from ping round trips. The reply was sent somewhere within the
 * round trip, so the midpoint is off by at most half of it: trust the shortest one.
 */
export function createServerClock(now: () => number) {
  let samples: { trip: number; offset: number }[] = [];
  let offset = 0;

  return {
    get synced() {
      return samples.length >= PROBES_TO_SYNC;
    },
    add(sentAt: number, serverTime: number) {
      const receivedAt = now();
      const trip = receivedAt - sentAt;
      if (trip < 0) return;
      samples = [...samples, { trip, offset: serverTime - (sentAt + receivedAt) / 2 }].slice(-keep);
      offset = samples.reduce((best, next) => (next.trip < best.trip ? next : best)).offset;
    },
    /** Distrust old samples, e.g. after the device slept. The last estimate stays usable. */
    reset() {
      samples = [];
    },
    serverNow: () => now() + offset,
  };
}
