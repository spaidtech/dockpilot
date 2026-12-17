import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { validateGitRepoUrl } from '@dockpilot/shared';

const execFileAsync = promisify(execFile);

export interface CloneResult {
  workspaceDir: string;
  commitSha: string;
}

export function validateGitBranchName(branch: string): boolean {
  if (!branch || branch.startsWith('-')) return false;
  if (branch.includes('..') || branch.includes('\0')) return false;
  return /^[a-zA-Z0-9._\/-]+$/.test(branch);
}

export async function cloneRepositorySafely(opts: {
  repositoryUrl: string;
  branch: string;
  targetDir: string;
  workspacesBaseDir: string;
  githubAccessToken?: string;
  allowLocalUrlInTest?: boolean;
}): Promise<CloneResult> {
  const urlCheck = validateGitRepoUrl(opts.repositoryUrl, opts.allowLocalUrlInTest);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.reason || 'Invalid repository URL');
  }
  if (!validateGitBranchName(opts.branch)) {
    throw new Error('Invalid or unsafe git branch name');
  }

  const resolvedBase = path.resolve(opts.workspacesBaseDir);
  const resolvedTarget = path.resolve(opts.targetDir);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Target workspace escapes workspaces directory');
  }

  await fs.rm(resolvedTarget, { recursive: true, force: true });
  await fs.mkdir(resolvedTarget, { recursive: true });

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
  };

  let askPassPath: string | null = null;
  const cloneArgs = [
    'clone',
    '--depth',
    '1',
    '--single-branch',
    '--branch',
    opts.branch,
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'core.symlinks=false',
    '--',
    opts.repositoryUrl,
    resolvedTarget,
  ];

  if (opts.githubAccessToken) {
    askPassPath = path.join(resolvedBase, `.askpass-${Date.now()}-${Math.random().toString(36).slice(2)}.sh`);
    const script = `#!/bin/sh\ncase "$1" in\n  *Username*) printf 'x-access-token\\n' ;;\n  *Password*) printf '%s\\n' "$DOCKPILOT_GIT_TOKEN" ;;\nesac\n`;
    await fs.writeFile(askPassPath, script, { mode: 0o700 });
    env.GIT_ASKPASS = askPassPath;
    env.DOCKPILOT_GIT_TOKEN = opts.githubAccessToken;
  }

  try {
    await execFileAsync('git', cloneArgs, { env, timeout: 120000 });
    const { stdout } = await execFileAsync('git', ['-C', resolvedTarget, 'rev-parse', 'HEAD'], {
      timeout: 10000,
    });
    return {
      workspaceDir: resolvedTarget,
      commitSha: stdout.trim(),
    };
  } finally {
    if (askPassPath) {
      await fs.rm(askPassPath, { force: true });
    }
  }
}
