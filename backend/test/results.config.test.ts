import { afterEach, describe, expect, it, vi } from 'vitest';
import { settlementConfig } from '../src/modules/results/config.js';

afterEach(() => vi.unstubAllEnvs());

describe('settlementConfig', () => {
  it('использует настройки по умолчанию', () => {
    vi.stubEnv('SETTLEMENT_POLL_MS', undefined);
    vi.stubEnv('SETTLEMENT_BATCH_SIZE', undefined);

    expect(settlementConfig()).toEqual({ intervalMs: 10_000, batchSize: 500 });
  });

  it('отклоняет интервал, который Node.js сократит до 1 мс', () => {
    vi.stubEnv('SETTLEMENT_POLL_MS', '2147483648');

    expect(settlementConfig).toThrow('SETTLEMENT_POLL_MS');
  });

  it('отклоняет размер порции вне диапазона безопасных целых', () => {
    vi.stubEnv('SETTLEMENT_POLL_MS', undefined);
    vi.stubEnv('SETTLEMENT_BATCH_SIZE', '9007199254740992');

    expect(settlementConfig).toThrow('SETTLEMENT_BATCH_SIZE');
  });
});
