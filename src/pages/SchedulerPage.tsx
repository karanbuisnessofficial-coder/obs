import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarClock, Plus, Trash2, X } from 'lucide-react';
import { apiRequest } from '../api.ts';
import type { Playlist, ScheduleItem, StreamConfig } from '../types.ts';
import { formatDateTime } from '../utils/format.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { useToast } from '../components/Toast.tsx';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function SchedulerPage() {
  const { notify } = useToast();
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [streams, setStreams] = useState<StreamConfig[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ScheduleItem | null>(null);

  const [name, setName] = useState('');
  const [streamId, setStreamId] = useState('');
  const [playlistId, setPlaylistId] = useState('');
  const [action, setAction] = useState<'start' | 'stop'>('start');
  const [recurrence, setRecurrence] = useState<'once' | 'daily' | 'weekly'>('once');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [timeOfDay, setTimeOfDay] = useState('09:00');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 2, 3, 4, 5]);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [sch, st, pl] = await Promise.all([
        apiRequest<ScheduleItem[]>('/api/schedules'),
        apiRequest<StreamConfig[]>('/api/streams'),
        apiRequest<Playlist[]>('/api/playlists'),
      ]);
      setSchedules(sch);
      setStreams(st);
      setPlaylists(pl);
      if (!streamId && st[0]) setStreamId(st[0].id);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load schedules.');
    } finally {
      setLoading(false);
    }
  }, [notify, streamId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          streamId,
          playlistId: playlistId || null,
          action,
          recurrence,
          startAt: recurrence === 'once' && startAt ? new Date(startAt).toISOString() : null,
          endAt: recurrence === 'once' && endAt ? new Date(endAt).toISOString() : null,
          timeOfDay: recurrence !== 'once' ? timeOfDay : null,
          daysOfWeek: recurrence === 'weekly' ? daysOfWeek : [],
          enabled: true,
        }),
      });
      notify('success', 'Schedule created on server.');
      setModalOpen(false);
      setName('');
      setStartAt('');
      setEndAt('');
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create schedule.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(item: ScheduleItem) {
    try {
      await apiRequest(`/api/schedules/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update schedule.');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/schedules/${deleteTarget.id}`, { method: 'DELETE' });
      notify('success', `Deleted schedule "${deleteTarget.name}".`);
      setDeleteTarget(null);
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  function toggleDay(day: number) {
    setDaysOfWeek((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort()));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Stream Scheduler</h2>
          <p className="mt-1 text-xs text-[#8C95A8]">
            Executed server-side every 15 seconds using persistent SQLite records — survives browser closure and restarts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          disabled={streams.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] disabled:opacity-50 text-white whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Schedule
        </button>
      </div>

      {loading ? (
        <div className="h-48 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />
      ) : schedules.length === 0 ? (
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] py-16 px-6 text-center">
          <CalendarClock className="w-8 h-8 text-[#4D566B] mx-auto" />
          <h3 className="mt-4 text-base font-medium text-white">No schedules configured</h3>
          <p className="mt-1.5 text-sm text-[#8C95A8]">
            {streams.length === 0
              ? 'Create a livestream configuration first before scheduling automated start or stop windows.'
              : 'Automate one-time broadcast windows or recurring daily and weekly stream schedules.'}
          </p>
        </div>
      ) : (
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#12151F] border-b border-[#1F2433] text-xs text-[#8891A5]">
                <tr>
                  <th className="py-3 px-4 font-medium">Schedule</th>
                  <th className="py-3 pr-4 font-medium">Action</th>
                  <th className="py-3 pr-4 font-medium">Stream / Playlist</th>
                  <th className="py-3 pr-4 font-medium">Timing</th>
                  <th className="py-3 pr-4 font-medium">Next Run</th>
                  <th className="py-3 pr-4 font-medium text-right">State</th>
                  <th className="py-3 pr-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1B1F2C]">
                {schedules.map((s) => (
                  <tr key={s.id} className="hover:bg-[#141824]/60">
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{s.name}</p>
                      {s.lastResult && <p className="text-xs text-[#7E879B] mt-0.5 truncate max-w-[200px]">{s.lastResult}</p>}
                    </td>
                    <td className="py-3 pr-4 text-xs capitalize text-[#D1D5DF]">{s.action}</td>
                    <td className="py-3 pr-4 text-xs text-[#CBD1DC]">
                      {s.streamName}
                      {s.playlistName && <span className="text-[#7E879B]"> · {s.playlistName}</span>}
                    </td>
                    <td className="py-3 pr-4 text-xs font-mono tabular-nums text-[#9CA3B5]">
                      {s.recurrence === 'once'
                        ? `${formatDateTime(s.startAt)}${s.endAt ? ` → ${formatDateTime(s.endAt)}` : ''}`
                        : `${s.recurrence} @ ${s.timeOfDay} UTC`}
                    </td>
                    <td className="py-3 pr-4 text-xs font-mono tabular-nums text-[#CBD1DC]">
                      {s.nextRunAt ? formatDateTime(s.nextRunAt) : '—'}
                    </td>
                    <td className="py-3 pr-4 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleEnabled(s)}
                        className={`text-xs font-medium ${s.enabled ? 'text-emerald-400' : 'text-[#7E879B]'}`}
                      >
                        {s.enabled ? 'Enabled' : 'Paused'}
                      </button>
                    </td>
                    <td className="py-3 pr-4 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(s)}
                        aria-label={`Delete ${s.name}`}
                        className="p-1.5 rounded text-[#9BA3B6] hover:text-red-400 hover:bg-red-950/30"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreate} className="w-full max-w-lg rounded-xl bg-[#0F1117] border border-[#252A38] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Create Stream Schedule</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-[#9CA3B5] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-[#9CA3B5] mb-1.5">Schedule Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Daily Morning Stream"
                className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Stream</label>
                <select
                  required
                  value={streamId}
                  onChange={(e) => setStreamId(e.target.value)}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white"
                >
                  {streams.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Action</label>
                <select
                  value={action}
                  onChange={(e) => setAction(e.target.value as 'start' | 'stop')}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white"
                >
                  <option value="start">Start Stream</option>
                  <option value="stop">Stop Stream</option>
                </select>
              </div>
            </div>

            {action === 'start' && (
              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Playlist Override (optional)</label>
                <select
                  value={playlistId}
                  onChange={(e) => setPlaylistId(e.target.value)}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white"
                >
                  <option value="">Use stream default playlist</option>
                  {playlists.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs text-[#9CA3B5] mb-1.5">Recurrence</label>
              <select
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as 'once' | 'daily' | 'weekly')}
                className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white"
              >
                <option value="once">One-time</option>
                <option value="daily">Daily (UTC)</option>
                <option value="weekly">Weekly (UTC)</option>
              </select>
            </div>

            {recurrence === 'once' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-[#9CA3B5] mb-1.5">Start Date & Time</label>
                  <input
                    required
                    type="datetime-local"
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white"
                  />
                </div>
                {action === 'start' && (
                  <div>
                    <label className="block text-xs text-[#9CA3B5] mb-1.5">Optional Stop Time</label>
                    <input
                      type="datetime-local"
                      value={endAt}
                      onChange={(e) => setEndAt(e.target.value)}
                      className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-[#9CA3B5] mb-1.5">Time of Day (UTC, 24h)</label>
                  <input
                    required
                    type="time"
                    value={timeOfDay}
                    onChange={(e) => setTimeOfDay(e.target.value)}
                    className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white font-mono"
                  />
                </div>
                {recurrence === 'weekly' && (
                  <div>
                    <label className="block text-xs text-[#9CA3B5] mb-1.5">Days of Week</label>
                    <div className="flex flex-wrap gap-1.5">
                      {DAY_LABELS.map((label, idx) => (
                        <button
                          key={label}
                          type="button"
                          onClick={() => toggleDay(idx)}
                          className={`px-2.5 py-1.5 text-xs rounded-md font-medium border transition-colors ${
                            daysOfWeek.includes(idx)
                              ? 'bg-[#4F7DF9] border-[#4F7DF9] text-white'
                              : 'border-[#252A38] text-[#9CA3B5] hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2.5 pt-3 border-t border-[#1D2230]">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#2A2F40] text-[#D1D5DF]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white"
              >
                {saving ? 'Saving...' : 'Save Schedule'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete schedule?"
        description={`Remove "${deleteTarget?.name || ''}"? Active streams already running will not be interrupted.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
