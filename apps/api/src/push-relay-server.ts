import { createPushRelayServer } from './push-relay/relay-server.js';

// Entry point of the separate push-relay container (ADR-33 §6). No
// dependencies are passed: allowlist and address policy stay the
// production defaults, whatever the environment says.
const port = Number(process.env['DREAM_STREAM_PUSH_RELAY_PORT'] ?? '3002');
const host = process.env['DREAM_STREAM_PUSH_RELAY_HOST'] ?? '0.0.0.0';
const server = createPushRelayServer();
server.listen(port, host, () =>
  console.log(JSON.stringify({ pushRelay: server.address() })),
);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => server.close());
