import { testConfig } from './config.js';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('health endpoints', () => {
  it('returns healthy status', async () => {
    const app = buildApp(testConfig());
    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});
