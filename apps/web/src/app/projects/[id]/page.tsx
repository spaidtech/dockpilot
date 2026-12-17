'use client';

import React, { useCallback, useEffect, useState } from 'react';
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
} from 'lucide-react';
import { SUPPORTED_FRAMEWORKS } from '@dockpilot/shared';
import { DashboardShell } from '@/components/shell';
import { Button, Card, CardContent, CardHeader, Input, Select, StatusBadge } from '@/components/ui';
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
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [proj, svcRes, envs, logs] = await Promise.all([
        apiFetch<ProjectDetailResponse>(`/api/projects/${projectId}`),
        apiFetch<{ services: ServiceItem[]; suggestedCorsOrigins: string[] }>(`/api/projects/${projectId}/services`),
        apiFetch<{ envVars: EnvVarItem[] }>(`/api/projects/${projectId}/env`),
        apiFetch<{ logs: string }>(`/api/projects/${projectId}/logs`).catch(() => ({ logs: '' })),
      ]);
      setDetail(proj);
      setServices(svcRes.services);
      setSuggestedCorsOrigins(svcRes.suggestedCorsOrigins);
      setEnvVars(envs.envVars);
      setRuntimeLogs(logs.logs);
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

  if (!detail) return <div className="text-sm text-slate-500">{error || 'Loading project…'}</div>;

  const { project, domains, deployments, database } = detail;
  const primaryDomain = domains[0];

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">{error}</div>
      )}

      {/* Header Actions */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-semibold text-slate-900">{project.name}</h2>
              <StatusBadge status={project.status} />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
              <span>{project.framework}</span>
              <span>·</span>
              <span className="font-mono">{project.branch}</span>
              {primaryDomain && (
                <>
                  <span>·</span>
                  <a
                    href={`${primaryDomain.sslStatus === 'active' ? 'https' : 'http'}://${primaryDomain.hostname}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-slate-800 hover:underline"
                  >
                    {primaryDomain.hostname}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
              <Rocket className="h-3.5 w-3.5" /> Redeploy
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Project Services & CORS Manager */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Layers className="h-4 w-4" /> Services ({services.length})
          </h3>
          <Button size="sm" variant="outline" onClick={() => setShowAddService(!showAddService)}>
            <Plus className="h-3.5 w-3.5" /> Add Service
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {showAddService && (
            <form onSubmit={addService} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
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

          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {services.map((svc) => (
              <div key={svc.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 font-semibold text-slate-900">
                    <span>{svc.name}</span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal capitalize text-slate-600">
                      {svc.serviceType}
                    </span>
                    <StatusBadge status={svc.status} />
                  </div>
                  <div className="text-slate-500">
                    {svc.framework} · <span className="font-mono">{svc.branch}</span> · Port {svc.internalPort}
                    {svc.domains.length > 0 && ` · ${svc.domains.map((d) => d.hostname).join(', ')}`}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {svc.serviceType === 'backend' && (
                    <Button size="sm" variant="outline" onClick={() => openCorsEditor(svc)}>
                      <ShieldCheck className="h-3.5 w-3.5" /> CORS
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => deploySingleService(svc.id)}>
                    <Rocket className="h-3.5 w-3.5" /> Deploy Service
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {corsServiceId && (
            <form onSubmit={saveCorsConfig} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs">
              <div className="font-semibold text-slate-900">CORS Configuration Manager</div>
              <p className="text-slate-600">
                DockPilot injects <span className="font-mono">CORS_ORIGIN</span> / <span className="font-mono">ALLOWED_ORIGINS</span> at runtime without rewriting your repository code.
              </p>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Allowed Origins (comma-separated)</label>
                <Input
                  placeholder="https://shop.example.com"
                  value={corsOriginsText}
                  onChange={(e) => setCorsOriginsText(e.target.value)}
                />
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" checked={corsCredentials} onChange={(e) => setCorsCredentials(e.target.checked)} />
                Allow Credentials (wildcard * is forbidden when enabled)
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm">Save CORS Config</Button>
                <Button type="button" size="sm" variant="outline" onClick={testCorsPreflight}>Test Live Preflight</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setCorsServiceId(null)}>Close</Button>
              </div>
              {corsTestResult && <div className="rounded bg-white p-2 font-mono text-[11px]">{corsTestResult}</div>}
              {services.find((s) => s.id === corsServiceId)?.corsGuidance && (
                <pre className="overflow-auto rounded bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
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
              <h3 className="text-sm font-semibold text-slate-900">Latest Deployment</h3>
              <p className="text-xs text-slate-500">
                Step: {activeDeployment.currentStep}
                {activeDeployment.commitSha ? ` · Commit ${activeDeployment.commitSha.slice(0, 7)}` : ''}
              </p>
            </div>
            <StatusBadge status={activeDeployment.status} />
          </CardHeader>
          <CardContent className="space-y-3">
            {activeDeployment.errorMessage && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {activeDeployment.errorMessage}
              </div>
            )}
            <pre className="max-h-64 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-100">
              {activeDeployment.buildLogs || activeDeployment.deployLogs || 'Waiting for build output…'}
              {activeDeployment.buildLogs && activeDeployment.deployLogs ? `\n${activeDeployment.deployLogs}` : ''}
            </pre>
          </CardContent>
        </Card>
      )}

      {/* Runtime Container Logs */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">Live Application Logs</h3>
          <Button size="sm" variant="outline" onClick={loadData}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </CardHeader>
        <CardContent>
          <pre className="max-h-56 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-200">
            {runtimeLogs || 'No container output available yet.'}
          </pre>
        </CardContent>
      </Card>

      {/* Environment Variables */}
      <Card>
        <CardHeader>
          <h3 className="text-sm font-semibold text-slate-900">Environment Variables</h3>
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
            <label className="sm:col-span-1 flex items-center gap-1 text-xs text-slate-600">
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
            <p className="text-xs text-slate-500">No environment variables configured.</p>
          ) : (
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {envVars.map((ev) => (
                <div key={ev.id} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-slate-900">{ev.key}</span>
                    <span className="ml-3 font-mono text-slate-500">
                      {revealedValues[ev.id] ?? ev.valuePreview}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {ev.isSecret && !revealedValues[ev.id] && (
                      <Button size="sm" variant="ghost" onClick={() => revealEnv(ev.id)}>
                        <Eye className="h-3.5 w-3.5" /> Reveal
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => deleteEnv(ev.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-red-600" />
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
          <h3 className="text-sm font-semibold text-slate-900">Deployment History & Rollback</h3>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-slate-100">
            {deployments.map((d, index) => (
              <div key={d.id} className="flex items-center justify-between px-5 py-3 text-xs">
                <div>
                  <div className="font-medium text-slate-900">
                    {d.triggerSource} · <span className="font-mono">{d.branch}</span>{' '}
                    {d.commitSha ? `(${d.commitSha.slice(0, 7)})` : ''}
                  </div>
                  <div className="text-slate-500">{new Date(d.startedAt).toLocaleString()}</div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={d.status} />
                  {index > 0 && d.status === 'succeeded' && (
                    <Button size="sm" variant="outline" onClick={() => triggerRollback(d.id)}>
                      <RotateCcw className="h-3 w-3" /> Rollback
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Webhook Auto-Redeploy & Database Info */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Webhook className="h-4 w-4" /> GitHub Auto-Redeploy
            </h3>
            <Button size="sm" variant="outline" onClick={toggleWebhook}>
              {project.autoDeployEnabled ? 'Disable' : 'Enable'}
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-slate-600">
            <p>
              Status: <span className="font-semibold">{project.autoDeployEnabled ? 'Enabled' : 'Disabled'}</span>
            </p>
            {webhookInfo?.webhookSecret && (
              <div className="rounded-lg bg-slate-100 p-2 font-mono text-[11px] break-all">
                <div>URL: {webhookInfo.webhookUrl}</div>
                <div>Secret (save now): {webhookInfo.webhookSecret}</div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h3 className="text-sm font-semibold text-slate-900">Project Danger Zone</h3>
          </CardHeader>
          <CardContent className="flex items-center justify-between">
            <div className="text-xs text-slate-500">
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
    <DashboardShell title="Project Details" subtitle="Deployments, logs, secrets, and container lifecycle">
      {() => <ProjectDetailContent projectId={params.id} />}
    </DashboardShell>
  );
}
