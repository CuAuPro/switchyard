import http from 'http';
import { WebSocketServer } from 'ws';

import app from './app.js';
import { env } from './config/env.js';
import { closeDatabase, initializeDatabase } from './db/database.js';
import { interruptPendingOperations } from './db/operations.js';
import { verifyToken } from './auth/jwt.js';
import { bootstrapHealthMonitor } from './jobs/healthMonitor.js';
import { synchronizeCaddyOnStartup } from './lib/caddyfile.js';
import { eventBus } from './utils/eventBus.js';
import { startResourceMonitor } from './services/resourceMetrics.js';

initializeDatabase();
interruptPendingOperations();
const server = http.createServer(app);
let stopResourceMonitor: (() => void) | undefined;

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (socket) => {
  const listener = (event: unknown) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
  };
  const deadline = setTimeout(() => socket.close(1008, 'Sign in required'), 5000);
  let expires: ReturnType<typeof setTimeout> | undefined;
  socket.once('message', (message) => {
    try {
      const { token } = JSON.parse(message.toString()) as { token?: string };
      if (!token) throw new Error('Missing token');
      const session = verifyToken(token);
      if (!session.exp) throw new Error('Missing expiry');
      clearTimeout(deadline);
      expires = setTimeout(
        () => socket.close(1008, 'Session expired'),
        Math.min(Math.max(0, session.exp * 1000 - Date.now()), 2147483647),
      );
      eventBus.on('message', listener);
      socket.send(JSON.stringify({ type: 'session.ready' }));
    } catch {
      socket.close(1008, 'Sign in required');
    }
  });
  socket.on('close', () => {
    clearTimeout(deadline);
    clearTimeout(expires);
    eventBus.off('message', listener);
  });
});

server.listen(env.port, () => {
  console.log(`Switchyard API running on port ${env.port}`);
  bootstrapHealthMonitor();
  stopResourceMonitor = startResourceMonitor();
  void synchronizeCaddyOnStartup()
    .catch((error) => console.error('[CADDY] Failed to push router on startup', error));
});

const shutdown = () => {
  console.log('Shutting down Switchyard API');
  stopResourceMonitor?.();
  server.close();
  wss.close();
  closeDatabase();
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
