import type { FastifyInstance } from 'fastify';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  type DockPilotDb,
  githubConnections,
  eq,
} from '@dockpilot/db';
import { decryptSecret, encryptSecret } from '@dockpilot/crypto';
import { analyzeFileTree } from '@dockpilot/analyzer';
import type { AuthGuards } from '../middleware/authz.js';
import type { AppConfig } from '../config.js';

function signOAuthState(userId: string, secret: string): string {
  const nonce = randomBytes(16).toString('hex');
  const payload = `${userId}.${nonce}`;
  const sig = createHmac('sha256', secret).update(payload).digest('hex');
  return Buffer.from(`${payload}.${sig}`).toString('base64url');
}

function verifyOAuthState(state: string, secret: string): string | null {
  try {
    const raw = Buffer.from(state, 'base64url').toString('utf8');
    const parts = raw.split('.');
    if (parts.length !== 3) return null;
    const [userId, nonce, sig] = parts;
    const expected = createHmac('sha256', secret).update(`${userId}.${nonce}`).digest('hex');
    if (sig.length !== expected.length) return null;
    if (!timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'))) {
      return null;
    }
    return userId;
  } catch {
    return null;
  }
}

export function registerGitHubRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  guards: AuthGuards,
  config: AppConfig,
) {
  app.get('/api/github/status', { preHandler: [guards.requireAuth] }, async (req) => {
    const [conn] = await db
      .select({
        id: githubConnections.id,
        githubLogin: githubConnections.githubLogin,
        avatarUrl: githubConnections.avatarUrl,
        scope: githubConnections.scope,
        updatedAt: githubConnections.updatedAt,
      })
      .from(githubConnections)
      .where(eq(githubConnections.userId, req.authUser!.id))
      .limit(1);

    return {
      oauthConfigured: Boolean(config.githubClientId && config.githubClientSecret),
      connected: Boolean(conn),
      connection: conn ?? null,
    };
  });

  app.get('/api/github/connect', { preHandler: [guards.requireAuth] }, async (req, reply) => {
    if (!config.githubClientId || !config.githubClientSecret) {
      return reply.code(400).send({
        error: 'GitHub OAuth is not configured on this server. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.',
      });
    }
    const state = signOAuthState(req.authUser!.id, config.betterAuthSecret);
    const params = new URLSearchParams({
      client_id: config.githubClientId,
      redirect_uri: config.githubRedirectUri,
      scope: 'read:user repo',
      state,
    });
    return {
      authorizeUrl: `https://github.com/login/oauth/authorize?${params.toString()}`,
    };
  });

  app.get('/api/github/callback', async (req, reply) => {
    const query = req.query as { code?: string; state?: string; error?: string };
    if (query.error || !query.code || !query.state) {
      return reply.redirect(`${config.webPublicUrl}/projects/new?github=error`);
    }

    const userId = verifyOAuthState(query.state, config.betterAuthSecret);
    if (!userId) {
      return reply.code(400).send({ error: 'Invalid OAuth state parameter' });
    }

    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: config.githubClientId,
        client_secret: config.githubClientSecret,
        code: query.code,
        redirect_uri: config.githubRedirectUri,
      }),
    });

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      scope?: string;
      error?: string;
    };

    if (!tokenData.access_token) {
      return reply.redirect(`${config.webPublicUrl}/projects/new?github=token_error`);
    }

    const userRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'DockPilot',
      },
    });
    if (!userRes.ok) {
      return reply.redirect(`${config.webPublicUrl}/projects/new?github=profile_error`);
    }

    const ghUser = (await userRes.json()) as {
      id: number;
      login: string;
      avatar_url?: string;
    };

    const encryptedToken = encryptSecret(tokenData.access_token, config.masterKeyHex);

    await db
      .insert(githubConnections)
      .values({
        userId,
        githubUserId: String(ghUser.id),
        githubLogin: ghUser.login,
        avatarUrl: ghUser.avatar_url ?? null,
        scope: tokenData.scope || 'read:user repo',
        accessTokenEnc: encryptedToken,
      })
      .onConflictDoUpdate({
        target: githubConnections.userId,
        set: {
          githubUserId: String(ghUser.id),
          githubLogin: ghUser.login,
          avatarUrl: ghUser.avatar_url ?? null,
          scope: tokenData.scope || 'read:user repo',
          accessTokenEnc: encryptedToken,
          updatedAt: new Date(),
        },
      });

    await guards.writeAuditLog({
      actorUserId: userId,
      action: 'github.connected',
      resourceType: 'github_connection',
      resourceId: String(ghUser.id),
      ipAddress: req.ip,
      metadata: { githubLogin: ghUser.login },
    });

    return reply.redirect(`${config.webPublicUrl}/projects/new?github=connected`);
  });

  app.get('/api/github/repos', { preHandler: [guards.requireAuth] }, async (req, reply) => {
    const q = ((req.query as { q?: string }).q || '').trim().toLowerCase();
    const [conn] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.userId, req.authUser!.id))
      .limit(1);

    if (!conn) {
      return reply.code(400).send({ error: 'GitHub is not connected for this user' });
    }

    const token = decryptSecret(conn.accessTokenEnc, config.masterKeyHex);
    const res = await fetch('https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'DockPilot',
      },
    });
    if (!res.ok) {
      return reply.code(502).send({ error: 'Failed to fetch repositories from GitHub' });
    }

    const repos = (await res.json()) as Array<{
      id: number;
      name: string;
      full_name: string;
      private: boolean;
      clone_url: string;
      default_branch: string;
      description: string | null;
      updated_at: string;
    }>;

    const filtered = q
      ? repos.filter((r) => r.full_name.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q))
      : repos;

    return {
      repositories: filtered.map((r) => ({
        id: r.id,
        name: r.name,
        fullName: r.full_name,
        private: r.private,
        cloneUrl: r.clone_url,
        defaultBranch: r.default_branch,
        description: r.description,
        updatedAt: r.updated_at,
      })),
    };
  });

  app.get('/api/github/repos/:owner/:repo/branches', { preHandler: [guards.requireAuth] }, async (req, reply) => {
    const { owner, repo } = req.params as { owner: string; repo: string };
    const [conn] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.userId, req.authUser!.id))
      .limit(1);

    if (!conn) {
      return reply.code(400).send({ error: 'GitHub is not connected' });
    }
    const token = decryptSecret(conn.accessTokenEnc, config.masterKeyHex);
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'DockPilot',
        },
      },
    );
    if (!res.ok) {
      return reply.code(502).send({ error: 'Failed to load repository branches' });
    }
    const branches = (await res.json()) as Array<{ name: string; protected: boolean }>;
    return { branches };
  });

  app.post('/api/github/analyze', { preHandler: [guards.requireAuth] }, async (req, reply) => {
    const schema = z.object({
      repositoryUrl: z.string().url(),
      branch: z.string().min(1).default('main'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid repository analysis request' });
    }

    let ownerRepoMatch: RegExpMatchArray | null = null;
    try {
      const u = new URL(parsed.data.repositoryUrl);
      if (u.hostname === 'github.com') {
        ownerRepoMatch = u.pathname.replace(/\/+$/, '').replace(/\.git$/, '').match(/^\/([^/]+)\/([^/]+)$/);
      }
    } catch {
      return reply.code(400).send({ error: 'Invalid repository URL' });
    }

    if (!ownerRepoMatch) {
      return reply.code(400).send({ error: 'Only GitHub HTTPS URLs are supported for remote analysis' });
    }

    const [, owner, repo] = ownerRepoMatch;
    const [conn] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.userId, req.authUser!.id))
      .limit(1);

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DockPilot',
    };
    if (conn) {
      headers.Authorization = `Bearer ${decryptSecret(conn.accessTokenEnc, config.masterKeyHex)}`;
    }

    const treeRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(parsed.data.branch)}?recursive=1`,
      { headers },
    );
    if (!treeRes.ok) {
      return reply.code(502).send({ error: 'Could not inspect repository tree from GitHub' });
    }

    const treeData = (await treeRes.json()) as {
      tree?: Array<{ path: string; type: string; size?: number }>;
    };
    const allPaths = (treeData.tree ?? [])
      .filter((t) => t.type === 'blob')
      .map((t) => t.path);

    const manifestNames = new Set([
      'package.json',
      'requirements.txt',
      'pyproject.toml',
      'composer.json',
      '.env.example',
      '.env.template',
      '.env.sample',
      'schema.prisma',
    ]);

    const filesToFetch = allPaths.filter((p) => {
      const base = p.split('/').pop() || '';
      const depth = p.split('/').length - 1;
      return depth <= 2 && manifestNames.has(base);
    }).slice(0, 20);

    const files: Record<string, string> = {};
    await Promise.all(
      filesToFetch.map(async (filePath) => {
        const fileRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(parsed.data.branch)}`,
          { headers },
        );
        if (fileRes.ok) {
          const data = (await fileRes.json()) as { content?: string; encoding?: string };
          if (data.content && data.encoding === 'base64') {
            files[filePath] = Buffer.from(data.content, 'base64').toString('utf8');
          }
        }
      }),
    );

    const analysis = analyzeFileTree({ files, allPaths });
    return { analysis };
  });
}
