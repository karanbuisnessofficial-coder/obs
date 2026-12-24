import { getDb, addNotification } from './db.ts';
import { startStream, stopStream } from './streamEngine.ts';
import { recordResourceSample } from './system.ts';
import { getActiveStreamCount } from './streamEngine.ts';

interface ScheduleRow {
  id: string;
  name: string;
  stream_id: string;
  playlist_id: string | null;
  action: 'start' | 'stop';
  start_at: string | null;
  end_at: string | null;
  recurrence: 'once' | 'daily' | 'weekly';
  days_of_week_json: string;
  time_of_day: string | null;
  duration_minutes: number | null;
  timezone: string;
  enabled: number;
  last_run_at: string | null;
  next_run_at: string | null;
  last_result: string | null;
  created_at: string;
  updated_at: string;
}

let schedulerInterval: ReturnType<typeof setInterval> | null = null;
let sampleCounter = 0;

function computeNextRecurringRun(schedule: ScheduleRow, fromDate = new Date()): string | null {
  if (schedule.recurrence === 'once') {
    return schedule.start_at || null;
  }
  if (!schedule.time_of_day || !/^\d{2}:\d{2}$/.test(schedule.time_of_day)) {
    return null;
  }
  const [hourStr, minStr] = schedule.time_of_day.split(':');
  const hour = Number(hourStr);
  const minute = Number(minStr);
  let allowedDays: number[] = [];
  try {
    allowedDays = JSON.parse(schedule.days_of_week_json || '[]');
  } catch {
    allowedDays = [];
  }

  // Search up to 8 days ahead in UTC
  const candidate = new Date(fromDate);
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCHours(hour, minute, 0, 0);

  for (let offset = 0; offset <= 8; offset++) {
    const test = new Date(candidate.getTime() + offset * 24 * 60 * 60 * 1000);
    if (test.getTime() <= fromDate.getTime()) continue;
    if (schedule.recurrence === 'daily') {
      return test.toISOString();
    }
    if (schedule.recurrence === 'weekly') {
      const dow = test.getUTCDay();
      if (allowedDays.length === 0 || allowedDays.includes(dow)) {
        return test.toISOString();
      }
    }
  }
  return null;
}

export function recalculateNextRun(schedule: Pick<ScheduleRow, 'recurrence' | 'start_at' | 'time_of_day' | 'days_of_week_json'>): string | null {
  if (schedule.recurrence === 'once') return schedule.start_at;
  return computeNextRecurringRun(schedule as ScheduleRow, new Date());
}

async function runSchedulerTick(): Promise<void> {
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  // Sample OS resource metrics once every 60 seconds (every 4 ticks of 15s)
  sampleCounter++;
  if (sampleCounter >= 4) {
    sampleCounter = 0;
    void recordResourceSample(getActiveStreamCount());
  }

  const enabledSchedules = db
    .prepare('SELECT * FROM schedules WHERE enabled = 1')
    .all() as unknown as ScheduleRow[];

  for (const s of enabledSchedules) {
    // 1. Check start / trigger execution
    if (s.next_run_at && new Date(s.next_run_at).getTime() <= now.getTime()) {
      let resultMsg = 'Executed';
      try {
        if (s.action === 'stop') {
          await stopStream(s.stream_id, `Scheduled stop: ${s.name}`);
          resultMsg = 'Stream stopped by schedule';
        } else {
          await startStream(s.stream_id, {
            playlistOverrideId: s.playlist_id || undefined,
          });
          resultMsg = 'Stream started by schedule';
        }
        addNotification('info', `Schedule executed: ${s.name}`, resultMsg);
      } catch (err) {
        resultMsg = `Failed: ${err instanceof Error ? err.message : String(err)}`;
        addNotification('error', `Schedule failed: ${s.name}`, resultMsg);
      }

      if (s.recurrence === 'once') {
        // Keep enabled if an end_at stop window is still pending
        const keepEnabled = s.action === 'start' && s.end_at && new Date(s.end_at).getTime() > now.getTime() ? 1 : 0;
        db.prepare(
          'UPDATE schedules SET last_run_at = ?, next_run_at = NULL, last_result = ?, enabled = ?, updated_at = ? WHERE id = ?'
        ).run(nowIso, resultMsg, keepEnabled, nowIso, s.id);
      } else {
        const nextRun = computeNextRecurringRun(s, new Date(now.getTime() + 60000));
        db.prepare(
          'UPDATE schedules SET last_run_at = ?, next_run_at = ?, last_result = ?, updated_at = ? WHERE id = ?'
        ).run(nowIso, nextRun, resultMsg, nowIso, s.id);
      }
    }

    // 2. Check optional end_at stop time for one-time start schedules
    if (
      s.recurrence === 'once' &&
      s.action === 'start' &&
      s.end_at &&
      s.last_run_at &&
      new Date(s.end_at).getTime() <= now.getTime()
    ) {
      let endMsg = 'End window reached: stream stopped';
      try {
        await stopStream(s.stream_id, `Scheduled end time reached: ${s.name}`);
      } catch (err) {
        endMsg = `End stop failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      db.prepare('UPDATE schedules SET enabled = 0, last_result = ?, updated_at = ? WHERE id = ?').run(
        endMsg,
        nowIso,
        s.id
      );
    }
  }
}

export function startScheduler(): void {
  if (schedulerInterval) return;
  // Record initial resource sample on boot
  void recordResourceSample(getActiveStreamCount());
  schedulerInterval = setInterval(() => {
    void runSchedulerTick();
  }, 15000);
}

export function stopScheduler(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}
