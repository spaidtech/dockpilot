import Docker from 'dockerode';
import tar from 'tar-fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

const SAFE_RUNTIME_CAPABILITIES = new Set([
  'NET_BIND_SERVICE',
  'CHOWN',
  'SETUID',
  'SETGID',
  'DAC_OVERRIDE',
  'FOWNER',
]);

export interface ContainerRunOptions {
  name: string;
  image: string;
  env: Record<string, string>;
  networkName: string;
  proxyNetworkName?: string;
  exposeToProxy: boolean;
  networkAliases?: string[];
  labels?: Record<string, string>;
  volumes?: Array<{ volumeName: string; containerPath: string }>;
  memoryMb?: number;
  cpuCores?: number;
  cmd?: string[];
  capAdd?: string[];
}

export interface ContainerRuntimeInfo {
  id: string;
  name: string;
  state: string;
  status: string;
  restartCount: number;
  ipAddress: string | null;
}

export class DockerEngine {
  public readonly docker: Docker;

  constructor(socketPath: string = process.env.DOCKER_SOCKET_PATH || '/var/run/docker.sock') {
    this.docker = new Docker({ socketPath });
  }

  async ping(): Promise<boolean> {
    try {
      await this.docker.ping();
      return true;
    } catch {
      return false;
    }
  }

  async ensureNetwork(name: string, internal: boolean): Promise<void> {
    const existing = await this.docker.listNetworks({ filters: { name: [name] } });
    const exact = existing.find((n) => n.Name === name);
    if (exact) return;

    await this.docker.createNetwork({
      Name: name,
      Driver: 'bridge',
      Internal: internal,
      CheckDuplicate: true,
      Labels: {
        'dockpilot.managed': 'true',
      },
    });
  }

  async ensureVolume(name: string): Promise<void> {
    const { Volumes } = await this.docker.listVolumes({ filters: { name: [name] } });
    if (Volumes?.some((v) => v.Name === name)) return;
    await this.docker.createVolume({
      Name: name,
      Labels: {
        'dockpilot.managed': 'true',
      },
    });
  }

  async pullImageIfMissing(image: string): Promise<void> {
    try {
      await this.docker.getImage(image).inspect();
      return;
    } catch {
      const stream = await this.docker.pull(image);
      await new Promise<void>((resolve, reject) => {
        this.docker.modem.followProgress(stream, (err) => (err ? reject(err) : resolve()));
      });
    }
  }

  async buildImageFromContext(opts: {
    contextDir: string;
    dockerfileContent?: string;
    nginxConfContent?: string;
    dockerfileRelativePath?: string;
    tag: string;
    memoryMb?: number;
    buildArgs?: Record<string, string>;
    onLog?: (chunk: string) => void;
  }): Promise<void> {
    let tempDockerfilePath: string | null = null;
    let tempNginxPath: string | null = null;
    const dockerfileRel = opts.dockerfileRelativePath || '.dockpilot.Dockerfile';

    if (opts.dockerfileContent) {
      tempDockerfilePath = path.join(opts.contextDir, dockerfileRel);
      await fs.writeFile(tempDockerfilePath, opts.dockerfileContent, 'utf8');
    }
    if (opts.nginxConfContent) {
      tempNginxPath = path.join(opts.contextDir, '.dockpilot-nginx.conf');
      await fs.writeFile(tempNginxPath, opts.nginxConfContent, 'utf8');
    }

    try {
      const tarStream = tar.pack(opts.contextDir, {
        ignore: (name) => {
          const base = path.basename(name);
          return base === '.git' || base === 'node_modules';
        },
      });

      const buildStream = await this.docker.buildImage(tarStream, {
        t: opts.tag,
        dockerfile: dockerfileRel,
        rm: true,
        forcerm: true,
        memory: (opts.memoryMb ?? 2048) * 1024 * 1024,
        buildargs: opts.buildArgs && Object.keys(opts.buildArgs).length > 0 ? opts.buildArgs : undefined,
      });

      await new Promise<void>((resolve, reject) => {
        this.docker.modem.followProgress(
          buildStream,
          (err, output) => {
            if (err) return reject(err);
            const errorEntry = output?.find((item: { error?: string }) => Boolean(item.error));
            if (errorEntry?.error) {
              return reject(new Error(errorEntry.error));
            }
            resolve();
          },
          (event: { stream?: string; error?: string; status?: string }) => {
            if (event.stream) opts.onLog?.(event.stream);
            if (event.error) opts.onLog?.(`ERROR: ${event.error}\n`);
          },
        );
      });
    } finally {
      if (tempDockerfilePath) await fs.rm(tempDockerfilePath, { force: true });
      if (tempNginxPath) await fs.rm(tempNginxPath, { force: true });
    }
  }

  async createAndStartContainer(opts: ContainerRunOptions): Promise<string> {
    const envArray = Object.entries(opts.env).map(([k, v]) => `${k}=${v}`);
    const binds = (opts.volumes ?? []).map((v) => `${v.volumeName}:${v.containerPath}`);
    const safeCapAdd = (opts.capAdd ?? []).filter((c) => SAFE_RUNTIME_CAPABILITIES.has(c));

    const container = await this.docker.createContainer({
      name: opts.name,
      Image: opts.image,
      Env: envArray,
      Cmd: opts.cmd,
      Labels: {
        'dockpilot.managed': 'true',
        ...(opts.labels ?? {}),
      },
      HostConfig: {
        Privileged: false,
        CapDrop: ['ALL'],
        CapAdd: safeCapAdd.length > 0 ? safeCapAdd : undefined,
        SecurityOpt: ['no-new-privileges:true'],
        Memory: (opts.memoryMb ?? 512) * 1024 * 1024,
        NanoCpus: Math.round((opts.cpuCores ?? 1) * 1_000_000_000),
        RestartPolicy: { Name: 'unless-stopped' },
        Binds: binds.length > 0 ? binds : undefined,
        NetworkMode: opts.networkName,
      },
      NetworkingConfig: {
        EndpointsConfig: {
          [opts.networkName]: {
            Aliases: opts.networkAliases,
          },
        },
      },
    });

    if (opts.exposeToProxy && opts.proxyNetworkName && opts.proxyNetworkName !== opts.networkName) {
      const proxyNet = this.docker.getNetwork(opts.proxyNetworkName);
      await proxyNet.connect({ Container: container.id });
    }

    await container.start();
    return container.id;
  }

  async inspectContainer(containerId: string, preferredNetwork?: string): Promise<ContainerRuntimeInfo | null> {
    try {
      const data = await this.docker.getContainer(containerId).inspect();
      const networks = data.NetworkSettings?.Networks ?? {};
      const ipAddress =
        (preferredNetwork && networks[preferredNetwork]?.IPAddress) ||
        Object.values(networks)[0]?.IPAddress ||
        null;

      return {
        id: data.Id,
        name: data.Name.replace(/^\//, ''),
        state: data.State?.Status ?? 'unknown',
        status: data.State?.Running ? 'running' : 'stopped',
        restartCount: data.RestartCount ?? 0,
        ipAddress,
      };
    } catch {
      return null;
    }
  }

  async startContainer(containerId: string): Promise<void> {
    await this.docker.getContainer(containerId).start();
  }

  async stopContainer(containerId: string): Promise<void> {
    const c = this.docker.getContainer(containerId);
    try {
      await c.stop({ t: 10 });
    } catch {
      // Container may already be stopped
    }
  }

  async restartContainer(containerId: string): Promise<void> {
    await this.docker.getContainer(containerId).restart({ t: 10 });
  }

  async stopAndRemoveContainer(containerId: string): Promise<void> {
    const c = this.docker.getContainer(containerId);
    try {
      await c.stop({ t: 10 });
    } catch {
      // Ignore if already stopped
    }
    try {
      await c.remove({ force: true });
    } catch {
      // Ignore if already removed
    }
  }

  async getContainerLogs(containerId: string, tail = 200): Promise<string> {
    const c = this.docker.getContainer(containerId);
    const buf = (await c.logs({
      stdout: true,
      stderr: true,
      tail,
      timestamps: true,
    })) as unknown as Buffer;

    return demuxDockerLogs(buf);
  }

  async getContainerStats(containerId: string): Promise<{
    cpuPercent: number;
    memoryUsedBytes: number;
    memoryLimitBytes: number;
    memoryPercent: number;
  } | null> {
    try {
      const stats = (await this.docker.getContainer(containerId).stats({ stream: false })) as unknown as {
        cpu_stats?: {
          cpu_usage?: { total_usage?: number; percpu_usage?: number[] };
          system_cpu_usage?: number;
          online_cpus?: number;
        };
        precpu_stats?: {
          cpu_usage?: { total_usage?: number };
          system_cpu_usage?: number;
        };
        memory_stats?: { usage?: number; limit?: number; stats?: { cache?: number } };
      };
      const cpuDelta =
        (stats.cpu_stats?.cpu_usage?.total_usage ?? 0) - (stats.precpu_stats?.cpu_usage?.total_usage ?? 0);
      const sysDelta =
        (stats.cpu_stats?.system_cpu_usage ?? 0) - (stats.precpu_stats?.system_cpu_usage ?? 0);
      const cpuCount =
        stats.cpu_stats?.online_cpus ?? stats.cpu_stats?.cpu_usage?.percpu_usage?.length ?? 1;
      const cpuPercent =
        sysDelta > 0 && cpuDelta > 0 ? Math.round((cpuDelta / sysDelta) * cpuCount * 1000) / 10 : 0;

      const rawMem = stats.memory_stats?.usage ?? 0;
      const cache = stats.memory_stats?.stats?.cache ?? 0;
      const memoryUsedBytes = Math.max(0, rawMem - cache);
      const memoryLimitBytes = stats.memory_stats?.limit ?? 0;
      const memoryPercent =
        memoryLimitBytes > 0 ? Math.round((memoryUsedBytes / memoryLimitBytes) * 1000) / 10 : 0;

      return { cpuPercent, memoryUsedBytes, memoryLimitBytes, memoryPercent };
    } catch {
      return null;
    }
  }

  async execCommand(
    containerId: string,
    cmd: string[],
    env?: string[],
    stdinData?: string,
  ): Promise<{ exitCode: number; stdout: string; stderr: string; output: string }> {
    const container = this.docker.getContainer(containerId);
    const useStdin = typeof stdinData === 'string';
    const exec = await container.exec({
      Cmd: cmd,
      Env: env,
      AttachStdin: useStdin,
      AttachStdout: true,
      AttachStderr: true,
    });
    const stream = (await exec.start({
      Detach: false,
      Tty: false,
      hijack: useStdin,
      stdin: useStdin,
    })) as unknown as NodeJS.ReadWriteStream & Readable;

    if (useStdin && typeof stdinData === 'string') {
      stream.write(stdinData);
      stream.end();
    }

    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', resolve);
      stream.on('error', reject);
    });
    const info = await exec.inspect();
    const demuxed = demuxDockerStreams(Buffer.concat(chunks));
    return {
      exitCode: info.ExitCode ?? 1,
      stdout: demuxed.stdout,
      stderr: demuxed.stderr,
      output: `${demuxed.stdout}${demuxed.stderr}`,
    };
  }
}

export function demuxDockerStreams(buffer: Buffer): { stdout: string; stderr: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { stdout: '', stderr: '' };
  }
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  let offset = 0;

  while (offset + 8 <= buffer.length) {
    const streamType = buffer[offset];
    if (streamType > 2) {
      return { stdout: buffer.toString('utf8'), stderr: '' };
    }
    const frameSize = buffer.readUInt32BE(offset + 4);
    offset += 8;
    const frameEnd = offset + frameSize;
    const end = Math.min(frameEnd, buffer.length);
    const text = buffer.subarray(offset, end).toString('utf8');
    if (streamType === 2) {
      stderrChunks.push(text);
    } else {
      stdoutChunks.push(text);
    }
    offset = end;
    if (end < frameEnd) break;
  }

  if (stdoutChunks.length === 0 && stderrChunks.length === 0) {
    return { stdout: buffer.toString('utf8'), stderr: '' };
  }
  return {
    stdout: stdoutChunks.join(''),
    stderr: stderrChunks.join(''),
  };
}

export function demuxDockerLogs(buffer: Buffer): string {
  const { stdout, stderr } = demuxDockerStreams(buffer);
  return `${stdout}${stderr}`;
}
