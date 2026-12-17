'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  BookOpen,
  Boxes,
  Database,
  FolderGit2,
  GitBranch,
  Globe,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Rocket,
  Server,
  Settings,
  Sun,
  Moon,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useTheme } from './theme-provider';
import { Button, cn } from './ui';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
  companyId: string | null;
}

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ href: string; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    label: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: LayoutDashboard },
      { href: '/projects', label: 'Projects', icon: FolderGit2 },
      { href: '/services', label: 'Services', icon: Boxes },
      { href: '/deployments', label: 'Deployments', icon: Rocket },
    ],
  },
  {
    label: 'Infrastructure',
    items: [
      { href: '/servers', label: 'Servers', icon: Server },
      { href: '/databases', label: 'Databases', icon: Database },
      { href: '/domains', label: 'Domains', icon: Globe },
      { href: '/monitoring', label: 'Monitoring', icon: Activity },
    ],
  },
  {
    label: 'Development',
    items: [
      { href: '/git-providers', label: 'Git Providers', icon: GitBranch },
      { href: '/activity', label: 'Activity Logs', icon: History },
    ],
  },
  {
    label: 'System',
    items: [
      { href: '/settings', label: 'Settings', icon: Settings },
      { href: '/docs', label: 'Documentation', icon: BookOpen },
    ],
  },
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
  const { theme, toggleTheme } = useTheme();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem('dockpilot-sidebar-collapsed');
    if (saved === '1') setCollapsed(true);
  }, []);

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

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem('dockpilot-sidebar-collapsed', next ? '1' : '0');
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/sign-out', { method: 'POST', body: '{}' });
    } finally {
      router.replace('/login');
    }
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--dp-bg)]">
        <div className="text-xs font-medium text-[var(--dp-text-secondary)]">
          Loading DockPilot control plane…
        </div>
      </div>
    );
  }

  const sidebarContent = (isMobile: boolean) => {
    const isNarrow = !isMobile && collapsed;
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-13 items-center justify-between border-b border-[var(--dp-border)] px-3.5">
          <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--dp-accent)] text-white">
              <Server className="h-3.5 w-3.5" />
            </div>
            {!isNarrow && (
              <div className="min-w-0">
                <div className="text-[13px] font-semibold tracking-tight text-[var(--dp-text)]">DockPilot</div>
                <div className="text-[10px] text-[var(--dp-text-muted)]">Control Plane</div>
              </div>
            )}
          </Link>
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="rounded p-1 text-[var(--dp-text-secondary)] hover:bg-[var(--dp-surface-hover)] cursor-pointer"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleCollapsed}
              className="rounded p-1 text-[var(--dp-text-muted)] hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text)] cursor-pointer"
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              {!isNarrow && (
                <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--dp-text-muted)]">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      title={isNarrow ? item.label : undefined}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[12.5px] font-medium transition-colors',
                        isNarrow && 'justify-center px-0',
                        active
                          ? 'bg-[var(--dp-accent-soft)] text-[var(--dp-accent)]'
                          : 'text-[var(--dp-text-secondary)] hover:bg-[var(--dp-surface-hover)] hover:text-[var(--dp-text)]',
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {!isNarrow && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-[var(--dp-border)] p-2.5">
          {!isNarrow && (
            <div className="mb-2 px-2">
              <div className="truncate text-xs font-medium text-[var(--dp-text)]">{user.name}</div>
              <div className="truncate font-mono text-[10.5px] text-[var(--dp-text-muted)]">
                {user.role.replace(/_/g, ' ')}
              </div>
            </div>
          )}
          <div className={cn('flex items-center gap-1', isNarrow ? 'flex-col' : 'justify-between')}>
            <Button
              variant="ghost"
              size="xs"
              onClick={toggleTheme}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className={isNarrow ? 'w-full px-0' : ''}
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {!isNarrow && <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={handleLogout}
              title="Sign out"
              className={isNarrow ? 'w-full px-0' : ''}
            >
              <LogOut className="h-3.5 w-3.5" />
              {!isNarrow && <span>Sign out</span>}
            </Button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-[var(--dp-bg)] text-[var(--dp-text)]">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden shrink-0 border-r border-[var(--dp-border)] bg-[var(--dp-sidebar)] transition-[width] duration-150 md:block',
          collapsed ? 'w-14' : 'w-56',
        )}
      >
        <div className="sticky top-0 h-screen">{sidebarContent(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-60 border-r border-[var(--dp-border)] bg-[var(--dp-sidebar)]">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-13 items-center justify-between border-b border-[var(--dp-border)] bg-[var(--dp-surface)] px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded p-1 text-[var(--dp-text-secondary)] hover:bg-[var(--dp-surface-hover)] md:hidden cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-[var(--dp-text)]">{title}</h1>
              {subtitle && <p className="hidden truncate text-[11px] text-[var(--dp-text-secondary)] sm:block">{subtitle}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {action || (
              <Link href="/projects/new">
                <Button size="sm">
                  <Plus className="h-3.5 w-3.5" />
                  New Project
                </Button>
              </Link>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 sm:p-6">{children(user)}</main>
      </div>
    </div>
  );
}
