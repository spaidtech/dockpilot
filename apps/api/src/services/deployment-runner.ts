import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type DockPilotDb,
  deployments,
  domains,
  githubConnections,
  projectDatabases,
  projectEnvVars,
  projectServices,
  projects,
  serviceDependencies,
  eq,
  and,
  isNull,
} from '@dockpilot/db';
import {
  decryptSecret,
  encryptSecret,
  generateSecurePassword,
  redactSecrets,
} from '@dockpilot/crypto';
import {
  SUPPORTED_FRAMEWORKS,
  buildCorsEnvVars,
  resolveServiceDeploymentOrder,
  validateCustomCompose,
  validateCustomDockerfile,
} from '@dockpilot/shared';
import { analyzeLocalRepository } from '@dockpilot/analyzer';
import {
  DockerEngine,
  PostgresProvisioner,
  buildDatabaseUrl,
  checkHttpHealth,
  cloneRepositorySafely,
  generateDockerfile,
  writeTraefikDynamicConfig,
} from '@dockpilot/infra';
import type { AppConfig } from '../config.js';
import type { WebSocketHub } from '../ws/hub.js';
import {
  resolveServiceConnectivity,
  type ResolvedServiceConnectivity,
} from './connectivity.js';

export interface InfraAdapter {
  engine: DockerEngine;
  postgres: PostgresProvisioner;
  cloneRepo: typeof cloneRepositorySafely;
  checkHealth: typeof checkHttpHealth;
}

export function createDefaultInfraAdapter(config: AppConfig): InfraAdapter {
  const engine = new DockerEngine(config.dockerSocketPath);
  const postgres = new PostgresProvisioner(engine);
  return {
    engine,
    postgres,
    cloneRepo: cloneRepositorySafely,
    checkHealth: checkHttpHealth,
  };
}

export class DeploymentRunner {
  constructor(
    private readonly db: DockPilotDb,
    private readonly config: AppConfig,
    private readonly wsHub: WebSocketHub,
    private readonly infra: InfraAdapter,
  ) {}

  async deployProjectServices(opts: {
    projectId: string;
    triggeredByUserId: string | null;
    triggerSource: 'manual' | 'webhook';
    sync?: boolean;
  }): Promise<{ deployments: Array<typeof deployments.$inferSelect>; order: string[] }> {
    const services = await this.db
      .select()
      .from(projectServices)
      .where(eq(projectServices.projectId, opts.projectId));

    const deps = await this.db
      .select()
      .from(serviceDependencies)
      .where(eq(serviceDependencies.projectId, opts.projectId));

    const order = resolveServiceDeploymentOrder(
      services.map((s) => ({
        id: s.id,
        dependsOnIds: deps.filter((d) => d.serviceId === s.id).map((d) => d.dependsOnServiceId),
      })),
    );

    const svcMap = new Map(services.map((s) => [s.id, s]));
    const queued: Array<typeof deployments.$inferSelect> = [];

    for (const svcId of order) {
      const svc = svcMap.get(svcId)!;
      const [dep] = await this.db
        .insert(deployments)
        .values({
          projectId: opts.projectId,
          serviceId: svc.id,
          triggeredByUserId: opts.triggeredByUserId,
          triggerSource: opts.triggerSource,
          branch: svc.branch,
          status: 'queued',
          currentStep: `Queued service ${svc.name}`,
        })
        .returning();
      queued.push(dep);
    }

    const runSequentially = async () => {
      for (const dep of queued) {
        await this.executeDeployment(dep.id);
        const [latest] = await this.db.select().from(deployments).where(eq(deployments.id, dep.id)).limit(1);
        if (latest?.status === 'failed') {
          break;
        }
      }
    };

    if (opts.sync) {
      await runSequentially();
      const updated: Array<typeof deployments.$inferSelect> = [];
      for (const dep of queued) {
        const [row] = await this.db.select().from(deployments).where(eq(deployments.id, dep.id)).limit(1);
        if (row) updated.push(row);
      }
      return { deployments: updated, order };
    }

    void runSequentially();
    return { deployments: queued, order };
  }

  async executeDeployment(deploymentId: string): Promise<void> {
    const [deployment] = await this.db
      .select()
      .from(deployments)
      .where(eq(deployments.id, deploymentId))
      .limit(1);

    if (!deployment) return;

    if (deployment.serviceId) {
      await this.executeServiceDeployment(deployment);
      return;
    }

    await this.executeLegacyProjectDeployment(deployment);
  }

  private async ensureProjectPostgresAndRuntimeEnv(opts: {
    project: typeof projects.$inferSelect;
    projectNetwork: string;
    service?: typeof projectServices.$inferSelect;
    secretValues: string[];
    appendDeployLog: (line: string) => Promise<void>;
  }): Promise<{
    runtimeEnv: Record<string, string>;
    buildArgs: Record<string, string>;
    connectivity: ResolvedServiceConnectivity | null;
  }> {
    const runtimeEnv: Record<string, string> = {};
    const buildArgs: Record<string, string> = {};
    const explicitUserKeys = new Set<string>();

    // Project-wide env vars
    const projEnvRows = await this.db
      .select()
      .from(projectEnvVars)
      .where(
        and(
          eq(projectEnvVars.projectId, opts.project.id),
          eq(projectEnvVars.environment, 'production'),
          isNull(projectEnvVars.serviceId),
        ),
      );
    for (const row of projEnvRows) {
      const decrypted = decryptSecret(row.valueEnc, this.config.masterKeyHex);
      runtimeEnv[row.key] = decrypted;
      explicitUserKeys.add(row.key);
      if (row.isSecret && decrypted) {
        opts.secretValues.push(decrypted);
      } else if (!row.isSecret && !/[\r\n\0]/.test(decrypted)) {
        buildArgs[row.key] = decrypted;
      }
    }

    let connectivity: ResolvedServiceConnectivity | null = null;

    // Service-specific env vars override project defaults
    if (opts.service) {
      const svcEnvRows = await this.db
        .select()
        .from(projectEnvVars)
        .where(
          and(
            eq(projectEnvVars.serviceId, opts.service.id),
            eq(projectEnvVars.environment, 'production'),
          ),
        );
      for (const row of svcEnvRows) {
        const decrypted = decryptSecret(row.valueEnc, this.config.masterKeyHex);
        runtimeEnv[row.key] = decrypted;
        explicitUserKeys.add(row.key);
        if (row.isSecret && decrypted) {
          opts.secretValues.push(decrypted);
        } else if (!row.isSecret && !/[\r\n\0]/.test(decrypted)) {
          buildArgs[row.key] = decrypted;
        }
      }

      connectivity = await resolveServiceConnectivity(this.db, opts.project.id, opts.service);

      // Inject auto-discovered frontend API URLs (non-secret build + runtime) unless user explicitly set them
      for (const [key, val] of Object.entries(connectivity.autoFrontendEnv)) {
        if (!explicitUserKeys.has(key)) {
          runtimeEnv[key] = val;
          if (!/[\r\n\0]/.test(val) && key !== 'DOCKPILOT_INTERNAL_BACKEND_URL') {
            buildArgs[key] = val;
          }
        }
      }
      if (connectivity.linkedBackend) {
        await opts.appendDeployLog(
          `Wired frontend connectivity to backend "${connectivity.linkedBackend.name}" (public=${connectivity.backendPublicUrl ?? '/api'}, internal=${connectivity.backendInternalUrl}).`,
        );
      }

      if (connectivity.effectiveCorsConfig) {
        Object.assign(runtimeEnv, buildCorsEnvVars(connectivity.effectiveCorsConfig));
        if (connectivity.effectiveCorsConfig.allowedOrigins.length > 0) {
          await opts.appendDeployLog(
            `Configured backend CORS allowed origins: ${connectivity.effectiveCorsConfig.allowedOrigins.join(', ')}.`,
          );
        }
      }

      // Service discovery env hints for sibling services in the same project
      const siblingServices = await this.db
        .select()
        .from(projectServices)
        .where(eq(projectServices.projectId, opts.project.id));
      for (const sibling of siblingServices) {
        const envKey = `DOCKPILOT_SERVICE_${sibling.slug.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_URL`;
        runtimeEnv[envKey] = `http://${sibling.slug}:${sibling.internalPort}`;
      }
    }

    // Provision PostgreSQL if requested
    await this.infra.engine.ensureNetwork(opts.projectNetwork, true);
    await this.infra.engine.ensureNetwork(this.config.traefikProxyNetwork, false);

    if (opts.project.databaseOption === 'postgresql') {
      let [projDb] = await this.db
        .select()
        .from(projectDatabases)
        .where(eq(projectDatabases.projectId, opts.project.id))
        .limit(1);

      if (!projDb) {
        const dbName = opts.project.slug.replace(/-/g, '_');
        const username = `dp_${opts.project.slug.replace(/-/g, '_').slice(0, 20)}`;
        const rawPass = generateSecurePassword(24);
        opts.secretValues.push(rawPass);

        const dbContainerName = `dockpilot-pg-${opts.project.slug}`;
        const volumeName = `dockpilot-pgdata-${opts.project.id}`;

        await opts.appendDeployLog(`Provisioning isolated PostgreSQL service ${dbContainerName}...`);
        const { containerId: dbContainerId } = await this.infra.postgres.provision({
          projectId: opts.project.id,
          containerName: dbContainerName,
          volumeName,
          networkName: opts.projectNetwork,
          databaseName: dbName,
          username,
          password: rawPass,
          memoryMb: this.config.defaultDbMemoryMb,
        });

        const [insertedDb] = await this.db
          .insert(projectDatabases)
          .values({
            projectId: opts.project.id,
            name: `${opts.project.slug}-db`,
            containerName: dbContainerName,
            containerId: dbContainerId,
            volumeName,
            networkName: opts.projectNetwork,
            databaseName: dbName,
            username,
            passwordEnc: encryptSecret(rawPass, this.config.masterKeyHex),
            hostAlias: 'database',
            port: 5432,
            status: 'running',
          })
          .returning();

        projDb = insertedDb;
        await opts.appendDeployLog('PostgreSQL provisioned on internal project network (no public ports exposed).');
      }

      const dbPassword = decryptSecret(projDb.passwordEnc, this.config.masterKeyHex);
      opts.secretValues.push(dbPassword);
      runtimeEnv.DATABASE_URL = buildDatabaseUrl({
        username: projDb.username,
        password: dbPassword,
        hostAlias: projDb.hostAlias,
        port: projDb.port,
        databaseName: projDb.databaseName,
      });
      opts.secretValues.push(runtimeEnv.DATABASE_URL);
    }

    return { runtimeEnv, buildArgs, connectivity };
  }

  private async executeServiceDeployment(deployment: typeof deployments.$inferSelect): Promise<void> {
    const [project] = await this.db
      .select()
      .from(projects)
      .where(eq(projects.id, deployment.projectId))
      .limit(1);

    const [service] = await this.db
      .select()
      .from(projectServices)
      .where(eq(projectServices.id, deployment.serviceId!))
      .limit(1);

    if (!project || !service) {
      await this.failDeployment(deployment.id, project, service, 'Project or service not found', []);
      return;
    }

    const secretValues: string[] = [];
    let buildLogs = '';
    let deployLogs = '';
    let lastBuildFlush = 0;

    const flushBuildLogs = async () => {
      await this.db.update(deployments).set({ buildLogs }).where(eq(deployments.id, deployment.id));
      lastBuildFlush = Date.now();
    };

    const appendBuildLog = async (line: string, forceFlush = false) => {
      const safe = redactSecrets(line, secretValues);
      buildLogs += safe.endsWith('\n') ? safe : `${safe}\n`;
      this.wsHub.broadcast(`deployment:${deployment.id}`, { type: 'build_log', chunk: safe });
      if (forceFlush || Date.now() - lastBuildFlush >= 400) {
        await flushBuildLogs();
      }
    };

    const appendDeployLog = async (line: string) => {
      const safe = redactSecrets(line, secretValues);
      deployLogs += safe.endsWith('\n') ? safe : `${safe}\n`;
      await this.db.update(deployments).set({ deployLogs }).where(eq(deployments.id, deployment.id));
      this.wsHub.broadcast(`deployment:${deployment.id}`, { type: 'deploy_log', chunk: safe });
    };

    const setStep = async (status: string, step: string) => {
      await this.db
        .update(deployments)
        .set({ status, currentStep: step })
        .where(eq(deployments.id, deployment.id));
      this.wsHub.broadcast(`deployment:${deployment.id}`, { type: 'status', status, step });
      this.wsHub.broadcast(`project:${project.id}`, {
        type: 'deployment_progress',
        deploymentId: deployment.id,
        serviceId: service.id,
        status,
        step,
      });
    };

    const projectNetwork = project.networkName || `dockpilot-proj-${project.id}`;
    const deploymentWorkspaceRoot = path.join(this.config.workspacesDir, project.id, deployment.id);
    let newContainerId: string | null = null;

    try {
      await this.db.update(projectServices).set({ status: 'building' }).where(eq(projectServices.id, service.id));
      await this.db.update(projects).set({ status: 'building' }).where(eq(projects.id, project.id));

      const { runtimeEnv, buildArgs, connectivity } = await this.ensureProjectPostgresAndRuntimeEnv({
        project,
        projectNetwork,
        service,
        secretValues,
        appendDeployLog,
      });

      let imageRef = deployment.imageRef;
      if (deployment.rollbackFromDeploymentId && imageRef) {
        await setStep('deploying', `Preparing rollback image for ${service.name}`);
        await appendDeployLog(`Rolling back service ${service.name} to validated image ${imageRef}`);
      } else {
        try {
          await setStep('building', `Preparing repository for ${service.name}`);
          await appendBuildLog(`Cloning ${service.repositoryUrl} (branch: ${deployment.branch})...`, true);

          let githubToken: string | undefined;
          const connId = service.githubConnectionId || project.githubConnectionId;
          if (connId) {
            const [conn] = await this.db
              .select()
              .from(githubConnections)
              .where(eq(githubConnections.id, connId))
              .limit(1);
            if (conn) {
              githubToken = decryptSecret(conn.accessTokenEnc, this.config.masterKeyHex);
              secretValues.push(githubToken);
            }
          }

          const svcWorkspace = path.join(deploymentWorkspaceRoot, service.slug);
          const cloneRes = await this.infra.cloneRepo({
            repositoryUrl: service.repositoryUrl,
            branch: deployment.branch,
            targetDir: svcWorkspace,
            workspacesBaseDir: this.config.workspacesDir,
            githubAccessToken: githubToken,
            allowLocalUrlInTest: this.config.nodeEnv === 'test',
          });

          await this.db
            .update(deployments)
            .set({ commitSha: cloneRes.commitSha })
            .where(eq(deployments.id, deployment.id));
          await appendBuildLog(`Checked out commit ${cloneRes.commitSha}`, true);

          await setStep('building', `Analyzing ${service.name}`);
          const analysis = await analyzeLocalRepository(svcWorkspace);
          await appendBuildLog(
            `Analyzer profile: ${analysis.primary.frameworkName} (confidence: ${analysis.confidence})`,
            true,
          );

          if (service.serviceType === 'custom') {
            const dfRel = service.dockerfilePath || 'Dockerfile';
            const resolvedWs = path.resolve(svcWorkspace);
            const dfPath = path.resolve(svcWorkspace, dfRel);
            if (!dfPath.startsWith(resolvedWs + path.sep)) {
              throw new Error('Dockerfile path escapes repository workspace');
            }
            const dfContent = await fs.readFile(dfPath, 'utf8');
            const dfCheck = validateCustomDockerfile(dfContent);
            if (!dfCheck.valid) {
              throw new Error(`Custom Dockerfile rejected by security policy: ${dfCheck.violations.join('; ')}`);
            }
            for (const composeName of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']) {
              try {
                const composeRaw = await fs.readFile(path.join(svcWorkspace, composeName), 'utf8');
                const composeCheck = validateCustomCompose(composeRaw);
                if (!composeCheck.valid) {
                  throw new Error(`Custom Compose rejected by security policy: ${composeCheck.violations.join('; ')}`);
                }
              } catch (err) {
                if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
              }
            }
          }

          await setStep('building', `Building image for ${service.name}`);
          imageRef = `dockpilot/${project.slug}-${service.slug}:${deployment.id.slice(0, 8)}`;

          if (service.serviceType === 'custom') {
            await this.infra.engine.buildImageFromContext({
              contextDir: svcWorkspace,
              dockerfileRelativePath: service.dockerfilePath || 'Dockerfile',
              tag: imageRef,
              memoryMb: this.config.defaultBuildMemoryMb,
              buildArgs,
              onLog: (chunk) => {
                void appendBuildLog(chunk);
              },
            });
          } else {
            const backendProxy = connectivity?.backendProxy ?? null;
            const spec = generateDockerfile({
              frameworkId: service.framework,
              subDirectory: service.rootDirectory,
              buildCommand: service.buildCommand,
              startCommand: service.startCommand,
              outputDirectory: service.outputDirectory,
              port: service.internalPort,
              packageManager: analysis.primary.packageManager,
              backendProxy,
              buildArgKeys: Object.keys(buildArgs),
            });
            await this.infra.engine.buildImageFromContext({
              contextDir: svcWorkspace,
              dockerfileContent: spec.dockerfile,
              nginxConfContent: spec.nginxConf,
              tag: imageRef,
              memoryMb: this.config.defaultBuildMemoryMb,
              buildArgs,
              onLog: (chunk) => {
                void appendBuildLog(chunk);
              },
            });
          }

          await flushBuildLogs();
          await this.db
            .update(deployments)
            .set({ imageRef })
            .where(eq(deployments.id, deployment.id));
        } finally {
          await fs.rm(deploymentWorkspaceRoot, { recursive: true, force: true }).catch(() => {});
        }
      }

      await setStep('deploying', `Starting ${service.name}`);
      const fwProfile = SUPPORTED_FRAMEWORKS[service.framework];
      const needsNginxCaps = fwProfile?.runtime === 'nginx-static' || service.internalPort < 1024;
      const ctrName = `dockpilot-${project.slug}-${service.slug}-${deployment.id.slice(0, 8)}`;

      newContainerId = await this.infra.engine.createAndStartContainer({
        name: ctrName,
        image: imageRef!,
        env: runtimeEnv,
        networkName: projectNetwork,
        proxyNetworkName: this.config.traefikProxyNetwork,
        exposeToProxy: true,
        networkAliases: [service.slug],
        capAdd: needsNginxCaps ? ['NET_BIND_SERVICE', 'CHOWN', 'SETUID', 'SETGID', 'DAC_OVERRIDE'] : [],
        labels: {
          'traefik.enable': 'false',
          'dockpilot.project_id': project.id,
          'dockpilot.service_id': service.id,
          'dockpilot.deployment_id': deployment.id,
          'dockpilot.role': service.serviceType,
        },
        memoryMb: this.config.defaultAppMemoryMb,
        cpuCores: this.config.defaultAppCpuCores,
      });
      await appendDeployLog(`Started service container ${ctrName}.`);

      await setStep('health_checking', `Health checking ${service.name}`);
      const info = await this.infra.engine.inspectContainer(newContainerId, this.config.traefikProxyNetwork);
      if (!info || info.status !== 'running' || !info.ipAddress) {
        throw new Error(`Service ${service.name} container failed to enter running state`);
      }

      const healthUrl = `http://${info.ipAddress}:${service.internalPort}${service.healthCheckPath}`;
      await appendDeployLog(`Probing health endpoint ${healthUrl}...`);
      const healthResult = await this.infra.checkHealth(healthUrl, 30000);
      if (!healthResult.healthy) {
        throw new Error(`Health check failed for ${service.name}: ${healthResult.detail}`);
      }
      await appendDeployLog(`Health check passed (${healthResult.detail}).`);

      // Route service domains atomically via Traefik dynamic file provider
      const serviceDomains = await this.db
        .select()
        .from(domains)
        .where(eq(domains.serviceId, service.id));
      const fallbackDomains =
        serviceDomains.length === 0 && (service.serviceType === 'frontend' || service.serviceType === 'static' || service.serviceType === 'custom')
          ? await this.db.select().from(domains).where(and(eq(domains.projectId, project.id), isNull(domains.serviceId)))
          : [];

      const activeDomains = [...serviceDomains, ...fallbackDomains];
      if (activeDomains.length > 0) {
        await writeTraefikDynamicConfig({
          dynamicDir: this.config.traefikDynamicDir,
          slug: project.slug,
          serviceSlug: service.slug,
          backendUrl: `http://${info.ipAddress}:${service.internalPort}`,
          certResolver: this.config.traefikCertResolver,
          domains: activeDomains.map((d) => ({ hostname: d.hostname, dnsVerified: d.dnsVerified })),
        });
      }

      const prevContainerId = service.activeContainerId;
      await this.db
        .update(projectServices)
        .set({
          status: 'running',
          activeContainerId: newContainerId,
          activeImageTag: imageRef,
          updatedAt: new Date(),
        })
        .where(eq(projectServices.id, service.id));

      await this.db
        .update(projects)
        .set({
          status: 'running',
          activeContainerId:
            service.serviceType === 'backend' && project.activeContainerId ? project.activeContainerId : newContainerId,
          activeBackendContainerId:
            service.serviceType === 'backend' ? newContainerId : project.activeBackendContainerId,
          networkName: projectNetwork,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, project.id));

      await this.db
        .update(deployments)
        .set({
          status: 'succeeded',
          currentStep: 'Deployment successful',
          containerId: newContainerId,
          completedAt: new Date(),
        })
        .where(eq(deployments.id, deployment.id));

      if (prevContainerId && prevContainerId !== newContainerId) {
        await appendDeployLog(`Retiring previous container ${prevContainerId.slice(0, 12)}...`);
        await this.infra.engine.stopAndRemoveContainer(prevContainerId);
      }

      this.wsHub.broadcast(`deployment:${deployment.id}`, {
        type: 'status',
        status: 'succeeded',
        step: 'Deployment successful',
      });
      this.wsHub.broadcast(`project:${project.id}`, {
        type: 'deployment_completed',
        deploymentId: deployment.id,
        serviceId: service.id,
        status: 'succeeded',
      });
    } catch (err) {
      await flushBuildLogs();
      if (newContainerId) {
        await this.infra.engine.stopAndRemoveContainer(newContainerId);
      }
      const message = err instanceof Error ? err.message : 'Service deployment failed';
      await this.failDeployment(deployment.id, project, service, message, secretValues);
    }
  }

  private async executeLegacyProjectDeployment(deployment: typeof deployments.$inferSelect): Promise<void> {
    const [project] = await this.db
      .select()
      .from(projects)
      .where(eq(projects.id, deployment.projectId))
      .limit(1);

    if (!project) {
      await this.failDeployment(deployment.id, project, undefined, 'Project not found', []);
      return;
    }

    const secretValues: string[] = [];
    let buildLogs = '';
    let deployLogs = '';
    let lastBuildFlush = 0;

    const flushBuildLogs = async () => {
      await this.db.update(deployments).set({ buildLogs }).where(eq(deployments.id, deployment.id));
      lastBuildFlush = Date.now();
    };

    const appendBuildLog = async (line: string, forceFlush = false) => {
      const safe = redactSecrets(line, secretValues);
      buildLogs += safe.endsWith('\n') ? safe : `${safe}\n`;
      this.wsHub.broadcast(`deployment:${deployment.id}`, { type: 'build_log', chunk: safe });
      if (forceFlush || Date.now() - lastBuildFlush >= 400) {
        await flushBuildLogs();
      }
    };

    const appendDeployLog = async (line: string) => {
      const safe = redactSecrets(line, secretValues);
      deployLogs += safe.endsWith('\n') ? safe : `${safe}\n`;
      await this.db.update(deployments).set({ deployLogs }).where(eq(deployments.id, deployment.id));
      this.wsHub.broadcast(`deployment:${deployment.id}`, { type: 'deploy_log', chunk: safe });
    };

    const setStep = async (status: string, step: string) => {
      await this.db
        .update(deployments)
        .set({ status, currentStep: step })
        .where(eq(deployments.id, deployment.id));
      this.wsHub.broadcast(`deployment:${deployment.id}`, { type: 'status', status, step });
      this.wsHub.broadcast(`project:${project.id}`, { type: 'deployment_progress', deploymentId: deployment.id, status, step });
    };

    const projectNetwork = project.networkName || `dockpilot-proj-${project.id}`;
    const deploymentWorkspaceRoot = path.join(this.config.workspacesDir, project.id, deployment.id);

    let newContainerId: string | null = null;
    let newBackendContainerId: string | null = null;

    try {
      await this.db.update(projects).set({ status: 'building' }).where(eq(projects.id, project.id));

      const { runtimeEnv } = await this.ensureProjectPostgresAndRuntimeEnv({
        project,
        projectNetwork,
        secretValues,
        appendDeployLog,
      });

      let imageRef = deployment.imageRef;
      let backendImageRef = deployment.backendImageRef;

      if (deployment.rollbackFromDeploymentId && imageRef) {
        await setStep('deploying', 'Preparing rollback image');
        await appendDeployLog(`Rolling back to validated image ${imageRef}`);
      } else {
        try {
          await setStep('building', 'Preparing repository');
          await appendBuildLog(`Cloning ${project.repositoryUrl} (branch: ${deployment.branch})...`, true);

          let githubToken: string | undefined;
          if (project.githubConnectionId) {
            const [conn] = await this.db
              .select()
              .from(githubConnections)
              .where(eq(githubConnections.id, project.githubConnectionId))
              .limit(1);
            if (conn) {
              githubToken = decryptSecret(conn.accessTokenEnc, this.config.masterKeyHex);
              secretValues.push(githubToken);
            }
          }

          const primaryWorkspace = path.join(deploymentWorkspaceRoot, 'primary');
          const primaryClone = await this.infra.cloneRepo({
            repositoryUrl: project.repositoryUrl,
            branch: deployment.branch,
            targetDir: primaryWorkspace,
            workspacesBaseDir: this.config.workspacesDir,
            githubAccessToken: githubToken,
            allowLocalUrlInTest: this.config.nodeEnv === 'test',
          });

          await this.db
            .update(deployments)
            .set({ commitSha: primaryClone.commitSha })
            .where(eq(deployments.id, deployment.id));
          await appendBuildLog(`Checked out commit ${primaryClone.commitSha}`, true);

          await setStep('building', 'Analyzing application');
          const analysis = await analyzeLocalRepository(primaryWorkspace);
          await appendBuildLog(
            `Analyzer profile: ${analysis.primary.frameworkName} (confidence: ${analysis.confidence})`,
            true,
          );

          if (project.hostingType === 'custom') {
            const dfRel = project.dockerfilePath || 'Dockerfile';
            const resolvedPrimary = path.resolve(primaryWorkspace);
            const dfPath = path.resolve(primaryWorkspace, dfRel);
            if (!dfPath.startsWith(resolvedPrimary + path.sep)) {
              throw new Error('Dockerfile path escapes repository workspace');
            }
            const dfContent = await fs.readFile(dfPath, 'utf8');
            const dfCheck = validateCustomDockerfile(dfContent);
            if (!dfCheck.valid) {
              throw new Error(`Custom Dockerfile rejected by security policy: ${dfCheck.violations.join('; ')}`);
            }
            for (const composeName of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']) {
              try {
                const composeRaw = await fs.readFile(path.join(primaryWorkspace, composeName), 'utf8');
                const composeCheck = validateCustomCompose(composeRaw);
                if (!composeCheck.valid) {
                  throw new Error(`Custom Compose rejected by security policy: ${composeCheck.violations.join('; ')}`);
                }
              } catch (err) {
                if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
              }
            }
          }

          await setStep('building', 'Building image');
          imageRef = `dockpilot/${project.slug}:${deployment.id.slice(0, 8)}`;

          if (project.hostingType === 'custom') {
            await this.infra.engine.buildImageFromContext({
              contextDir: primaryWorkspace,
              dockerfileRelativePath: project.dockerfilePath || 'Dockerfile',
              tag: imageRef,
              memoryMb: this.config.defaultBuildMemoryMb,
              onLog: (chunk) => {
                void appendBuildLog(chunk);
              },
            });
          } else {
            const spec = generateDockerfile({
              frameworkId: project.framework,
              subDirectory: project.rootDirectory,
              buildCommand: project.buildCommand,
              startCommand: project.startCommand,
              outputDirectory: project.outputDirectory,
              port: project.internalPort,
              packageManager: analysis.primary.packageManager,
            });
            await appendBuildLog(`Building application image ${imageRef}...`, true);
            await this.infra.engine.buildImageFromContext({
              contextDir: primaryWorkspace,
              dockerfileContent: spec.dockerfile,
              nginxConfContent: spec.nginxConf,
              tag: imageRef,
              memoryMb: this.config.defaultBuildMemoryMb,
              onLog: (chunk) => {
                void appendBuildLog(chunk);
              },
            });
          }

          await flushBuildLogs();
          await this.db
            .update(deployments)
            .set({ imageRef, backendImageRef: backendImageRef ?? null })
            .where(eq(deployments.id, deployment.id));
        } finally {
          await fs.rm(deploymentWorkspaceRoot, { recursive: true, force: true }).catch(() => {});
        }
      }

      await setStep('deploying', 'Starting application');
      const projectDomains = await this.db.select().from(domains).where(eq(domains.projectId, project.id));
      const fwProfile = SUPPORTED_FRAMEWORKS[project.framework];
      const needsNginxCaps = fwProfile?.runtime === 'nginx-static' || project.internalPort < 1024;
      const feName = `dockpilot-${project.slug}-${deployment.id.slice(0, 8)}`;

      newContainerId = await this.infra.engine.createAndStartContainer({
        name: feName,
        image: imageRef!,
        env: runtimeEnv,
        networkName: projectNetwork,
        proxyNetworkName: this.config.traefikProxyNetwork,
        exposeToProxy: true,
        networkAliases: ['app'],
        capAdd: needsNginxCaps ? ['NET_BIND_SERVICE', 'CHOWN', 'SETUID', 'SETGID', 'DAC_OVERRIDE'] : [],
        labels: {
          'traefik.enable': 'false',
          'dockpilot.project_id': project.id,
          'dockpilot.deployment_id': deployment.id,
          'dockpilot.role': 'primary',
        },
        memoryMb: this.config.defaultAppMemoryMb,
        cpuCores: this.config.defaultAppCpuCores,
      });

      await setStep('health_checking', 'Running health checks');
      const info = await this.infra.engine.inspectContainer(newContainerId, this.config.traefikProxyNetwork);
      if (!info || info.status !== 'running' || !info.ipAddress) {
        throw new Error('New container failed to enter running state with a proxy network IP address');
      }

      const healthUrl = `http://${info.ipAddress}:${project.internalPort}${project.healthCheckPath}`;
      const healthResult = await this.infra.checkHealth(healthUrl, 30000);
      if (!healthResult.healthy) {
        throw new Error(`Health check failed: ${healthResult.detail}`);
      }

      if (projectDomains.length > 0) {
        await writeTraefikDynamicConfig({
          dynamicDir: this.config.traefikDynamicDir,
          slug: project.slug,
          backendUrl: `http://${info.ipAddress}:${project.internalPort}`,
          certResolver: this.config.traefikCertResolver,
          domains: projectDomains.map((d) => ({ hostname: d.hostname, dnsVerified: d.dnsVerified })),
        });
      }

      const previousContainerId = project.activeContainerId;
      await this.db
        .update(projects)
        .set({
          status: 'running',
          activeContainerId: newContainerId,
          activeImageTag: imageRef,
          networkName: projectNetwork,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, project.id));

      await this.db
        .update(deployments)
        .set({
          status: 'succeeded',
          currentStep: 'Deployment successful',
          containerId: newContainerId,
          completedAt: new Date(),
        })
        .where(eq(deployments.id, deployment.id));

      if (previousContainerId && previousContainerId !== newContainerId) {
        await this.infra.engine.stopAndRemoveContainer(previousContainerId);
      }

      this.wsHub.broadcast(`deployment:${deployment.id}`, {
        type: 'status',
        status: 'succeeded',
        step: 'Deployment successful',
      });
    } catch (err) {
      await flushBuildLogs();
      if (newContainerId) await this.infra.engine.stopAndRemoveContainer(newContainerId);
      if (newBackendContainerId) await this.infra.engine.stopAndRemoveContainer(newBackendContainerId);
      const message = err instanceof Error ? err.message : 'Deployment failed';
      await this.failDeployment(deployment.id, project, undefined, message, secretValues);
    }
  }

  private async failDeployment(
    deploymentId: string,
    project: typeof projects.$inferSelect | undefined,
    service: typeof projectServices.$inferSelect | undefined,
    errorMessage: string,
    secretValues: string[],
  ): Promise<void> {
    const safeError = redactSecrets(errorMessage, secretValues);
    await this.db
      .update(deployments)
      .set({
        status: 'failed',
        currentStep: 'Deployment failed',
        errorMessage: safeError,
        completedAt: new Date(),
      })
      .where(eq(deployments.id, deploymentId));

    if (service) {
      const svcStatus = service.activeContainerId ? 'running' : 'failed';
      await this.db
        .update(projectServices)
        .set({ status: svcStatus, updatedAt: new Date() })
        .where(eq(projectServices.id, service.id));
    }

    if (project) {
      const restoredStatus = project.activeContainerId ? 'running' : 'failed';
      await this.db
        .update(projects)
        .set({ status: restoredStatus, updatedAt: new Date() })
        .where(eq(projects.id, project.id));
    }

    this.wsHub.broadcast(`deployment:${deploymentId}`, {
      type: 'status',
      status: 'failed',
      step: 'Deployment failed',
      error: safeError,
    });
  }
}
