import { spawnSync } from 'node:child_process';

const res = spawnSync(
  process.execPath,
  ['--test', 'tests/dist/integration/docker-real.test.js'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      DOCKPILOT_RUN_DOCKER_TESTS: '1',
    },
  },
);

process.exit(res.status ?? 1);
