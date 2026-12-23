import { buildApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db/prisma.js';
import { closeExpiredEvents } from './events/closing.js';

const app = buildApp();

const closeExpired = () => {
  void closeExpiredEvents().catch((error: unknown) => {
    app.log.error({ error }, 'automatic event closing failed');
  });
};
const closingTimer = setInterval(closeExpired, 10_000);
closingTimer.unref();

const shutdown = async (signal: string) => {
  clearInterval(closingTimer);
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  closeExpired();
  await app.listen({ host: env.host, port: env.port });
} catch (error) {
  app.log.error({ error }, 'server failed to start');
  await prisma.$disconnect();
  process.exit(1);
}
