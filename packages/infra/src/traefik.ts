import fs from 'node:fs/promises';
import path from 'node:path';

export interface DomainRouteSpec {
  hostname: string;
  dnsVerified: boolean;
}

export function buildTraefikLabels(opts: {
  projectId: string;
  routerName: string;
  servicePort: number;
  networkName: string;
  certResolver: string;
  domains: DomainRouteSpec[];
}): Record<string, string> {
  if (opts.domains.length === 0) {
    return {
      'traefik.enable': 'false',
      'dockpilot.project_id': opts.projectId,
    };
  }

  const hostRules = opts.domains.map((d) => `Host(\`${d.hostname}\`)`).join(' || ');
  const verifiedHttpsDomains = opts.domains.filter((d) => d.dnsVerified && !d.hostname.endsWith('.local'));

  const labels: Record<string, string> = {
    'traefik.enable': 'true',
    'traefik.docker.network': opts.networkName,
    [`traefik.http.services.${opts.routerName}.loadbalancer.server.port`]: String(opts.servicePort),
    // HTTP router
    [`traefik.http.routers.${opts.routerName}-http.rule`]: hostRules,
    [`traefik.http.routers.${opts.routerName}-http.entrypoints`]: 'web',
    [`traefik.http.routers.${opts.routerName}-http.service`]: opts.routerName,
    'dockpilot.managed': 'true',
    'dockpilot.project_id': opts.projectId,
  };

  if (verifiedHttpsDomains.length > 0) {
    const tlsRule = verifiedHttpsDomains.map((d) => `Host(\`${d.hostname}\`)`).join(' || ');
    labels[`traefik.http.middlewares.${opts.routerName}-redirect.redirectscheme.scheme`] = 'https';
    labels[`traefik.http.middlewares.${opts.routerName}-redirect.redirectscheme.permanent`] = 'true';
    labels[`traefik.http.routers.${opts.routerName}-http.middlewares`] = `${opts.routerName}-redirect`;

    labels[`traefik.http.routers.${opts.routerName}-https.rule`] = tlsRule;
    labels[`traefik.http.routers.${opts.routerName}-https.entrypoints`] = 'websecure';
    labels[`traefik.http.routers.${opts.routerName}-https.tls`] = 'true';
    labels[`traefik.http.routers.${opts.routerName}-https.tls.certresolver`] = opts.certResolver;
    labels[`traefik.http.routers.${opts.routerName}-https.service`] = opts.routerName;
  }

  return labels;
}

export function generateTraefikDynamicYaml(opts: {
  routerName: string;
  backendUrl: string;
  certResolver: string;
  domains: DomainRouteSpec[];
}): string {
  if (opts.domains.length === 0) {
    return '# No domains configured\n';
  }

  const hostRules = opts.domains.map((d) => `Host(\`${d.hostname}\`)`).join(' || ');
  const verifiedHttpsDomains = opts.domains.filter((d) => d.dnsVerified && !d.hostname.endsWith('.local'));

  const lines: string[] = [
    'http:',
    '  routers:',
    `    ${opts.routerName}-http:`,
    `      rule: "${hostRules}"`,
    '      entryPoints:',
    '        - web',
    `      service: ${opts.routerName}`,
  ];

  if (verifiedHttpsDomains.length > 0) {
    const tlsRule = verifiedHttpsDomains.map((d) => `Host(\`${d.hostname}\`)`).join(' || ');
    lines.push(
      '      middlewares:',
      `        - ${opts.routerName}-redirect`,
      `    ${opts.routerName}-https:`,
      `      rule: "${tlsRule}"`,
      '      entryPoints:',
      '        - websecure',
      '      tls:',
      `        certResolver: ${opts.certResolver}`,
      `      service: ${opts.routerName}`,
      '  middlewares:',
      `    ${opts.routerName}-redirect:`,
      '      redirectScheme:',
      '        scheme: https',
      '        permanent: true',
    );
  }

  lines.push(
    '  services:',
    `    ${opts.routerName}:`,
    '      loadBalancer:',
    '        servers:',
    `          - url: "${opts.backendUrl}"`,
    '',
  );

  return lines.join('\n');
}

export async function writeTraefikDynamicConfig(opts: {
  dynamicDir: string;
  slug: string;
  serviceSlug?: string;
  backendUrl: string;
  certResolver: string;
  domains: DomainRouteSpec[];
}): Promise<void> {
  await fs.mkdir(opts.dynamicDir, { recursive: true });
  const fileKey = opts.serviceSlug ? `service-${opts.slug}-${opts.serviceSlug}` : `project-${opts.slug}`;
  const routerName = opts.serviceSlug ? `dp-${opts.slug}-${opts.serviceSlug}` : `dp-${opts.slug}`;
  const target = path.resolve(opts.dynamicDir, `${fileKey}.yml`);
  if (!target.startsWith(path.resolve(opts.dynamicDir) + path.sep)) {
    throw new Error('Invalid Traefik dynamic config path');
  }
  if (opts.domains.length === 0) {
    await fs.rm(target, { force: true });
    return;
  }
  const yaml = generateTraefikDynamicYaml({
    routerName,
    backendUrl: opts.backendUrl,
    certResolver: opts.certResolver,
    domains: opts.domains,
  });
  const tmpTarget = `${target}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmpTarget, yaml, 'utf8');
  await fs.rename(tmpTarget, target);
}

export async function removeTraefikDynamicConfig(
  dynamicDir: string,
  slug: string,
  serviceSlug?: string,
): Promise<void> {
  const fileKey = serviceSlug ? `service-${slug}-${serviceSlug}` : `project-${slug}`;
  const target = path.resolve(dynamicDir, `${fileKey}.yml`);
  if (!target.startsWith(path.resolve(dynamicDir) + path.sep)) return;
  await fs.rm(target, { force: true });
}
