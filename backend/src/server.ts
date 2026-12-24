import { buildApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db/prisma.js';
import { closeExpiredEvents } from './events/closing.js';
import { startSettlement } from './modules/results/settlement.js';

const app = buildApp();

let closing: Promise<void> | undefined;
let stopSettlement: (() => Promise<void>) | undefined;
function closeExpired() {
  closing ??= closeExpiredEvents(app.log)
    .catch((err: unknown) => {
      app.log.error({ err }, 'Automatic event closing failed');
    })
    .finally(() => {
      closing = undefined;
    });
}

app.addHook('onClose', async () => {
  clearInterval(closingTimer);
  await Promise.all([closing, stopSettlement?.()]);
  await prisma.$disconnect();
});
const closingTimer = setInterval(closeExpired, 10_000).unref();

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: env.host, port: env.port });
  closeExpired();
  stopSettlement = startSettlement(app.log);
} catch (error) {
  app.log.error({ error }, 'server failed to start');
  await app.close();
  process.exit(1);
}
