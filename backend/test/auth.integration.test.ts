import { randomUUID } from 'node:crypto';
import { describe, it, expect, afterAll } from 'vitest';
import { SignJWT, decodeJwt } from 'jose';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { requireActor } from '../src/auth/sessions.js';
import { testConfig } from './config.js';

describe.runIf(process.env.AUTH_INTEGRATION === '1')(
  'accounts on migrated test database',
  () => {
    const codes = new Map<string, string>();
    const config = {
      ...testConfig(),
      async send(email: string, code: string) {
        codes.set(email, code);
      },
    };
    const app = buildApp(config);
    app.get('/private', async (req) => requireActor(req));
    afterAll(async () => {
      await app.close();
      await prisma.$disconnect();
    });
    function account() {
      const displayName = randomUUID();
      const email = displayName + '@example.com';
      const data = { displayName, email, password: ' пароль1 ' };
      const ip = 'fd00:' + displayName.slice(0, 4) + '::1';
      function post(url: string, payload: object) {
        return app.inject({
          method: 'POST',
          url: '/api/' + url,
          payload,
          remoteAddress: ip,
        });
      }
      return {
        email,
        data,
        post,
        register: () => post('users', data),
        resend: () => post('users/email/verification', { email }),
        confirm: (code = codes.get(email)) =>
          app.inject({
            method: 'PUT',
            url: '/api/users/email/verification',
            payload: { email, code },
            remoteAddress: ip,
          }),
        login: (password = data.password) =>
          post('auth/access', { email, password }),
      };
    }
    function refresh(
      refreshToken: string,
      method: 'POST' | 'DELETE' = 'POST',
      origin = config.origin,
    ) {
      return app.inject({
        method,
        url: '/api/auth/refresh',
        cookies: { refreshToken },
        headers: { origin },
      });
    }
    function actor(token: string) {
      return app.inject({
        method: 'GET',
        url: '/private',
        headers: { authorization: 'Bearer ' + token },
      });
    }
    it('reports readiness after migration', async () => {
      const result = await app.inject({ method: 'GET', url: '/api/ready' });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toEqual({ status: 'ready', database: 'up' });
    });
    it('rejects unknown fields and weak passwords, normalizes email and creates one user on confirmation', async () => {
      const a = account();
      for (const extra of [
        { role: 'admin' },
        { balance: 10 },
        { categoryIds: [1] },
        { password: 'abcdefgh' },
        { displayName: ' a ' },
      ]) {
        expect(
          (await a.post('users', { ...a.data, ...extra })).statusCode,
        ).toBe(400);
      }
      const result = await a.post('users', {
        ...a.data,
        email: ' ' + a.email.toUpperCase() + ' ',
      });
      expect(result.json()).toEqual({ message: 'Запрос принят' });
      expect((await a.login()).statusCode).toBe(401);
      const responses = await Promise.all([a.confirm(), a.confirm()]);
      expect(responses.map((r) => r.statusCode).sort()).toEqual([201, 400]);
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: a.email },
      });
      expect(user.role).toBe('user');
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect((await a.register()).json().error).toBe('EMAIL_ALREADY_EXISTS');
      expect(
        (await a.post('users', { ...a.data, email: account().email })).json()
          .error,
      ).toBe('DISPLAY_NAME_ALREADY_EXISTS');
      expect((await a.login(a.data.password.trim())).statusCode).toBe(401);
      expect((await a.login()).statusCode).toBe(200);
    });
    it('persists five failures, replaces codes, enforces cooldown and expiry', async () => {
      const a = account();
      await a.register();
      const old = codes.get(a.email)!;
      expect((await a.resend()).headers['retry-after']).toBeTruthy();
      for (let i = 0; i < 5; i++)
        expect(
          (await a.confirm(old === '000000' ? '111111' : '000000')).statusCode,
        ).toBe(400);
      expect((await a.confirm()).statusCode).toBe(400);
      await prisma.registrationRequest.updateMany({
        where: { email: a.email },
        data: { sentAt: new Date(Date.now() - 61000) },
      });
      expect((await a.resend()).statusCode).toBe(202);
      expect(codes.get(a.email)).not.toBe(old);
      expect((await a.confirm(old)).statusCode).toBe(400);
      await prisma.registrationRequest.update({
        where: { email: a.email },
        data: { expiresAt: new Date() },
      });
      expect((await a.confirm()).statusCode).toBe(400);
    });
    it('shares the hourly address quota across submissions and resends', async () => {
      const a = account();
      for (let i = 0; i < 5; i++) {
        await prisma.registrationRequest.updateMany({
          where: { email: a.email },
          data: { sentAt: new Date(Date.now() - 61000) },
        });
        expect((await (i ? a.resend() : a.register())).statusCode).toBe(202);
      }
      expect(
        Number((await a.register()).headers['retry-after']),
      ).toBeGreaterThan(60);
    });
    it('handles a name taken between submission and confirmation', async () => {
      const a = account(),
        b = account();
      b.data.displayName = a.data.displayName;
      await Promise.all([a.register(), b.register()]);
      const results = await Promise.all([a.confirm(), b.confirm()]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.statusCode === 409)?.json().error).toBe(
        'DISPLAY_NAME_ALREADY_EXISTS',
      );
    });
    it('revokes a session on concurrent refresh replay', async () => {
      const a = account();
      await a.register();
      const token = (await a.confirm()).cookies[0]!.value;
      const results = await Promise.all([refresh(token), refresh(token)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 401]);
      const access = results
        .find((r) => r.statusCode === 200)!
        .json().accessToken;
      expect((await actor(access)).statusCode).toBe(401);
    });
    it('rotates once, rejects replay and immediately revokes only the affected session', async () => {
      const a = account();
      await a.register();
      const first = await a.confirm();
      const token = first.cookies[0]!.value;
      expect(first.cookies[0]).toMatchObject({
        httpOnly: true,
        path: '/api/auth/refresh',
        sameSite: 'Strict',
      });
      expect(first.headers['cache-control']).toBe('no-store');
      expect((await actor(first.json().accessToken)).json().userId).toBe(
        first.json().userId,
      );
      expect(
        (await refresh(token, 'POST', 'https://foreign.example')).statusCode,
      ).toBe(403);
      const second = await refresh(token);
      expect(second.statusCode).toBe(200);
      const other = await a.login();
      expect((await refresh(token)).statusCode).toBe(401);
      expect((await refresh(second.cookies[0]!.value)).statusCode).toBe(401);
      expect((await actor(second.json().accessToken)).statusCode).toBe(401);
      expect((await actor(other.json().accessToken)).statusCode).toBe(200);
      for (let i = 0; i < 2; i++)
        expect(
          (await refresh(other.cookies[0]!.value, 'DELETE')).statusCode,
        ).toBe(204);
      expect((await actor(other.json().accessToken)).statusCode).toBe(401);
    });
    it('rejects expired JWTs and expired database sessions', async () => {
      const a = account();
      await a.register();
      const result = await a.confirm();
      const { accessToken, userId } = result.json();
      const token = result.cookies[0]!.value;
      async function expired(value: string, key: Buffer) {
        return new SignJWT(decodeJwt(value))
          .setProtectedHeader({ alg: 'HS256' })
          .setExpirationTime(1)
          .sign(key);
      }
      expect(
        (await actor(await expired(accessToken, config.access))).statusCode,
      ).toBe(401);
      expect(
        (await refresh(await expired(token, config.refresh))).statusCode,
      ).toBe(401);
      await prisma.session.updateMany({
        where: { userId },
        data: { expiresAt: new Date() },
      });
      expect((await actor(accessToken)).statusCode).toBe(401);
      expect((await refresh(token)).statusCode).toBe(401);
    });
  },
);
