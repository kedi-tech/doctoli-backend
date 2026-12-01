import fp from 'fastify-plugin';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';
import { env } from '../config/env.js';

/** OpenAPI document (source of truth for endpoints, §13). UI on /docs when enabled. */
export default fp(
  async (app) => {
    await app.register(swagger, {
      openapi: {
        openapi: '3.0.3',
        info: {
          title: 'DÔCTÔLI API',
          version: '1.0.0',
          description:
            'Backend des sept applications DÔCTÔLI. Montants en GNF entiers, dates ISO-8601 UTC, erreurs `{ code, message }` en français.',
        },
        servers: [{ url: '/' }],
        components: {
          securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
        },
        security: [{ bearer: [] }],
        tags: [
          { name: 'Système' },
          { name: 'Auth' },
          { name: 'Réseau' },
          { name: 'Patient' },
          { name: 'Pharmacie' },
          { name: 'Coursier' },
          { name: 'Clinique' },
          { name: 'Assureur' },
          { name: 'Exploitation' },
          { name: 'Gouvernance' },
          { name: 'Paiements' },
        ],
      },
      // Zod → JSON Schema, then document the Idempotency-Key header on idempotent routes.
      transform: (args) => {
        const out = jsonSchemaTransform(args);
        if (args.route.config?.idempotent) {
          const schema = out.schema;
          const headers = (schema.headers) ?? { type: 'object', properties: {}, required: [] };
          headers.properties = {
            ...headers.properties,
            'idempotency-key': { type: 'string', minLength: 8, maxLength: 128, description: 'Clé unique par opération (UUID recommandé). Rejouer la même clé renvoie la première réponse.' },
          };
          headers.required = [...new Set([...(headers.required ?? []), 'idempotency-key'])];
          schema.headers = headers;
          schema.description = `${(schema.description) ?? ''}\n\n**Idempotency-Key obligatoire.**`.trim();
        }
        return out;
      },
    });
    if (env.DOCS_ENABLED) {
      await app.register(swaggerUi, { routePrefix: '/docs', uiConfig: { persistAuthorization: true, docExpansion: 'none' } });
    }
  },
  { name: 'swagger' },
);
