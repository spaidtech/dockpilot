import {
  type DockPilotDb,
  domains,
  projectDatabases,
  projectServices,
  projects,
  serviceDependencies,
  eq,
} from '@dockpilot/db';
import type { CorsConfig } from '@dockpilot/shared';

export function domainToPublicBaseUrl(d: {
  hostname: string;
  dnsVerified: boolean;
  sslStatus: string;
}): string {
  const useHttps = d.sslStatus === 'active' || (d.dnsVerified && !d.hostname.endsWith('.local'));
  return `${useHttps ? 'https' : 'http'}://${d.hostname}`;
}

export function domainToCorsOrigins(d: {
  hostname: string;
  dnsVerified: boolean;
  sslStatus: string;
}): string[] {
  const origins: string[] = [];
  if (!d.hostname.endsWith('.local')) {
    origins.push(`https://${d.hostname}`);
  }
  if (d.sslStatus !== 'active') {
    origins.push(`http://${d.hostname}`);
  }
  return origins;
}

export const FRONTEND_API_ENV_KEYS = [
  'VITE_API_URL',
  'VITE_API_BASE_URL',
  'VITE_BACKEND_URL',
  'NEXT_PUBLIC_API_URL',
  'REACT_APP_API_URL',
  'PUBLIC_API_URL',
  'NUXT_PUBLIC_API_URL',
  'DOCKPILOT_PUBLIC_API_URL',
] as const;

export interface ResolvedServiceConnectivity {
  linkedBackend: typeof projectServices.$inferSelect | null;
  backendProxy: { host: string; port: number } | null;
  backendPublicUrl: string | null;
  backendInternalUrl: string | null;
  autoFrontendEnv: Record<string, string>;
  frontendOrigins: string[];
  effectiveCorsConfig: CorsConfig | null;
}

export async function resolveServiceConnectivity(
  db: DockPilotDb,
  projectId: string,
  service: typeof projectServices.$inferSelect,
): Promise<ResolvedServiceConnectivity> {
  const allServices = await db
    .select()
    .from(projectServices)
    .where(eq(projectServices.projectId, projectId));
  const deps = await db
    .select()
    .from(serviceDependencies)
    .where(eq(serviceDependencies.projectId, projectId));
  const allDomains = await db
    .select()
    .from(domains)
    .where(eq(domains.projectId, projectId));

  const isFrontendLike =
    service.serviceType === 'frontend' ||
    service.serviceType === 'static' ||
    service.serviceType === 'admin';

  // Identify frontend origins in the project (explicit service domains + null-serviceId project domains)
  const frontendOriginSet = new Set<string>();
  const frontendServiceIds = new Set(
    allServices
      .filter((s) => s.serviceType === 'frontend' || s.serviceType === 'static' || s.serviceType === 'admin')
      .map((s) => s.id),
  );
  for (const d of allDomains) {
    if ((d.serviceId && frontendServiceIds.has(d.serviceId)) || d.serviceId === null) {
      for (const origin of domainToCorsOrigins(d)) {
        frontendOriginSet.add(origin);
      }
    }
  }
  const frontendOrigins = Array.from(frontendOriginSet);

  // Identify linked backend service for frontend/static/admin services
  let linkedBackend: typeof projectServices.$inferSelect | null = null;
  if (isFrontendLike) {
    const depIds = new Set(
      deps.filter((dep) => dep.serviceId === service.id).map((dep) => dep.dependsOnServiceId),
    );
    linkedBackend =
      allServices.find((s) => s.serviceType === 'backend' && depIds.has(s.id)) ??
      allServices.find((s) => s.serviceType === 'backend') ??
      null;
  }

  let backendPublicUrl: string | null = null;
  let backendInternalUrl: string | null = null;
  let backendProxy: { host: string; port: number } | null = null;
  const autoFrontendEnv: Record<string, string> = {};

  if (linkedBackend) {
    backendInternalUrl = `http://${linkedBackend.slug}:${linkedBackend.internalPort}`;
    backendProxy = { host: linkedBackend.slug, port: linkedBackend.internalPort };

    const backendDomains = allDomains.filter((d) => d.serviceId === linkedBackend!.id);
    if (backendDomains.length > 0) {
      const primaryDom = backendDomains.find((d) => d.isPrimary) ?? backendDomains[0];
      backendPublicUrl = domainToPublicBaseUrl(primaryDom);
    }

    const publicTarget = backendPublicUrl ?? '/api';
    for (const key of FRONTEND_API_ENV_KEYS) {
      autoFrontendEnv[key] = publicTarget;
    }
    autoFrontendEnv.DOCKPILOT_INTERNAL_BACKEND_URL = backendInternalUrl;
  }

  // Compute effective backend CORS config from project frontend origins (when not explicitly set)
  let effectiveCorsConfig: CorsConfig | null = service.corsConfig ?? null;
  if (service.serviceType === 'backend' && frontendOrigins.length > 0) {
    if (!effectiveCorsConfig) {
      effectiveCorsConfig = {
        enabled: true,
        allowedOrigins: frontendOrigins,
        allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
        allowCredentials: true,
        injectEnvVars: true,
      };
    } else if (effectiveCorsConfig.enabled && effectiveCorsConfig.allowedOrigins.length === 0) {
      effectiveCorsConfig = {
        ...effectiveCorsConfig,
        allowedOrigins: frontendOrigins,
      };
    }
  }

  return {
    linkedBackend,
    backendProxy,
    backendPublicUrl,
    backendInternalUrl,
    autoFrontendEnv,
    frontendOrigins,
    effectiveCorsConfig,
  };
}

export async function summarizeProjectConnectivity(
  db: DockPilotDb,
  project: typeof projects.$inferSelect,
) {
  const allServices = await db
    .select()
    .from(projectServices)
    .where(eq(projectServices.projectId, project.id));
  const deps = await db
    .select()
    .from(serviceDependencies)
    .where(eq(serviceDependencies.projectId, project.id));
  const allDomains = await db
    .select()
    .from(domains)
    .where(eq(domains.projectId, project.id));
  const [projDb] = await db
    .select()
    .from(projectDatabases)
    .where(eq(projectDatabases.projectId, project.id))
    .limit(1);

  const frontends = [];
  const backends = [];
  const warnings: string[] = [];

  for (const svc of allServices) {
    const svcDomains = allDomains.filter(
      (d) => d.serviceId === svc.id || (d.serviceId === null && (svc.serviceType === 'frontend' || svc.serviceType === 'static')),
    );
    const resolved = await resolveServiceConnectivity(db, project.id, svc);

    if (svc.serviceType === 'backend') {
      const configuredOrigins = svc.corsConfig?.allowedOrigins ?? [];
      const missingOrigins = resolved.frontendOrigins.filter((o) => !configuredOrigins.includes(o));
      if (missingOrigins.length > 0) {
        warnings.push(
          `Backend "${svc.name}" stored CORS config omits ${missingOrigins.join(', ')}. Auto-injected during deploy or sync now.`,
        );
      }
      backends.push({
        serviceId: svc.id,
        name: svc.name,
        slug: svc.slug,
        status: svc.status,
        internalPort: svc.internalPort,
        internalUrl: `http://${svc.slug}:${svc.internalPort}`,
        publicUrls: svcDomains.map(domainToPublicBaseUrl),
        corsEnabled: resolved.effectiveCorsConfig?.enabled ?? false,
        effectiveCorsOrigins: resolved.effectiveCorsConfig?.allowedOrigins ?? [],
        storedCorsOrigins: configuredOrigins,
      });
    } else if (svc.serviceType === 'frontend' || svc.serviceType === 'static' || svc.serviceType === 'admin') {
      const hasExplicitDep =
        resolved.linkedBackend !== null &&
        deps.some((d) => d.serviceId === svc.id && d.dependsOnServiceId === resolved.linkedBackend!.id);
      if (resolved.linkedBackend && !hasExplicitDep) {
        warnings.push(
          `Frontend "${svc.name}" is paired with backend "${resolved.linkedBackend.name}" automatically, but has no explicit dependency link yet.`,
        );
      }
      frontends.push({
        serviceId: svc.id,
        name: svc.name,
        slug: svc.slug,
        framework: svc.framework,
        status: svc.status,
        publicUrls: svcDomains.map(domainToPublicBaseUrl),
        linkedBackendSlug: resolved.linkedBackend?.slug ?? null,
        linkedBackendName: resolved.linkedBackend?.name ?? null,
        targetPublicApiUrl: resolved.backendPublicUrl ?? (resolved.linkedBackend ? '/api' : null),
        internalProxyUrl: resolved.backendInternalUrl,
        injectedBuildEnvKeys: resolved.linkedBackend ? [...FRONTEND_API_ENV_KEYS] : [],
      });
    }
  }

  return {
    projectId: project.id,
    projectNetwork: project.networkName || `dockpilot-proj-${project.id}`,
    frontends,
    backends,
    database: projDb
      ? {
          configured: true,
          id: projDb.id,
          name: projDb.name,
          status: projDb.status,
          internalUrl: `postgresql://${projDb.username}:***@${projDb.hostAlias}:${projDb.port}/${projDb.databaseName}`,
        }
      : {
          configured: project.databaseOption === 'postgresql',
          id: null,
          name: null,
          status: project.databaseOption === 'postgresql' ? 'pending_provision' : 'none',
          internalUrl: null,
        },
    warnings,
  };
}
