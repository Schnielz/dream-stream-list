import Fastify from 'fastify';
import { createHealthResponse } from '@dream-stream/contracts';

export function buildApp() {
  const app = Fastify({ logger: false });
  app.get('/health', createHealthResponse);
  return app;
}
