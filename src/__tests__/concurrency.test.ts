// mapWithConcurrency: the ceiling is real (never more than `limit` tasks in
// flight), every item runs exactly once in input order, results land in
// order, and a rejection propagates. Counted with real timers, no doubles.
import { describe, it, expect } from 'vitest';
import { mapWithConcurrency } from '../lib/concurrency';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('mapWithConcurrency', () => {
  it('never exceeds the limit', async () => {
    let inFlight = 0, peak = 0;
    await mapWithConcurrency(Array.from({ length: 40 }, (_, i) => i), 6, async (i) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await sleep(i % 3);
      inFlight--;
      return i;
    });
    expect(peak).toBe(6);
  });

  it('runs every item once and keeps input order in the results', async () => {
    const seen: number[] = [];
    const out = await mapWithConcurrency([3, 1, 2], 2, async (n) => { seen.push(n); await sleep(3 - n); return n * 10; });
    expect(out).toEqual([30, 10, 20]);
    expect([...seen].sort()).toEqual([1, 2, 3]);
  });

  it('handles an empty list and a limit larger than the list', async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
    expect(await mapWithConcurrency([1, 2], 100, async (n) => n)).toEqual([1, 2]);
  });

  it('propagates a rejection', async () => {
    await expect(mapWithConcurrency([1, 2, 3], 2, async (n) => { if (n === 2) throw new Error('boom'); return n; })).rejects.toThrow('boom');
  });

  it('rejects a non-positive limit instead of hanging', async () => {
    await expect(mapWithConcurrency([1], 0, async (n) => n)).rejects.toThrow(/positive integer/);
  });
});
