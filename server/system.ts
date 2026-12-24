import os from 'node:os';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.ts';
import { getDb } from './db.ts';

const execFileAsync = promisify(execFile);

let lastCpuTimes: { idle: number; total: number } | null = null;
const serverStartedAt = new Date().toISOString();
let lastHealthCheckAt = new Date().toISOString();

function readCpuTimes(): { idle: number; total: number } {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

export function getCpuUsagePercent(): number {
  const current = readCpuTimes();
  if (!lastCpuTimes) {
    lastCpuTimes = current;
    const load1 = os.loadavg()[0] || 0;
    const cores = Math.max(1, os.cpus().length);
    return Math.min(100, Math.round((load1 / cores) * 1000) / 10);
  }
  const idleDelta = current.idle - lastCpuTimes.idle;
  const totalDelta = current.total - lastCpuTimes.total;
  lastCpuTimes = current;
  if (totalDelta <= 0) return 0;
  const usage = (1 - idleDelta / totalDelta) * 100;
  return Math.max(0, Math.min(100, Math.round(usage * 10) / 10));
}

export async function getDiskStats(targetDir = config.dataDir): Promise<{
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPercent: number;
}> {
  try {
    const statfs = await fs.promises.statfs(targetDir);
    const totalBytes = Number(statfs.bsize) * Number(statfs.blocks);
    const availableBytes = Number(statfs.bsize) * Number(statfs.bavail);
    const usedBytes = Math.max(0, totalBytes - Number(statfs.bsize) * Number(statfs.bfree));
    const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
    return { totalBytes, usedBytes, availableBytes, usedPercent };
  } catch {
    return { totalBytes: 0, usedBytes: 0, availableBytes: 0, usedPercent: 0 };
  }
}

export function getDirectorySizeSync(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = `${dir}/${entry.name}`;
      try {
        if (entry.isFile()) {
          total += fs.statSync(fullPath).size;
        } else if (entry.isDirectory()) {
          total += getDirectorySizeSync(fullPath);
        }
      } catch {
        // ignore transient file removals
      }
    }
  } catch {
    return total;
  }
  return total;
}

export function getNetworkInterfacesSummary(): Array<{
  name: string;
  address: string;
  family: string;
  internal: boolean;
}> {
  const ifaces = os.networkInterfaces();
  const list: Array<{ name: string; address: string; family: string; internal: boolean }> = [];
  for (const [name, infos] of Object.entries(ifaces)) {
    if (!infos) continue;
    for (const info of infos) {
      if (info.family === 'IPv4' || info.family === 'IPv6') {
        list.push({
          name,
          address: info.address,
          family: String(info.family),
          internal: info.internal,
        });
      }
    }
  }
  return list;
}

export async function getLinuxNetworkBytes(): Promise<{ rxBytes: number; txBytes: number; supported: boolean }> {
  try {
    const content = await fs.promises.readFile('/proc/net/dev', 'utf8');
    let rxBytes = 0;
    let txBytes = 0;
    const lines = content.split('\n').slice(2);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('lo:')) continue;
      const parts = trimmed.split(':');
      if (parts.length < 2) continue;
      const cols = parts[1].trim().split(/\s+/);
      if (cols.length >= 10) {
        rxBytes += Number(cols[0]) || 0;
        txBytes += Number(cols[8]) || 0;
      }
    }
    return { rxBytes, txBytes, supported: true };
  } catch {
    return { rxBytes: 0, txBytes: 0, supported: false };
  }
}

export async function checkRunningFfmpegProcesses(): Promise<number[]> {
  try {
    const { stdout } = await execFileAsync('pgrep', ['-x', 'ffmpeg']);
    return stdout
      .split('\n')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

export function getServerMeta() {
  return {
    serverStartedAt,
    lastHealthCheckAt,
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    uptimeSeconds: Math.round(os.uptime()),
    processUptimeSeconds: Math.round(process.uptime()),
    nodeVersion: process.version,
    cpuModel: os.cpus()[0]?.model || 'Unknown CPU',
    cpuCores: os.cpus().length,
    loadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100),
  };
}

export async function collectSystemMetrics() {
  lastHealthCheckAt = new Date().toISOString();
  const cpuPercent = getCpuUsagePercent();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const ramPercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0;
  const disk = await getDiskStats(config.dataDir);
  const networkBytes = await getLinuxNetworkBytes();
  const interfaces = getNetworkInterfacesSummary();
  const activeInterfaces = interfaces.filter((i) => !i.internal);
  const ffmpegPids = await checkRunningFfmpegProcesses();

  const videosSizeBytes = getDirectorySizeSync(config.videosDir);
  const thumbnailsSizeBytes = getDirectorySizeSync(config.thumbnailsDir);
  const uploadsSizeBytes = getDirectorySizeSync(config.uploadsDir);
  const backupsSizeBytes = getDirectorySizeSync(config.backupsDir);

  return {
    timestamp: lastHealthCheckAt,
    cpuPercent,
    ram: {
      totalBytes: totalMem,
      usedBytes: usedMem,
      freeBytes: freeMem,
      usedPercent: ramPercent,
    },
    disk,
    storageBreakdown: {
      videosBytes: videosSizeBytes,
      thumbnailsBytes: thumbnailsSizeBytes,
      tempUploadsBytes: uploadsSizeBytes,
      backupsBytes: backupsSizeBytes,
    },
    network: {
      online: activeInterfaces.length > 0,
      interfaces: activeInterfaces.length,
      rxBytes: networkBytes.rxBytes,
      txBytes: networkBytes.txBytes,
      countersSupported: networkBytes.supported,
    },
    ffmpegPids,
    meta: getServerMeta(),
  };
}

export async function recordResourceSample(activeStreams: number): Promise<void> {
  try {
    const cpuPercent = getCpuUsagePercent();
    const totalMem = os.totalmem();
    const usedMem = Math.max(0, totalMem - os.freemem());
    const disk = await getDiskStats(config.dataDir);
    const db = getDb();
    db.prepare(
      'INSERT INTO resource_samples (cpu_percent, ram_used_bytes, ram_total_bytes, disk_used_bytes, disk_total_bytes, active_streams, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(cpuPercent, usedMem, totalMem, disk.usedBytes, disk.totalBytes, activeStreams, new Date().toISOString());

    // Keep latest 7 days of resource samples (at 1 sample/min = ~10,080 rows)
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('DELETE FROM resource_samples WHERE created_at < ?').run(cutoff);
  } catch {
    // ignore sampling failures
  }
}
