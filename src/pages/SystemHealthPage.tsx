import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '../api.ts';
import type { HealthPayload } from '../types.ts';
import { formatBytes, formatDateTime, formatUptime } from '../utils/format.ts';
import { useToast } from '../components/Toast.tsx';

export function SystemHealthPage() {
  const { notify } = useToast();
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [lastTestResult, setLastTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    checkedAt: string;
    ffmpegAvailable: boolean;
    ffprobeAvailable: boolean;
  } | null>(null);

  const loadHealth = useCallback(async () => {
    try {
      const data = await apiRequest<HealthPayload>('/api/system/health');
      setHealth(data);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load system health.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  async function handleTestConnection() {
    setTesting(true);
    try {
      const result = await apiRequest<{
        ok: boolean;
        latencyMs: number;
        checkedAt: string;
        ffmpegAvailable: boolean;
        ffprobeAvailable: boolean;
      }>('/api/system/test-connection', { method: 'POST' });
      setLastTestResult(result);
      notify(result.ok ? 'success' : 'error', `Connection test completed in ${result.latencyMs} ms.`);
      void loadHealth();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTesting(false);
    }
  }

  if (loading && !health) {
    return <div className="h-64 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />;
  }
  if (!health) return null;

  const { metrics, binaries } = health;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">System Health</h2>
          <p className="mt-1 text-xs text-[#8C95A8] font-mono tabular-nums">
            Last check: {formatDateTime(metrics.timestamp)} · Node {metrics.meta.nodeVersion}
          </p>
        </div>
        <button
          type="button"
          disabled={testing}
          onClick={() => void handleTestConnection()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] disabled:opacity-50 text-white whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
          Test Server Connection
        </button>
      </div>

      {lastTestResult && (
        <div className="rounded-xl bg-[#0F1117] border border-[#26314A] px-5 py-3.5 text-xs font-mono tabular-nums text-[#E5E9F2] flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className={lastTestResult.ok ? 'text-emerald-400' : 'text-red-400'}>
            {lastTestResult.ok ? 'Connection OK' : 'Connection issue'}
          </span>
          <span aria-hidden="true">·</span>
          <span>API latency: {lastTestResult.latencyMs} ms</span>
          <span aria-hidden="true">·</span>
          <span>FFmpeg: {lastTestResult.ffmpegAvailable ? 'Ready' : 'Missing'}</span>
          <span aria-hidden="true">·</span>
          <span>FFprobe: {lastTestResult.ffprobeAvailable ? 'Ready' : 'Missing'}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs text-[#8C95A8]">API & Database</p>
          <p className={`mt-2 text-lg font-semibold ${health.dbHealthy ? 'text-emerald-400' : 'text-red-400'}`}>
            {health.dbHealthy ? 'Healthy' : 'Degraded'}
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#7E879B]">
            SQLite {formatBytes(health.dbSizeBytes)}
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs text-[#8C95A8]">Persistent Storage</p>
          <p className={`mt-2 text-lg font-semibold ${health.storageWritable ? 'text-emerald-400' : 'text-red-400'}`}>
            {health.storageWritable ? 'Writable' : 'Read-only error'}
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#7E879B]">
            {formatBytes(metrics.disk.availableBytes)} free
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs text-[#8C95A8]">FFmpeg Processes</p>
          <p className="mt-2 text-lg font-semibold text-white font-mono tabular-nums">
            {health.activeStreams} active
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#7E879B]">
            OS PIDs: {metrics.ffmpegPids.length > 0 ? metrics.ffmpegPids.join(', ') : 'none'}
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs text-[#8C95A8]">Server Uptime</p>
          <p className="mt-2 text-lg font-semibold text-white font-mono tabular-nums">
            {formatUptime(metrics.meta.processUptimeSeconds)}
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#7E879B]">
            OS uptime {formatUptime(metrics.meta.uptimeSeconds)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
          <h3 className="text-base font-semibold text-white mb-4">Media Engine Binaries</h3>
          <dl className="divide-y divide-[#1B1F2C] text-xs">
            <div className="py-3 space-y-1">
              <div className="flex justify-between">
                <dt className="text-[#8C95A8]">FFmpeg</dt>
                <dd className={binaries.ffmpeg.available ? 'text-emerald-400 font-medium' : 'text-red-400 font-medium'}>
                  {binaries.ffmpeg.available ? 'Installed' : 'Not found'}
                </dd>
              </div>
              <p className="font-mono text-[#CBD1DC] break-all">{binaries.ffmpeg.version || binaries.ffmpeg.error}</p>
            </div>
            <div className="py-3 space-y-1">
              <div className="flex justify-between">
                <dt className="text-[#8C95A8]">FFprobe</dt>
                <dd className={binaries.ffprobe.available ? 'text-emerald-400 font-medium' : 'text-red-400 font-medium'}>
                  {binaries.ffprobe.available ? 'Installed' : 'Not found'}
                </dd>
              </div>
              <p className="font-mono text-[#CBD1DC] break-all">{binaries.ffprobe.version || binaries.ffprobe.error}</p>
            </div>
          </dl>
        </div>

        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
          <h3 className="text-base font-semibold text-white mb-4">Host Specifications</h3>
          <dl className="divide-y divide-[#1B1F2C] text-xs">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#8C95A8]">Platform</dt>
              <dd className="font-mono text-white">{metrics.meta.platform} ({metrics.meta.arch})</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#8C95A8]">CPU</dt>
              <dd className="font-mono text-white text-right truncate max-w-[260px]">{metrics.meta.cpuModel}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#8C95A8]">Load Average (1m/5m/15m)</dt>
              <dd className="font-mono tabular-nums text-white">{metrics.meta.loadAvg.join(' / ')}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#8C95A8]">Memory Used</dt>
              <dd className="font-mono tabular-nums text-white">
                {formatBytes(metrics.ram.usedBytes)} / {formatBytes(metrics.ram.totalBytes)} ({metrics.ram.usedPercent}%)
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#8C95A8]">Last Server Restart</dt>
              <dd className="font-mono tabular-nums text-white">{formatDateTime(metrics.meta.serverStartedAt)}</dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  );
}
