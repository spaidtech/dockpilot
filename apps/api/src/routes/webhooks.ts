import type { FastifyInstance } from 'fastify';
import {
  type DockPilotDb,
  deployments,
  projectServices,
  projects,
  eq,
} from '@dockpilot/db';
import { decryptSecret, verifyGithubWebhookSignature } from '@dockpilot/crypto';
import type { AppConfig } from '../config.js';
import type { DeploymentRunner } from '../services/deployment-runner.js';

function normalizeRepoUrl(url: string | undefined): string {
  return (url || '').trim().toLowerCase().replace(/\/+$/, '').replace(/\.git$/, '');
}

export function registerWebhookRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  config: AppConfig,
  runner: DeploymentRunner,
) {
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    (req as unknown as { rawBodyBuffer?: Buffer }).rawBodyBuffer = body as Buffer;
    try {
      const json = body.length > 0 ? JSON.parse(body.toString('utf8')) : {};
      done(null, json);
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  // Service-specific webhook (triggers ONLY the matching service)
  app.post('/api/webhooks/github/service/:serviceId', async (req, reply) => {
    const { serviceId } = req.params as { serviceId: string };
    const [service] = await db
      .select()
      .from(projectServices)
      .where(eq(projectServices.id, serviceId))
      .limit(1);

    if (!service || !service.autoDeployEnabled || !service.webhookSecretEnc) {
      return reply.code(404).send({ error: 'Webhook auto-deploy is not enabled for this service' });
    }

    const secret = decryptSecret(service.webhookSecretEnc, config.masterKeyHex);
    const signature = req.headers['x-hub-signature-256'] as string | undefined;
    const rawBody =
      (req as unknown as { rawBodyBuffer?: Buffer }).rawBodyBuffer ?? Buffer.from(JSON.stringify(req.body ?? {}));

    if (!verifyGithubWebhookSignature(rawBody, signature, secret)) {
      return reply.code(401).send({ error: 'Invalid GitHub webhook signature' });
    }

    const eventType = req.headers['x-github-event'];
    if (eventType === 'ping') return { ok: true, event: 'ping' };
    if (eventType !== 'push') return { ok: true, ignored: true };

    const payload = req.body as { ref?: string; after?: string };
    const expectedRef = `refs/heads/${service.branch}`;
    if (payload.ref !== expectedRef) {
      return { ok: true, ignored: true, reason: `Branch ${payload.ref} does not match ${expectedRef}` };
    }

    const [deployment] = await db
      .insert(deployments)
      .values({
        projectId: service.projectId,
        serviceId: service.id,
        triggerSource: 'webhook',
        branch: service.branch,
        commitSha: payload.after ?? null,
        status: 'queued',
        currentStep: `Triggered service ${service.name} via GitHub webhook`,
      })
      .returning();

    void runner.executeDeployment(deployment.id);
    return reply.code(202).send({ accepted: true, deploymentId: deployment.id, serviceId: service.id });
  });

  // Project-level webhook: matches only the service(s) whose repo/branch match the push
  app.post('/api/webhooks/github/:projectId', async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);

    if (!project || !project.autoDeployEnabled || !project.webhookSecretEnc) {
      return reply.code(404).send({ error: 'Webhook auto-deploy is not enabled for this project' });
    }

    const secret = decryptSecret(project.webhookSecretEnc, config.masterKeyHex);
    const signature = req.headers['x-hub-signature-256'] as string | undefined;
    const rawBody =
      (req as unknown as { rawBodyBuffer?: Buffer }).rawBodyBuffer ?? Buffer.from(JSON.stringify(req.body ?? {}));

    if (!verifyGithubWebhookSignature(rawBody, signature, secret)) {
      return reply.code(401).send({ error: 'Invalid GitHub webhook signature' });
    }

    const eventType = req.headers['x-github-event'];
    if (eventType === 'ping') {
      return { ok: true, event: 'ping' };
    }
    if (eventType !== 'push') {
      return { ok: true, ignored: true, reason: `Unsupported event ${String(eventType)}` };
    }

    const payload = req.body as {
      ref?: string;
      after?: string;
      repository?: { clone_url?: string; html_url?: string };
    };

    const services = await db
      .select()
      .from(projectServices)
      .where(eq(projectServices.projectId, project.id));

    if (services.length > 0) {
      const pushedRepo = normalizeRepoUrl(payload.repository?.clone_url || payload.repository?.html_url);
      const matchingServices = services.filter((svc) => {
        const branchMatches = payload.ref === `refs/heads/${svc.branch}`;
        if (!branchMatches) return false;
        if (!pushedRepo) return true;
        return normalizeRepoUrl(svc.repositoryUrl) === pushedRepo;
      });

      if (matchingServices.length === 0) {
        return { ok: true, ignored: true, reason: 'No service matched pushed repository and branch' };
      }

      const triggered: string[] = [];
      for (const svc of matchingServices) {
        const [dep] = await db
          .insert(deployments)
          .values({
            projectId: project.id,
            serviceId: svc.id,
            triggerSource: 'webhook',
            branch: svc.branch,
            commitSha: payload.after ?? null,
            status: 'queued',
            currentStep: `Triggered service ${svc.name} via GitHub webhook`,
          })
          .returning();
        triggered.push(dep.id);
        void runner.executeDeployment(dep.id);
      }

      return reply.code(202).send({
        accepted: true,
        deploymentId: triggered[0],
        deploymentIds: triggered,
      });
    }

    const expectedRef = `refs/heads/${project.branch}`;
    if (payload.ref !== expectedRef) {
      return { ok: true, ignored: true, reason: `Branch ${payload.ref} does not match configured ${expectedRef}` };
    }

    const [deployment] = await db
      .insert(deployments)
      .values({
        projectId: project.id,
        triggerSource: 'webhook',
        branch: project.branch,
        commitSha: payload.after ?? null,
        status: 'queued',
        currentStep: 'Triggered by GitHub webhook',
      })
      .returning();

    void runner.executeDeployment(deployment.id);

    return reply.code(202).send({
      accepted: true,
      deploymentId: deployment.id,
    });
  });
}
