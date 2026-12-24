import multipart from '@fastify/multipart';
import { requestCode, reset, change } from '../auth/recovery.js';
import { requireActor, getOptionalActor } from '../auth/sessions.js';
import {
  upload,
  discard,
  avatarUrl,
  schedule,
  checkUpload,
} from '../auth/avatars.js';
import type { FastifyRequest } from 'fastify';
import type { Prisma, User } from '../../generated/prisma/client.js';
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
  await app.register(multipart);
  schedule(app);
  const recovery = '/users/password/recovery';
  app.post(recovery, async (req, reply) => {
    const { email } = address.parse(req.body);
    await limit('recover', req.ip, email);
    const code = await requestCode(config, email);
    if (code)
      void config
        .send(email, code, true)
        .catch(() => app.log.warn('Recovery mail failed'));
    return reply.code(202).send(accepted);
  });
  app.put(recovery, async (req, reply) => {
    const { email, code, newPassword } = verification
      .extend({ newPassword: registration.shape.password })
      .parse(req.body);
    await limit('reset', req.ip, email);
    await reset(config, email, code, newPassword);
    return reply.code(204).send();
  });
  const profile = '/users/:id';
  const idOf = (req: FastifyRequest) =>
    z
      .object({ id: z.coerce.number().int().positive().max(2147483647) })
      .parse(req.params).id;
  async function view(user: User, own = true) {
    const { id, displayName, email, role, avatarKey } = user;
    return {
      id,
      displayName,
      avatarUrl: await avatarUrl(avatarKey),
      ...(own
        ? {
            email,
            role,
            categoryIds:
              role === 'moderator'
                ? (
                    await prisma.moderatorCategory.findMany({
                      where: { userId: id },
                      orderBy: { categoryId: 'asc' },
                    })
                  ).map((a) => a.categoryId)
                : [],
          }
        : {}),
    };
  }
  async function owner(req: FastifyRequest, db?: Prisma.TransactionClient) {
    const id = idOf(req);
    if (db)
      await db.$executeRaw`SELECT 1 FROM app.users WHERE id=${id} FOR UPDATE`;
    const actor = await requireActor(req, db);
    if (actor.userId !== id)
      throw new AuthError(
        403,
        'FORBIDDEN',
        'Можно изменить только свой профиль.',
      );
    return actor;
  }
  app.get(profile, async (req) => {
    const id = idOf(req);
    const actor = await getOptionalActor(req);
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) throw new AuthError(404, 'NOT_FOUND', 'Пользователь не найден.');
    return view(user, id === actor?.userId);
  });
  app.patch(profile, async (req) => {
    const data = registration.pick({ displayName: true }).parse(req.body);
    try {
      const user = await prisma.$transaction(async (db) => {
        const { userId: id } = await owner(req, db);
        return db.user.update({ where: { id }, data });
      });
      return view(user);
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'P2002')
        throw new AuthError(
          409,
          'DISPLAY_NAME_ALREADY_EXISTS',
          'Публичное имя занято.',
        );
      throw e;
    }
  });
  app.patch(profile + '/password', async (req, reply) => {
    const { currentPassword, newPassword } = z
      .strictObject({
        currentPassword: login.shape.password,
        newPassword: registration.shape.password,
      })
      .parse(req.body);
    await owner(req);
    await limit('login', req.ip, 'password:' + idOf(req));
    await prisma.$transaction(async (db) => {
      const { userId: id, sessionId } = await owner(req, db);
      const user = await db.user.findUniqueOrThrow({ where: { id } });
      if (!(await argon2.verify(user.passwordHash, currentPassword)))
        throw new AuthError(
          400,
          'INVALID_CURRENT_PASSWORD',
          'Текущий пароль неверен.',
        );
      if (currentPassword === newPassword)
        throw new AuthError(
          400,
          'VALIDATION_ERROR',
          'Новый пароль должен отличаться от текущего.',
        );
      await change(db, id, newPassword, sessionId);
    });
    return reply.code(204).send();
  });
  async function replace(req: FastifyRequest, avatarKey: string | null) {
    const { before, user } = await prisma.$transaction(async (db) => {
      const { userId: id } = await owner(req, db);
      if (avatarKey) await checkUpload(db, avatarKey);
      const before = await db.user.findUniqueOrThrow({ where: { id } });
      const user = await db.user.update({ where: { id }, data: { avatarKey } });
      return { before, user };
    });
    if (before.avatarKey)
      await discard(before.avatarKey).catch(() =>
        app.log.warn('Avatar cleanup deferred'),
      );
    return user;
  }
  app.put(profile + '/avatar', async (req) => {
    await owner(req);
    const key = await upload(req);
    const user = await replace(req, key).catch(async (e) => {
      await discard(key).catch(() => app.log.warn('Avatar cleanup deferred'));
      throw e;
    });
    return view(user);
  });
  app.delete(profile + '/avatar', async (req, reply) => {
    await replace(req, null);
    return reply.code(204).send();
  });
}
