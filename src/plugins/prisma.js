import fp from 'fastify-plugin';
import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';

export default fp(
  async (app) => {
    const db = new PrismaClient({
      log: env.NODE_ENV === 'development' ? [{ level: 'warn', emit: 'event' }, { level: 'error', emit: 'event' }] : [{ level: 'error', emit: 'event' }],
    });
    db.$on('warn', (e) => app.log.warn({ prisma: e }, 'prisma warning'));
    db.$on('error', (e) => app.log.error({ prisma: e }, 'prisma error'));
    await db.$connect();
    app.decorate('db', db);
    app.addHook('onClose', async () => {
      await db.$disconnect();
    });
  },
  { name: 'prisma' },
);
