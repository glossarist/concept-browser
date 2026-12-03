/**
 * `Promise.all` with a ceiling on how many tasks run at once.
 *
 * An unbounded fan-out is fine for dozens of requests and fatal for
 * thousands: the edition-diff view fetched every referenced concept
 * document at once and, on the 1,312-pair CIE comparison, Chromium
 * refused most of them (`ERR_INSUFFICIENT_RESOURCES`), so pairs that
 * exist could not be diffed. Tasks are started in input order; the
 * first rejection propagates after the in-flight tasks settle, as with
 * `Promise.all`.
 */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`mapWithConcurrency: limit must be a positive integer, got ${limit}`);
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
