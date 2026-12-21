import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import argon2 from 'argon2';
import { prisma } from '../db/prisma.js';
import { AuthError, limit } from '../auth/db.js';
import { issue, rotate, unauthenticated } from '../auth/sessions.js';
import { confirm, sendCode } from '../auth/registration.js';

const address = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
const login = address.extend({
  password: z
    .string()
    .min(1)
    .refine((v) => Array.from(v).length <= 128),
});
const registration = login.extend({
  displayName: z
    .string()
    .trim()
    .refine(
      (v) =>
        !v.includes('\0') &&
        Array.from(v).length >= 2 &&
        Array.from(v).length <= 50,
    ),
  password: login.shape.password.refine(
    (v) => Array.from(v).length >= 8 && /\p{L}/u.test(v) && /\d/.test(v),
  ),
});
const verification = address.extend({ code: z.string().regex(/^\d{6}$/) });
const accepted = { message: 'Запрос принят' };

export async function authRoutes(app: FastifyInstance) {
  const config = app.auth;
  const cookie = {
    httpOnly: true,
    secure: config.origin.startsWith('https:'),
    sameSite: 'strict',
    path: '/api/auth/refresh',
  } as const;
  function respond(
    reply: FastifyReply,
    tokens: Awaited<ReturnType<typeof issue>>,
  ) {
    return reply
      .setCookie('refreshToken', tokens.refresh, {
        ...cookie,
        maxAge: 30 * 86400,
      })
      .send(tokens.body);
  }
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (
      (req.headers.origin !== undefined ||
        req.routeOptions.url?.endsWith('/auth/refresh')) &&
      req.headers.origin !== config.origin
    )
      throw new AuthError(403, 'FORBIDDEN', 'Недопустимый источник запроса.');
  });
  app.post('/users', async (req, reply) => {
    const data = registration.parse(req.body);
    await limit('send', req.ip, data.email);
    await sendCode(config, data.email, data);
    return reply.code(202).send(accepted);
  });
  app.post('/users/email/verification', async (req, reply) => {
    const { email } = address.parse(req.body);
    await limit('send', req.ip, email);
    await sendCode(config, email);
    return reply.code(202).send(accepted);
  });
  app.put('/users/email/verification', async (req, reply) => {
    const { email, code } = verification.parse(req.body);
    await limit('verify', req.ip, email);
    return respond(reply.code(201), await confirm(config, email, code));
  });
  app.post('/auth/access', async (req, reply) => {
    const { email, password } = login.parse(req.body);
    await limit('login', req.ip, email);
    const tokens = await prisma.$transaction(async (db) => {
      // Serialize login with password changes.
      await db.$executeRaw`SELECT 1 FROM app.users WHERE email=${email} FOR UPDATE`;
      const user = await db.user.findUnique({
        where: { email },
        select: { id: true, passwordHash: true },
      });
      if (!user || !(await argon2.verify(user.passwordHash, password)))
        throw new AuthError(
          401,
          'INVALID_CREDENTIALS',
          'Проверьте почту и пароль.',
        );
      return issue(db, config, user.id);
    });
    return respond(reply, tokens);
  });
  app.post('/auth/refresh', async (req, reply) => {
    await limit('refresh', req.ip);
    const tokens = await rotate(config, req.cookies.refreshToken);
    if (!tokens) throw unauthenticated();
    return respond(reply, tokens);
  });
  app.delete('/auth/refresh', async (req, reply) => {
    await rotate(config, req.cookies.refreshToken, true);
    return reply.clearCookie('refreshToken', cookie).code(204).send();
  });
}
