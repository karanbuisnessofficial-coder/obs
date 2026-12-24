import { useCallback, useEffect, useState } from 'react';
import { Database, Download, Trash2 } from 'lucide-react';
import { apiRequest, resolveApiUrl } from '../api.ts';
import type { BackupFile, StoragePayload } from '../types.ts';
import { formatBytes, formatDateTime, formatDuration } from '../utils/format.ts';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { useToast } from '../components/Toast.tsx';

export function StoragePage() {
  const { notify } = useToast();
  const [storage, setStorage] = useState<StoragePayload | null>(null);
  const [backups, setBackups] = useState<BackupFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [deleteBackupTarget, setDeleteBackupTarget] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [st, bk] = await Promise.all([
        apiRequest<StoragePayload>('/api/storage'),
        apiRequest<BackupFile[]>('/api/system/backups'),
      ]);
      setStorage(st);
      setBackups(bk);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load storage metrics.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCleanupTemp() {
    setCleaning(true);
    try {
      const res = await apiRequest<{ removedFiles: number; freedBytes: number }>('/api/storage/cleanup-temp', {
        method: 'POST',
      });
      notify('success', `Removed ${res.removedFiles} orphaned temp file(s), freed ${formatBytes(res.freedBytes)}.`);
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Cleanup failed.');
    } finally {
      setCleaning(false);
    }
  }

  async function handleCreateBackup() {
    setCreatingBackup(true);
    try {
      const bk = await apiRequest<BackupFile>('/api/system/backups', { method: 'POST' });
      notify('success', `Database backup created (${formatBytes(bk.sizeBytes)}).`);
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Backup failed.');
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleRestore() {
    if (!restoreTarget) return;
    try {
      await apiRequest('/api/system/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ filename: restoreTarget }),
      });
      notify('success', 'Database restored from backup.');
      setRestoreTarget(null);
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Restore failed.');
    }
  }

  async function handleDeleteBackup() {
    if (!deleteBackupTarget) return;
    try {
      await apiRequest(`/api/system/backups/${encodeURIComponent(deleteBackupTarget)}`, { method: 'DELETE' });
      notify('success', 'Backup deleted.');
      setDeleteBackupTarget(null);
      void loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete backup.');
    }
  }

  if (loading && !storage) {
    return <div className="h-64 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />;
  }

  if (!storage) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Persistent Storage & Backups</h2>
          <p className="mt-1 text-xs text-[#8C95A8] font-mono">{storage.paths.videosDir}</p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={cleaning}
            onClick={() => void handleCleanupTemp()}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#252A38] text-[#CBD1DC] hover:bg-[#171B26]"
          >
            {cleaning ? 'Cleaning...' : 'Clean Orphan Temps'}
          </button>
          <button
            type="button"
            disabled={creatingBackup}
            onClick={() => void handleCreateBackup()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white"
          >
            <Database className="w-3.5 h-3.5" />
            {creatingBackup ? 'Backing up...' : 'Create DB Backup'}
          </button>
        </div>
      </div>

      {/* Disk usage bar */}
      <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <p className="text-base font-semibold text-white">Server Volume Capacity</p>
          <p className="text-sm font-mono tabular-nums text-[#CBD1DC]">
            {formatBytes(storage.disk.usedBytes)} used / {formatBytes(storage.disk.totalBytes)} total ({storage.disk.usedPercent}%)
          </p>
        </div>
        <div className="h-2.5 w-full rounded-full bg-[#1C2130] overflow-hidden">
          <div
            className={`h-full ${storage.disk.usedPercent >= storage.warningPercent ? 'bg-amber-500' : 'bg-[#4F7DF9]'}`}
            style={{ width: `${Math.min(100, storage.disk.usedPercent)}%` }}
          />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 text-xs font-mono tabular-nums">
          <div>
            <p className="text-[#7E879B] font-sans">Videos</p>
            <p className="mt-1 text-white">{formatBytes(storage.breakdown.videosBytes)}</p>
          </div>
          <div>
            <p className="text-[#7E879B] font-sans">Thumbnails</p>
            <p className="mt-1 text-white">{formatBytes(storage.breakdown.thumbnailsBytes)}</p>
          </div>
          <div>
            <p className="text-[#7E879B] font-sans">In-Progress Uploads</p>
            <p className="mt-1 text-white">{formatBytes(storage.breakdown.tempUploadsBytes)}</p>
          </div>
          <div>
            <p className="text-[#7E879B] font-sans">DB Backups</p>
            <p className="mt-1 text-white">{formatBytes(storage.breakdown.backupsBytes)}</p>
          </div>
        </div>
      </div>

      {/* Largest videos + SQLite backups */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-6 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
          <h3 className="text-base font-semibold text-white mb-4">Largest Video Files</h3>
          {storage.largestVideos.length === 0 ? (
            <p className="text-sm text-[#8C95A8]">No uploaded videos yet.</p>
          ) : (
            <div className="divide-y divide-[#1B1F2C] text-xs">
              {storage.largestVideos.map((v) => (
                <div key={v.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[#E5E9F2] font-medium truncate">{v.title}</p>
                    <p className="text-[#7E879B] font-mono tabular-nums">{v.format || '—'} · {formatDuration(v.durationSeconds)}</p>
                  </div>
                  <span className="font-mono tabular-nums text-[#D1D5DF] shrink-0">{formatBytes(v.sizeBytes)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="xl:col-span-6 rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
          <h3 className="text-base font-semibold text-white mb-4">SQLite Database Backups</h3>
          {backups.length === 0 ? (
            <p className="text-sm text-[#8C95A8]">No backups created yet. Click "Create DB Backup" to snapshot playlists, stream configs, schedules, and history.</p>
          ) : (
            <div className="divide-y divide-[#1B1F2C] text-xs">
              {backups.map((bk) => (
                <div key={bk.filename} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[#E5E9F2] truncate">{bk.filename}</p>
                    <p className="text-[#7E879B] font-mono tabular-nums">
                      {formatBytes(bk.sizeBytes)} · {formatDateTime(bk.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={resolveApiUrl(`/api/system/backups/${encodeURIComponent(bk.filename)}/download`)}
                      className="p-1.5 rounded text-[#9BA3B6] hover:text-white hover:bg-[#1D2230]"
                      aria-label={`Download ${bk.filename}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setRestoreTarget(bk.filename)}
                      className="px-2.5 py-1 rounded border border-[#2A3044] text-[#CBD1DC] hover:bg-[#191E2D]"
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteBackupTarget(bk.filename)}
                      aria-label={`Delete ${bk.filename}`}
                      className="p-1.5 rounded text-[#9BA3B6] hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(restoreTarget)}
        title="Restore database backup?"
        description={`Replace the current SQLite database with "${restoreTarget || ''}"? Current unsaved changes made after that snapshot will be replaced.`}
        confirmLabel="Restore Database"
        destructive
        onConfirm={() => void handleRestore()}
        onCancel={() => setRestoreTarget(null)}
      />

      <ConfirmModal
        open={Boolean(deleteBackupTarget)}
        title="Delete backup file?"
        description={`Permanently delete backup "${deleteBackupTarget || ''}"?`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => void handleDeleteBackup()}
        onCancel={() => setDeleteBackupTarget(null)}
      />
    </div>
  );
}
