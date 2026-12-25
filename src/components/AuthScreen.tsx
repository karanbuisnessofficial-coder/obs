import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { apiRequest } from '../api.ts';
import type { AuthStatus } from '../types.ts';

interface AuthScreenProps {
  authStatus: AuthStatus;
  onAuthenticated: () => void;
}

const STUDIO_IMAGE = '/src/assets/images/broadcast_studio_dark_1798151967128.jpg';
const LOGO_IMAGE = '/assets/aistudio/shashi_tech_bc08c627.png';

export function AuthScreen({ authStatus, onAuthenticated }: AuthScreenProps) {
  const [email, setEmail] = useState(authStatus.adminEmail || 'admin@shashitech.com');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const isSetup = authStatus.setupRequired;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (isSetup && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      if (isSetup) {
        await apiRequest('/api/auth/setup', {
          method: 'POST',
          body: JSON.stringify({ email, password, confirmPassword }),
        });
      } else {
        await apiRequest('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#08090C] text-[#F1F3F7] grid lg:grid-cols-12">
      {/* Left studio visual panel */}
      <div className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative overflow-hidden bg-[#0B0D13] border-r border-[#1E2230]">
        {!imgFailed ? (
          <img
            src={STUDIO_IMAGE}
            alt="Shashi Tech dark broadcast control room"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-center opacity-75"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-[#0F172A] via-[#0B0D13] to-[#1A1430]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#08090C] via-[#08090C]/45 to-[#08090C]/30" />
        <div className="absolute bottom-12 left-12 right-12 max-w-xl">
          <div className="flex items-center gap-3 text-sm font-medium text-[#A8B4D4]">
            <div className="w-9 h-9 rounded-lg bg-white p-0.5 overflow-hidden shrink-0">
              <img
                src={LOGO_IMAGE}
                alt="Shashi Tech logo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
            <span>Shashi Tech Cloud Streaming</span>
          </div>
          <h1 className="mt-4 text-3xl xl:text-4xl font-semibold tracking-tight text-white leading-tight">
            Always-on YouTube broadcasts running independently in the cloud.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-[#B4BCCF]">
            Close your browser or shut down your computer anytime. Video transcoding, playlist looping,
            scheduled broadcasts, and process recovery run directly on your dedicated streaming server.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#9CA3B5] font-mono tabular-nums">
            <span>Single-Admin Private Console</span>
            <span aria-hidden="true">·</span>
            <span>AES-256-GCM Encrypted Keys</span>
            <span aria-hidden="true">·</span>
            <span>FFmpeg Background Engine</span>
          </div>
        </div>
      </div>

      {/* Right login / initial setup panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-white border border-white/10 p-0.5 overflow-hidden shrink-0 flex items-center justify-center">
              <img
                src={LOGO_IMAGE}
                alt="Shashi Tech logo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <p className="font-semibold text-base tracking-tight text-white">SHASHI TECH</p>
              <p className="text-xs text-[#8E96A9]">Cloud Streaming Control Center</p>
            </div>
          </div>

          <div className="mt-10">
            <h2 className="text-2xl font-semibold text-white">
              {isSetup ? 'Initial Administrator Setup' : 'Private Admin Sign In'}
            </h2>
            <p className="mt-2 text-sm text-[#9CA3B5] leading-relaxed">
              {isSetup
                ? 'No administrator password is configured yet. Create a strong password for the single admin account below. This form locks permanently after setup.'
                : 'Sign in with your private administrator credentials to manage cloud videos, playlists, and active livestreams.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-6 rounded-lg bg-red-950/40 border border-red-800/60 px-4 py-3 text-sm text-red-200"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-7 space-y-5">
            <div>
              <label htmlFor="admin-email" className="block text-sm font-medium text-[#D1D5DF] mb-2">
                Administrator Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                readOnly={isSetup}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg bg-[#0F1117] border border-[#252A38] px-3.5 py-2.5 text-sm text-white placeholder-[#5C6478] focus:border-[#4F7DF9] read-only:opacity-80"
                placeholder="admin@shashitech.com"
              />
            </div>

            <div>
              <label htmlFor="admin-password" className="block text-sm font-medium text-[#D1D5DF] mb-2">
                {isSetup ? 'Create Admin Password' : 'Password'}
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={isSetup ? 8 : 1}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg bg-[#0F1117] border border-[#252A38] px-3.5 py-2.5 pr-11 text-sm text-white placeholder-[#5C6478] focus:border-[#4F7DF9]"
                  placeholder={isSetup ? 'Minimum 8 characters' : 'Enter your password'}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7A8296] hover:text-white"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {isSetup && (
              <div>
                <label htmlFor="admin-confirm-password" className="block text-sm font-medium text-[#D1D5DF] mb-2">
                  Confirm Admin Password
                </label>
                <input
                  id="admin-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-lg bg-[#0F1117] border border-[#252A38] px-3.5 py-2.5 text-sm text-white placeholder-[#5C6478] focus:border-[#4F7DF9]"
                  placeholder="Re-enter password"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#4F7DF9] hover:bg-[#3E6CE8] disabled:opacity-50 px-4 py-2.5 text-sm font-medium text-white transition-colors"
            >
              <Lock className="w-4 h-4" />
              <span>{submitting ? 'Verifying...' : isSetup ? 'Create Admin Account' : 'Sign In'}</span>
            </button>
          </form>

          <div className="mt-8 pt-6 border-t border-[#1D212D] text-xs text-[#7D8599] space-y-1.5 leading-relaxed">
            <p>Public registration is disabled. Only the single administrator can access this console.</p>
            <p>Sessions use HTTP-only cookies and automatic lockout after repeated failed attempts.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
