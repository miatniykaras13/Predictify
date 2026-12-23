const positiveInt = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0)
    throw new Error(`${name} must be a positive integer`);
  return value;
};

export function settlementConfig() {
  return {
    intervalMs: positiveInt('SETTLEMENT_POLL_MS', 10_000),
    batchSize: positiveInt('SETTLEMENT_BATCH_SIZE', 500),
  };
}
