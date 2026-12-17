import { z } from 'zod';

export const corsConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    allowedOrigins: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
    allowedMethods: z
      .array(z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']))
      .min(1)
      .default(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']),
    allowedHeaders: z.array(z.string().trim().min(1).max(100)).max(50).default(['Content-Type', 'Authorization']),
    allowCredentials: z.boolean().default(true),
    injectEnvVars: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.enabled && val.allowCredentials && val.allowedOrigins.includes('*')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allowedOrigins'],
        message: 'Wildcard "*" origin cannot be used when allowCredentials is enabled.',
      });
    }
    for (const origin of val.allowedOrigins) {
      if (origin === '*') continue;
      try {
        const u = new URL(origin);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['allowedOrigins'],
            message: `Invalid CORS origin protocol: ${origin}`,
          });
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['allowedOrigins'],
          message: `Invalid CORS origin URL: ${origin}`,
        });
      }
    }
  });

export type CorsConfig = z.infer<typeof corsConfigSchema>;

export interface CorsGuidance {
  frameworkId: string;
  adapterSupported: boolean;
  envVars: Record<string, string>;
  snippet: string;
  notes: string;
}

export function buildCorsEnvVars(config: CorsConfig): Record<string, string> {
  if (!config.enabled || !config.injectEnvVars) return {};
  const joined = config.allowedOrigins.join(',');
  const primary = config.allowedOrigins[0] ?? '';
  return {
    CORS_ORIGIN: joined,
    CORS_ORIGINS: joined,
    CORS_ALLOWED_ORIGINS: joined,
    ALLOWED_ORIGINS: joined,
    ...(primary ? { FRONTEND_URL: primary, CLIENT_URL: primary } : {}),
    CORS_ALLOWED_METHODS: config.allowedMethods.join(','),
    CORS_ALLOWED_HEADERS: config.allowedHeaders.join(','),
    CORS_ALLOW_CREDENTIALS: String(config.allowCredentials),
  };
}

export function generateCorsGuidance(frameworkId: string, config: CorsConfig): CorsGuidance {
  const originsLiteral = JSON.stringify(config.allowedOrigins);
  const envVars = buildCorsEnvVars(config);

  switch (frameworkId) {
    case 'node-express':
      return {
        frameworkId,
        adapterSupported: true,
        envVars,
        notes: 'DockPilot injects CORS_ORIGIN / ALLOWED_ORIGINS at runtime. Ensure your Express app applies cors().',
        snippet: `import cors from 'cors';\napp.use(cors({\n  origin: (process.env.CORS_ORIGIN || '').split(',').filter(Boolean),\n  credentials: ${config.allowCredentials},\n  methods: ${JSON.stringify(config.allowedMethods)},\n}));`,
      };
    case 'node-fastify':
      return {
        frameworkId,
        adapterSupported: true,
        envVars,
        notes: 'Register @fastify/cors with the injected CORS_ORIGIN environment variable.',
        snippet: `await app.register(cors, {\n  origin: (process.env.CORS_ORIGIN || '').split(',').filter(Boolean),\n  credentials: ${config.allowCredentials},\n});`,
      };
    case 'node-nestjs':
      return {
        frameworkId,
        adapterSupported: true,
        envVars,
        notes: 'Call app.enableCors(...) in main.ts using process.env.CORS_ORIGIN.',
        snippet: `app.enableCors({\n  origin: (process.env.CORS_ORIGIN || '').split(',').filter(Boolean),\n  credentials: ${config.allowCredentials},\n});`,
      };
    case 'python-fastapi':
      return {
        frameworkId,
        adapterSupported: true,
        envVars,
        notes: 'Add FastAPI CORSMiddleware reading CORS_ORIGIN from the environment.',
        snippet: `from fastapi.middleware.cors import CORSMiddleware\napp.add_middleware(\n  CORSMiddleware,\n  allow_origins=${originsLiteral},\n  allow_credentials=${config.allowCredentials ? 'True' : 'False'},\n  allow_methods=${JSON.stringify(config.allowedMethods)},\n  allow_headers=${JSON.stringify(config.allowedHeaders)},\n)`,
      };
    case 'python-django':
      return {
        frameworkId,
        adapterSupported: true,
        envVars,
        notes: 'Configure django-cors-headers in settings.py.',
        snippet: `CORS_ALLOWED_ORIGINS = ${originsLiteral}\nCORS_ALLOW_CREDENTIALS = ${config.allowCredentials ? 'True' : 'False'}`,
      };
    case 'python-flask':
      return {
        frameworkId,
        adapterSupported: true,
        envVars,
        notes: 'Use flask-cors with CORS_ORIGIN.',
        snippet: `from flask_cors import CORS\nCORS(app, origins=${originsLiteral}, supports_credentials=${config.allowCredentials ? 'True' : 'False'})`,
      };
    case 'php-laravel':
      return {
        frameworkId,
        adapterSupported: true,
        envVars,
        notes: 'Configure config/cors.php in your Laravel backend.',
        snippet: `'allowed_origins' => ${originsLiteral},\n'supports_credentials' => ${config.allowCredentials},`,
      };
    default:
      return {
        frameworkId,
        adapterSupported: false,
        envVars,
        notes: 'Manual configuration required: allow the configured origins, methods, and credentials in your backend HTTP framework.',
        snippet: `Access-Control-Allow-Origin: ${config.allowedOrigins[0] || '<your-frontend-origin>'}\nAccess-Control-Allow-Methods: ${config.allowedMethods.join(', ')}\nAccess-Control-Allow-Credentials: ${config.allowCredentials}`,
      };
  }
}
