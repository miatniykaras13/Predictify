const MAX_NODE_TIMER_DELAY_MS = 2_147_483_647;

const positiveInt = (
  name: string,
  fallback: number,
  max = Number.MAX_SAFE_INTEGER,
): number => {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0 || value > max)
    throw new Error(`${name} must be an integer between 1 and ${max}`);
  return value;
};

export function settlementConfig() {
  return {
    intervalMs: positiveInt(
      'SETTLEMENT_POLL_MS',
      10_000,
      MAX_NODE_TIMER_DELAY_MS,
    ),
    batchSize: positiveInt('SETTLEMENT_BATCH_SIZE', 500),
  };
}
