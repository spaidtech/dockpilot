import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFileTree } from '@dockpilot/analyzer';

describe('@dockpilot/analyzer', () => {
  it('detects React + Vite with pnpm', () => {
    const res = analyzeFileTree({
      files: {
        'package.json': JSON.stringify({
          scripts: { build: 'vite build' },
          dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
          devDependencies: { vite: '^6.0.0', typescript: '^5.8.0' },
        }),
        'pnpm-lock.yaml': 'lockfileVersion: 9.0',
      },
    });
    assert.equal(res.hostingType, 'static');
    assert.equal(res.confidence, 'high');
    assert.equal(res.primary.frameworkId, 'react-vite');
    assert.equal(res.primary.packageManager, 'pnpm');
    assert.equal(res.primary.buildCommand, 'pnpm build');
    assert.equal(res.primary.outputDirectory, 'dist');
  });

  it('detects Next.js with PostgreSQL dependency', () => {
    const res = analyzeFileTree({
      files: {
        'package.json': JSON.stringify({
          scripts: { build: 'next build', start: 'next start' },
          dependencies: { next: '^15.0.0', react: '^19.0.0', 'drizzle-orm': '^0.40.0', pg: '^8.13.0' },
        }),
        '.env.example': 'DATABASE_URL=postgresql://localhost:5432/app\nJWT_SECRET=change-me\n',
      },
    });
    assert.equal(res.hostingType, 'fullstack');
    assert.equal(res.primary.frameworkId, 'nextjs');
    assert.equal(res.databaseHint.recommended, 'postgresql');
    assert.deepEqual(res.envVarHints, ['DATABASE_URL', 'JWT_SECRET']);
  });

  it('detects monorepo frontend + Python FastAPI backend', () => {
    const res = analyzeFileTree({
      files: {
        'frontend/package.json': JSON.stringify({
          scripts: { build: 'vite build' },
          dependencies: { vue: '^3.5.0' },
          devDependencies: { vite: '^6.0.0' },
        }),
        'backend/requirements.txt': 'fastapi==0.115.0\nuvicorn==0.32.0\npsycopg2-binary==2.9.10\n',
      },
    });
    assert.equal(res.hostingType, 'fullstack');
    assert.equal(res.primary.frameworkId, 'vue-vite');
    assert.equal(res.primary.directory, 'frontend');
    assert.equal(res.backend?.frameworkId, 'python-fastapi');
    assert.equal(res.backend?.directory, 'backend');
    assert.equal(res.databaseHint.recommended, 'postgresql');
  });

  it('never silently replaces SQLite or MongoDB with PostgreSQL', () => {
    const sqliteRes = analyzeFileTree({
      files: {
        'package.json': JSON.stringify({
          scripts: { start: 'node server.js' },
          dependencies: { express: '^4.21.0', 'better-sqlite3': '^11.0.0' },
        }),
      },
    });
    assert.equal(sqliteRes.databaseHint.detectedEngine, 'sqlite');
    assert.equal(sqliteRes.databaseHint.recommended, 'none');
    assert.ok(sqliteRes.warnings.length > 0);

    const mongoRes = analyzeFileTree({
      files: {
        'package.json': JSON.stringify({
          scripts: { start: 'node index.js' },
          dependencies: { fastify: '^5.0.0', mongoose: '^8.0.0' },
        }),
      },
    });
    assert.equal(mongoRes.databaseHint.detectedEngine, 'mongodb');
    assert.equal(mongoRes.databaseHint.recommended, 'none');
  });

  it('flags unknown repositories for user confirmation', () => {
    const res = analyzeFileTree({ files: { 'README.md': '# Hello' } });
    assert.equal(res.confidence, 'low');
    assert.equal(res.needsUserConfirmation, true);
  });
});
