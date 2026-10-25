import Fastify from 'fastify';
import {
  createHealthResponse,
  healthResponseSchema,
} from '@dream-stream/contracts';

export function buildApp() {
  const app = Fastify({ logger: false });
  app.get(
    '/health',
    { schema: { response: { 200: healthResponseSchema } } },
    createHealthResponse,
  );
  return app;
}
