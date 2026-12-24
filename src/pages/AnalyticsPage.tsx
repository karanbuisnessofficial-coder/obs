import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../api.ts';
import type { AnalyticsPayload } from '../types.ts';
import { formatBytes, formatTimeOnly } from '../utils/format.ts';
import { useToast } from '../components/Toast.tsx';

export function AnalyticsPage() {
  const { notify } = useToast();
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    try {
      const payload = await apiRequest<AnalyticsPayload>('/api/analytics');
      setData(payload);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  if (loading && !data) {
    return <div className="h-72 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />;
  }

  if (!data) {
    return (
      <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-8 text-center text-sm text-[#8C95A8]">
        Analytics data is unavailable right now.
      </div>
    );
  }

  const { summary, playlistUsage, resourceHistory, storage, network } = data;
  const resourceChart = resourceHistory.map((r) => ({
    time: formatTimeOnly(r.timestamp),
    cpu: r.cpuPercent,
    ram: r.ramPercent,
    disk: r.diskPercent,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Server Analytics</h2>
          <p className="mt-1 text-xs text-[#8C95A8]">
            Actual server, storage, and broadcast session metrics. YouTube views, viewers, and watch time are intentionally excluded until an official YouTube Analytics API integration is authorized.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs text-[#8C95A8]">Total Sessions</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">{summary.totalSessions}</p>
          <p className="mt-1.5 text-xs text-[#7E879B] font-mono tabular-nums">
            {summary.successfulStarts} ok · {summary.failedSessions} failed
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs text-[#8C95A8]">Total Streaming Hours</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">{summary.totalStreamingHours} h</p>
          <p className="mt-1.5 text-xs text-[#7E879B] font-mono tabular-nums">
            Avg {summary.averageSessionMinutes} min/session
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs text-[#8C95A8]">Recovery Restarts</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">{summary.totalRestartEvents}</p>
          <p className="mt-1.5 text-xs text-[#7E879B] font-mono tabular-nums">
            {summary.activeStreamsNow} active now
          </p>
        </div>
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs text-[#8C95A8]">Network Counters</p>
          <p className="mt-2 text-2xl font-semibold text-white font-mono tabular-nums">
            {network.countersSupported ? formatBytes(network.txBytes) : '—'}
          </p>
          <p className="mt-1.5 text-xs text-[#7E879B] font-mono tabular-nums">
            {network.countersSupported ? `TX · RX ${formatBytes(network.rxBytes)}` : 'OS counters unavailable'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
          <h3 className="text-base font-semibold text-white mb-4">CPU, RAM & Disk Trend</h3>
          <div className="h-64 w-full">
            {resourceChart.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={resourceChart} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1D2230" vertical={false} />
                  <XAxis dataKey="time" stroke="#687085" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#687085" fontSize={11} domain={[0, 100]} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#141722',
                      borderColor: '#2A3044',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F1F3F7',
                    }}
                  />
                  <Line type="monotone" dataKey="cpu" name="CPU %" stroke="#4F7DF9" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="ram" name="RAM %" stroke="#8B6BFF" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="disk" name="Disk %" stroke="#34D399" strokeWidth={1.5} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-[#7E879B]">
                No resource samples recorded yet.
              </div>
            )}
          </div>
        </div>

        <div className="xl:col-span-5 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
          <h3 className="text-base font-semibold text-white mb-4">Playlist Usage (Sessions)</h3>
          <div className="h-64 w-full">
            {playlistUsage.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={playlistUsage} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1D2230" vertical={false} />
                  <XAxis dataKey="name" stroke="#687085" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#687085" fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#141722',
                      borderColor: '#2A3044',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F1F3F7',
                    }}
                  />
                  <Bar dataKey="sessions" name="Sessions" fill="#4F7DF9" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-[#7E879B]">
                Create playlists and run broadcasts to see usage.
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
        <h3 className="text-base font-semibold text-white mb-4">Storage Summary</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
          <div>
            <p className="text-[#7E879B] font-sans">Videos</p>
            <p className="mt-1 text-sm text-white">{formatBytes(storage.breakdown.videosBytes)}</p>
          </div>
          <div>
            <p className="text-[#7E879B] font-sans">Thumbnails</p>
            <p className="mt-1 text-sm text-white">{formatBytes(storage.breakdown.thumbnailsBytes)}</p>
          </div>
          <div>
            <p className="text-[#7E879B] font-sans">Backups</p>
            <p className="mt-1 text-sm text-white">{formatBytes(storage.breakdown.backupsBytes)}</p>
          </div>
          <div>
            <p className="text-[#7E879B] font-sans">Disk Free</p>
            <p className="mt-1 text-sm text-emerald-400">{formatBytes(storage.disk.availableBytes)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
