import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import {
  type DockPilotDb,
  users,
  sessions,
  accounts,
  verifications,
} from '@dockpilot/db';
import type { AppConfig } from './config.js';

export function createBetterAuth(db: DockPilotDb, config: AppConfig) {
  return betterAuth({
    secret: config.betterAuthSecret,
    baseURL: config.apiPublicUrl,
    basePath: '/api/auth',
    plugins: [bearer()],
    trustedOrigins: (request) => {
      const origin = request?.headers.get('origin') ?? '';
      const fixed = [
        config.webPublicUrl,
        config.apiPublicUrl,
        'tauri://localhost',
        'http://tauri.localhost',
        'https://tauri.localhost',
      ];
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
        fixed.push(origin);
      }
      return fixed;
    },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // Public signup is disabled; only /api/setup/initialize or /api/invitations/accept creates users.
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      async sendResetPassword({ user, url }) {
        // Log only safe metadata without exposing raw reset token in logs
        console.info(`[auth] Password reset requested for userId=${user.id} (reset endpoint configured=${Boolean(url)})`);
      },
    },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          required: false,
          defaultValue: 'viewer',
          input: false,
        },
        companyId: {
          type: 'string',
          required: false,
          input: false,
        },
        isActive: {
          type: 'boolean',
          required: false,
          defaultValue: true,
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: false,
      },
    },
    advanced: {
      useSecureCookies: config.nodeEnv === 'production' && config.apiPublicUrl.startsWith('https://'),
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
      },
    },
  });
}

export type DockPilotAuth = ReturnType<typeof createBetterAuth>;
