import { LogOut, Menu, RefreshCw } from 'lucide-react';
import type { NavSection } from '../types.ts';

const SECTION_TITLES: Record<NavSection, string> = {
  overview: 'Overview',
  videos: 'Videos',
  playlists: 'Playlists',
  streams: 'Live Streams',
  scheduler: 'Stream Scheduler',
  history: 'Stream History',
  analytics: 'Analytics',
  storage: 'Storage',
  settings: 'Settings',
  health: 'System Health',
};

interface TopBarProps {
  active: NavSection;
  onOpenMobile: () => void;
  onRefresh: () => void;
  onLogout: () => void;
  refreshing?: boolean;
}

export function TopBar({ active, onOpenMobile, onRefresh, onLogout, refreshing }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-16 bg-[#08090C]/95 backdrop-blur border-b border-[#1E2230] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-lg text-[#9BA3B6] hover:text-white hover:bg-[#141720]"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="hidden sm:inline text-[#7D8599] whitespace-nowrap shrink-0">Shashi Tech</span>
          <span className="hidden sm:inline text-[#3A4154]" aria-hidden="true">/</span>
          <h1 className="font-semibold text-white truncate">{SECTION_TITLES[active]}</h1>
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh data"
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-[#252A38] text-[#CBD1DC] hover:bg-[#141720] hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-[#252A38] text-[#CBD1DC] hover:bg-[#141720] hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </div>
    </header>
  );
}
