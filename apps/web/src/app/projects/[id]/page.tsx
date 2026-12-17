'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  Rocket,
  RotateCcw,
  Play,
  Square,
  RefreshCw,
  Eye,
  Plus,
  Trash2,
  ExternalLink,
  Webhook,
  Layers,
  ShieldCheck,
  Network,
  ArrowRight,
  Database,
  CheckCircle2,
} from 'lucide-react';
import { SUPPORTED_FRAMEWORKS } from '@dockpilot/shared';
import { DashboardShell } from '@/components/shell';
import {
  AlertBanner,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Select,
  StatusBadge,
  Table,
  Td,
  Th,
} from '@/components/ui';
import { apiFetch, getWebSocketUrl } from '@/lib/api';

interface ServiceItem {
  id: string;
  name: string;
  slug: string;
  serviceType: string;
  repositoryUrl: string;
  branch: string;
  framework: string;
  internalPort: number;
  status: string;
  dependsOnServiceIds: string[];
  domains: Array<{ id: string; hostname: string; dnsVerified: boolean; sslStatus: string }>;
  corsConfig: {
    enabled: boolean;
    allowedOrigins: string[];
    allowedMethods: string[];
    allowedHeaders: string[];
    allowCredentials: boolean;
    injectEnvVars: boolean;
  } | null;
  corsGuidance: {
    adapterSupported: boolean;
    snippet: string;
    notes: string;
  } | null;
}

interface ProjectDetailResponse {
  project: {
    id: string;
    name: string;
    slug: string;
    hostingType: string;
    framework: string;
    repositoryUrl: string;
    branch: string;
    status: string;
    autoDeployEnabled: boolean;
  };
  domains: Array<{ id: string; hostname: string; dnsVerified: boolean; sslStatus: string }>;
  deployments: Array<{
    id: string;
    branch: string;
    commitSha: string | null;
    status: string;
    currentStep: string;
    triggerSource: string;
    buildLogs: string;
    deployLogs: string;
    errorMessage: string | null;
    startedAt: string;
    completedAt: string | null;
  }>;
  database: { id: string; name: string; status: string; hostAlias: string; port: number } | null;
}

interface ProjectConnectivityResponse {
  projectId: string;
  projectNetwork: string;
  frontends: Array<{
    serviceId: string;
    name: string;
    slug: string;
    framework: string;
    status: string;
    publicUrls: string[];
    linkedBackendSlug: string | null;
    linkedBackendName: string | null;
    targetPublicApiUrl: string | null;
    internalProxyUrl: string | null;
    injectedBuildEnvKeys: string[];
  }>;
  backends: Array<{
    serviceId: string;
    name: string;
    slug: string;
    status: string;
    internalPort: number;
    internalUrl: string;
    publicUrls: string[];
    corsEnabled: boolean;
    effectiveCorsOrigins: string[];
    storedCorsOrigins: string[];
  }>;
  database: {
    configured: boolean;
    id?: string;
    name?: string;
    status?: string;
    internalUrl?: string;
  };
  warnings: string[];
}

interface EnvVarItem {
  id: string;
  key: string;
  environment: string;
  isSecret: boolean;
  valuePreview: string;
}

function ProjectDetailContent({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [detail, setDetail] = useState<ProjectDetailResponse | null>(null);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [connectivity, setConnectivity] = useState<ProjectConnectivityResponse | null>(null);
  const [suggestedCorsOrigins, setSuggestedCorsOrigins] = useState<string[]>([]);
  const [showAddService, setShowAddService] = useState(false);
  const [newSvcName, setNewSvcName] = useState('');
  const [newSvcSlug, setNewSvcSlug] = useState('');
  const [newSvcType, setNewSvcType] = useState<'frontend' | 'backend' | 'admin' | 'static' | 'custom'>('admin');
  const [newSvcRepo, setNewSvcRepo] = useState('');
  const [newSvcBranch, setNewSvcBranch] = useState('main');
  const [newSvcFramework, setNewSvcFramework] = useState('react-vite');
  const [newSvcPort, setNewSvcPort] = useState(80);
  const [newSvcDomain, setNewSvcDomain] = useState('');
  const [corsServiceId, setCorsServiceId] = useState<string | null>(null);
  const [corsOriginsText, setCorsOriginsText] = useState('');
  const [corsCredentials, setCorsCredentials] = useState(true);
  const [corsTestResult, setCorsTestResult] = useState<string | null>(null);
  const [envVars, setEnvVars] = useState<EnvVarItem[]>([]);
  const [revealedValues, setRevealedValues] = useState<Record<string, string>>({});
  const [runtimeLogs, setRuntimeLogs] = useState('');
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvValue, setNewEnvValue] = useState('');
  const [newEnvSecret, setNewEnvSecret] = useState(true);
  const [webhookInfo, setWebhookInfo] = useState<{ webhookUrl: string; webhookSecret: string | null } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [proj, svcRes, envs, logs, connRes] = await Promise.all([
        apiFetch<ProjectDetailResponse>(`/api/projects/${projectId}`),
        apiFetch<{ services: ServiceItem[]; suggestedCorsOrigins: string[] }>(`/api/projects/${projectId}/services`),
        apiFetch<{ envVars: EnvVarItem[] }>(`/api/projects/${projectId}/env`),
        apiFetch<{ logs: string }>(`/api/projects/${projectId}/logs`).catch(() => ({ logs: '' })),
        apiFetch<ProjectConnectivityResponse>(`/api/projects/${projectId}/connectivity`).catch(() => null),
      ]);
      setDetail(proj);
      setServices(svcRes.services);
      setSuggestedCorsOrigins(svcRes.suggestedCorsOrigins);
      setEnvVars(envs.envVars);
      setRuntimeLogs(logs.logs);
      setConnectivity(connRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load project');
    }
  }, [projectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Live WebSocket updates for active deployment
  const activeDeployment = detail?.deployments[0];
  useEffect(() => {
    if (!activeDeployment) return;
    const wsUrl = getWebSocketUrl();
    if (!wsUrl) return;
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'subscribe', channel: `deployment:${activeDeployment.id}` }));
      ws.send(JSON.stringify({ type: 'subscribe', channel: `project:${projectId}` }));
    };
    ws.onmessage = () => {
      void loadData();
    };
    return () => ws.close();
  }, [activeDeployment?.id, projectId, loadData]);

  async function triggerDeploy() {
    setError(null);
    await apiFetch(`/api/projects/${projectId}/deploy`, { method: 'POST', body: '{}' });
    await loadData();
  }

  async function triggerRollback(targetDeploymentId: string) {
    setError(null);
    await apiFetch(`/api/projects/${projectId}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ targetDeploymentId }),
    });
    await loadData();
  }

  async function containerAction(action: 'start' | 'stop' | 'restart') {
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/container/${action}`, { method: 'POST', body: '{}' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Container action failed');
    }
  }

  async function addEnvVar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/env`, {
        method: 'PUT',
        body: JSON.stringify({ key: newEnvKey, value: newEnvValue, isSecret: newEnvSecret }),
      });
      setNewEnvKey('');
      setNewEnvValue('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save env variable');
    }
  }

  async function revealEnv(envId: string) {
    try {
      const res = await apiFetch<{ value: string }>(`/api/projects/${projectId}/env/${envId}/reveal`, {
        method: 'POST',
        body: '{}',
      });
      setRevealedValues((prev) => ({ ...prev, [envId]: res.value }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reveal secret');
    }
  }

  async function deleteEnv(envId: string) {
    await apiFetch(`/api/projects/${projectId}/env/${envId}`, { method: 'DELETE' });
    await loadData();
  }

  async function toggleWebhook() {
    if (!detail) return;
    const res = await apiFetch<{ autoDeployEnabled: boolean; webhookUrl: string; webhookSecret: string | null }>(
      `/api/projects/${projectId}/webhook/toggle`,
      {
        method: 'POST',
        body: JSON.stringify({ enabled: !detail.project.autoDeployEnabled }),
      },
    );
    setWebhookInfo(res);
    await loadData();
  }

  async function deleteProject() {
    if (!confirm('Delete this project and stop its containers?')) return;
    await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE' });
    router.push('/projects');
  }

  async function addService(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/services`, {
        method: 'POST',
        body: JSON.stringify({
          name: newSvcName.trim(),
          slug: newSvcSlug.trim().toLowerCase(),
          serviceType: newSvcType,
          repositoryUrl: newSvcRepo.trim(),
          branch: newSvcBranch.trim(),
          framework: newSvcFramework,
          internalPort: Number(newSvcPort) || 80,
          domains: newSvcDomain.trim() ? [newSvcDomain.trim().toLowerCase()] : [],
        }),
      });
      setNewSvcName('');
      setNewSvcSlug('');
      setNewSvcRepo('');
      setNewSvcDomain('');
      setShowAddService(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add service');
    }
  }

  async function deploySingleService(serviceId: string) {
    setError(null);
    await apiFetch(`/api/services/${serviceId}/deploy`, { method: 'POST', body: '{}' });
    await loadData();
  }

  async function syncConnectivity(redeploy: boolean) {
    setError(null);
    setSyncNotice(null);
    setSyncing(true);
    try {
      const res = await apiFetch<{
        synced: boolean;
        triggeredDeployments: string[];
        connectivity: ProjectConnectivityResponse;
      }>(`/api/projects/${projectId}/connectivity/sync`, {
        method: 'POST',
        body: JSON.stringify({ redeploy }),
      });
      setConnectivity(res.connectivity);
      setSyncNotice(
        redeploy && res.triggeredDeployments.length > 0
          ? `Connectivity synced and queued ${res.triggeredDeployments.length} deployment(s).`
          : 'Connectivity links and CORS defaults synced. Redeploy services to bake updated frontend build variables.',
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync connectivity');
    } finally {
      setSyncing(false);
    }
  }

  function openCorsEditor(svc: ServiceItem) {
    setCorsServiceId(svc.id);
    setCorsTestResult(null);
    const origins = svc.corsConfig?.allowedOrigins?.length
      ? svc.corsConfig.allowedOrigins
      : suggestedCorsOrigins;
    setCorsOriginsText(origins.join(', '));
    setCorsCredentials(svc.corsConfig?.allowCredentials ?? true);
  }

  async function saveCorsConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!corsServiceId) return;
    setError(null);
    try {
      const allowedOrigins = corsOriginsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await apiFetch(`/api/services/${corsServiceId}/cors`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: true,
          allowedOrigins,
          allowCredentials: corsCredentials,
          injectEnvVars: true,
        }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save CORS configuration');
    }
  }

  async function testCorsPreflight() {
    if (!corsServiceId) return;
    setCorsTestResult(null);
    const origin = corsOriginsText.split(',')[0]?.trim();
    if (!origin) return;
    try {
      const res = await apiFetch<{ corsAllowed: boolean; statusCode: number; allowOrigin: string | null }>(
        `/api/services/${corsServiceId}/cors/test`,
        { method: 'POST', body: JSON.stringify({ origin }) },
      );
      setCorsTestResult(
        res.corsAllowed
          ? `Preflight OK (HTTP ${res.statusCode}, Access-Control-Allow-Origin: ${res.allowOrigin})`
          : `Preflight reached container (HTTP ${res.statusCode}), Access-Control-Allow-Origin=${res.allowOrigin ?? 'missing'}`,
      );
    } catch (err) {
      setCorsTestResult(err instanceof Error ? err.message : 'Preflight failed');
    }
  }

  if (!detail) {
    return (
      <div className="py-12 text-center text-xs text-[var(--dp-text-muted)]">
        {error || 'Loading project details…'}
      </div>
    );
  }

  const { project, domains, deployments, database } = detail;
  const primaryDomain = domains[0];

  return (
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {syncNotice && <AlertBanner variant="success">{syncNotice}</AlertBanner>}

      {/* Header bar */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h2 className="text-[15px] font-semibold tracking-tight text-[var(--dp-text)]">{project.name}</h2>
              <StatusBadge status={project.status} />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--dp-text-muted)]">
              <span className="rounded border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] px-1.5 py-0.5 font-mono text-[var(--dp-text-secondary)]">
                {project.framework}
              </span>
              <span className="font-mono">{project.branch}</span>
              <span>·</span>
              <span className="capitalize">{project.hostingType}</span>
              {primaryDomain && (
                <>
                  <span>·</span>
                  <a
                    href={`${primaryDomain.sslStatus === 'active' ? 'https' : 'http'}://${primaryDomain.hostname}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[var(--dp-accent)] hover:underline"
                  >
                    {primaryDomain.hostname}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={() => containerAction('start')}>
              <Play className="h-3.5 w-3.5" /> Start
            </Button>
            <Button size="sm" variant="outline" onClick={() => containerAction('stop')}>
              <Square className="h-3.5 w-3.5" /> Stop
            </Button>
            <Button size="sm" variant="outline" onClick={() => containerAction('restart')}>
              <RefreshCw className="h-3.5 w-3.5" /> Restart
            </Button>
            <Button size="sm" onClick={triggerDeploy}>
              <Rocket className="h-3.5 w-3.5" /> Deploy Project
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Full-Stack Connectivity & Routing */}
      {connectivity && (connectivity.frontends.length > 0 || connectivity.backends.length > 0) && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Network className="h-4 w-4 text-[var(--dp-accent)]" />
              <div>
                <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">
                  Full-Stack Connectivity &amp; Routing
                </h3>
                <p className="text-[11px] text-[var(--dp-text-muted)]">
                  Docker network <span className="font-mono text-[var(--dp-text-secondary)]">{connectivity.projectNetwork}</span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button size="xs" variant="outline" disabled={syncing} onClick={() => void syncConnectivity(false)}>
                Sync Config
              </Button>
              <Button size="xs" disabled={syncing} onClick={() => void syncConnectivity(true)}>
                <RefreshCw className="h-3 w-3" /> Sync &amp; Redeploy
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {connectivity.warnings.length > 0 && (
              <AlertBanner variant="warning">
                <ul className="list-disc space-y-0.5 pl-4">
                  {connectivity.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </AlertBanner>
            )}

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {connectivity.frontends.map((fe) => (
                <div
                  key={fe.serviceId}
                  className="rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3 text-xs space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--dp-text)]">Frontend: {fe.name}</span>
                    <StatusBadge status={fe.status} />
                  </div>
                  <div className="space-y-1 text-[11px] text-[var(--dp-text-secondary)]">
                    <div>
                      Public URL:{' '}
                      <span className="font-mono text-[var(--dp-text)]">
                        {fe.publicUrls[0] || 'Pending domain'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>API Target</span>
                      <ArrowRight className="h-3 w-3 text-[var(--dp-text-muted)]" />
                      <span className="font-mono font-medium text-[var(--dp-accent)]">
                        {fe.targetPublicApiUrl || 'None paired'}
                      </span>
                    </div>
                    {fe.internalProxyUrl && (
                      <div>
                        Nginx <span className="font-mono">/api/</span> internal proxy:{' '}
                        <span className="font-mono text-[var(--dp-text)]">{fe.internalProxyUrl}</span>
                      </div>
                    )}
                    {fe.injectedBuildEnvKeys.length > 0 && (
                      <div className="pt-1 text-[10px] text-[var(--dp-text-muted)]">
                        Build &amp; runtime vars injected:{' '}
                        <span className="font-mono">{fe.injectedBuildEnvKeys.slice(0, 4).join(', ')}</span> +{' '}
                        <span className="font-mono">/dockpilot-config.js</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {connectivity.backends.map((be) => (
                <div
                  key={be.serviceId}
                  className="rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3 text-xs space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--dp-text)]">Backend: {be.name}</span>
                    <StatusBadge status={be.status} />
                  </div>
                  <div className="space-y-1 text-[11px] text-[var(--dp-text-secondary)]">
                    <div>
                      Public API:{' '}
                      <span className="font-mono text-[var(--dp-text)]">
                        {be.publicUrls[0] || 'Internal-only (/api proxy)'}
                      </span>
                    </div>
                    <div>
                      Internal DNS: <span className="font-mono text-[var(--dp-text)]">{be.internalUrl}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <CheckCircle2 className="h-3 w-3 text-[var(--dp-success)]" />
                      <span>CORS Origins:</span>
                      <span className="font-mono text-[var(--dp-text)]">
                        {be.effectiveCorsOrigins.length > 0
                          ? be.effectiveCorsOrigins.join(', ')
                          : 'None derived yet'}
                      </span>
                    </div>
                    {connectivity.database.configured && (
                      <div className="flex items-center gap-1 pt-0.5">
                        <Database className="h-3 w-3 text-[var(--dp-text-muted)]" />
                        <span className="font-mono text-[var(--dp-text-muted)]">
                          {connectivity.database.internalUrl}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Services & CORS Manager */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <h3 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
            <Layers className="h-4 w-4 text-[var(--dp-text-muted)]" /> Services ({services.length})
          </h3>
          <Button size="xs" variant="outline" onClick={() => setShowAddService(!showAddService)}>
            <Plus className="h-3.5 w-3.5" /> Add Service
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {showAddService && (
            <form
              onSubmit={addService}
              className="space-y-3 rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3 text-xs"
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input required placeholder="Service Name (e.g. Admin)" value={newSvcName} onChange={(e) => setNewSvcName(e.target.value)} />
                <Input required placeholder="slug (e.g. admin)" value={newSvcSlug} onChange={(e) => setNewSvcSlug(e.target.value.toLowerCase())} />
                <Select value={newSvcType} onChange={(e) => setNewSvcType(e.target.value as typeof newSvcType)}>
                  <option value="frontend">Frontend</option>
                  <option value="backend">Backend</option>
                  <option value="admin">Admin</option>
                  <option value="static">Static</option>
                  <option value="custom">Custom</option>
                </Select>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <Input className="sm:col-span-2" required placeholder="https://github.com/org/repo.git" value={newSvcRepo} onChange={(e) => setNewSvcRepo(e.target.value)} />
                <Input required placeholder="main" value={newSvcBranch} onChange={(e) => setNewSvcBranch(e.target.value)} />
                <Select value={newSvcFramework} onChange={(e) => setNewSvcFramework(e.target.value)}>
                  {Object.values(SUPPORTED_FRAMEWORKS).map((fw) => (
                    <option key={fw.id} value={fw.id}>{fw.name}</option>
                  ))}
                </Select>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input type="number" placeholder="Port (e.g. 80)" value={newSvcPort} onChange={(e) => setNewSvcPort(Number(e.target.value))} />
                <Input placeholder="Domain (e.g. admin.example.com)" value={newSvcDomain} onChange={(e) => setNewSvcDomain(e.target.value)} />
                <Button type="submit" size="sm">Create Service</Button>
              </div>
            </form>
          )}

          <div className="divide-y divide-[var(--dp-border-subtle)] rounded-md border border-[var(--dp-border)]">
            {services.map((svc) => (
              <div key={svc.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 font-semibold text-[var(--dp-text)]">
                    <span>{svc.name}</span>
                    <span className="rounded border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] px-1.5 py-0.5 text-[10px] font-normal capitalize text-[var(--dp-text-secondary)]">
                      {svc.serviceType}
                    </span>
                    <StatusBadge status={svc.status} />
                  </div>
                  <div className="text-[11px] text-[var(--dp-text-muted)]">
                    {svc.framework} · <span className="font-mono">{svc.branch}</span> · Port {svc.internalPort}
                    {svc.domains.length > 0 && ` · ${svc.domains.map((d) => d.hostname).join(', ')}`}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {svc.serviceType === 'backend' && (
                    <Button size="xs" variant="outline" onClick={() => openCorsEditor(svc)}>
                      <ShieldCheck className="h-3.5 w-3.5" /> CORS
                    </Button>
                  )}
                  <Button size="xs" variant="outline" onClick={() => deploySingleService(svc.id)}>
                    <Rocket className="h-3.5 w-3.5" /> Deploy Service
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {corsServiceId && (
            <form
              onSubmit={saveCorsConfig}
              className="space-y-3 rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-4 text-xs"
            >
              <div className="font-semibold text-[var(--dp-text)]">CORS Configuration Manager</div>
              <p className="text-[var(--dp-text-secondary)]">
                DockPilot injects <span className="font-mono text-[var(--dp-text)]">CORS_ORIGIN</span> /{' '}
                <span className="font-mono text-[var(--dp-text)]">CORS_ORIGINS</span> /{' '}
                <span className="font-mono text-[var(--dp-text)]">ALLOWED_ORIGINS</span> at runtime without rewriting repository code.
              </p>
              <div>
                <label className="mb-1 block font-medium text-[var(--dp-text-secondary)]">Allowed Origins (comma-separated)</label>
                <Input
                  placeholder="https://shop.example.com"
                  value={corsOriginsText}
                  onChange={(e) => setCorsOriginsText(e.target.value)}
                />
              </div>
              <label className="flex items-center gap-2 text-[var(--dp-text-secondary)]">
                <input type="checkbox" checked={corsCredentials} onChange={(e) => setCorsCredentials(e.target.checked)} />
                Allow Credentials (wildcard * is forbidden when enabled)
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm">Save CORS Config</Button>
                <Button type="button" size="sm" variant="outline" onClick={testCorsPreflight}>Test Live Preflight</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setCorsServiceId(null)}>Close</Button>
              </div>
              {corsTestResult && (
                <div className="rounded border border-[var(--dp-border)] bg-[var(--dp-surface)] p-2 font-mono text-[11px] text-[var(--dp-text)]">
                  {corsTestResult}
                </div>
              )}
              {services.find((s) => s.id === corsServiceId)?.corsGuidance && (
                <pre className="overflow-auto rounded-md border border-[var(--dp-border)] bg-[#080A0D] p-3 font-mono text-[11px] text-[#D8E1EC]">
                  {services.find((s) => s.id === corsServiceId)?.corsGuidance?.snippet}
                </pre>
              )}
            </form>
          )}
        </CardContent>
      </Card>

      {/* Latest Deployment Logs */}
      {activeDeployment && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">Latest Deployment</h3>
              <p className="text-[11px] text-[var(--dp-text-muted)]">
                Step: {activeDeployment.currentStep}
                {activeDeployment.commitSha ? ` · Commit ${activeDeployment.commitSha.slice(0, 7)}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge status={activeDeployment.status} />
              <Link
                href={`/deployments/${activeDeployment.id}`}
                className="text-[11px] font-medium text-[var(--dp-accent)] hover:underline"
              >
                Inspect →
              </Link>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {activeDeployment.errorMessage && (
              <AlertBanner variant="error">{activeDeployment.errorMessage}</AlertBanner>
            )}
            <pre className="max-h-64 overflow-auto rounded-md border border-[var(--dp-border)] bg-[#080A0D] p-3 font-mono text-[11px] leading-relaxed text-[#D8E1EC]">
              {activeDeployment.buildLogs || activeDeployment.deployLogs || 'Waiting for build output…'}
              {activeDeployment.buildLogs && activeDeployment.deployLogs ? `\n${activeDeployment.deployLogs}` : ''}
            </pre>
          </CardContent>
        </Card>
      )}

      {/* Runtime Container Logs */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">Live Application Logs</h3>
          <Button size="xs" variant="outline" onClick={loadData}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </CardHeader>
        <CardContent>
          <pre className="max-h-56 overflow-auto rounded-md border border-[var(--dp-border)] bg-[#080A0D] p-3 font-mono text-[11px] leading-relaxed text-[#D8E1EC]">
            {runtimeLogs || 'No container output available yet.'}
          </pre>
        </CardContent>
      </Card>

      {/* Environment Variables */}
      <Card>
        <CardHeader>
          <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">Environment Variables</h3>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={addEnvVar} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <Input
              className="sm:col-span-4 font-mono text-xs"
              placeholder="VARIABLE_NAME"
              required
              value={newEnvKey}
              onChange={(e) => setNewEnvKey(e.target.value.toUpperCase())}
            />
            <Input
              className="sm:col-span-5 text-xs"
              type={newEnvSecret ? 'password' : 'text'}
              placeholder="Value"
              required
              value={newEnvValue}
              onChange={(e) => setNewEnvValue(e.target.value)}
            />
            <label className="sm:col-span-1 flex items-center gap-1 text-xs text-[var(--dp-text-secondary)]">
              <input
                type="checkbox"
                checked={newEnvSecret}
                onChange={(e) => setNewEnvSecret(e.target.checked)}
              />
              Secret
            </label>
            <Button type="submit" size="sm" className="sm:col-span-2">
              <Plus className="h-3.5 w-3.5" /> Save
            </Button>
          </form>

          {envVars.length === 0 ? (
            <p className="text-xs text-[var(--dp-text-muted)]">No environment variables configured.</p>
          ) : (
            <div className="divide-y divide-[var(--dp-border-subtle)] rounded-md border border-[var(--dp-border)]">
              {envVars.map((ev) => (
                <div key={ev.id} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-[var(--dp-text)]">{ev.key}</span>
                    <span className="ml-3 font-mono text-[var(--dp-text-muted)]">
                      {revealedValues[ev.id] ?? ev.valuePreview}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {ev.isSecret && !revealedValues[ev.id] && (
                      <Button size="xs" variant="ghost" onClick={() => revealEnv(ev.id)}>
                        <Eye className="h-3.5 w-3.5" /> Reveal
                      </Button>
                    )}
                    <Button size="xs" variant="ghost" onClick={() => deleteEnv(ev.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-[var(--dp-error)]" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Deployment History + Rollback */}
      <Card>
        <CardHeader>
          <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">Deployment History &amp; Rollback</h3>
        </CardHeader>
        <Table>
          <thead>
            <tr>
              <Th>Trigger</Th>
              <Th>Branch / Commit</Th>
              <Th>Status</Th>
              <Th>Started</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </thead>
          <tbody>
            {deployments.map((d, index) => (
              <tr key={d.id} className="hover:bg-[var(--dp-bg-elevated)]">
                <Td className="capitalize">{d.triggerSource}</Td>
                <Td className="font-mono">
                  {d.branch} {d.commitSha ? `(${d.commitSha.slice(0, 7)})` : ''}
                </Td>
                <Td>
                  <StatusBadge status={d.status} />
                </Td>
                <Td className="text-[var(--dp-text-muted)]">{new Date(d.startedAt).toLocaleString()}</Td>
                <Td className="text-right">
                  <div className="inline-flex items-center gap-2">
                    <Link
                      href={`/deployments/${d.id}`}
                      className="text-[11px] font-medium text-[var(--dp-accent)] hover:underline"
                    >
                      Details
                    </Link>
                    {index > 0 && d.status === 'succeeded' && (
                      <Button size="xs" variant="outline" onClick={() => triggerRollback(d.id)}>
                        <RotateCcw className="h-3 w-3" /> Rollback
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      {/* Webhook Auto-Redeploy & Danger Zone */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--dp-text)]">
              <Webhook className="h-4 w-4 text-[var(--dp-text-muted)]" /> GitHub Auto-Redeploy
            </h3>
            <Button size="xs" variant="outline" onClick={toggleWebhook}>
              {project.autoDeployEnabled ? 'Disable' : 'Enable'}
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-[var(--dp-text-secondary)]">
            <p>
              Status:{' '}
              <span className="font-semibold text-[var(--dp-text)]">
                {project.autoDeployEnabled ? 'Enabled' : 'Disabled'}
              </span>
            </p>
            {webhookInfo?.webhookSecret && (
              <div className="rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-2.5 font-mono text-[11px] break-all text-[var(--dp-text)]">
                <div>URL: {webhookInfo.webhookUrl}</div>
                <div>Secret (save now): {webhookInfo.webhookSecret}</div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">Project Danger Zone</h3>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-3">
            <div className="text-xs text-[var(--dp-text-muted)]">
              {database ? `Attached DB: ${database.name} (${database.status})` : 'No managed database attached.'}
            </div>
            <Button size="sm" variant="danger" onClick={deleteProject}>
              Delete Project
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  return (
    <DashboardShell title="Project Details" subtitle="Services, full-stack connectivity, logs, and deployments">
      {() => <ProjectDetailContent projectId={params.id} />}
    </DashboardShell>
  );
}
