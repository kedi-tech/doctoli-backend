const systemRoutes = async (app) => {
  app.get('/health', { schema: { tags: ['Système'], summary: 'Vivacité du processus', security: [] } }, async () => ({
    status: 'ok',
    time: new Date().toISOString(),
  }));

  app.get('/ready', { schema: { tags: ['Système'], summary: 'Disponibilité (base de données joignable)', security: [] } }, async (_req, reply) => {
    try {
      await app.db.$queryRaw`SELECT 1`;
      return { status: 'ready' };
    } catch {
      return reply.status(503).send({ code: 'not_ready', message: 'Service momentanément indisponible.' });
    }
  });
};

export default systemRoutes;
