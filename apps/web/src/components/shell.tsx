'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  FolderGit2,
  Rocket,
  Database,
  Globe,
  Users,
  Settings,
  LogOut,
  Plus,
  Server,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Button, cn } from './ui';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
  companyId: string | null;
}

const NAV_ITEMS = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/projects', label: 'Projects', icon: FolderGit2 },
  { href: '/deployments', label: 'Deployments', icon: Rocket },
  { href: '/databases', label: 'Databases', icon: Database },
  { href: '/domains', label: 'Domains', icon: Globe },
  { href: '/team', label: 'Team', icon: Users },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function DashboardShell({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: (user: SessionUser) => React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function loadSession() {
      try {
        const setup = await apiFetch<{ initialized: boolean }>('/api/setup/status');
        if (!setup.initialized) {
          router.replace('/setup');
          return;
        }
        const me = await apiFetch<{ user: SessionUser }>('/api/me');
        if (active) setUser(me.user);
      } catch {
        router.replace('/login');
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadSession();
    return () => {
      active = false;
    };
  }, [router]);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/sign-out', { method: 'POST', body: '{}' });
    } finally {
      router.replace('/login');
    }
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-sm text-slate-500">Loading DockPilot…</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="flex h-14 items-center gap-2.5 border-b border-slate-100 px-5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Server className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-slate-900">DockPilot</span>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-100 p-3">
          <div className="mb-2 px-2">
            <div className="truncate text-xs font-medium text-slate-900">{user.name}</div>
            <div className="truncate text-[11px] text-slate-500 capitalize">
              {user.role.replace(/_/g, ' ')}
            </div>
          </div>
          <Button variant="ghost" size="sm" className="w-full justify-start" onClick={handleLogout}>
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-6">
          <div>
            <h1 className="text-base font-semibold text-slate-900">{title}</h1>
            {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2">
            {action ?? (
              <Link href="/projects/new">
                <Button size="sm">
                  <Plus className="h-3.5 w-3.5" />
                  New Project
                </Button>
              </Link>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-6">{children(user)}</main>
      </div>
    </div>
  );
}
