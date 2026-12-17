'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Globe,
  Layers,
  Box,
  Github,
  Search,
  Sparkles,
  Database,
  Rocket,
  AlertTriangle,
  Plus,
  Trash2,
  Check,
} from 'lucide-react';
import { SUPPORTED_FRAMEWORKS } from '@dockpilot/shared';
import { DashboardShell } from '@/components/shell';
import { Button, Card, CardContent, CardHeader, Input, Select, cn } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  cloneUrl: string;
  defaultBranch: string;
  description: string | null;
}

interface Department {
  id: string;
  name: string;
}

interface AnalysisResponse {
  analysis: {
    hostingType: 'static' | 'fullstack' | 'custom';
    confidence: 'high' | 'medium' | 'low';
    needsUserConfirmation: boolean;
    reasons: string[];
    warnings: string[];
    primary: {
      directory: string;
      frameworkId: string;
      frameworkName: string;
      buildCommand: string | null;
      startCommand: string | null;
      outputDirectory: string | null;
      port: number;
      healthCheckPath: string;
    };
    backend: {
      directory: string;
      frameworkId: string;
      frameworkName: string;
      buildCommand: string | null;
      startCommand: string | null;
      port: number;
    } | null;
    envVarHints: string[];
    databaseHint: {
      recommended: 'none' | 'postgresql';
      detectedEngine: string;
      reason: string;
    };
  };
}

function NewProjectWizard() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);

  // Step 1
  const [hostingType, setHostingType] = useState<'static' | 'fullstack' | 'custom'>('static');
  const [repoMode, setRepoMode] = useState<'single' | 'split'>('single');

  // Step 2
  const [ghStatus, setGhStatus] = useState<{ oauthConfigured: boolean; connected: boolean; connection: { githubLogin: string } | null } | null>(null);
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [repoSearch, setRepoSearch] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [branches, setBranches] = useState<string[]>([]);
  const [backendRepositoryUrl, setBackendRepositoryUrl] = useState('');
  const [backendBranch, setBackendBranch] = useState('main');

  // Step 3
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<AnalysisResponse['analysis'] | null>(null);
  const [confirmedUncertain, setConfirmedUncertain] = useState(false);

  // Step 4
  const [departments, setDepartments] = useState<Department[]>([]);
  const [departmentId, setDepartmentId] = useState('');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [framework, setFramework] = useState('react-vite');
  const [backendFramework, setBackendFramework] = useState('node-express');
  const [rootDirectory, setRootDirectory] = useState('.');
  const [frontendDirectory, setFrontendDirectory] = useState('frontend');
  const [backendDirectory, setBackendDirectory] = useState('backend');
  const [buildCommand, setBuildCommand] = useState('npm run build');
  const [startCommand, setStartCommand] = useState('');
  const [outputDirectory, setOutputDirectory] = useState('dist');
  const [backendBuildCommand, setBackendBuildCommand] = useState('');
  const [backendStartCommand, setBackendStartCommand] = useState('npm run start');
  const [internalPort, setInternalPort] = useState(80);
  const [backendPort, setBackendPort] = useState(4000);
  const [dockerfilePath, setDockerfilePath] = useState('Dockerfile');
  const [primaryDomain, setPrimaryDomain] = useState('');
  const [backendDomain, setBackendDomain] = useState('');
  const [envVars, setEnvVars] = useState<Array<{ key: string; value: string; isSecret: boolean }>>([]);

  // Step 5 & 6
  const [databaseOption, setDatabaseOption] = useState<'none' | 'postgresql'>('none');
  const [autoDeployEnabled, setAutoDeployEnabled] = useState(false);
  const [deploying, setDeploying] = useState(false);

  useEffect(() => {
    apiFetch<{ departments: Department[] }>('/api/team/departments')
      .then((res) => {
        setDepartments(res.departments);
        if (res.departments[0]) setDepartmentId(res.departments[0].id);
      })
      .catch(() => {});

    apiFetch<{ oauthConfigured: boolean; connected: boolean; connection: { githubLogin: string } | null }>('/api/github/status')
      .then((res) => {
        setGhStatus(res);
        if (res.connected) {
          void loadRepos('');
        }
      })
      .catch(() => {});
  }, []);

  async function loadRepos(q: string) {
    try {
      const res = await apiFetch<{ repositories: GitHubRepo[] }>(`/api/github/repos?q=${encodeURIComponent(q)}`);
      setRepos(res.repositories);
    } catch {
      // Ignore if GitHub not connected
    }
  }

  async function connectGitHub() {
    setError(null);
    try {
      const res = await apiFetch<{ authorizeUrl: string }>('/api/github/connect');
      window.location.href = res.authorizeUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start GitHub OAuth');
    }
  }

  async function selectGitHubRepo(repo: GitHubRepo) {
    setRepositoryUrl(repo.cloneUrl);
    setBranch(repo.defaultBranch);
    const derivedName = repo.name.replace(/[-_]+/g, ' ');
    if (!name) setName(derivedName);
    if (!slug) setSlug(repo.name.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40));

    const [owner, repoName] = repo.fullName.split('/');
    try {
      const br = await apiFetch<{ branches: Array<{ name: string }> }>(
        `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/branches`,
      );
      setBranches(br.branches.map((b) => b.name));
    } catch {
      setBranches([repo.defaultBranch]);
    }
  }

  async function runAnalyze() {
    setError(null);
    setAnalyzing(true);
    try {
      const res = await apiFetch<AnalysisResponse>('/api/github/analyze', {
        method: 'POST',
        body: JSON.stringify({ repositoryUrl, branch }),
      });
      const a = res.analysis;
      setAnalysis(a);
      setConfirmedUncertain(!a.needsUserConfirmation);

      setFramework(a.primary.frameworkId);
      setBuildCommand(a.primary.buildCommand ?? '');
      setStartCommand(a.primary.startCommand ?? '');
      setOutputDirectory(a.primary.outputDirectory ?? '');
      setInternalPort(a.primary.port);
      setRootDirectory(a.primary.directory);

      if (a.backend) {
        setHostingType('fullstack');
        setFrontendDirectory(a.primary.directory);
        setBackendDirectory(a.backend.directory);
        setBackendFramework(a.backend.frameworkId);
        setBackendBuildCommand(a.backend.buildCommand ?? '');
        setBackendStartCommand(a.backend.startCommand ?? '');
        setBackendPort(a.backend.port);
      }

      if (a.databaseHint.recommended === 'postgresql') {
        setDatabaseOption('postgresql');
      } else {
        setDatabaseOption('none');
      }

      if (a.envVarHints.length > 0 && envVars.length === 0) {
        setEnvVars(a.envVarHints.map((k) => ({ key: k, value: '', isSecret: true })));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Repository analysis failed; you can configure settings manually.');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleDeploy() {
    setError(null);
    setDeploying(true);
    try {
      const created = await apiFetch<{ project: { id: string } }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim().toLowerCase(),
          departmentId,
          hostingType,
          repoMode,
          repositoryUrl: repositoryUrl.trim(),
          branch: branch.trim(),
          backendRepositoryUrl: repoMode === 'split' ? backendRepositoryUrl.trim() : null,
          backendBranch: repoMode === 'split' ? backendBranch.trim() : null,
          framework,
          backendFramework: hostingType === 'fullstack' ? backendFramework : null,
          rootDirectory: rootDirectory || '.',
          frontendDirectory: hostingType === 'fullstack' ? frontendDirectory : null,
          backendDirectory: hostingType === 'fullstack' && repoMode === 'single' ? backendDirectory : null,
          buildCommand: buildCommand || null,
          startCommand: startCommand || null,
          outputDirectory: outputDirectory || null,
          backendBuildCommand: hostingType === 'fullstack' ? backendBuildCommand || null : null,
          backendStartCommand: hostingType === 'fullstack' ? backendStartCommand || null : null,
          internalPort: Number(internalPort) || 80,
          backendPort: hostingType === 'fullstack' ? Number(backendPort) || 4000 : null,
          dockerfilePath: hostingType === 'custom' ? dockerfilePath : null,
          databaseOption,
          autoDeployEnabled,
          domains: primaryDomain.trim() ? [primaryDomain.trim().toLowerCase()] : [],
          backendDomains:
            hostingType === 'fullstack' && backendDomain.trim()
              ? [backendDomain.trim().toLowerCase()]
              : [],
          envVars: envVars.filter((e) => e.key.trim().length > 0 && e.value.length > 0),
        }),
      });

      await apiFetch(`/api/projects/${created.project.id}/deploy`, {
        method: 'POST',
        body: '{}',
      });

      router.push(`/projects/${created.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deployment initiation failed');
      setDeploying(false);
    }
  }

  const steps = [
    'Hosting Type',
    'Connect Repository',
    'Analyze',
    'Configure',
    'Database',
    'Deploy',
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Progress bar */}
      <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--dp-border)] bg-[var(--dp-surface)] px-4 py-3">
        {steps.map((label, idx) => {
          const num = idx + 1;
          const active = step === num;
          const done = step > num;
          return (
            <div key={label} className="flex items-center gap-2 text-xs">
              <div
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold',
                  done
                    ? 'bg-[var(--dp-success)] text-white'
                    : active
                      ? 'bg-[var(--dp-accent)] text-white'
                      : 'bg-[var(--dp-bg-elevated)] text-[var(--dp-text-muted)] border border-[var(--dp-border)]',
                )}
              >
                {done ? <Check className="h-3.5 w-3.5" /> : num}
              </div>
              <span
                className={cn(
                  'hidden sm:inline',
                  active ? 'font-semibold text-[var(--dp-text)]' : 'text-[var(--dp-text-muted)]',
                )}
              >
                {label}
              </span>
            </div>
          );
        })}
      </div>

      {error && (
        <div className="rounded-md border border-[rgba(224,91,100,0.3)] bg-[var(--dp-error-soft)] px-4 py-3 text-xs text-[var(--dp-error)]">
          {error}
        </div>
      )}

      {/* Step 1: Choose hosting type */}
      {step === 1 && (
        <Card>
          <CardHeader>
            <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">1. What would you like to host?</h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                {
                  id: 'static' as const,
                  title: 'Static Website',
                  desc: 'React + Vite, Vue, Angular, Astro, or static HTML.',
                  icon: Globe,
                },
                {
                  id: 'fullstack' as const,
                  title: 'Frontend + Backend',
                  desc: 'Next.js, React + Node/Express, or Python/Laravel APIs.',
                  icon: Layers,
                },
                {
                  id: 'custom' as const,
                  title: 'Custom Application',
                  desc: 'Existing Dockerfile or custom container configuration.',
                  icon: Box,
                },
              ].map((opt) => {
                const Icon = opt.icon;
                const selected = hostingType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setHostingType(opt.id);
                      if (opt.id === 'static') {
                        setInternalPort(80);
                        setFramework('react-vite');
                      } else if (opt.id === 'fullstack') {
                        setInternalPort(3000);
                        setFramework('nextjs');
                      } else {
                        setInternalPort(3000);
                      }
                    }}
                    className={cn(
                      'flex cursor-pointer flex-col items-start rounded-md border p-4 text-left transition-colors',
                      selected
                        ? 'border-[var(--dp-accent)] bg-[var(--dp-accent-soft)]'
                        : 'border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] hover:border-[var(--dp-text-muted)]',
                    )}
                  >
                    <Icon className="mb-3 h-5 w-5 text-[var(--dp-accent)]" />
                    <div className="text-[13px] font-semibold text-[var(--dp-text)]">{opt.title}</div>
                    <p className="mt-1 text-xs text-[var(--dp-text-muted)]">{opt.desc}</p>
                  </button>
                );
              })}
            </div>

            {hostingType === 'fullstack' && (
              <div className="rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3">
                <div className="mb-2 text-xs font-medium text-[var(--dp-text-secondary)]">Repository structure</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setRepoMode('single')}
                    className={cn(
                      'cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium',
                      repoMode === 'single'
                        ? 'border-[var(--dp-accent)] bg-[var(--dp-surface)] text-[var(--dp-text)]'
                        : 'border-[var(--dp-border)] text-[var(--dp-text-muted)]',
                    )}
                  >
                    Single repository (monorepo or Next.js)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepoMode('split')}
                    className={cn(
                      'cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium',
                      repoMode === 'split'
                        ? 'border-[var(--dp-accent)] bg-[var(--dp-surface)] text-[var(--dp-text)]'
                        : 'border-[var(--dp-border)] text-[var(--dp-text-muted)]',
                    )}
                  >
                    Separate frontend &amp; backend repos
                  </button>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <Button onClick={() => setStep(2)}>Continue</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 2: Connect GitHub & Select Repo */}
      {step === 2 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">2. Select Repository</h2>
            {ghStatus?.connected ? (
              <span className="text-xs text-[var(--dp-success)]">Connected as @{ghStatus.connection?.githubLogin}</span>
            ) : (
              <Button size="sm" variant="outline" onClick={connectGitHub}>
                <Github className="h-3.5 w-3.5" />
                Connect GitHub
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {ghStatus?.connected && (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-[var(--dp-text-muted)]" />
                  <Input
                    className="pl-9"
                    placeholder="Search your GitHub repositories…"
                    value={repoSearch}
                    onChange={(e) => {
                      setRepoSearch(e.target.value);
                      void loadRepos(e.target.value);
                    }}
                  />
                </div>
                <div className="max-h-48 divide-y divide-[var(--dp-border-subtle)] overflow-y-auto rounded-md border border-[var(--dp-border)]">
                  {repos.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[var(--dp-text-muted)]">No repositories matched.</div>
                  ) : (
                    repos.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => void selectGitHubRepo(r)}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between px-3 py-2 text-left text-xs hover:bg-[var(--dp-bg-elevated)]',
                          repositoryUrl === r.cloneUrl && 'bg-[var(--dp-accent-soft)]',
                        )}
                      >
                        <div>
                          <div className="font-medium text-[var(--dp-text)]">{r.fullName}</div>
                          {r.description && <div className="truncate text-[var(--dp-text-muted)]">{r.description}</div>}
                        </div>
                        <span className="rounded border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--dp-text-secondary)]">
                          {r.private ? 'Private' : 'Public'}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
                  Repository HTTPS URL
                </label>
                <Input
                  value={repositoryUrl}
                  onChange={(e) => setRepositoryUrl(e.target.value)}
                  placeholder="https://github.com/org/my-app.git"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Branch</label>
                {branches.length > 0 ? (
                  <Select value={branch} onChange={(e) => setBranch(e.target.value)}>
                    {branches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" />
                )}
              </div>
            </div>

            {hostingType === 'fullstack' && repoMode === 'split' && (
              <div className="grid grid-cols-1 gap-3 rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
                    Backend Repository HTTPS URL
                  </label>
                  <Input
                    value={backendRepositoryUrl}
                    onChange={(e) => setBackendRepositoryUrl(e.target.value)}
                    placeholder="https://github.com/org/my-api.git"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
                    Backend Branch
                  </label>
                  <Input value={backendBranch} onChange={(e) => setBackendBranch(e.target.value)} />
                </div>
              </div>
            )}

            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(1)}>
                Back
              </Button>
              <Button
                disabled={!repositoryUrl.trim()}
                onClick={() => {
                  if (!slug && repositoryUrl) {
                    const tail = repositoryUrl.split('/').pop()?.replace(/\.git$/, '') || 'app';
                    setSlug(tail.toLowerCase().replace(/[^a-z0-9-]/g, '-'));
                    if (!name) setName(tail);
                  }
                  setStep(3);
                  void runAnalyze();
                }}
              >
                Analyze Repository
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 3: Repository Analysis */}
      {step === 3 && (
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Sparkles className="h-4 w-4 text-[var(--dp-accent)]" /> 3. Repository Analysis
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            {analyzing ? (
              <div className="py-8 text-center text-xs text-[var(--dp-text-muted)]">
                Inspecting manifests and dependencies…
              </div>
            ) : analysis ? (
              <div className="space-y-4">
                <div className="rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-4 text-xs">
                  <div className="font-semibold text-[var(--dp-text)]">
                    Detected: {analysis.primary.frameworkName}
                    {analysis.backend ? ` + ${analysis.backend.frameworkName}` : ''}
                  </div>
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[var(--dp-text-secondary)]">
                    {analysis.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                    <li>{analysis.databaseHint.reason}</li>
                  </ul>
                </div>

                {analysis.warnings.length > 0 && (
                  <div className="rounded-md border border-[rgba(229,168,75,0.3)] bg-[var(--dp-warning-soft)] p-3 text-xs text-[var(--dp-warning)]">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-4 w-4" /> Please review before deploying
                    </div>
                    <ul className="mt-1 list-disc pl-5">
                      {analysis.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {analysis.needsUserConfirmation && (
                  <label className="flex items-center gap-2 text-xs text-[var(--dp-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={confirmedUncertain}
                      onChange={(e) => setConfirmedUncertain(e.target.checked)}
                    />
                    I will confirm and adjust the detected build/start settings in the next step.
                  </label>
                )}
              </div>
            ) : (
              <div className="text-xs text-[var(--dp-text-muted)]">
                Automatic remote inspection was skipped or unavailable. You can verify settings manually in the next step.
              </div>
            )}

            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(2)}>
                Back
              </Button>
              <Button
                disabled={analyzing || Boolean(analysis?.needsUserConfirmation && !confirmedUncertain)}
                onClick={() => setStep(4)}
              >
                Continue to Configure
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 4: Configure Project */}
      {step === 4 && (
        <Card>
          <CardHeader>
            <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">4. Configure Project</h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Project Name</label>
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">URL Slug</label>
                <Input value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Department</label>
                <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
                  {hostingType === 'fullstack' ? 'Frontend Domain (user-provided, optional)' : 'Application Domain (user-provided, optional)'}
                </label>
                <Input
                  placeholder={hostingType === 'fullstack' ? 'shop.example.com' : 'www.example.com'}
                  value={primaryDomain}
                  onChange={(e) => setPrimaryDomain(e.target.value)}
                />
              </div>
              {hostingType === 'fullstack' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
                    Backend API Domain (optional)
                  </label>
                  <Input
                    placeholder="api.example.com"
                    value={backendDomain}
                    onChange={(e) => setBackendDomain(e.target.value)}
                  />
                </div>
              )}
            </div>

            {hostingType === 'fullstack' && (
              <div className="rounded-md border border-[rgba(91,141,239,0.28)] bg-[var(--dp-accent-soft)] px-3 py-2 text-[11px] text-[var(--dp-text-secondary)]">
                DockPilot automatically pairs your frontend and backend services, injects <span className="font-mono text-[var(--dp-text)]">VITE_API_URL</span> / <span className="font-mono text-[var(--dp-text)]">NEXT_PUBLIC_API_URL</span> / runtime <span className="font-mono text-[var(--dp-text)]">/dockpilot-config.js</span>, enables internal <span className="font-mono text-[var(--dp-text)]">/api</span> proxying, and configures backend CORS origins.
              </div>
            )}

            {hostingType !== 'custom' ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
                      {hostingType === 'fullstack' ? 'Primary / Frontend Framework' : 'Framework'}
                    </label>
                    <Select value={framework} onChange={(e) => setFramework(e.target.value)}>
                      {Object.values(SUPPORTED_FRAMEWORKS).map((fw) => (
                        <option key={fw.id} value={fw.id}>
                          {fw.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Internal Port</label>
                    <Input
                      type="number"
                      value={internalPort}
                      onChange={(e) => setInternalPort(Number(e.target.value))}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Build Command</label>
                    <Input value={buildCommand} onChange={(e) => setBuildCommand(e.target.value)} />
                  </div>
                  {hostingType === 'static' ? (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Output Directory</label>
                      <Input value={outputDirectory} onChange={(e) => setOutputDirectory(e.target.value)} />
                    </div>
                  ) : (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Start Command</label>
                      <Input value={startCommand} onChange={(e) => setStartCommand(e.target.value)} />
                    </div>
                  )}
                </div>

                {hostingType === 'fullstack' && (
                  <div className="space-y-3 rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3">
                    <div className="text-xs font-semibold text-[var(--dp-text)]">Full-Stack Backend Settings</div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Backend Framework</label>
                        <Select value={backendFramework} onChange={(e) => setBackendFramework(e.target.value)}>
                          {Object.values(SUPPORTED_FRAMEWORKS)
                            .filter((f) => f.category === 'backend')
                            .map((fw) => (
                              <option key={fw.id} value={fw.id}>
                                {fw.name}
                              </option>
                            ))}
                        </Select>
                      </div>
                      {repoMode === 'single' && (
                        <>
                          <div>
                            <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Frontend Directory</label>
                            <Input value={frontendDirectory} onChange={(e) => setFrontendDirectory(e.target.value)} />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Backend Directory</label>
                            <Input value={backendDirectory} onChange={(e) => setBackendDirectory(e.target.value)} />
                          </div>
                        </>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Backend Build</label>
                        <Input value={backendBuildCommand} onChange={(e) => setBackendBuildCommand(e.target.value)} />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Backend Start</label>
                        <Input value={backendStartCommand} onChange={(e) => setBackendStartCommand(e.target.value)} />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Backend Port</label>
                        <Input
                          type="number"
                          value={backendPort}
                          onChange={(e) => setBackendPort(Number(e.target.value))}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Dockerfile Path</label>
                  <Input value={dockerfilePath} onChange={(e) => setDockerfilePath(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Container Port</label>
                  <Input
                    type="number"
                    value={internalPort}
                    onChange={(e) => setInternalPort(Number(e.target.value))}
                  />
                </div>
              </div>
            )}

            {/* Environment Variables */}
            <div className="space-y-2 border-t border-[var(--dp-border-subtle)] pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--dp-text)]">Environment Variables (encrypted at rest)</span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => setEnvVars([...envVars, { key: '', value: '', isSecret: true }])}
                >
                  <Plus className="h-3.5 w-3.5" /> Add Variable
                </Button>
              </div>
              {envVars.map((ev, i) => (
                <div key={i} className="grid grid-cols-12 gap-2">
                  <Input
                    className="col-span-4 font-mono text-xs"
                    placeholder="KEY_NAME"
                    value={ev.key}
                    onChange={(e) => {
                      const next = [...envVars];
                      next[i].key = e.target.value.toUpperCase();
                      setEnvVars(next);
                    }}
                  />
                  <Input
                    className="col-span-6 text-xs"
                    type={ev.isSecret ? 'password' : 'text'}
                    placeholder="Value"
                    value={ev.value}
                    onChange={(e) => {
                      const next = [...envVars];
                      next[i].value = e.target.value;
                      setEnvVars(next);
                    }}
                  />
                  <Button
                    className="col-span-2"
                    size="sm"
                    variant="ghost"
                    onClick={() => setEnvVars(envVars.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(3)}>
                Back
              </Button>
              <Button disabled={!name.trim() || !slug.trim() || !departmentId} onClick={() => setStep(5)}>
                Continue
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 5: Database Selection */}
      {step === 5 && (
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Database className="h-4 w-4 text-[var(--dp-accent)]" /> 5. Database Selection
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setDatabaseOption('none')}
                className={cn(
                  'cursor-pointer rounded-md border p-4 text-left',
                  databaseOption === 'none'
                    ? 'border-[var(--dp-accent)] bg-[var(--dp-accent-soft)]'
                    : 'border-[var(--dp-border)] bg-[var(--dp-bg-elevated)]',
                )}
              >
                <div className="text-[13px] font-semibold text-[var(--dp-text)]">No Database</div>
                <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
                  Best for static websites or apps using an external database connection string.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setDatabaseOption('postgresql')}
                className={cn(
                  'cursor-pointer rounded-md border p-4 text-left',
                  databaseOption === 'postgresql'
                    ? 'border-[var(--dp-accent)] bg-[var(--dp-accent-soft)]'
                    : 'border-[var(--dp-border)] bg-[var(--dp-bg-elevated)]',
                )}
              >
                <div className="text-[13px] font-semibold text-[var(--dp-text)]">Managed PostgreSQL</div>
                <p className="mt-1 text-xs text-[var(--dp-text-muted)]">
                  Provisions an isolated PostgreSQL 16 service with persistent storage and injects DATABASE_URL automatically.
                </p>
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-[var(--dp-text-secondary)]">
              <input
                type="checkbox"
                checked={autoDeployEnabled}
                onChange={(e) => setAutoDeployEnabled(e.target.checked)}
              />
              Enable GitHub webhook automatic redeployment on push to{' '}
              <span className="font-mono text-[var(--dp-text)]">{branch}</span>
            </label>

            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(4)}>
                Back
              </Button>
              <Button onClick={() => setStep(6)}>Review &amp; Deploy</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 6: Review & Deploy */}
      {step === 6 && (
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Rocket className="h-4 w-4 text-[var(--dp-accent)]" /> 6. Ready to Deploy
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-4 text-xs">
              <div>
                <dt className="text-[var(--dp-text-muted)]">Project</dt>
                <dd className="font-semibold text-[var(--dp-text)]">{name} ({slug})</dd>
              </div>
              <div>
                <dt className="text-[var(--dp-text-muted)]">Hosting Type</dt>
                <dd className="font-semibold capitalize text-[var(--dp-text)]">{hostingType}</dd>
              </div>
              <div>
                <dt className="text-[var(--dp-text-muted)]">Repository &amp; Branch</dt>
                <dd className="truncate font-mono text-[var(--dp-text)]">{branch}</dd>
              </div>
              <div>
                <dt className="text-[var(--dp-text-muted)]">Database</dt>
                <dd className="font-semibold text-[var(--dp-text)]">
                  {databaseOption === 'postgresql' ? 'Managed PostgreSQL 16' : 'None'}
                </dd>
              </div>
              {primaryDomain && (
                <div>
                  <dt className="text-[var(--dp-text-muted)]">Frontend Domain</dt>
                  <dd className="font-mono text-[var(--dp-text)]">{primaryDomain}</dd>
                </div>
              )}
              {hostingType === 'fullstack' && backendDomain && (
                <div>
                  <dt className="text-[var(--dp-text-muted)]">Backend API Domain</dt>
                  <dd className="font-mono text-[var(--dp-text)]">{backendDomain}</dd>
                </div>
              )}
            </dl>

            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(5)}>
                Back
              </Button>
              <Button size="lg" disabled={deploying} onClick={handleDeploy}>
                <Rocket className="h-4 w-4" />
                {deploying ? 'Starting deployment…' : 'DEPLOY'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function NewProjectPage() {
  return (
    <DashboardShell title="New Project" subtitle="Deploy a repository without touching Docker or Traefik">
      {() => <NewProjectWizard />}
    </DashboardShell>
  );
}
