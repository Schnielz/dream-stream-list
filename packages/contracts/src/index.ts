/** Bootstrap-only wire response; no readiness or product-health guarantee. */
export interface HealthResponse {
  readonly status: 'ok';
}

export function createHealthResponse(): HealthResponse {
  return { status: 'ok' };
}
