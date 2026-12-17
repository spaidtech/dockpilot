import { SUPPORTED_FRAMEWORKS, isSafeRelativePath } from '@dockpilot/shared';

export interface GeneratedBuildSpec {
  dockerfile: string;
  nginxConf?: string;
}

function sanitizeCommand(cmd: string | null | undefined): string {
  if (!cmd) return '';
  if (/[\0`$;|&><\r\n]/.test(cmd)) {
    throw new Error(`Unsafe characters detected in build/start command: ${cmd}`);
  }
  return cmd.trim();
}

function normalizeWorkdir(subDir: string | null | undefined): string {
  if (!subDir || subDir === '.') return '.';
  if (!isSafeRelativePath(subDir)) {
    throw new Error(`Unsafe relative directory: ${subDir}`);
  }
  return subDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

const SAFE_BUILD_ARG_KEY = /^[A-Z_][A-Z0-9_]{0,127}$/;

function buildArgInstructions(keys?: string[]): string[] {
  if (!keys || keys.length === 0) return [];
  const lines: string[] = [];
  for (const key of keys) {
    if (!SAFE_BUILD_ARG_KEY.test(key)) continue;
    lines.push(`ARG ${key}`);
    lines.push(`ENV ${key}=$${key}`);
  }
  return lines;
}

const NGINX_RUNTIME_ENV_SCRIPT = `#!/bin/sh
set -e
API_VAL="\${DOCKPILOT_PUBLIC_API_URL:-\${VITE_API_URL:-\${API_URL:-}}}"
ESCAPED="$(printf '%s' "$API_VAL" | sed 's/\\\\/\\\\\\\\/g; s/"/\\\\"/g')"
cat <<EOF >/usr/share/nginx/html/dockpilot-config.js
window.__DOCKPILOT_CONFIG__ = { API_URL: "\${ESCAPED}" };
EOF
cat <<EOF >/usr/share/nginx/html/dockpilot-env.json
{"API_URL":"\${ESCAPED}"}
EOF
`;

export function generateNginxConf(backendProxyHostPort?: { host: string; port: number } | null): string {
  const apiBlock = backendProxyHostPort
    ? `
  location /api/ {
    proxy_pass http://${backendProxyHostPort.host}:${backendProxyHostPort.port};
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
`
    : '';

  return `server {
  listen 80;
  server_name _;
  root /usr/share/nginx/html;
  index index.html;

  gzip on;
  gzip_types text/plain text/css application/json application/javascript text/xml application/xml text/javascript image/svg+xml;
${apiBlock}
  location / {
    try_files $uri $uri/ /index.html;
  }
}
`;
}

export function generateDockerfile(opts: {
  frameworkId: string;
  subDirectory?: string | null;
  buildCommand?: string | null;
  startCommand?: string | null;
  outputDirectory?: string | null;
  port: number;
  packageManager?: string;
  backendProxy?: { host: string; port: number } | null;
  buildArgKeys?: string[];
}): GeneratedBuildSpec {
  const profile = SUPPORTED_FRAMEWORKS[opts.frameworkId];
  if (!profile) {
    throw new Error(`Unsupported framework profile: ${opts.frameworkId}`);
  }

  const subDir = normalizeWorkdir(opts.subDirectory);
  const copyPrefix = subDir === '.' ? '.' : subDir;
  const buildCmd = sanitizeCommand(opts.buildCommand ?? profile.defaultBuildCommand);
  const startCmd = sanitizeCommand(opts.startCommand ?? profile.defaultStartCommand);
  const outputDir = normalizeWorkdir(opts.outputDirectory ?? profile.defaultOutputDir ?? 'dist');
  const buildArgLines = buildArgInstructions(opts.buildArgKeys);

  if (profile.runtime === 'nginx-static') {
    const nginxConf = generateNginxConf(opts.backendProxy);
    const runtimeScriptB64 = Buffer.from(NGINX_RUNTIME_ENV_SCRIPT, 'utf8').toString('base64');
    const entrypointSetup = `RUN printf '%s' '${runtimeScriptB64}' | base64 -d > /docker-entrypoint.d/99-dockpilot-env.sh && chmod +x /docker-entrypoint.d/99-dockpilot-env.sh`;

    if (opts.frameworkId === 'static-html' && !buildCmd) {
      const dockerfile = [
        'FROM nginx:1.27-alpine',
        'COPY .dockpilot-nginx.conf /etc/nginx/conf.d/default.conf',
        `COPY ${copyPrefix}/${outputDir === '.' ? '' : outputDir} /usr/share/nginx/html`.replace(/\/+/g, '/'),
        entrypointSetup,
        'EXPOSE 80',
        'CMD ["nginx", "-g", "daemon off;"]',
        '',
      ].join('\n');
      return { dockerfile, nginxConf };
    }

    const pmInstall =
      opts.packageManager === 'pnpm'
        ? 'ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0\nRUN corepack enable && (pnpm install --frozen-lockfile || pnpm install)'
        : opts.packageManager === 'yarn'
          ? 'ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0\nRUN corepack enable && (yarn install --frozen-lockfile || yarn install)'
          : 'RUN npm ci || npm install';

    const dockerfile = [
      'FROM node:22-alpine AS builder',
      'WORKDIR /app',
      `COPY ${copyPrefix} .`,
      pmInstall,
      ...buildArgLines,
      buildCmd ? `RUN ${buildCmd}` : 'RUN npm run build',
      '',
      'FROM nginx:1.27-alpine',
      'COPY .dockpilot-nginx.conf /etc/nginx/conf.d/default.conf',
      `COPY --from=builder /app/${outputDir === '.' ? '' : outputDir} /usr/share/nginx/html`.replace(/\/+/g, '/'),
      entrypointSetup,
      'EXPOSE 80',
      'CMD ["nginx", "-g", "daemon off;"]',
      '',
    ].join('\n');
    return { dockerfile, nginxConf };
  }

  if (profile.runtime === 'node22') {
    const pmInstall =
      opts.packageManager === 'pnpm'
        ? 'ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0\nRUN corepack enable && (pnpm install --frozen-lockfile || pnpm install)'
        : opts.packageManager === 'yarn'
          ? 'ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0\nRUN corepack enable && (yarn install --frozen-lockfile || yarn install)'
          : 'RUN npm ci || npm install';

    const lines = [
      'FROM node:22-alpine',
      'WORKDIR /app',
      `COPY ${copyPrefix} .`,
      pmInstall,
    ];
    if (buildCmd) {
      lines.push(...buildArgLines);
      lines.push(`RUN ${buildCmd}`);
    }
    lines.push(
      'ENV NODE_ENV=production',
      `ENV PORT=${opts.port}`,
      `EXPOSE ${opts.port}`,
      'USER node',
      `CMD ["sh", "-c", ${JSON.stringify(startCmd || 'npm run start')}]`,
      '',
    );
    return { dockerfile: lines.join('\n') };
  }

  if (profile.runtime === 'python312') {
    const lines = [
      'FROM python:3.12-slim',
      'WORKDIR /app',
      'RUN useradd -m -u 10001 dockpilot',
      `COPY ${copyPrefix} .`,
      buildCmd ? `RUN ${buildCmd}` : 'RUN pip install --no-cache-dir -r requirements.txt',
      `ENV PORT=${opts.port}`,
      `EXPOSE ${opts.port}`,
      'USER dockpilot',
      `CMD ["sh", "-c", ${JSON.stringify(startCmd || `uvicorn main:app --host 0.0.0.0 --port ${opts.port}`)}]`,
      '',
    ];
    return { dockerfile: lines.join('\n') };
  }

  // php83
  const lines = [
    'FROM php:8.3-cli-alpine',
    'COPY --from=composer:2 /usr/bin/composer /usr/bin/composer',
    'WORKDIR /app',
    `COPY ${copyPrefix} .`,
    buildCmd ? `RUN ${buildCmd}` : 'RUN composer install --no-dev --optimize-autoloader',
    `EXPOSE ${opts.port}`,
    `CMD ["sh", "-c", ${JSON.stringify(startCmd || `php artisan serve --host=0.0.0.0 --port=${opts.port}`)}]`,
    '',
  ];
  return { dockerfile: lines.join('\n') };
}
