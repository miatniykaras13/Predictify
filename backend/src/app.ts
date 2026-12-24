import { moderatorRoutes } from './routes/moderators.js';
import Fastify from 'fastify';
import sensible from '@fastify/sensible';
import { healthRoutes } from './routes/health.js';
import { forecastRoutes } from './routes/forecasts.js';
import cookie from '@fastify/cookie';
import { ZodError } from 'zod';
import { authConfig } from './auth/config.js';
import { authRoutes } from './routes/auth.js';
import { categoryRoutes } from './routes/categories.js';
import { eventRoutes } from './routes/events.js';
import { outcomeRoutes } from './routes/outcomes.js';
import { resultRoutes } from './routes/results.js';
import { leaderboardRoutes } from './routes/leaderboard.js';
import { cabinetRoutes } from './routes/cabinet.js';
import { HttpError } from './http/errors.js';

export function buildApp(config = authConfig()) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
    ajv: { customOptions: { removeAdditional: false } },
  });
  app.decorate('auth', config);
  app.register(sensible);
  app.register(cookie);
  app.register(healthRoutes, { prefix: '/api' });
  app.register(moderatorRoutes, { prefix: '/api' });
  app.register(authRoutes, { prefix: '/api' });
  app.register(categoryRoutes, { prefix: '/api' });
  app.register(eventRoutes, { prefix: '/api' });
  app.register(forecastRoutes, { prefix: '/api' });
  app.register(outcomeRoutes, { prefix: '/api' });
  app.register(resultRoutes, { prefix: '/api' });
  app.register(leaderboardRoutes, { prefix: '/api' });
  app.register(cabinetRoutes, { prefix: '/api' });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      if (error.retryAfter) reply.header('Retry-After', error.retryAfter);
      return reply
        .code(error.statusCode)
        .send({ error: error.code, message: error.message });
    }
    if (
      error instanceof ZodError ||
      (error instanceof Error &&
        'statusCode' in error &&
        error.statusCode === 400)
    )
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Проверьте данные запроса.',
      });
    if (
      error instanceof Error &&
      'statusCode' in error &&
      typeof error.statusCode === 'number' &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    )
      return reply
        .code(error.statusCode)
        .send({ error: 'REQUEST_ERROR', message: 'Запрос отклонён.' });
    request.log.error('Unhandled request error');
    return reply.code(500).send({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
    });
  });
  return app;
}
