import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTraefikLabels,
  demuxDockerLogs,
  demuxDockerStreams,
  generateDockerfile,
  generateTraefikDynamicYaml,
  validateGitBranchName,
} from '@dockpilot/infra';

describe('@dockpilot/infra', () => {
  it('generates nginx multi-stage Dockerfile for React + Vite without leaking secrets', () => {
    const spec = generateDockerfile({
      frameworkId: 'react-vite',
      buildCommand: 'npm run build',
      outputDirectory: 'dist',
      port: 80,
      packageManager: 'npm',
      backendProxy: { host: 'backend', port: 4000 },
      buildArgKeys: ['VITE_API_URL'],
    });

    assert.ok(spec.dockerfile.includes('FROM node:22-alpine AS builder'));
    assert.ok(spec.dockerfile.includes('FROM nginx:1.27-alpine'));
    assert.ok(spec.dockerfile.includes('ARG VITE_API_URL'));
    assert.ok(spec.dockerfile.includes('ENV VITE_API_URL=$VITE_API_URL'));
    assert.ok(spec.dockerfile.includes('99-dockpilot-env.sh'));
    assert.ok(spec.nginxConf?.includes('proxy_pass http://backend:4000'));
    assert.ok(spec.nginxConf?.includes('try_files $uri $uri/ /index.html;'));

    const pnpmSpec = generateDockerfile({
      frameworkId: 'react-vite',
      buildCommand: 'pnpm build',
      outputDirectory: 'dist',
      port: 80,
      packageManager: 'pnpm',
    });
    assert.ok(pnpmSpec.dockerfile.includes('COREPACK_ENABLE_DOWNLOAD_PROMPT=0'));
  });

  it('blocks command injection characters in build/start commands', () => {
    assert.throws(
      () =>
        generateDockerfile({
          frameworkId: 'node-express',
          startCommand: 'npm start; rm -rf /',
          port: 4000,
        }),
      /Unsafe characters/,
    );
  });

  it('validates git branch names against flag injection', () => {
    assert.equal(validateGitBranchName('main'), true);
    assert.equal(validateGitBranchName('feature/v1.2-rc_1'), true);
    assert.equal(validateGitBranchName('--upload-pack=id'), false);
    assert.equal(validateGitBranchName('../etc'), false);
  });

  it('enables Let’s Encrypt TLS on Traefik only when DNS is verified and not .local', () => {
    const unverified = buildTraefikLabels({
      projectId: 'p1',
      routerName: 'dp-app',
      servicePort: 80,
      networkName: 'dockpilot-proxy',
      certResolver: 'letsencrypt',
      domains: [{ hostname: 'app.example.com', dnsVerified: false }],
    });
    assert.equal(unverified['traefik.enable'], 'true');
    assert.equal(unverified['traefik.http.routers.dp-app-https.tls'], undefined);

    const verified = buildTraefikLabels({
      projectId: 'p1',
      routerName: 'dp-app',
      servicePort: 80,
      networkName: 'dockpilot-proxy',
      certResolver: 'letsencrypt',
      domains: [{ hostname: 'app.example.com', dnsVerified: true }],
    });
    assert.equal(verified['traefik.http.routers.dp-app-https.tls'], 'true');
    assert.equal(verified['traefik.http.routers.dp-app-https.tls.certresolver'], 'letsencrypt');
    assert.equal(verified['traefik.http.routers.dp-app-http.middlewares'], 'dp-app-redirect');

    const yaml = generateTraefikDynamicYaml({
      routerName: 'dp-app',
      backendUrl: 'http://172.20.0.5:80',
      certResolver: 'letsencrypt',
      domains: [{ hostname: 'app.example.com', dnsVerified: true }],
    });
    assert.ok(yaml.includes('certResolver: letsencrypt'));
    assert.ok(yaml.includes('url: "http://172.20.0.5:80"'));
  });

  it('demuxes Docker multiplexed stdout and stderr streams separately', () => {
    const outMsg = 'CREATE TABLE test();\n';
    const errMsg = 'NOTICE: warning\n';
    const h1 = Buffer.alloc(8);
    h1[0] = 1;
    h1.writeUInt32BE(Buffer.byteLength(outMsg), 4);
    const h2 = Buffer.alloc(8);
    h2[0] = 2;
    h2.writeUInt32BE(Buffer.byteLength(errMsg), 4);
    const combined = Buffer.concat([h1, Buffer.from(outMsg), h2, Buffer.from(errMsg)]);

    const streams = demuxDockerStreams(combined);
    assert.equal(streams.stdout, outMsg);
    assert.equal(streams.stderr, errMsg);
    assert.equal(demuxDockerLogs(combined), `${outMsg}${errMsg}`);
  });
});
