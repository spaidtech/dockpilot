import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canAssignRole,
  corsConfigSchema,
  generateCorsGuidance,
  hasPermission,
  isSafeRelativePath,
  resolveServiceDeploymentOrder,
  validateCustomCompose,
  validateCustomDockerfile,
  validateGitRepoUrl,
} from '@dockpilot/shared';

describe('Security validators and RBAC matrix', () => {
  it('blocks SSRF and unsafe repository URLs', () => {
    assert.equal(validateGitRepoUrl('https://github.com/org/repo.git').valid, true);
    assert.equal(validateGitRepoUrl('http://github.com/org/repo.git').valid, false);
    assert.equal(validateGitRepoUrl('https://127.0.0.1/repo.git').valid, false);
    assert.equal(validateGitRepoUrl('https://169.254.169.254/latest/meta-data').valid, false);
    assert.equal(validateGitRepoUrl('https://10.0.0.5/internal.git').valid, false);
    assert.equal(validateGitRepoUrl('https://user:pass@github.com/org/repo.git').valid, false);
  });

  it('prevents path traversal', () => {
    assert.equal(isSafeRelativePath('.'), true);
    assert.equal(isSafeRelativePath('apps/web'), true);
    assert.equal(isSafeRelativePath('../etc/passwd'), false);
    assert.equal(isSafeRelativePath('/etc/passwd'), false);
    assert.equal(isSafeRelativePath('C:\\Windows'), false);
  });

  it('rejects privileged Dockerfiles and Compose configurations', () => {
    assert.equal(validateCustomDockerfile('FROM node:22-alpine\nRUN npm run build').valid, true);
    assert.equal(validateCustomDockerfile('FROM ubuntu\nRUN echo --privileged').valid, false);
    assert.equal(validateCustomDockerfile('FROM alpine\nVOLUME /var/run/docker.sock').valid, false);

    assert.equal(validateCustomCompose('services:\n  app:\n    privileged: true\n').valid, false);
    assert.equal(validateCustomCompose('services:\n  app:\n    network_mode: host\n').valid, false);
    assert.equal(
      validateCustomCompose('services:\n  app:\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock\n').valid,
      false,
    );
  });

  it('enforces RBAC role permissions and delegation limits', () => {
    assert.equal(hasPermission('instance_owner', 'instance:manage'), true);
    assert.equal(hasPermission('company_admin', 'instance:manage'), false);
    assert.equal(hasPermission('viewer', 'project:read'), true);
    assert.equal(hasPermission('viewer', 'project:deploy'), false);
    assert.equal(hasPermission('viewer', 'env:reveal_secrets'), false);

    assert.equal(canAssignRole('instance_owner', 'company_admin'), true);
    assert.equal(canAssignRole('instance_owner', 'instance_owner'), false);
    assert.equal(canAssignRole('company_admin', 'company_admin'), false);
    assert.equal(canAssignRole('department_manager', 'project_manager'), true);
    assert.equal(canAssignRole('department_manager', 'company_admin'), false);
  });

  it('rejects wildcard CORS origins with allowCredentials and resolves service dependency cycles', () => {
    const invalidCors = corsConfigSchema.safeParse({
      enabled: true,
      allowedOrigins: ['*'],
      allowCredentials: true,
    });
    assert.equal(invalidCors.success, false);

    const validCors = corsConfigSchema.parse({
      enabled: true,
      allowedOrigins: ['https://shop.example.com'],
      allowCredentials: true,
    });
    const guidance = generateCorsGuidance('node-express', validCors);
    assert.equal(guidance.adapterSupported, true);
    assert.equal(guidance.envVars.CORS_ORIGIN, 'https://shop.example.com');

    const order = resolveServiceDeploymentOrder([
      { id: 'frontend', dependsOnIds: ['backend'] },
      { id: 'backend', dependsOnIds: [] },
    ]);
    assert.deepEqual(order, ['backend', 'frontend']);

    assert.throws(
      () =>
        resolveServiceDeploymentOrder([
          { id: 'a', dependsOnIds: ['b'] },
          { id: 'b', dependsOnIds: ['a'] },
        ]),
      /Circular service dependency/,
    );
  });
});
