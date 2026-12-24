import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Pencil,
  Play,
  Plus,
  Radio,
  RotateCw,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, resolveApiUrl } from '../api.ts';
import type { Playlist, StreamConfig, StreamLog } from '../types.ts';
import { formatDuration, formatTimeOnly, getStreamStatusLabel } from '../utils/format.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { useToast } from '../components/Toast.tsx';

const DEFAULT_FORM = {
  name: '',
  rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2',
  streamKey: '',
  playlistId: '',
  resolution: '1920x1080',
  fps: 30,
  videoBitrateKbps: 4500,
  audioBitrateKbps: 128,
  videoCodec: 'libx264',
  audioCodec: 'aac',
  preset: 'veryfast',
  loopMode: 'playlist' as 'single' | 'playlist' | 'none',
  autoResumeOnBoot: true,
  maxRetries: 5,
  retryBaseDelaySec: 5,
};

export function LiveStreamsPage() {
  const { notify } = useToast();
  const [streams, setStreams] = useState<StreamConfig[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StreamConfig | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<StreamConfig | null>(null);
  const [logsStream, setLogsStream] = useState<StreamConfig | null>(null);
  const [logs, setLogs] = useState<StreamLog[]>([]);
  const logsEndRef = useRef<HTMLDivElement>(null);

  const fetchData = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([
        apiRequest<StreamConfig[]>('/api/streams'),
        apiRequest<Playlist[]>('/api/playlists'),
      ]);
      setStreams(s);
      setPlaylists(p);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load livestreams.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void fetchData();
    const timer = setInterval(() => void fetchData(), 5000);
    return () => clearInterval(timer);
  }, [fetchData]);

  // Live SSE logs subscription
  useEffect(() => {
    if (!logsStream) return;
    let active = true;

    apiRequest<StreamLog[]>(`/api/streams/${logsStream.id}/logs?limit=120`)
      .then((initial) => {
        if (active) setLogs(initial);
      })
      .catch(() => {});

    const source = new EventSource(resolveApiUrl(`/api/streams/${logsStream.id}/events`), {
      withCredentials: true,
    });

    source.addEventListener('log', (evt) => {
      try {
        const entry = JSON.parse((evt as MessageEvent).data) as StreamLog;
        setLogs((prev) => [...prev.slice(-199), entry]);
      } catch {
        // ignore parse failure
      }
    });

    source.addEventListener('status', () => {
      void fetchData();
    });

    return () => {
      active = false;
      source.close();
    };
  }, [logsStream?.id, fetchData]);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs.length]);

  function openCreate() {
    setEditing(null);
    setForm({ ...DEFAULT_FORM, playlistId: playlists[0]?.id || '' });
    setFormOpen(true);
  }

  function openEdit(stream: StreamConfig) {
    setEditing(stream);
    setForm({
      name: stream.name,
      rtmpUrl: stream.rtmpUrl,
      streamKey: '', // Never prefill secret keys
      playlistId: stream.playlistId || '',
      resolution: stream.resolution,
      fps: stream.fps,
      videoBitrateKbps: stream.videoBitrateKbps,
      audioBitrateKbps: stream.audioBitrateKbps,
      videoCodec: stream.videoCodec,
      audioCodec: stream.audioCodec,
      preset: stream.preset,
      loopMode: stream.loopMode,
      autoResumeOnBoot: stream.autoResumeOnBoot,
      maxRetries: stream.maxRetries,
      retryBaseDelaySec: stream.retryBaseDelaySec,
    });
    setFormOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        playlistId: form.playlistId || null,
        fps: Number(form.fps),
        videoBitrateKbps: Number(form.videoBitrateKbps),
        audioBitrateKbps: Number(form.audioBitrateKbps),
        maxRetries: Number(form.maxRetries),
        retryBaseDelaySec: Number(form.retryBaseDelaySec),
        streamKey: form.streamKey.trim() || undefined,
      };
      if (editing) {
        await apiRequest(`/api/streams/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('success', `Updated "${form.name}".`);
      } else {
        await apiRequest('/api/streams', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('success', `Created stream "${form.name}".`);
      }
      setFormOpen(false);
      void fetchData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Unable to save stream configuration.');
    } finally {
      setSaving(false);
    }
  }

  async function controlStream(stream: StreamConfig, action: 'start' | 'stop' | 'restart') {
    setBusyId(stream.id);
    try {
      await apiRequest(`/api/streams/${stream.id}/${action}`, { method: 'POST' });
      notify(
        'success',
        action === 'start'
          ? `Started "${stream.name}".`
          : action === 'stop'
          ? `Stopped "${stream.name}".`
          : `Restarted "${stream.name}".`
      );
      void fetchData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : `Failed to ${action} stream.`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/streams/${deleteTarget.id}`, { method: 'DELETE' });
      notify('success', `Deleted "${deleteTarget.name}".`);
      setDeleteTarget(null);
      if (logsStream?.id === deleteTarget.id) setLogsStream(null);
      void fetchData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Live Streams</h2>
          <p className="mt-1 text-xs text-[#8C95A8]">
            Background FFmpeg processes run independently on the server and survive browser closure or computer shutdown.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Stream
        </button>
      </div>

      {loading ? (
        <div className="h-48 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />
      ) : streams.length === 0 ? (
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] py-16 px-6 text-center">
          <Radio className="w-8 h-8 text-[#4D566B] mx-auto" />
          <h3 className="mt-4 text-base font-medium text-white">No stream configurations yet</h3>
          <p className="mt-1.5 text-sm text-[#8C95A8] max-w-md mx-auto">
            Add your YouTube RTMP URL, encrypted stream key, and looping playlist to launch a 24/7 cloud broadcast.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-6 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white"
          >
            <Plus className="w-4 h-4" />
            Configure First Stream
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {streams.map((stream) => {
            const st = getStreamStatusLabel(stream.runtimeState);
            const busy = busyId === stream.id;
            return (
              <div key={stream.id} className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="text-lg font-semibold text-white">{stream.name}</h3>
                      <span className={`text-xs font-medium ${st.colorClass}`}>{st.label}</span>
                    </div>
                    <p className="mt-1 text-xs font-mono text-[#8C95A8] truncate">
                      {stream.rtmpUrl} · Key: {stream.streamKeyMasked}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {stream.ffmpegRunning ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void controlStream(stream, 'restart')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#2B3347] text-[#E5E9F2] hover:bg-[#191E2D] disabled:opacity-50"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                          Restart
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void controlStream(stream, 'stop')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-500 text-white disabled:opacity-50"
                        >
                          <Square className="w-3.5 h-3.5" />
                          Stop
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void controlStream(stream, 'start')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Start Streaming
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setLogsStream(stream)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#252A38] text-[#CBD1DC] hover:bg-[#171B26]"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      Logs
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(stream)}
                      aria-label={`Edit ${stream.name}`}
                      className="p-2 rounded-lg border border-[#252A38] text-[#9BA3B6] hover:text-white hover:bg-[#171B26]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(stream)}
                      aria-label={`Delete ${stream.name}`}
                      className="p-2 rounded-lg border border-[#252A38] text-[#9BA3B6] hover:text-red-400 hover:bg-red-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Explicit three-layer connection truth */}
                <div className="mt-5 pt-5 border-t border-[#1C202E] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
                  <div>
                    <p className="text-[#7E879B]">FFmpeg Process</p>
                    <p className={`mt-1 font-medium font-mono ${stream.ffmpegRunning ? 'text-emerald-400' : 'text-[#9CA3B5]'}`}>
                      {stream.ffmpegRunning ? `Running (PID ${stream.pid ?? '?'})` : 'Stopped'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#7E879B]">RTMP Output</p>
                    <p className={`mt-1 font-medium ${stream.rtmpConnected ? 'text-emerald-400' : 'text-[#9CA3B5]'}`}>
                      {stream.rtmpConnected ? 'Frames pushing' : 'Not connected'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#7E879B]">YouTube Ingest</p>
                    <p className="mt-1 text-[#A8B0C2]" title="Official YouTube Live API verification is not connected">
                      Unverified (API off)
                    </p>
                  </div>
                  <div>
                    <p className="text-[#7E879B]">Playlist / Video</p>
                    <p className="mt-1 text-[#E5E9F2] truncate">{stream.playlistName || 'Unassigned'}</p>
                  </div>
                  <div>
                    <p className="text-[#7E879B]">Encoding</p>
                    <p className="mt-1 font-mono tabular-nums text-[#E5E9F2]">
                      {stream.resolution} · {stream.fps}fps · {stream.videoBitrateKbps}k
                    </p>
                  </div>
                  <div>
                    <p className="text-[#7E879B]">Uptime / Retries</p>
                    <p className="mt-1 font-mono tabular-nums text-[#E5E9F2]">
                      {stream.ffmpegRunning ? formatDuration(stream.uptimeSeconds) : '—'} · {stream.restartCount}/{stream.maxRetries}
                    </p>
                  </div>
                </div>

                {stream.lastError && (
                  <p className="mt-4 rounded-lg bg-red-950/35 border border-red-900/50 px-3.5 py-2 text-xs text-red-200 font-mono">
                    Last error: {stream.lastError}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto" role="dialog" aria-modal="true">
          <form
            onSubmit={handleSave}
            className="w-full max-w-2xl rounded-xl bg-[#0F1117] border border-[#252A38] p-6 my-8 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-white">
                {editing ? `Edit ${editing.name}` : 'New Livestream Configuration'}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="text-[#9CA3B5] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Stream Name</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Shashi Tech 24/7 Main Channel"
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-[#9CA3B5] mb-1.5">YouTube RTMP Server URL</label>
                <input
                  required
                  value={form.rtmpUrl}
                  onChange={(e) => setForm({ ...form, rtmpUrl: e.target.value })}
                  placeholder="rtmp://a.rtmp.youtube.com/live2"
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-[#9CA3B5] mb-1.5">
                  YouTube Stream Key {editing ? `(leave blank to keep ${editing.streamKeyMasked})` : '(encrypted with AES-256-GCM)'}
                </label>
                <input
                  type="password"
                  required={!editing}
                  value={form.streamKey}
                  onChange={(e) => setForm({ ...form, streamKey: e.target.value })}
                  autoComplete="new-password"
                  placeholder={editing ? 'Enter new key to rotate' : 'xxxx-xxxx-xxxx-xxxx'}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Assigned Playlist</label>
                <select
                  value={form.playlistId}
                  onChange={(e) => setForm({ ...form, playlistId: e.target.value })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white"
                >
                  <option value="">Select playlist...</option>
                  {playlists.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.videoCount} videos)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Loop Mode</label>
                <select
                  value={form.loopMode}
                  onChange={(e) => setForm({ ...form, loopMode: e.target.value as typeof form.loopMode })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white"
                >
                  <option value="playlist">Continuous playlist loop</option>
                  <option value="single">Single video loop</option>
                  <option value="none">Play once and stop</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Resolution</label>
                <select
                  value={form.resolution}
                  onChange={(e) => setForm({ ...form, resolution: e.target.value })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white font-mono"
                >
                  <option value="1920x1080">1920x1080 (1080p)</option>
                  <option value="1280x720">1280x720 (720p)</option>
                  <option value="854x480">854x480 (480p)</option>
                  <option value="source">Match source video</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Frame Rate</label>
                <select
                  value={form.fps}
                  onChange={(e) => setForm({ ...form, fps: Number(e.target.value) })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white font-mono"
                >
                  <option value={24}>24 FPS</option>
                  <option value={25}>25 FPS</option>
                  <option value={30}>30 FPS</option>
                  <option value={60}>60 FPS</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Video Bitrate (kbps)</label>
                <input
                  type="number"
                  min={300}
                  max={25000}
                  value={form.videoBitrateKbps}
                  onChange={(e) => setForm({ ...form, videoBitrateKbps: Number(e.target.value) })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Audio Bitrate (kbps)</label>
                <input
                  type="number"
                  min={64}
                  max={320}
                  value={form.audioBitrateKbps}
                  onChange={(e) => setForm({ ...form, audioBitrateKbps: Number(e.target.value) })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Video Codec</label>
                <select
                  value={form.videoCodec}
                  onChange={(e) => setForm({ ...form, videoCodec: e.target.value })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white font-mono"
                >
                  <option value="libx264">libx264 (H.264 encode)</option>
                  <option value="copy">copy (low CPU passthrough)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Audio Codec</label>
                <select
                  value={form.audioCodec}
                  onChange={(e) => setForm({ ...form, audioCodec: e.target.value })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3 py-2 text-sm text-white font-mono"
                >
                  <option value="aac">AAC</option>
                  <option value="copy">copy (passthrough)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#9CA3B5] mb-1.5">Max Recovery Retries</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={form.maxRetries}
                  onChange={(e) => setForm({ ...form, maxRetries: Number(e.target.value) })}
                  className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
                />
              </div>

              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DF] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.autoResumeOnBoot}
                    onChange={(e) => setForm({ ...form, autoResumeOnBoot: e.target.checked })}
                    className="rounded border-[#343C52] bg-[#08090C]"
                  />
                  Auto-resume after server restart
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-[#1D2230]">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#2A2F40] text-[#D1D5DF]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] disabled:opacity-50 text-white"
              >
                {saving ? 'Saving...' : editing ? 'Save Changes' : 'Save Stream Configuration'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Live SSE Logs drawer/modal */}
      {logsStream && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-4xl h-[75vh] rounded-xl bg-[#0B0D12] border border-[#252A38] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1E2230]">
              <div>
                <h3 className="text-sm font-semibold text-white">Live Stream Logs — {logsStream.name}</h3>
                <p className="text-xs text-[#8C95A8]">Streaming via Server-Sent Events · stream keys redacted automatically</p>
              </div>
              <button type="button" onClick={() => setLogsStream(null)} className="text-[#9CA3B5] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 font-mono text-xs space-y-1.5 bg-[#08090C]">
              {logs.length === 0 ? (
                <p className="text-[#6E778C]">No log entries recorded yet for this stream.</p>
              ) : (
                logs.map((entry, idx) => (
                  <div key={`${entry.id || idx}-${entry.createdAt}`} className="flex gap-3">
                    <span className="text-[#5C6478] shrink-0 tabular-nums">{formatTimeOnly(entry.createdAt)}</span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-red-400 break-all'
                          : entry.level === 'warning'
                          ? 'text-amber-300 break-all'
                          : entry.level === 'stats'
                          ? 'text-[#7C9BFF] break-all'
                          : 'text-[#CBD1DC] break-all'
                      }
                    >
                      {entry.message}
                    </span>
                  </div>
                ))
              )}
              <div ref={logsEndRef} />
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete stream configuration?"
        description={`Stop and permanently delete "${deleteTarget?.name || ''}" and its encrypted stream key?`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
