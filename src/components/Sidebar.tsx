import {
  Activity,
  BarChart3,
  CalendarClock,
  Film,
  HardDrive,
  History,
  LayoutDashboard,
  ListVideo,
  Radio,
  Settings,
  X,
} from 'lucide-react';
import type { NavSection } from '../types.ts';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  activeStreamsCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'videos', label: 'Videos', icon: Film },
  { id: 'playlists', label: 'Playlists', icon: ListVideo },
  { id: 'streams', label: 'Live Streams', icon: Radio },
  { id: 'scheduler', label: 'Stream Scheduler', icon: CalendarClock },
  { id: 'history', label: 'Stream History', icon: History },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'storage', label: 'Storage', icon: HardDrive },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'health', label: 'System Health', icon: Activity },
];

export function Sidebar({ active, onSelect, activeStreamsCount, mobileOpen, onCloseMobile }: SidebarProps) {
  const navContent = (
    <div className="flex h-full flex-col bg-[#0B0D12] border-r border-[#1E2230]">
      <div className="flex h-16 items-center justify-between px-5 border-b border-[#1E2230]">
        <button
          type="button"
          onClick={() => {
            onSelect('overview');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white p-0.5 overflow-hidden shrink-0">
            <img
              src="/assets/aistudio/shashi_tech_bc08c627.png"
              alt="Shashi Tech logo"
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
          </span>
          <span className="font-semibold tracking-tight text-white text-[15px]">Shashi Tech</span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden text-[#8E96A9] hover:text-white p-1"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-[#171E32] text-white'
                  : 'text-[#9BA3B6] hover:bg-[#131722] hover:text-[#E5E9F2]'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-[#6A93FF]' : 'text-[#6E778C]'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'streams' && activeStreamsCount > 0 && (
                <span className="font-mono text-xs tabular-nums text-emerald-400">
                  {activeStreamsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-[#1E2230] text-xs text-[#7D8599]">
        <p className="text-[#C8CEDA] font-medium">Private Cloud Node</p>
        <p className="mt-0.5 truncate">admin@shashitech.com</p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-60 shrink-0 h-screen sticky top-0">{navContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={onCloseMobile} />
          <aside className="relative z-50 w-64 max-w-[82vw] h-full">{navContent}</aside>
        </div>
      )}
    </>
  );
}
