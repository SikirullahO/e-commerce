/**
 * A per-person limit on assistant messages (each one costs model tokens), on
 * top of the gateway's general limit and the daily spending caps. Kept in
 * memory: with several agent-service instances each enforces its own share,
 * and the daily caps (in the database) still hold overall.
 */
export const createRateLimiter = (options: { max: number; windowMs: number; now?: () => number }) => {
  const now = options.now ?? Date.now;
  const hits = new Map<string, number[]>();

  return {
    /** Records a hit if allowed; otherwise returns the seconds until one is. */
    take(key: string): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
      const time = now();
      const recent = (hits.get(key) ?? []).filter((at) => at > time - options.windowMs);
      if (recent.length >= options.max) {
        hits.set(key, recent);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + options.windowMs - time) / 1000)) };
      }
      recent.push(time);
      hits.set(key, recent);
      // Forget people who have gone quiet, so the map does not grow forever.
      if (hits.size > 10_000) {
        for (const [k, times] of hits) if (times.every((at) => at <= time - options.windowMs)) hits.delete(k);
      }
      return { allowed: true };
    },
  };
};
