import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Film,
  Pencil,
  Play,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, resolveApiUrl, uploadChunkRequest } from '../api.ts';
import type { StoragePayload, VideoItem } from '../types.ts';
import { formatBitrate, formatBytes, formatDateTime, formatDuration } from '../utils/format.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { useToast } from '../components/Toast.tsx';

interface ActiveUpload {
  id: string;
  filename: string;
  totalBytes: number;
  uploadedBytes: number;
  status: 'uploading' | 'processing' | 'cancelled' | 'error';
  error?: string;
  abort: AbortController;
}

export function VideosPage() {
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [storage, setStorage] = useState<StoragePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'created_at' | 'title' | 'size_bytes' | 'duration_seconds'>('created_at');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [uploads, setUploads] = useState<ActiveUpload[]>([]);
  const [previewVideo, setPreviewVideo] = useState<VideoItem | null>(null);
  const [renamingVideo, setRenamingVideo] = useState<VideoItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ mode: 'single'; video: VideoItem } | { mode: 'bulk' } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchVideos = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (formatFilter !== 'all') qs.set('format', formatFilter);
      qs.set('sortBy', sortBy);
      qs.set('sortDir', sortBy === 'title' ? 'asc' : 'desc');

      const [vids, st] = await Promise.all([
        apiRequest<VideoItem[]>(`/api/videos?${qs.toString()}`),
        apiRequest<StoragePayload>('/api/storage'),
      ]);
      setVideos(vids);
      setStorage(st);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load videos.');
    } finally {
      setLoading(false);
    }
  }, [search, formatFilter, sortBy, notify]);

  useEffect(() => {
    void fetchVideos();
  }, [fetchVideos]);

  async function uploadSingleFile(file: File) {
    const abort = new AbortController();
    let uploadId = '';
    const tempId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    setUploads((prev) => [
      { id: tempId, filename: file.name, totalBytes: file.size, uploadedBytes: 0, status: 'uploading', abort },
      ...prev,
    ]);

    try {
      const init = await apiRequest<{
        uploadId: string;
        chunkSizeBytes: number;
        totalChunks: number;
      }>('/api/uploads/init', {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type || 'video/mp4',
          totalSizeBytes: file.size,
        }),
        signal: abort.signal,
      });

      uploadId = init.uploadId;
      setUploads((prev) => prev.map((u) => (u.id === tempId ? { ...u, id: uploadId } : u)));

      let uploadedBytes = 0;
      for (let i = 0; i < init.totalChunks; i++) {
        if (abort.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const start = i * init.chunkSizeBytes;
        const end = Math.min(file.size, start + init.chunkSizeBytes);
        const chunk = file.slice(start, end);
        await uploadChunkRequest(uploadId, i, chunk, abort.signal);
        uploadedBytes = end;
        setUploads((prev) => prev.map((u) => (u.id === uploadId ? { ...u, uploadedBytes } : u)));
      }

      setUploads((prev) => prev.map((u) => (u.id === uploadId ? { ...u, status: 'processing' } : u)));
      await apiRequest<VideoItem>(`/api/uploads/${encodeURIComponent(uploadId)}/complete`, {
        method: 'POST',
        signal: abort.signal,
      });

      setUploads((prev) => prev.filter((u) => u.id !== uploadId));
      notify('success', `Uploaded "${file.name}" and extracted metadata.`);
      void fetchVideos();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (uploadId) {
          void apiRequest(`/api/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }).catch(() => {});
        }
        setUploads((prev) => prev.filter((u) => u.id !== tempId && u.id !== uploadId));
        notify('info', `Cancelled upload for "${file.name}".`);
        return;
      }
      const message = err instanceof Error ? err.message : 'Upload failed.';
      setUploads((prev) =>
        prev.map((u) => (u.id === tempId || u.id === uploadId ? { ...u, status: 'error', error: message } : u))
      );
      notify('error', `Upload failed for "${file.name}": ${message}`);
    }
  }

  function handleFileChange(files: FileList | null) {
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => {
      void uploadSingleFile(file);
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function cancelUpload(upload: ActiveUpload) {
    upload.abort.abort();
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selectedIds.size === videos.length && videos.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(videos.map((v) => v.id)));
    }
  }

  async function handleRenameSubmit() {
    if (!renamingVideo || !renameValue.trim()) return;
    try {
      await apiRequest(`/api/videos/${renamingVideo.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: renameValue.trim() }),
      });
      notify('success', 'Video renamed.');
      setRenamingVideo(null);
      void fetchVideos();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Rename failed.');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.mode === 'single') {
        await apiRequest(`/api/videos/${deleteTarget.video.id}`, { method: 'DELETE' });
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(deleteTarget.video.id);
          return next;
        });
        notify('success', `Deleted "${deleteTarget.video.title}".`);
      } else {
        const ids = Array.from(selectedIds);
        await apiRequest('/api/videos/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ ids }),
        });
        setSelectedIds(new Set());
        notify('success', `Deleted ${ids.length} video(s).`);
      }
      setDeleteTarget(null);
      void fetchVideos();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header toolbar + storage quota summary */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Cloud Video Library</h2>
          <p className="mt-1 text-xs text-[#8C95A8] font-mono tabular-nums">
            {videos.length} video(s)
            {storage && (
              <>
                <span aria-hidden="true"> · </span>
                <span>{formatBytes(storage.breakdown.videosBytes)} stored</span>
                <span aria-hidden="true"> · </span>
                <span>{formatBytes(storage.disk.availableBytes)} free on disk</span>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => setDeleteTarget({ mode: 'bulk' })}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-red-800/70 text-red-300 hover:bg-red-950/50 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Selected ({selectedIds.size})
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,.mkv,.flv,.ts,.mov,.mp4,.webm"
            multiple
            onChange={(e) => handleFileChange(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            Upload Videos
          </button>
        </div>
      </div>

      {/* Active chunked uploads */}
      {uploads.length > 0 && (
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-5 space-y-4">
          <p className="text-sm font-medium text-white">Active Uploads (Chunked 5 MB segments)</p>
          {uploads.map((u) => {
            const pct = u.totalBytes > 0 ? Math.min(100, Math.round((u.uploadedBytes / u.totalBytes) * 100)) : 0;
            return (
              <div key={u.id} className="space-y-1.5">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#E5E9F2] truncate">{u.filename}</span>
                  <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                    <span className="text-[#9CA3B5]">
                      {u.status === 'processing'
                        ? 'Running FFprobe...'
                        : u.status === 'error'
                        ? 'Failed'
                        : `${pct}% (${formatBytes(u.uploadedBytes)} / ${formatBytes(u.totalBytes)})`}
                    </span>
                    {u.status === 'uploading' && (
                      <button
                        type="button"
                        onClick={() => cancelUpload(u)}
                        className="text-red-400 hover:text-red-300"
                      >
                        Cancel
                      </button>
                    )}
                    {u.status === 'error' && (
                      <button
                        type="button"
                        onClick={() => setUploads((prev) => prev.filter((item) => item.id !== u.id))}
                        className="text-[#9CA3B5] hover:text-white"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#1C2130] overflow-hidden">
                  <div
                    className={`h-full transition-all ${u.status === 'error' ? 'bg-red-500' : 'bg-[#4F7DF9]'}`}
                    style={{ width: `${u.status === 'processing' ? 100 : pct}%` }}
                  />
                </div>
                {u.error && <p className="text-xs text-red-400">{u.error}</p>}
              </div>
            );
          })}
        </div>
      )}

      {/* Search, filter & sort bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#6E778C] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search videos by title or filename..."
            className="w-full rounded-lg bg-[#0F1117] border border-[#222736] pl-10 pr-4 py-2 text-sm text-white placeholder-[#626A7E] focus:border-[#4F7DF9]"
          />
        </div>
        <select
          aria-label="Filter by format"
          value={formatFilter}
          onChange={(e) => setFormatFilter(e.target.value)}
          className="rounded-lg bg-[#0F1117] border border-[#222736] px-3 py-2 text-sm text-[#D1D5DF]"
        >
          <option value="all">All formats</option>
          <option value="mp4">MP4 / MOV</option>
          <option value="matroska">MKV</option>
          <option value="webm">WebM</option>
          <option value="flv">FLV</option>
        </select>
        <select
          aria-label="Sort videos"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="rounded-lg bg-[#0F1117] border border-[#222736] px-3 py-2 text-sm text-[#D1D5DF]"
        >
          <option value="created_at">Newest first</option>
          <option value="title">Title (A–Z)</option>
          <option value="size_bytes">Largest size</option>
          <option value="duration_seconds">Longest duration</option>
        </select>
      </div>

      {/* Video library table */}
      <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-14 rounded-lg bg-[#161A26] animate-pulse" />
            ))}
          </div>
        ) : videos.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <Film className="w-8 h-8 text-[#4D566B] mx-auto" />
            <h3 className="mt-4 text-base font-medium text-white">No videos in cloud storage</h3>
            <p className="mt-1.5 text-sm text-[#8C95A8] max-w-md mx-auto">
              Upload MP4, MKV, MOV, or WebM video files directly to persistent server disk. FFprobe automatically extracts resolution, codec, and duration.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-6 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white"
            >
              <Upload className="w-4 h-4" />
              Upload First Video
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#12151F] border-b border-[#1F2433] text-xs text-[#8891A5]">
                <tr>
                  <th className="py-3 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.size === videos.length && videos.length > 0}
                      onChange={toggleSelectAll}
                      aria-label="Select all videos"
                      className="rounded border-[#343C52] bg-[#0F1117]"
                    />
                  </th>
                  <th className="py-3 pr-4 font-medium">Video</th>
                  <th className="py-3 pr-4 font-medium">Format</th>
                  <th className="py-3 pr-4 font-medium text-right">Duration</th>
                  <th className="py-3 pr-4 font-medium text-right">Resolution</th>
                  <th className="py-3 pr-4 font-medium text-right">Size</th>
                  <th className="py-3 pr-4 font-medium">Uploaded</th>
                  <th className="py-3 pr-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1B1F2C]">
                {videos.map((v) => (
                  <tr key={v.id} className="hover:bg-[#141824]/60">
                    <td className="py-3 pl-4 pr-2">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(v.id)}
                        onChange={() => toggleSelect(v.id)}
                        aria-label={`Select ${v.title}`}
                        className="rounded border-[#343C52] bg-[#0F1117]"
                      />
                    </td>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => setPreviewVideo(v)}
                          className="relative w-16 h-10 rounded bg-[#181C29] overflow-hidden shrink-0 border border-[#252B3C] flex items-center justify-center group"
                          aria-label={`Preview ${v.title}`}
                        >
                          {v.thumbnailUrl ? (
                            <img
                              src={resolveApiUrl(v.thumbnailUrl)}
                              alt={v.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Film className="w-4 h-4 text-[#5D667A]" />
                          )}
                          <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <Play className="w-3.5 h-3.5 text-white" />
                          </span>
                        </button>
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate max-w-[240px]">{v.title}</p>
                          <p className="text-xs text-[#7E879B] truncate max-w-[240px]">
                            {v.videoCodec || 'unknown'} / {v.audioCodec || 'no audio'}
                            {v.status !== 'ready' && (
                              <span className="text-amber-400"> · {v.status}</span>
                            )}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-xs font-mono text-[#A8B0C2]">{v.format || '—'}</td>
                    <td className="py-3 pr-4 text-right text-xs font-mono tabular-nums text-[#D1D5DF] whitespace-nowrap">
                      {formatDuration(v.durationSeconds)}
                    </td>
                    <td className="py-3 pr-4 text-right text-xs font-mono tabular-nums text-[#A8B0C2] whitespace-nowrap">
                      {v.resolution || '—'}
                    </td>
                    <td className="py-3 pr-4 text-right text-xs font-mono tabular-nums text-[#D1D5DF] whitespace-nowrap">
                      {formatBytes(v.sizeBytes)}
                    </td>
                    <td className="py-3 pr-4 text-xs font-mono tabular-nums text-[#8C95A8] whitespace-nowrap">
                      {formatDateTime(v.createdAt)}
                    </td>
                    <td className="py-3 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewVideo(v)}
                          aria-label={`Play ${v.title}`}
                          className="p-1.5 rounded text-[#9BA3B6] hover:text-white hover:bg-[#1D2230]"
                        >
                          <Play className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingVideo(v);
                            setRenameValue(v.title);
                          }}
                          aria-label={`Rename ${v.title}`}
                          className="p-1.5 rounded text-[#9BA3B6] hover:text-white hover:bg-[#1D2230]"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ mode: 'single', video: v })}
                          aria-label={`Delete ${v.title}`}
                          className="p-1.5 rounded text-[#9BA3B6] hover:text-red-400 hover:bg-red-950/30"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Preview modal */}
      {previewVideo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl rounded-xl bg-[#0F1117] border border-[#252A38] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#1E2230]">
              <h3 className="text-base font-semibold text-white truncate pr-4">{previewVideo.title}</h3>
              <button
                type="button"
                onClick={() => setPreviewVideo(null)}
                aria-label="Close preview"
                className="text-[#9CA3B5] hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black aspect-video">
              <video
                controls
                autoPlay
                src={resolveApiUrl(previewVideo.previewUrl)}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="px-5 py-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[#9CA3B5]">
              <span>{previewVideo.resolution || 'Unknown res'}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDuration(previewVideo.durationSeconds)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(previewVideo.sizeBytes)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBitrate(previewVideo.bitrateBps)}</span>
              <span aria-hidden="true">·</span>
              <span>{previewVideo.fps ? `${previewVideo.fps} fps` : 'Unknown fps'}</span>
            </div>
          </div>
        </div>
      )}

      {/* Rename modal */}
      {renamingVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl bg-[#0F1117] border border-[#252A38] p-6">
            <h3 className="text-base font-semibold text-white">Rename Video</h3>
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="mt-4 w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2.5 text-sm text-white"
              autoFocus
            />
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setRenamingVideo(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#2A2F40] text-[#D1D5DF] hover:bg-[#191D28]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRenameSubmit()}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white"
              >
                Save Name
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={deleteTarget?.mode === 'bulk' ? `Delete ${selectedIds.size} videos?` : 'Delete video?'}
        description={
          deleteTarget?.mode === 'bulk'
            ? 'Selected video files and their thumbnails will be permanently removed from cloud disk storage and playlists.'
            : `Permanently delete "${deleteTarget?.video.title || ''}" from cloud storage and any playlists that include it?`
        }
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
