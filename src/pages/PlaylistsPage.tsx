import { useCallback, useEffect, useState } from 'react';
import {
  GripVertical,
  ListVideo,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, resolveApiUrl } from '../api.ts';
import type { Playlist, VideoItem } from '../types.ts';
import { formatBytes, formatDuration } from '../utils/format.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { useToast } from '../components/Toast.tsx';

export function PlaylistsPage() {
  const { notify } = useToast();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [editName, setEditName] = useState('');
  const [editLoop, setEditLoop] = useState(true);
  const [showAddVideos, setShowAddVideos] = useState(false);
  const [pickedVideoIds, setPickedVideoIds] = useState<Set<string>>(new Set());
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<{ title: string; url: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [pls, vids] = await Promise.all([
        apiRequest<Playlist[]>('/api/playlists'),
        apiRequest<VideoItem[]>('/api/videos'),
      ]);
      setPlaylists(pls);
      setVideos(vids);
      setSelectedId((prev) => {
        if (prev && pls.some((p) => p.id === prev)) return prev;
        return pls[0]?.id || null;
      });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load playlists.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activePlaylist = playlists.find((p) => p.id === selectedId) || null;

  useEffect(() => {
    if (activePlaylist) {
      setEditName(activePlaylist.name);
      setEditLoop(activePlaylist.loopEnabled);
    }
  }, [activePlaylist?.id, activePlaylist?.name, activePlaylist?.loopEnabled]);

  async function handleCreate() {
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const created = await apiRequest<Playlist>('/api/playlists', {
        method: 'POST',
        body: JSON.stringify({ name: newName.trim(), loopEnabled: true }),
      });
      setNewName('');
      setSelectedId(created.id);
      notify('success', `Playlist "${created.name}" created.`);
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create playlist.');
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveSettings() {
    if (!activePlaylist || !editName.trim()) return;
    try {
      await apiRequest(`/api/playlists/${activePlaylist.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName.trim(), loopEnabled: editLoop }),
      });
      notify('success', 'Playlist settings saved.');
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save settings.');
    }
  }

  async function handleAddVideos() {
    if (!activePlaylist || pickedVideoIds.size === 0) return;
    try {
      await apiRequest(`/api/playlists/${activePlaylist.id}/items`, {
        method: 'POST',
        body: JSON.stringify({ videoIds: Array.from(pickedVideoIds) }),
      });
      setPickedVideoIds(new Set());
      setShowAddVideos(false);
      notify('success', 'Videos added to playlist.');
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to add videos.');
    }
  }

  async function handleRemoveItem(itemId: string) {
    if (!activePlaylist) return;
    try {
      await apiRequest(`/api/playlists/${activePlaylist.id}/items/${itemId}`, { method: 'DELETE' });
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to remove item.');
    }
  }

  async function handleDrop(targetIndex: number) {
    if (!activePlaylist || dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      return;
    }
    const items = [...activePlaylist.items];
    const [moved] = items.splice(dragIndex, 1);
    items.splice(targetIndex, 0, moved);
    setDragIndex(null);

    try {
      await apiRequest(`/api/playlists/${activePlaylist.id}/reorder`, {
        method: 'PUT',
        body: JSON.stringify({ itemIds: items.map((i) => i.itemId) }),
      });
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to reorder playlist.');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/playlists/${deleteTarget.id}`, { method: 'DELETE' });
      notify('success', `Deleted playlist "${deleteTarget.name}".`);
      setDeleteTarget(null);
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Playlist Manager</h2>
          <p className="mt-1 text-xs text-[#8C95A8]">
            Drag and drop videos to define playback sequence. Playlists persist on disk and loop automatically during 24/7 streams.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New playlist name..."
            className="rounded-lg bg-[#0F1117] border border-[#222736] px-3.5 py-2 text-sm text-white placeholder-[#626A7E] w-52"
          />
          <button
            type="button"
            disabled={creating || !newName.trim()}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] disabled:opacity-50 text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Create
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-72 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />
      ) : playlists.length === 0 ? (
        <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] py-16 px-6 text-center">
          <ListVideo className="w-8 h-8 text-[#4D566B] mx-auto" />
          <h3 className="mt-4 text-base font-medium text-white">No playlists yet</h3>
          <p className="mt-1.5 text-sm text-[#8C95A8]">
            Create a playlist above, add uploaded videos, and assign it to any livestream configuration.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Playlist list */}
          <div className="lg:col-span-4 rounded-xl bg-[#0F1117] border border-[#1F2433] divide-y divide-[#1B1F2C]">
            {playlists.map((pl) => {
              const isSelected = pl.id === selectedId;
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => setSelectedId(pl.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    isSelected ? 'bg-[#171E32]' : 'hover:bg-[#141824]/60'
                  }`}
                >
                  <p className="text-sm font-medium text-white truncate">{pl.name}</p>
                  <p className="mt-1 text-xs font-mono tabular-nums text-[#8C95A8]">
                    {pl.videoCount} video(s) · {formatDuration(pl.totalDurationSeconds)} · {pl.loopEnabled ? 'Loop on' : 'Play once'}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Selected playlist editor */}
          {activePlaylist && (
            <div className="lg:col-span-8 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6 space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#1D2230]">
                <div className="flex-1 min-w-[220px] space-y-3">
                  <div>
                    <label className="block text-xs text-[#8C95A8] mb-1.5">Playlist Name</label>
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full max-w-md rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-[#9CA3B5]">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-[#D1D5DF]">
                      <input
                        type="checkbox"
                        checked={editLoop}
                        onChange={(e) => setEditLoop(e.target.checked)}
                        className="rounded border-[#343C52] bg-[#08090C]"
                      />
                      Enable continuous looping
                    </label>
                    <span className="font-mono tabular-nums">
                      Total: {formatDuration(activePlaylist.totalDurationSeconds)} · {formatBytes(activePlaylist.totalSizeBytes)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveSettings()}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white whitespace-nowrap shrink-0"
                  >
                    Save Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(activePlaylist)}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-red-800/70 text-red-300 hover:bg-red-950/40 whitespace-nowrap shrink-0"
                  >
                    Delete
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-white">
                  Sequence ({activePlaylist.items.length} videos)
                </h3>
                <button
                  type="button"
                  onClick={() => setShowAddVideos(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#2B3347] text-[#E5E9F2] hover:bg-[#171C28]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Videos
                </button>
              </div>

              {activePlaylist.items.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#8C95A8] border border-dashed border-[#252A38] rounded-lg">
                  This playlist is empty. Add videos from your cloud library to build the playback order.
                </div>
              ) : (
                <div className="divide-y divide-[#1C202E] border-t border-b border-[#1C202E]">
                  {activePlaylist.items.map((item, idx) => (
                    <div
                      key={item.itemId}
                      draggable
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => void handleDrop(idx)}
                      className="flex items-center justify-between gap-3 py-3 px-2 hover:bg-[#141824]/60 cursor-move"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <GripVertical className="w-4 h-4 text-[#5A6378] shrink-0" />
                        <span className="w-6 text-xs font-mono tabular-nums text-[#6E778C] shrink-0">
                          {idx + 1}.
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{item.title}</p>
                          <p className="text-xs font-mono tabular-nums text-[#8C95A8]">
                            {formatDuration(item.durationSeconds)} · {item.resolution || '—'} · {formatBytes(item.sizeBytes)}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewUrl({ title: item.title, url: item.previewUrl })}
                          aria-label={`Preview ${item.title}`}
                          className="p-1.5 rounded text-[#9BA3B6] hover:text-white hover:bg-[#1D2230]"
                        >
                          <Play className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveItem(item.itemId)}
                          aria-label={`Remove ${item.title}`}
                          className="p-1.5 rounded text-[#9BA3B6] hover:text-red-400 hover:bg-red-950/30"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Add videos modal */}
      {showAddVideos && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-xl bg-[#0F1117] border border-[#252A38] p-6 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-white">Add Videos to Playlist</h3>
              <button type="button" onClick={() => setShowAddVideos(false)} className="text-[#9CA3B5] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[#1C202E]">
              {videos.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#8C95A8]">No uploaded videos available.</p>
              ) : (
                videos.map((v) => (
                  <label key={v.id} className="flex items-center gap-3 py-3 cursor-pointer hover:bg-[#141824]/50 px-2 rounded">
                    <input
                      type="checkbox"
                      checked={pickedVideoIds.has(v.id)}
                      onChange={() =>
                        setPickedVideoIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(v.id)) next.delete(v.id);
                          else next.add(v.id);
                          return next;
                        })
                      }
                      className="rounded border-[#343C52] bg-[#08090C]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-white truncate">{v.title}</p>
                      <p className="text-xs font-mono tabular-nums text-[#8C95A8]">
                        {formatDuration(v.durationSeconds)} · {v.resolution || '—'}
                      </p>
                    </div>
                  </label>
                ))
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2.5 pt-4 border-t border-[#1D2230]">
              <button
                type="button"
                onClick={() => setShowAddVideos(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#2A2F40] text-[#D1D5DF]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pickedVideoIds.size === 0}
                onClick={() => void handleAddVideos()}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] disabled:opacity-50 text-white"
              >
                Add Selected ({pickedVideoIds.size})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Video preview modal */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-3xl rounded-xl bg-[#0F1117] border border-[#252A38] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#1E2230]">
              <h3 className="text-sm font-semibold text-white truncate">{previewUrl.title}</h3>
              <button type="button" onClick={() => setPreviewUrl(null)} className="text-[#9CA3B5] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black aspect-video">
              <video controls autoPlay src={resolveApiUrl(previewUrl.url)} className="w-full h-full object-contain" />
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete playlist?"
        description={`Delete "${deleteTarget?.name || ''}"? Videos in your cloud library will not be deleted.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
