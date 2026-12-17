'use client';

import React from 'react';
import { BookOpen, Network, ShieldCheck, Terminal, Globe } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { Card, CardContent, CardHeader } from '@/components/ui';

function DocsContent() {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
            <Network className="h-4 w-4 text-[var(--dp-accent)]" /> Full-Stack Service Connectivity
          </h2>
        </CardHeader>
        <CardContent className="space-y-2.5 text-xs leading-relaxed text-[var(--dp-text-secondary)]">
          <p>
            Every service inside a DockPilot project attaches automatically to a shared internal Docker bridge network (<span className="font-mono text-[var(--dp-text)]">dockpilot-proj-&lt;projectId&gt;</span>) as well as the Traefik edge network.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong className="text-[var(--dp-text)]">Frontend API URL Injection:</strong> Build and runtime variables (<span className="font-mono text-[var(--dp-text)]">VITE_API_URL</span>, <span className="font-mono text-[var(--dp-text)]">NEXT_PUBLIC_API_URL</span>, <span className="font-mono text-[var(--dp-text)]">REACT_APP_API_URL</span>, plus <span className="font-mono text-[var(--dp-text)]">/dockpilot-config.js</span>) automatically resolve to your paired backend public URL, or <span className="font-mono text-[var(--dp-text)]">/api</span> when internal proxying is used.
            </li>
            <li>
              <strong className="text-[var(--dp-text)]">Same-Origin Nginx Proxy:</strong> Generated static Nginx frontends proxy <span className="font-mono text-[var(--dp-text)]">/api/*</span> over the internal project Docker network directly to your backend container.
            </li>
            <li>
              <strong className="text-[var(--dp-text)]">CORS Auto-Configuration:</strong> Paired backend services automatically receive allowed frontend origins (<span className="font-mono text-[var(--dp-text)]">CORS_ORIGIN</span>, <span className="font-mono text-[var(--dp-text)]">CORS_ORIGINS</span>, <span className="font-mono text-[var(--dp-text)]">ALLOWED_ORIGINS</span>, <span className="font-mono text-[var(--dp-text)]">FRONTEND_URL</span>).
            </li>
            <li>
              <strong className="text-[var(--dp-text)]">Internal PostgreSQL:</strong> Backends receive <span className="font-mono text-[var(--dp-text)]">DATABASE_URL=postgresql://...@database:5432/...</span> without exposing database ports publicly.
            </li>
          </ul>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Globe className="h-4 w-4 text-[var(--dp-accent)]" /> Custom Domains &amp; HTTPS
            </h2>
          </CardHeader>
          <CardContent className="space-y-2 text-xs leading-relaxed text-[var(--dp-text-secondary)]">
            <p>
              Point an <span className="font-mono text-[var(--dp-text)]">A</span> record from your registrar to your VPS public IP address, then verify DNS in the Domains view to issue Let’s Encrypt TLS certificates via Traefik.
            </p>
            <p>
              For separated frontend &amp; backend repositories, assign distinct hostnames (for example <span className="font-mono text-[var(--dp-text)]">app.example.com</span> and <span className="font-mono text-[var(--dp-text)]">api.example.com</span>) and click <strong className="text-[var(--dp-text)]">Sync &amp; Redeploy</strong> if you attach a domain after initial creation.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Terminal className="h-4 w-4 text-[var(--dp-accent)]" /> Server CLI Reference
            </h2>
          </CardHeader>
          <CardContent className="space-y-1.5 font-mono text-[11px] text-[var(--dp-text)]">
            <div>dockpilot status</div>
            <div>dockpilot logs</div>
            <div>dockpilot restart</div>
            <div>dockpilot update</div>
            <div>dockpilot launch</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
            <ShieldCheck className="h-4 w-4 text-[var(--dp-success)]" /> Security Boundaries
          </h2>
        </CardHeader>
        <CardContent className="space-y-1.5 text-xs text-[var(--dp-text-secondary)]">
          <p>
            DockPilot encrypts environment secrets, OAuth tokens, and database credentials with AES-256-GCM at rest. Application containers run without Docker socket mounts or privileged capabilities.
          </p>
          <p className="text-[var(--dp-text-muted)]">
            Note: Because hosted applications run on a single shared Docker daemon, organizational roles govern control-plane access rather than hostile multi-tenant kernel isolation.
          </p>
        </CardContent>
      </Card>

      <div className="flex items-center gap-2 text-[11px] text-[var(--dp-text-muted)]">
        <BookOpen className="h-3.5 w-3.5" />
        <span>DockPilot Self-Hosted Control Plane</span>
      </div>
    </div>
  );
}

export default function DocsPage() {
  return (
    <DashboardShell title="Documentation" subtitle="Connectivity model, domains, CLI operations, and security architecture">
      {() => <DocsContent />}
    </DashboardShell>
  );
}
