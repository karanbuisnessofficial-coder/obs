import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Play, Square } from 'lucide-react';
import type { DashboardPayload, NavSection } from '../types.ts';
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  formatTimeOnly,
  getStreamStatusLabel,
} from '../utils/format.ts';

interface OverviewPageProps {
  data: DashboardPayload | null;
  loading: boolean;
  onNavigate: (section: NavSection) => void;
  onStartStream: (id: string) => void;
  onStopStream: (id: string) => void;
}

export function OverviewPage({
  data,
  loading,
  onNavigate,
  onStartStream,
  onStopStream,
}: OverviewPageProps) {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-8 text-center text-sm text-[#9CA3B5]">
        Unable to load server overview metrics. Try refreshing the page.
      </div>
    );
  }

  const { counts, metrics, binaries, streams, recentSessions, resourceTrend } = data;

  const chartData = resourceTrend.map((point) => ({
    time: formatTimeOnly(point.timestamp),
    cpu: point.cpuPercent,
    ram: point.ramPercent,
  }));

  return (
    <div className="space-y-6">
      {/* Primary KPI row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs font-medium text-[#8C95A8]">Active Livestreams</p>
          <p className="mt-2 text-3xl font-semibold text-white font-mono tabular-nums">
            {counts.activeStreams}
          </p>
          <p className="mt-2 text-xs text-[#7F889B] font-mono tabular-nums">
            {counts.stoppedStreams} stopped · limit {counts.maxConcurrentStreams}
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs font-medium text-[#8C95A8]">Cloud Video Library</p>
          <p className="mt-2 text-3xl font-semibold text-white font-mono tabular-nums">
            {counts.totalVideos}
          </p>
          <p className="mt-2 text-xs text-[#7F889B] font-mono tabular-nums">
            {counts.totalPlaylists} playlists configured
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs font-medium text-[#8C95A8]">Storage Used</p>
          <p className="mt-2 text-3xl font-semibold text-white font-mono tabular-nums">
            {formatBytes(metrics.disk.usedBytes)}
          </p>
          <p className="mt-2 text-xs text-[#7F889B] font-mono tabular-nums">
            {formatBytes(metrics.disk.availableBytes)} available
          </p>
        </div>

        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5">
          <p className="text-xs font-medium text-[#8C95A8]">Server Resources</p>
          <p className="mt-2 text-3xl font-semibold text-white font-mono tabular-nums">
            {metrics.cpuPercent.toFixed(1)}%
          </p>
          <p className="mt-2 text-xs text-[#7F889B] font-mono tabular-nums">
            CPU · RAM {metrics.ram.usedPercent.toFixed(1)}% · Disk {metrics.disk.usedPercent.toFixed(1)}%
          </p>
        </div>
      </div>

      {/* Resource trend + server summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-8 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-semibold text-white">CPU and Memory Utilization</h2>
              <p className="text-xs text-[#8C95A8] mt-1">
                Live server samples recorded by the backend every minute
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-[#9CA3B5]">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#4F7DF9]" />
                CPU %
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#8B6BFF]" />
                RAM %
              </span>
            </div>
          </div>
          <div className="h-64 w-full min-h-[240px]">
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4F7DF9" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#4F7DF9" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="ramGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8B6BFF" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#8B6BFF" stopOpacity={0} />
                    </linearGradient>
                  </defs>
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
                  <Area type="monotone" dataKey="cpu" name="CPU %" stroke="#4F7DF9" strokeWidth={2} fill="url(#cpuGrad)" />
                  <Area type="monotone" dataKey="ram" name="RAM %" stroke="#8B6BFF" strokeWidth={2} fill="url(#ramGrad)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-[#7F889B]">
                Collecting initial resource samples...
              </div>
            )}
          </div>
        </div>

        <div className="xl:col-span-4 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">Server Environment</h2>
            <p className="text-xs text-[#8C95A8] mt-1">Real-time status reported by Node.js backend</p>
            <dl className="mt-5 divide-y divide-[#1C202E] text-sm">
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[#8C95A8]">Server Status</dt>
                <dd className="font-medium text-emerald-400">Online</dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[#8C95A8]">Network</dt>
                <dd className="font-medium text-[#E5E9F2]">
                  {metrics.network.online ? `Connected (${metrics.network.interfaces})` : 'Offline'}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[#8C95A8]">FFmpeg</dt>
                <dd className={`font-medium ${binaries.ffmpeg.available ? 'text-emerald-400' : 'text-red-400'}`}>
                  {binaries.ffmpeg.available ? 'Available' : 'Missing'}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[#8C95A8]">FFprobe</dt>
                <dd className={`font-medium ${binaries.ffprobe.available ? 'text-emerald-400' : 'text-red-400'}`}>
                  {binaries.ffprobe.available ? 'Available' : 'Missing'}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[#8C95A8]">Memory</dt>
                <dd className="font-mono text-xs tabular-nums text-[#E5E9F2]">
                  {formatBytes(metrics.ram.usedBytes)} / {formatBytes(metrics.ram.totalBytes)}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <dt className="text-[#8C95A8]">CPU Cores</dt>
                <dd className="font-mono text-xs tabular-nums text-[#E5E9F2]">
                  {metrics.meta.cpuCores} · {metrics.meta.arch}
                </dd>
              </div>
            </dl>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('health')}
            className="mt-5 w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#262C3D] py-2.5 text-xs font-medium text-[#D1D5DF] hover:bg-[#171B26] hover:text-white transition-colors"
          >
            <span>Open System Health</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Configured livestreams & recent activity */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-6 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h2 className="text-base font-semibold text-white">Configured Livestreams</h2>
            <button
              type="button"
              onClick={() => onNavigate('streams')}
              className="text-xs font-medium text-[#6A93FF] hover:text-[#8FB0FF] whitespace-nowrap shrink-0"
            >
              Manage all
            </button>
          </div>
          {streams.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-[#8C95A8]">No livestreams configured yet.</p>
              <button
                type="button"
                onClick={() => onNavigate('streams')}
                className="mt-4 px-4 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white"
              >
                Configure First Stream
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#1C202E]">
              {streams.slice(0, 5).map((stream) => {
                const status = getStreamStatusLabel(stream.runtimeState);
                return (
                  <div key={stream.id} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{stream.name}</p>
                      <p className="mt-0.5 text-xs text-[#8C95A8] font-mono tabular-nums truncate">
                        <span className={status.colorClass}>{status.label}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{stream.resolution}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{stream.playlistName || 'No playlist'}</span>
                      </p>
                    </div>
                    {stream.ffmpegRunning ? (
                      <button
                        type="button"
                        onClick={() => onStopStream(stream.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-800/70 text-red-300 hover:bg-red-950/50 whitespace-nowrap shrink-0"
                      >
                        <Square className="w-3 h-3" />
                        Stop
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onStartStream(stream.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3 h-3" />
                        Start
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="xl:col-span-6 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h2 className="text-base font-semibold text-white">Recent Streaming Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-medium text-[#6A93FF] hover:text-[#8FB0FF] whitespace-nowrap shrink-0"
            >
              View history
            </button>
          </div>
          {recentSessions.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#8C95A8]">
              Streaming session records will appear here once you start a broadcast.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[#7E879B] border-b border-[#1C202E]">
                  <tr>
                    <th className="py-2.5 pr-3 font-medium">Stream</th>
                    <th className="py-2.5 pr-3 font-medium">Started</th>
                    <th className="py-2.5 pr-3 font-medium text-right">Duration</th>
                    <th className="py-2.5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A1E2B]">
                  {recentSessions.slice(0, 6).map((s) => {
                    const st = getStreamStatusLabel(s.exitStatus === 'running' ? 'streaming' : s.exitStatus);
                    return (
                      <tr key={s.id} className="hover:bg-[#141824]/60">
                        <td className="py-2.5 pr-3 text-[#E5E9F2] font-medium truncate max-w-[160px]">
                          {s.streamName}
                        </td>
                        <td className="py-2.5 pr-3 text-[#8C95A8] font-mono tabular-nums whitespace-nowrap">
                          {formatDateTime(s.startedAt)}
                        </td>
                        <td className="py-2.5 pr-3 text-right text-[#CBD1DC] font-mono tabular-nums whitespace-nowrap">
                          {s.exitStatus === 'running' ? 'Active' : formatDuration(s.durationSeconds)}
                        </td>
                        <td className={`py-2.5 text-right font-medium whitespace-nowrap ${st.colorClass}`}>
                          {s.exitStatus}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
