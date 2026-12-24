import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { generateId } from '../crypto.ts';
import { recalculateNextRun } from '../scheduler.ts';
import { requireAuth } from '../auth.ts';

export const schedulesRouter = Router();
schedulesRouter.use(requireAuth);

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

function serializeSchedule(row: ScheduleRow) {
  const db = getDb();
  const stream = db.prepare('SELECT name FROM streams WHERE id = ?').get(row.stream_id) as { name: string } | undefined;
  const playlist = row.playlist_id
    ? (db.prepare('SELECT name FROM playlists WHERE id = ?').get(row.playlist_id) as { name: string } | undefined)
    : undefined;

  return {
    id: row.id,
    name: row.name,
    streamId: row.stream_id,
    streamName: stream?.name || 'Deleted stream',
    playlistId: row.playlist_id,
    playlistName: playlist?.name || null,
    action: row.action,
    startAt: row.start_at,
    endAt: row.end_at,
    recurrence: row.recurrence,
    daysOfWeek: JSON.parse(row.days_of_week_json || '[]') as number[],
    timeOfDay: row.time_of_day,
    durationMinutes: row.duration_minutes,
    timezone: row.timezone,
    enabled: Boolean(row.enabled),
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    lastResult: row.last_result,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const scheduleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  streamId: z.string().min(1),
  playlistId: z.string().nullable().optional(),
  action: z.enum(['start', 'stop']).default('start'),
  recurrence: z.enum(['once', 'daily', 'weekly']).default('once'),
  startAt: z.string().nullable().optional(),
  endAt: z.string().nullable().optional(),
  timeOfDay: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM (24-hour UTC)').nullable().optional(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).optional(),
  durationMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  timezone: z.string().max(64).default('UTC'),
  enabled: z.boolean().default(true),
});

schedulesRouter.get('/', (_req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM schedules ORDER BY created_at DESC')
    .all() as unknown as ScheduleRow[];
  res.json(rows.map(serializeSchedule));
});

schedulesRouter.post('/', (req, res) => {
  const parsed = scheduleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid schedule input.' });
    return;
  }

  const db = getDb();
  const stream = db.prepare('SELECT id FROM streams WHERE id = ?').get(parsed.data.streamId);
  if (!stream) {
    res.status(404).json({ error: 'Selected stream configuration does not exist.' });
    return;
  }

  if (parsed.data.recurrence === 'once' && !parsed.data.startAt) {
    res.status(400).json({ error: 'Start date and time are required for one-time schedules.' });
    return;
  }
  if (parsed.data.recurrence !== 'once' && !parsed.data.timeOfDay) {
    res.status(400).json({ error: 'Time of day (HH:MM UTC) is required for recurring schedules.' });
    return;
  }

  const normalizedStart = parsed.data.startAt ? new Date(parsed.data.startAt).toISOString() : null;
  const normalizedEnd = parsed.data.endAt ? new Date(parsed.data.endAt).toISOString() : null;
  if (normalizedStart && normalizedEnd && new Date(normalizedEnd) <= new Date(normalizedStart)) {
    res.status(400).json({ error: 'End date/time must be after start date/time.' });
    return;
  }

  const daysJson = JSON.stringify(parsed.data.daysOfWeek || []);
  const nextRunAt = parsed.data.enabled
    ? recalculateNextRun({
        recurrence: parsed.data.recurrence,
        start_at: normalizedStart,
        time_of_day: parsed.data.timeOfDay || null,
        days_of_week_json: daysJson,
      })
    : null;

  const id = generateId();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO schedules (id, name, stream_id, playlist_id, action, start_at, end_at, recurrence, days_of_week_json, time_of_day, duration_minutes, timezone, enabled, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    parsed.data.name,
    parsed.data.streamId,
    parsed.data.playlistId || null,
    parsed.data.action,
    normalizedStart,
    normalizedEnd,
    parsed.data.recurrence,
    daysJson,
    parsed.data.timeOfDay || null,
    parsed.data.durationMinutes || null,
    parsed.data.timezone || 'UTC',
    parsed.data.enabled ? 1 : 0,
    nextRunAt,
    now,
    now
  );

  const created = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as unknown as ScheduleRow;
  res.status(201).json(serializeSchedule(created));
});

schedulesRouter.patch('/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM schedules WHERE id = ?').get(req.params.id) as ScheduleRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Schedule not found.' });
    return;
  }

  const parsed = scheduleSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid schedule update.' });
    return;
  }

  const recurrence = parsed.data.recurrence ?? existing.recurrence;
  const startAt = parsed.data.startAt === undefined ? existing.start_at : parsed.data.startAt ? new Date(parsed.data.startAt).toISOString() : null;
  const endAt = parsed.data.endAt === undefined ? existing.end_at : parsed.data.endAt ? new Date(parsed.data.endAt).toISOString() : null;
  const timeOfDay = parsed.data.timeOfDay === undefined ? existing.time_of_day : parsed.data.timeOfDay;
  const daysJson = parsed.data.daysOfWeek ? JSON.stringify(parsed.data.daysOfWeek) : existing.days_of_week_json;
  const enabled = parsed.data.enabled === undefined ? existing.enabled : parsed.data.enabled ? 1 : 0;

  const nextRunAt = enabled
    ? recalculateNextRun({ recurrence, start_at: startAt, time_of_day: timeOfDay, days_of_week_json: daysJson })
    : null;

  db.prepare(
    `UPDATE schedules
     SET name = ?, stream_id = ?, playlist_id = ?, action = ?, start_at = ?, end_at = ?,
         recurrence = ?, days_of_week_json = ?, time_of_day = ?, duration_minutes = ?,
         timezone = ?, enabled = ?, next_run_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    parsed.data.name ?? existing.name,
    parsed.data.streamId ?? existing.stream_id,
    parsed.data.playlistId === undefined ? existing.playlist_id : parsed.data.playlistId,
    parsed.data.action ?? existing.action,
    startAt,
    endAt,
    recurrence,
    daysJson,
    timeOfDay,
    parsed.data.durationMinutes === undefined ? existing.duration_minutes : parsed.data.durationMinutes,
    parsed.data.timezone ?? existing.timezone,
    enabled,
    nextRunAt,
    new Date().toISOString(),
    req.params.id
  );

  const updated = db.prepare('SELECT * FROM schedules WHERE id = ?').get(req.params.id) as unknown as ScheduleRow;
  res.json(serializeSchedule(updated));
});

schedulesRouter.delete('/:id', (req, res) => {
  const result = getDb().prepare('DELETE FROM schedules WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Schedule not found.' });
    return;
  }
  res.json({ ok: true });
});
