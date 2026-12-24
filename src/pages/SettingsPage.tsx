import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../api.ts';
import type { SettingsPayload } from '../types.ts';
import { useToast } from '../components/Toast.tsx';

export function SettingsPage() {
  const { notify } = useToast();
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  const loadSettings = useCallback(async () => {
    try {
      const data = await apiRequest<SettingsPayload>('/api/system/settings');
      setSettings(data);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      await apiRequest('/api/system/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          maxConcurrentStreams: Number(settings.maxConcurrentStreams),
          defaultMaxRetries: Number(settings.defaultMaxRetries),
          defaultRetryBaseDelaySec: Number(settings.defaultRetryBaseDelaySec),
          storageWarningPercent: Number(settings.storageWarningPercent),
          historyRetentionDays: Number(settings.historyRetentionDays),
          serverLabel: settings.serverLabel,
          serverRegion: settings.serverRegion,
          timezone: settings.timezone,
        }),
      });
      notify('success', 'Server settings saved.');
      void loadSettings();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setChangingPassword(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      notify('success', 'Administrator password updated. Other active sessions were signed out.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Password change failed.');
    } finally {
      setChangingPassword(false);
    }
  }

  if (loading && !settings) {
    return <div className="h-64 rounded-xl bg-[#0F1117] border border-[#1F2433] animate-pulse" />;
  }
  if (!settings) return null;

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-semibold text-white">Settings & Security</h2>
        <p className="mt-1 text-xs text-[#8C95A8]">
          Manage concurrency limits, failure recovery defaults, retention policy, and administrator credentials.
        </p>
      </div>

      {/* Security key status */}
      <div className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-6">
        <h3 className="text-base font-semibold text-white mb-4">Environment Security Status</h3>
        <dl className="divide-y divide-[#1B1F2C] text-xs">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-[#8C95A8]">Administrator Account</dt>
            <dd className="font-mono text-white">{settings.securityStatus.adminEmail}</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-[#8C95A8]">SESSION_SECRET</dt>
            <dd className={settings.securityStatus.explicitSessionSecret ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
              {settings.securityStatus.explicitSessionSecret ? 'Configured via env' : 'Ephemeral (set in .env for production)'}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-[#8C95A8]">STREAM_KEY_ENCRYPTION_KEY (AES-256-GCM)</dt>
            <dd className={settings.securityStatus.explicitEncryptionKey ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
              {settings.securityStatus.explicitEncryptionKey ? 'Configured via env' : 'Ephemeral (set in .env for persistent keys)'}
            </dd>
          </div>
        </dl>
      </div>

      {/* Platform settings */}
      <form onSubmit={handleSaveSettings} className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-6 space-y-5">
        <h3 className="text-base font-semibold text-white">Streaming Engine Defaults</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-[#9CA3B5] mb-1.5">Server Node Label</label>
            <input
              value={settings.serverLabel}
              onChange={(e) => setSettings({ ...settings, serverLabel: e.target.value })}
              className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9CA3B5] mb-1.5">Cloud Region / Shape Note</label>
            <input
              value={settings.serverRegion}
              onChange={(e) => setSettings({ ...settings, serverRegion: e.target.value })}
              className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9CA3B5] mb-1.5">Max Concurrent Streams</label>
            <input
              type="number"
              min={1}
              max={16}
              value={settings.maxConcurrentStreams}
              onChange={(e) => setSettings({ ...settings, maxConcurrentStreams: Number(e.target.value) })}
              className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
            />
            <p className="mt-1 text-[11px] text-[#7E879B]">Limit based on actual CPU & outbound bandwidth (e.g., 1–2 on 2 OCPU).</p>
          </div>
          <div>
            <label className="block text-xs text-[#9CA3B5] mb-1.5">Storage Warning Threshold (%)</label>
            <input
              type="number"
              min={50}
              max={98}
              value={settings.storageWarningPercent}
              onChange={(e) => setSettings({ ...settings, storageWarningPercent: Number(e.target.value) })}
              className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9CA3B5] mb-1.5">Default Recovery Retries</label>
            <input
              type="number"
              min={0}
              max={20}
              value={settings.defaultMaxRetries}
              onChange={(e) => setSettings({ ...settings, defaultMaxRetries: Number(e.target.value) })}
              className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9CA3B5] mb-1.5">History Retention (Days, 0 = Never delete)</label>
            <input
              type="number"
              min={0}
              max={3650}
              value={settings.historyRetentionDays}
              onChange={(e) => setSettings({ ...settings, historyRetentionDays: Number(e.target.value) })}
              className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white font-mono"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-xs font-medium rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] text-white"
        >
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>

      {/* Change password */}
      <form onSubmit={handleChangePassword} className="rounded-xl bg-[#0F1117] border border-[#1F2433] p-6 space-y-4">
        <h3 className="text-base font-semibold text-white">Change Administrator Password</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-[#9CA3B5] mb-1.5">Current Password</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9CA3B5] mb-1.5">New Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-lg bg-[#08090C] border border-[#252A38] px-3.5 py-2 text-sm text-white"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={changingPassword}
          className="px-4 py-2 text-xs font-medium rounded-lg border border-[#2C354D] text-white hover:bg-[#191E2D]"
        >
          {changingPassword ? 'Updating...' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
