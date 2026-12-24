export type NavSection =
  | 'overview'
  | 'videos'
  | 'playlists'
  | 'streams'
  | 'scheduler'
  | 'history'
  | 'analytics'
  | 'storage'
  | 'settings'
  | 'health';

export interface AuthStatus {
  setupRequired: boolean;
  authenticated: boolean;
  adminEmail: string;
  email: string | null;
  lastLoginAt: string | null;
  envPasswordConfigured: boolean;
}

export interface VideoItem {
  id: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  format: string | null;
  sizeBytes: number;
  durationSeconds: number;
  width: number | null;
  height: number | null;
  resolution: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  fps: number | null;
  bitrateBps: number | null;
  status: string;
  probeError: string | null;
  thumbnailUrl: string | null;
  previewUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlaylistItemEntry {
  itemId: string;
  videoId: string;
  position: number;
  title: string;
  originalFilename: string;
  durationSeconds: number;
  sizeBytes: number;
  resolution: string | null;
  format: string | null;
  status: string;
  thumbnailUrl: string | null;
  previewUrl: string;
  addedAt: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  loopEnabled: boolean;
  shuffleEnabled: boolean;
  videoCount: number;
  totalDurationSeconds: number;
  totalSizeBytes: number;
  items: PlaylistItemEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface StreamConfig {
  id: string;
  name: string;
  rtmpUrl: string;
  hasStreamKey: boolean;
  streamKeyMasked: string;
  playlistId: string | null;
  playlistName: string | null;
  playlistLoopEnabled: boolean;
  resolution: string;
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  videoCodec: string;
  audioCodec: string;
  preset: string;
  loopMode: 'single' | 'playlist' | 'none';
  autoResumeOnBoot: boolean;
  maxRetries: number;
  retryBaseDelaySec: number;
  desiredState: 'running' | 'stopped';
  runtimeState: 'stopped' | 'connecting' | 'streaming' | 'retrying' | 'error' | 'failed';
  ffmpegRunning: boolean;
  rtmpConnected: boolean;
  youtubeIngestStatus: string;
  pid: number | null;
  currentVideoId: string | null;
  currentVideoTitle: string | null;
  startedAt: string | null;
  stoppedAt: string | null;
  uptimeSeconds: number;
  lastHeartbeatAt: string | null;
  lastError: string | null;
  restartCount: number;
  liveStats: { fps: string | null; bitrate: string | null; outTime: string | null } | null;
  createdAt: string;
  updatedAt: string;
}

export interface StreamLog {
  id?: number;
  streamId: string;
  level: 'info' | 'warning' | 'error' | 'stats';
  message: string;
  createdAt: string;
}

export interface ScheduleItem {
  id: string;
  name: string;
  streamId: string;
  streamName: string;
  playlistId: string | null;
  playlistName: string | null;
  action: 'start' | 'stop';
  startAt: string | null;
  endAt: string | null;
  recurrence: 'once' | 'daily' | 'weekly';
  daysOfWeek: number[];
  timeOfDay: string | null;
  durationMinutes: number | null;
  timezone: string;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastResult: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StreamSessionHistory {
  id: string;
  streamId: string;
  streamName: string;
  playlistId: string | null;
  playlistName: string | null;
  startedAt: string;
  stoppedAt: string | null;
  durationSeconds: number;
  exitStatus: string;
  errorMessage: string | null;
  restartEvents: number;
  configSnapshot: Record<string, unknown> | null;
}

export interface BinaryStatus {
  available: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
}

export interface SystemMetrics {
  timestamp: string;
  cpuPercent: number;
  ram: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPercent: number;
  };
  disk: {
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    usedPercent: number;
  };
  storageBreakdown: {
    videosBytes: number;
    thumbnailsBytes: number;
    tempUploadsBytes: number;
    backupsBytes: number;
  };
  network: {
    online: boolean;
    interfaces: number;
    rxBytes: number;
    txBytes: number;
    countersSupported: boolean;
  };
  ffmpegPids: number[];
  meta: {
    serverStartedAt: string;
    lastHealthCheckAt: string;
    hostname: string;
    platform: string;
    arch: string;
    release: string;
    uptimeSeconds: number;
    processUptimeSeconds: number;
    nodeVersion: string;
    cpuModel: string;
    cpuCores: number;
    loadAvg: number[];
  };
}

export interface NotificationItem {
  id: string;
  level: 'info' | 'warning' | 'error' | 'success';
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface DashboardPayload {
  counts: {
    totalVideos: number;
    totalPlaylists: number;
    totalStreams: number;
    activeStreams: number;
    stoppedStreams: number;
    maxConcurrentStreams: number;
  };
  streams: StreamConfig[];
  metrics: SystemMetrics;
  binaries: { ffmpeg: BinaryStatus; ffprobe: BinaryStatus };
  recentSessions: StreamSessionHistory[];
  notifications: NotificationItem[];
  resourceTrend: Array<{
    timestamp: string;
    cpuPercent: number;
    ramPercent: number;
    activeStreams: number;
  }>;
}

export interface AnalyticsPayload {
  summary: {
    totalSessions: number;
    totalStreamingHours: number;
    averageSessionMinutes: number;
    successfulStarts: number;
    failedSessions: number;
    totalRestartEvents: number;
    activeStreamsNow: number;
  };
  statusBreakdown: Array<{ status: string; count: number }>;
  playlistUsage: Array<{ name: string; videos: number; sessions: number }>;
  resourceHistory: Array<{
    timestamp: string;
    cpuPercent: number;
    ramPercent: number;
    diskPercent: number;
    activeStreams: number;
  }>;
  storage: {
    disk: SystemMetrics['disk'];
    breakdown: SystemMetrics['storageBreakdown'];
  };
  network: SystemMetrics['network'];
  youtubeAnalyticsConnected: boolean;
}

export interface StoragePayload {
  disk: SystemMetrics['disk'];
  breakdown: SystemMetrics['storageBreakdown'];
  byFormat: Array<{ format: string; count: number; totalBytes: number }>;
  largestVideos: Array<{
    id: string;
    title: string;
    format: string | null;
    sizeBytes: number;
    durationSeconds: number;
    createdAt: string;
  }>;
  staleUploads: Array<{
    id: string;
    filename: string;
    receivedBytes: number;
    totalSizeBytes: number;
    updatedAt: string;
  }>;
  minReserveBytes: number;
  warningPercent: number;
  paths: { dataDir: string; videosDir: string; backupsDir: string };
}

export interface HealthPayload {
  online: boolean;
  apiHealthy: boolean;
  dbHealthy: boolean;
  dbSizeBytes: number;
  storageWritable: boolean;
  binaries: { ffmpeg: BinaryStatus; ffprobe: BinaryStatus };
  activeStreams: number;
  metrics: SystemMetrics;
  security: {
    explicitSessionSecret: boolean;
    explicitEncryptionKey: boolean;
    environment: string;
    cookieMode: string;
  };
}

export interface SettingsPayload {
  maxConcurrentStreams: number;
  defaultMaxRetries: number;
  defaultRetryBaseDelaySec: number;
  storageWarningPercent: number;
  historyRetentionDays: number;
  serverLabel: string;
  serverRegion: string;
  timezone: string;
  securityStatus: {
    explicitSessionSecret: boolean;
    explicitEncryptionKey: boolean;
    adminEmail: string;
    envPasswordConfigured: boolean;
    allowedOrigins: string[];
  };
}

export interface BackupFile {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}
