import { useCallback, useEffect, useState } from 'react';
import { History, Search } from 'lucide-react';
import { apiRequest } from '../api.ts';
import type { StreamSessionHistory } from '../types.ts';
import { formatDateTime, formatDuration, getStreamStatusLabel } from '../utils/format.ts';
import { useToast } from '../components/Toast.tsx';

export function HistoryPage() {
  const { notify } = useToast();
  const [sessions, setSessions] = useState<StreamSessionHistory[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const fetchHistory = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      const data = await apiRequest<StreamSessionHistory[]>(`/api/history?${qs.toString()}`);
      setSessions(data);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load stream history.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, notify]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white">Stream History</h2>
        <p className="mt-1 text-xs text-[#8C95A8]">
          Persistent record of every broadcast session, exit status, restart event, and error message.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#6E778C] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search stream name, playlist, or error..."
            className="w-full rounded-lg bg-[#0F1117] border border-[#222736] pl-10 pr-4 py-2 text-sm text-white placeholder-[#626A7E]"
          />
        </div>
        <select
          aria-label="Filter exit status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg bg-[#0F1117] border border-[#222736] px-3 py-2 text-sm text-[#D1D5DF]"
        >
          <option value="all">All statuses</option>
          <option value="running">Running</option>
          <option value="stopped">Stopped</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="server_restarted">Server restarted</option>
        </select>
      </div>

      <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-12 rounded-lg bg-[#161A26] animate-pulse" />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <History className="w-8 h-8 text-[#4D566B] mx-auto" />
            <h3 className="mt-4 text-base font-medium text-white">No streaming sessions recorded</h3>
            <p className="mt-1.5 text-sm text-[#8C95A8]">
              Session records are created automatically when you start a livestream and retained indefinitely unless you change retention in Settings.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#12151F] border-b border-[#1F2433] text-xs text-[#8891A5]">
                <tr>
                  <th className="py-3 px-4 font-medium">Stream</th>
                  <th className="py-3 pr-4 font-medium">Playlist</th>
                  <th className="py-3 pr-4 font-medium">Started</th>
                  <th className="py-3 pr-4 font-medium">Stopped</th>
                  <th className="py-3 pr-4 font-medium text-right">Duration</th>
                  <th className="py-3 pr-4 font-medium text-right">Retries</th>
                  <th className="py-3 pr-4 font-medium">Status</th>
                  <th className="py-3 pr-4 font-medium">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1B1F2C] text-xs">
                {sessions.map((s) => {
                  const st = getStreamStatusLabel(s.exitStatus === 'running' ? 'streaming' : s.exitStatus);
                  return (
                    <tr key={s.id} className="hover:bg-[#141824]/60">
                      <td className="py-3 px-4 text-white font-medium whitespace-nowrap">{s.streamName}</td>
                      <td className="py-3 pr-4 text-[#A8B0C2] whitespace-nowrap">{s.playlistName || '—'}</td>
                      <td className="py-3 pr-4 font-mono tabular-nums text-[#9CA3B5] whitespace-nowrap">{formatDateTime(s.startedAt)}</td>
                      <td className="py-3 pr-4 font-mono tabular-nums text-[#9CA3B5] whitespace-nowrap">{formatDateTime(s.stoppedAt)}</td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#D1D5DF] whitespace-nowrap">
                        {s.exitStatus === 'running' ? 'Active' : formatDuration(s.durationSeconds)}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#A8B0C2]">{s.restartEvents}</td>
                      <td className={`py-3 pr-4 font-medium whitespace-nowrap ${st.colorClass}`}>{s.exitStatus}</td>
                      <td className="py-3 pr-4 text-red-300/90 max-w-[260px] truncate" title={s.errorMessage || ''}>
                        {s.errorMessage || '—'}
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
  );
}
