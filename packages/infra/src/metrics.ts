import os from 'node:os';
import fs from 'node:fs/promises';

export interface HostMetrics {
  hostname: string;
  platform: string;
  arch: string;
  uptimeSeconds: number;
  cpuCount: number;
  cpuUsagePercent: number;
  loadAvg1m: number;
  memoryTotalBytes: number;
  memoryUsedBytes: number;
  memoryUsagePercent: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  diskUsagePercent: number;
  source: 'go-agent' | 'node-os';
}

function sampleCpuTimes(): { idle: number; total: number } {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

export async function collectHostMetrics(dataPath = process.cwd()): Promise<HostMetrics> {
  const agentUrl = process.env.MONITOR_AGENT_URL;
  if (agentUrl) {
    try {
      const headers: Record<string, string> = {};
      if (process.env.MONITOR_AGENT_TOKEN) {
        headers.Authorization = `Bearer ${process.env.MONITOR_AGENT_TOKEN}`;
      }
      const res = await fetch(`${agentUrl.replace(/\/$/, '')}/metrics`, {
        headers,
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const data = (await res.json()) as Partial<HostMetrics>;
        if (typeof data.cpuUsagePercent === 'number' && typeof data.memoryTotalBytes === 'number') {
          return {
            hostname: data.hostname ?? os.hostname(),
            platform: data.platform ?? os.platform(),
            arch: data.arch ?? os.arch(),
            uptimeSeconds: data.uptimeSeconds ?? Math.floor(os.uptime()),
            cpuCount: data.cpuCount ?? os.cpus().length,
            cpuUsagePercent: data.cpuUsagePercent,
            loadAvg1m: data.loadAvg1m ?? os.loadavg()[0],
            memoryTotalBytes: data.memoryTotalBytes,
            memoryUsedBytes: data.memoryUsedBytes ?? 0,
            memoryUsagePercent: data.memoryUsagePercent ?? 0,
            diskTotalBytes: data.diskTotalBytes ?? 0,
            diskUsedBytes: data.diskUsedBytes ?? 0,
            diskUsagePercent: data.diskUsagePercent ?? 0,
            source: 'go-agent',
          };
        }
      }
    } catch {
      // Fallback to native Node OS metrics
    }
  }

  const t1 = sampleCpuTimes();
  await new Promise((r) => setTimeout(r, 120));
  const t2 = sampleCpuTimes();
  const idleDelta = t2.idle - t1.idle;
  const totalDelta = t2.total - t1.total;
  const cpuUsagePercent =
    totalDelta > 0 ? Math.round(((totalDelta - idleDelta) / totalDelta) * 1000) / 10 : 0;

  const memTotal = os.totalmem();
  const memFree = os.freemem();
  const memUsed = Math.max(0, memTotal - memFree);
  const memPct = memTotal > 0 ? Math.round((memUsed / memTotal) * 1000) / 10 : 0;

  let diskTotal = 0;
  let diskUsed = 0;
  let diskPct = 0;
  try {
    const stat = await fs.statfs(dataPath);
    diskTotal = Number(stat.blocks) * Number(stat.bsize);
    const diskAvail = Number(stat.bavail) * Number(stat.bsize);
    diskUsed = Math.max(0, diskTotal - diskAvail);
    diskPct = diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 1000) / 10 : 0;
  } catch {
    // statfs unavailable on some virtual filesystems
  }

  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    uptimeSeconds: Math.floor(os.uptime()),
    cpuCount: os.cpus().length,
    cpuUsagePercent,
    loadAvg1m: Math.round((os.loadavg()[0] ?? 0) * 100) / 100,
    memoryTotalBytes: memTotal,
    memoryUsedBytes: memUsed,
    memoryUsagePercent: memPct,
    diskTotalBytes: diskTotal,
    diskUsedBytes: diskUsed,
    diskUsagePercent: diskPct,
    source: 'node-os',
  };
}
