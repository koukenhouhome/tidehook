// npm run measure:latency [-- <rounds>]
// Prints how often a shot catches what the player aimed at, for each network delay, with and
// without the rewind of late shots (#64). The same number of rounds always gives the same table.
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { measure, type Conditions } from './latency.ts';

if (isMainThread) {
  const rounds = Number(process.argv[2] ?? 200);
  if (!Number.isInteger(rounds) || rounds < 1) throw Error('Expected a number of rounds');
  const all: Conditions[] = [
    // Without delay, for what is left when the partner takes the item first.
    { trip: 0, jitter: 0, maxRewindMs: 0, rounds },
    ...[40, 100, 180].flatMap((trip) =>
      [0, 100].map((maxRewindMs) => ({ trip, jitter: 30, maxRewindMs, rounds })),
    ),
  ];
  const results: ReturnType<typeof measure>[] = [];
  let next = 0;
  const work = async () => {
    for (let i = next++; i < all.length; i = next++) {
      results[i] = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: all[i] });
        worker.once('message', resolve);
        worker.once('error', reject);
      });
    }
  };
  // Leave some of the computer to its owner.
  const workers = Math.max(1, Math.min(all.length, Math.floor(availableParallelism() / 2)));
  await Promise.all(Array.from({ length: workers }, work));
  console.table(results);
} else {
  parentPort!.postMessage(measure(workerData as Conditions));
}
