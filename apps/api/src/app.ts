import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { type DockPilotDb } from '@dockpilot/db';
import { loadConfig, type AppConfig } from './config.js';
import { createBetterAuth } from './auth.js';
import { authenticateRequest, createAuthGuards } from './middleware/authz.js';
import { WebSocketHub } from './ws/hub.js';
import {
  DeploymentRunner,
  createDefaultInfraAdapter,
  type InfraAdapter,
} from './services/deployment-runner.js';
import { registerSetupRoutes } from './routes/setup.js';
import { registerOverviewRoutes } from './routes/overview.js';
import { registerGitHubRoutes } from './routes/github.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerDatabaseRoutes } from './routes/databases.js';
import { registerDomainRoutes } from './routes/domains.js';
import { registerTeamRoutes } from './routes/team.js';
import { registerWebhookRoutes } from './routes/webhooks.js';
import { registerServiceRoutes } from './routes/services.js';

export interface CreateAppOptions {
  db: DockPilotDb;
  config?: AppConfig;
  infra?: InfraAdapter;
}

export async function createApp(opts: CreateAppOptions): Promise<{
  app: FastifyInstance;
  config: AppConfig;
  wsHub: WebSocketHub;
  runner: DeploymentRunner;
}> {
  const config = opts.config ?? loadConfig();
  const infra = opts.infra ?? createDefaultInfraAdapter(config);
  const auth = createBetterAuth(opts.db, config);
  const guards = createAuthGuards(opts.db, auth, config);
  const wsHub = new WebSocketHub(opts.db, guards);
  const runner = new DeploymentRunner(opts.db, config, wsHub, infra);

  const app = Fastify({
    logger: config.nodeEnv !== 'test',
    trustProxy: true,
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      const allowedFixed = new Set([
        config.webPublicUrl,
        config.apiPublicUrl,
        'tauri://localhost',
        'http://tauri.localhost',
        'https://tauri.localhost',
      ]);
      if (allowedFixed.has(origin) || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    exposedHeaders: ['set-auth-token'],
    credentials: true,
  });

  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: '1 minute',
  });

  await app.register(websocket);

  // Public health endpoint (exposes no secrets or host internals)
  app.get('/api/health', async () => {
    return { status: 'ok', service: 'dockpilot-api' };
  });

  // Mount Better Auth handler on /api/auth/*
  app.route({
    method: ['GET', 'POST', 'OPTIONS'],
    url: '/api/auth/*',
    config: {
      rateLimit: { max: 30, timeWindow: '1 minute' },
    },
    async handler(request, reply) {
      const url = new URL(request.url, `${request.protocol}://${request.hostname}`);
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (typeof value === 'string') headers.append(key, value);
        else if (Array.isArray(value)) {
          for (const v of value) headers.append(key, v);
        }
      }

      const fetchReq = new Request(url.toString(), {
        method: request.method,
        headers,
        body:
          request.method !== 'GET' && request.method !== 'HEAD' && request.body
            ? JSON.stringify(request.body)
            : undefined,
      });

      const response = await auth.handler(fetchReq);
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        reply.header(key, value);
      });
      const text = await response.text();
      return reply.send(text || null);
    },
  });

  // Current authenticated user endpoint
  app.get('/api/me', { preHandler: [guards.requireAuth] }, async (req) => {
    return { user: req.authUser };
  });

  // Authenticated WebSocket endpoint
  app.get('/ws', { websocket: true }, async (socket, req) => {
    const authResult = await authenticateRequest(req, auth);
    if (!authResult) {
      socket.close(4401, 'Authentication required');
      return;
    }
    wsHub.registerConnection(socket, authResult.user);
  });

  // Register domain API modules
  registerSetupRoutes(app, opts.db, auth, infra, config);
  registerOverviewRoutes(app, opts.db, guards, config);
  registerGitHubRoutes(app, opts.db, guards, config);
  registerProjectRoutes(app, opts.db, guards, config, runner, infra);
  registerServiceRoutes(app, opts.db, guards, config, runner, infra);
  registerDatabaseRoutes(app, opts.db, guards, config, infra);
  registerDomainRoutes(app, opts.db, guards, config, infra);
  registerTeamRoutes(app, opts.db, auth, guards, config);
  registerWebhookRoutes(app, opts.db, config, runner);

  return { app, config, wsHub, runner };
}
