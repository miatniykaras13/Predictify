import { randomBytes } from 'node:crypto';
export function testConfig() {
  return {
    origin: 'http://localhost:5173',
    access: randomBytes(32),
    refresh: randomBytes(32),
    code: randomBytes(32),
    async send() {},
  };
}
