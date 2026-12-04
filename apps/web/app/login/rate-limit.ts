const WINDOW_MS = 15 * 60_000;
const MAX_CLIENTS = 10_000;

export function attemptLimiter(limit: number, now = Date.now) {
  const attempts = new Map<string, { count: number; until: number }>();
  let sweepAt = 0;
  return {
    take(client: string) {
      const time = now();
      if (time >= sweepAt) {
        for (const [key, record] of attempts) if (record.until <= time) attempts.delete(key);
        sweepAt = time + 60_000;
      }
      const record = attempts.get(client);
      if (record && record.until > time) {
        if (record.count >= limit) return false;
        record.count++;
        return true;
      }
      if (attempts.size >= MAX_CLIENTS) return false;
      attempts.set(client, { count: 1, until: time + WINDOW_MS });
      return true;
    },
    clear(client: string) {
      attempts.delete(client);
    },
  };
}

export const loginAttempts = attemptLimiter(10);
