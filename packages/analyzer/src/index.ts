import fs from 'node:fs/promises';
import path from 'node:path';
import { SUPPORTED_FRAMEWORKS, type FrameworkProfile } from '@dockpilot/shared';

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun' | 'pip' | 'poetry' | 'composer' | 'none';
export type DetectionConfidence = 'high' | 'medium' | 'low';

export interface AnalyzedComponent {
  directory: string;
  frameworkId: string;
  frameworkName: string;
  category: FrameworkProfile['category'];
  language: FrameworkProfile['language'];
  packageManager: PackageManager;
  buildCommand: string | null;
  startCommand: string | null;
  outputDirectory: string | null;
  port: number;
  healthCheckPath: string;
  confidence: DetectionConfidence;
  dependencies: string[];
}

export interface RepositoryAnalysisResult {
  hostingType: 'static' | 'fullstack' | 'custom';
  repoMode: 'single';
  confidence: DetectionConfidence;
  needsUserConfirmation: boolean;
  reasons: string[];
  warnings: string[];
  primary: AnalyzedComponent;
  backend: AnalyzedComponent | null;
  hasDockerfile: boolean;
  hasComposeFile: boolean;
  envVarHints: string[];
  databaseHint: {
    recommended: 'none' | 'postgresql';
    detectedEngine: 'postgresql' | 'sqlite' | 'mongodb' | 'mysql' | 'none';
    reason: string;
  };
}

export interface VirtualRepoFiles {
  /** Relative POSIX paths -> file contents (only key manifest/config files needed) */
  files: Record<string, string>;
  /** Full list of relative POSIX file paths in repo */
  allPaths?: string[];
}

interface PackageJsonShape {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function getFile(files: Record<string, string>, relPath: string): string | undefined {
  const norm = normalizePosix(relPath);
  return files[norm];
}

function hasPath(allPaths: Set<string>, files: Record<string, string>, relPath: string): boolean {
  const norm = normalizePosix(relPath);
  return allPaths.has(norm) || norm in files;
}

function detectNodePackageManager(allPaths: Set<string>, files: Record<string, string>, dirPrefix: string): PackageManager {
  const p = (f: string) => (dirPrefix === '.' ? f : `${dirPrefix}/${f}`);
  if (hasPath(allPaths, files, p('pnpm-lock.yaml')) || hasPath(allPaths, files, 'pnpm-lock.yaml')) return 'pnpm';
  if (hasPath(allPaths, files, p('yarn.lock')) || hasPath(allPaths, files, 'yarn.lock')) return 'yarn';
  if (hasPath(allPaths, files, p('bun.lockb')) || hasPath(allPaths, files, p('bun.lock'))) return 'bun';
  return 'npm';
}

function adaptNodeScript(pm: PackageManager, scriptName: string): string {
  if (pm === 'pnpm') return `pnpm ${scriptName}`;
  if (pm === 'yarn') return `yarn ${scriptName}`;
  if (pm === 'bun') return `bun run ${scriptName}`;
  return `npm run ${scriptName}`;
}

function parseEnvHints(raw: string | undefined): string[] {
  if (!raw) return [];
  const keys: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim();
      if (/^[A-Z_][A-Z0-9_]*$/.test(key) && !keys.includes(key)) {
        keys.push(key);
      }
    }
  }
  return keys;
}

function analyzeNodeDir(
  dir: string,
  pkgRaw: string,
  allPaths: Set<string>,
  files: Record<string, string>,
): AnalyzedComponent | null {
  let pkg: PackageJsonShape;
  try {
    pkg = JSON.parse(pkgRaw) as PackageJsonShape;
  } catch {
    return null;
  }

  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const depNames = Object.keys(deps);
  const scripts = pkg.scripts ?? {};
  const pm = detectNodePackageManager(allPaths, files, dir);

  const pickProfile = (id: string, confidence: DetectionConfidence): AnalyzedComponent => {
    const profile = SUPPORTED_FRAMEWORKS[id];
    const buildCmd = scripts.build ? adaptNodeScript(pm, 'build') : profile.defaultBuildCommand;
    const startCmd = scripts['start:prod']
      ? adaptNodeScript(pm, 'start:prod')
      : scripts.start
        ? adaptNodeScript(pm, 'start')
        : profile.defaultStartCommand;

    return {
      directory: dir,
      frameworkId: profile.id,
      frameworkName: profile.name,
      category: profile.category,
      language: 'typescript' in deps || '@types/node' in deps ? 'typescript' : profile.language,
      packageManager: pm,
      buildCommand: buildCmd,
      startCommand: startCmd,
      outputDirectory: profile.defaultOutputDir,
      port: profile.defaultPort,
      healthCheckPath: profile.healthCheckPath,
      confidence,
      dependencies: depNames.slice(0, 40),
    };
  };

  if ('next' in deps) return pickProfile('nextjs', 'high');
  if ('@nestjs/core' in deps) return pickProfile('node-nestjs', 'high');
  if ('astro' in deps) return pickProfile('astro', 'high');
  if ('@angular/core' in deps) return pickProfile('angular', 'high');
  if ('vue' in deps && 'vite' in deps) return pickProfile('vue-vite', 'high');
  if ('svelte' in deps && 'vite' in deps) return pickProfile('svelte-vite', 'high');
  if ('react' in deps && 'vite' in deps) return pickProfile('react-vite', 'high');
  if ('vite' in deps) return pickProfile('react-vite', 'medium');
  if ('fastify' in deps) return pickProfile('node-fastify', 'high');
  if ('express' in deps) return pickProfile('node-express', 'high');
  if ('react-scripts' in deps) {
    const comp = pickProfile('react-vite', 'medium');
    comp.outputDirectory = 'build';
    return comp;
  }
  if (scripts.start || scripts.build) {
    return pickProfile('nodejs-generic', 'medium');
  }
  return null;
}

function analyzePythonDir(
  dir: string,
  allPaths: Set<string>,
  files: Record<string, string>,
): AnalyzedComponent | null {
  const p = (f: string) => (dir === '.' ? f : `${dir}/${f}`);
  const req = getFile(files, p('requirements.txt')) ?? '';
  const pyproject = getFile(files, p('pyproject.toml')) ?? '';
  const hasManagePy = hasPath(allPaths, files, p('manage.py'));
  if (!req && !pyproject && !hasManagePy) return null;

  const combined = `${req}\n${pyproject}`.toLowerCase();
  const pm: PackageManager = pyproject.includes('[tool.poetry]') ? 'poetry' : 'pip';

  const makePython = (id: string, confidence: DetectionConfidence): AnalyzedComponent => {
    const profile = SUPPORTED_FRAMEWORKS[id];
    return {
      directory: dir,
      frameworkId: profile.id,
      frameworkName: profile.name,
      category: profile.category,
      language: 'python',
      packageManager: pm,
      buildCommand: profile.defaultBuildCommand,
      startCommand: profile.defaultStartCommand,
      outputDirectory: null,
      port: profile.defaultPort,
      healthCheckPath: profile.healthCheckPath,
      confidence,
      dependencies: req
        .split(/\r?\n/)
        .map((l) => l.trim().split(/[=<>!~]/)[0])
        .filter((l) => l && !l.startsWith('#'))
        .slice(0, 30),
    };
  };

  if (combined.includes('fastapi')) return makePython('python-fastapi', 'high');
  if (combined.includes('django') || hasManagePy) return makePython('python-django', 'high');
  if (combined.includes('flask')) return makePython('python-flask', 'high');
  return null;
}

function analyzePhpDir(
  dir: string,
  allPaths: Set<string>,
  files: Record<string, string>,
): AnalyzedComponent | null {
  const p = (f: string) => (dir === '.' ? f : `${dir}/${f}`);
  const composerRaw = getFile(files, p('composer.json'));
  if (!composerRaw) return null;
  let composer: { require?: Record<string, string> } = {};
  try {
    composer = JSON.parse(composerRaw);
  } catch {
    return null;
  }
  const reqs = Object.keys(composer.require ?? {});
  if (reqs.includes('laravel/framework') || hasPath(allPaths, files, p('artisan'))) {
    const profile = SUPPORTED_FRAMEWORKS['php-laravel'];
    return {
      directory: dir,
      frameworkId: profile.id,
      frameworkName: profile.name,
      category: profile.category,
      language: 'php',
      packageManager: 'composer',
      buildCommand: profile.defaultBuildCommand,
      startCommand: profile.defaultStartCommand,
      outputDirectory: profile.defaultOutputDir,
      port: profile.defaultPort,
      healthCheckPath: profile.healthCheckPath,
      confidence: 'high',
      dependencies: reqs.slice(0, 30),
    };
  }
  return null;
}

function detectDatabaseRequirement(files: Record<string, string>): RepositoryAnalysisResult['databaseHint'] {
  const combined = Object.entries(files)
    .filter(([k]) =>
      k.endsWith('package.json') ||
      k.endsWith('requirements.txt') ||
      k.endsWith('pyproject.toml') ||
      k.endsWith('composer.json') ||
      k.endsWith('schema.prisma') ||
      k.includes('.env'),
    )
    .map(([, v]) => v.toLowerCase())
    .join('\n');

  if (/\b(sqlite3|better-sqlite3|aiosqlite)\b/.test(combined) || /provider\s*=\s*["']sqlite["']/.test(combined)) {
    return {
      recommended: 'none',
      detectedEngine: 'sqlite',
      reason: 'SQLite dependency detected; DockPilot will not automatically replace SQLite with PostgreSQL.',
    };
  }
  if (/\b(mongodb|mongoose|pymongo|motor)\b/.test(combined)) {
    return {
      recommended: 'none',
      detectedEngine: 'mongodb',
      reason: 'MongoDB dependency detected; configure an external MongoDB connection string instead of auto-provisioning PostgreSQL.',
    };
  }
  if (/\b(mysql2|pymysql|mysqlclient)\b/.test(combined) || /provider\s*=\s*["']mysql["']/.test(combined)) {
    return {
      recommended: 'none',
      detectedEngine: 'mysql',
      reason: 'MySQL dependency detected; configure an external MySQL database or explicitly opt into PostgreSQL.',
    };
  }
  if (
    /\b(pg|postgres|pg-promise|psycopg2|psycopg|asyncpg|drizzle-orm)\b/.test(combined) ||
    /provider\s*=\s*["']postgresql["']/.test(combined) ||
    /database_url\s*=/.test(combined)
  ) {
    return {
      recommended: 'postgresql',
      detectedEngine: 'postgresql',
      reason: 'PostgreSQL / DATABASE_URL usage detected in project manifests.',
    };
  }
  return {
    recommended: 'none',
    detectedEngine: 'none',
    reason: 'No explicit database dependency detected.',
  };
}

function detectComponentInDir(
  dir: string,
  allPaths: Set<string>,
  files: Record<string, string>,
): AnalyzedComponent | null {
  const p = (f: string) => (dir === '.' ? f : `${dir}/${f}`);
  const pkgRaw = getFile(files, p('package.json'));
  if (pkgRaw) {
    const nodeComp = analyzeNodeDir(dir, pkgRaw, allPaths, files);
    if (nodeComp) return nodeComp;
  }
  const pyComp = analyzePythonDir(dir, allPaths, files);
  if (pyComp) return pyComp;

  const phpComp = analyzePhpDir(dir, allPaths, files);
  if (phpComp) return phpComp;

  if (hasPath(allPaths, files, p('index.html'))) {
    const profile = SUPPORTED_FRAMEWORKS['static-html'];
    return {
      directory: dir,
      frameworkId: profile.id,
      frameworkName: profile.name,
      category: 'static',
      language: 'html',
      packageManager: 'none',
      buildCommand: null,
      startCommand: null,
      outputDirectory: '.',
      port: 80,
      healthCheckPath: '/',
      confidence: 'medium',
      dependencies: [],
    };
  }

  return null;
}

export function analyzeFileTree(input: VirtualRepoFiles): RepositoryAnalysisResult {
  const files: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.files)) {
    files[normalizePosix(k)] = v;
  }
  const allPaths = new Set<string>((input.allPaths ?? Object.keys(files)).map(normalizePosix));

  const hasDockerfile = hasPath(allPaths, files, 'Dockerfile');
  const hasComposeFile =
    hasPath(allPaths, files, 'docker-compose.yml') ||
    hasPath(allPaths, files, 'docker-compose.yaml') ||
    hasPath(allPaths, files, 'compose.yml') ||
    hasPath(allPaths, files, 'compose.yaml');

  const envVarHints = Array.from(
    new Set([
      ...parseEnvHints(getFile(files, '.env.example')),
      ...parseEnvHints(getFile(files, '.env.template')),
      ...parseEnvHints(getFile(files, '.env.sample')),
      ...parseEnvHints(getFile(files, 'backend/.env.example')),
      ...parseEnvHints(getFile(files, 'server/.env.example')),
    ]),
  );

  const databaseHint = detectDatabaseRequirement(files);
  const warnings: string[] = [];
  const reasons: string[] = [];

  if (databaseHint.detectedEngine !== 'none' && databaseHint.detectedEngine !== 'postgresql') {
    warnings.push(databaseHint.reason);
  }

  // Check common monorepo pairs first
  const monorepoPairs: Array<[string, string]> = [
    ['frontend', 'backend'],
    ['client', 'server'],
    ['web', 'api'],
    ['apps/web', 'apps/api'],
    ['apps/frontend', 'apps/backend'],
  ];

  for (const [feDir, beDir] of monorepoPairs) {
    const fe = detectComponentInDir(feDir, allPaths, files);
    const be = detectComponentInDir(beDir, allPaths, files);
    if (fe && be) {
      reasons.push(`Detected monorepo layout with ${fe.frameworkName} in '${feDir}' and ${be.frameworkName} in '${beDir}'.`);
      return {
        hostingType: 'fullstack',
        repoMode: 'single',
        confidence: fe.confidence === 'high' && be.confidence === 'high' ? 'high' : 'medium',
        needsUserConfirmation: fe.confidence !== 'high' || be.confidence !== 'high',
        reasons,
        warnings,
        primary: fe,
        backend: be,
        hasDockerfile,
        hasComposeFile,
        envVarHints,
        databaseHint,
      };
    }
  }

  // Check root directory
  const rootComp = detectComponentInDir('.', allPaths, files);
  if (rootComp) {
    const hostingType: 'static' | 'fullstack' | 'custom' =
      rootComp.category === 'static' ? 'static' : 'fullstack';
    reasons.push(`Detected ${rootComp.frameworkName} at repository root.`);
    if (rootComp.confidence !== 'high') {
      warnings.push('Framework detection has medium confidence; please confirm build and start commands.');
    }
    return {
      hostingType,
      repoMode: 'single',
      confidence: rootComp.confidence,
      needsUserConfirmation: rootComp.confidence !== 'high',
      reasons,
      warnings,
      primary: rootComp,
      backend: null,
      hasDockerfile,
      hasComposeFile,
      envVarHints,
      databaseHint,
    };
  }

  if (hasDockerfile || hasComposeFile) {
    reasons.push('No standard framework manifest found at root, but Dockerfile/Compose configuration is present.');
    return {
      hostingType: 'custom',
      repoMode: 'single',
      confidence: 'medium',
      needsUserConfirmation: true,
      reasons,
      warnings: [...warnings, 'Custom container builds undergo security validation before deployment.'],
      primary: {
        directory: '.',
        frameworkId: 'nodejs-generic',
        frameworkName: 'Custom Docker Application',
        category: 'backend',
        language: 'javascript',
        packageManager: 'none',
        buildCommand: null,
        startCommand: null,
        outputDirectory: null,
        port: 3000,
        healthCheckPath: '/',
        confidence: 'medium',
        dependencies: [],
      },
      backend: null,
      hasDockerfile,
      hasComposeFile,
      envVarHints,
      databaseHint,
    };
  }

  warnings.push('Could not reliably detect a supported framework. Please choose the hosting type and commands manually.');
  return {
    hostingType: 'static',
    repoMode: 'single',
    confidence: 'low',
    needsUserConfirmation: true,
    reasons: ['No supported framework manifest detected.'],
    warnings,
    primary: {
      directory: '.',
      frameworkId: 'static-html',
      frameworkName: 'Unknown (Manual Configuration Required)',
      category: 'static',
      language: 'html',
      packageManager: 'none',
      buildCommand: null,
      startCommand: null,
      outputDirectory: 'dist',
      port: 80,
      healthCheckPath: '/',
      confidence: 'low',
      dependencies: [],
    },
    backend: null,
    hasDockerfile,
    hasComposeFile,
    envVarHints,
    databaseHint,
  };
}

const TARGET_FILES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'bun.lock',
  'package-lock.json',
  'requirements.txt',
  'pyproject.toml',
  'composer.json',
  'manage.py',
  'artisan',
  'index.html',
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  '.env.example',
  '.env.template',
  '.env.sample',
  'schema.prisma',
]);

export async function analyzeLocalRepository(repoRoot: string): Promise<RepositoryAnalysisResult> {
  const files: Record<string, string> = {};
  const allPaths: string[] = [];

  async function walk(currentDir: string, relDir: string, depth: number) {
    if (depth > 3) return;
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === '.next') {
        continue;
      }
      const rel = relDir === '.' ? entry.name : `${relDir}/${entry.name}`;
      const full = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, rel, depth + 1);
      } else if (entry.isFile()) {
        allPaths.push(rel);
        if (TARGET_FILES.has(entry.name) || rel.endsWith('schema.prisma')) {
          try {
            const stat = await fs.stat(full);
            if (stat.size <= 256 * 1024) {
              files[rel] = await fs.readFile(full, 'utf8');
            }
          } catch {
            // Skip unreadable file
          }
        }
      }
    }
  }

  await walk(repoRoot, '.', 0);
  return analyzeFileTree({ files, allPaths });
}
