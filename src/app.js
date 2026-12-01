import Fastify from 'fastify';
import sensible from '@fastify/sensible';
import { randomUUID } from 'node:crypto';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { env } from './config/env.js';
import prismaPlugin from './plugins/prisma.js';
import securityPlugin from './plugins/security.js';
import authPlugin from './plugins/auth.js';
import idempotencyPlugin from './plugins/idempotency.js';
import errorHandlerPlugin from './plugins/error-handler.js';
import jsonParserPlugin from './plugins/json-parser.js';
import swaggerPlugin from './plugins/swagger.js';
import systemRoutes from './modules/system/system.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import networkRoutes from './modules/network/network.routes.js';
import patientRoutes from './modules/patient/patient.routes.js';
import pharmacyRoutes from './modules/pharmacy/pharmacy.routes.js';
import courierRoutes from './modules/courier/courier.routes.js';
import clinicRoutes from './modules/clinic/clinic.routes.js';
import insurerRoutes from './modules/insurer/insurer.routes.js';
import opsRoutes from './modules/ops/ops.routes.js';
import governanceRoutes from './modules/governance/governance.routes.js';
import paymentRoutes from './modules/payments/payments.routes.js';

export async function buildApp(opts = {}) {
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers["idempotency-key"]',
                'req.body.code',
                'req.body.refreshToken',
                '*.accessToken',
                '*.refreshToken',
              ],
              censor: '[redacted]',
            },
            transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' } } : undefined,
          },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 1_048_576,
    onProtoPoisoning: 'error',
    onConstructorPoisoning: 'error',
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
    return503OnClosing: true,
    connectionTimeout: 30_000,
    requestTimeout: 30_000,
    routerOptions: { ignoreTrailingSlash: true, maxParamLength: 128 },
  }).withTypeProvider();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Request-Id', req.id);
    return payload;
  });

  await app.register(errorHandlerPlugin);
  await app.register(jsonParserPlugin);
  await app.register(sensible);
  await app.register(securityPlugin);
  await app.register(swaggerPlugin);
  await app.register(prismaPlugin);
  await app.register(authPlugin);
  await app.register(idempotencyPlugin);

  await app.register(systemRoutes);
  await app.register(authRoutes, { prefix: '/v1/auth' });
  await app.register(networkRoutes, { prefix: '/v1' });
  await app.register(patientRoutes, { prefix: '/v1/patient' });
  await app.register(pharmacyRoutes, { prefix: '/v1/pharmacy' });
  await app.register(courierRoutes, { prefix: '/v1/courier' });
  await app.register(clinicRoutes, { prefix: '/v1/clinic' });
  await app.register(insurerRoutes, { prefix: '/v1/insurer' });
  await app.register(opsRoutes, { prefix: '/v1/ops' });
  await app.register(governanceRoutes, { prefix: '/v1/governance' });
  await app.register(paymentRoutes, { prefix: '/v1/payments' });

  return app;
}
