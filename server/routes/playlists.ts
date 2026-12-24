import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { generateId } from '../crypto.ts';
import { requireAuth } from '../auth.ts';

export const playlistsRouter = Router();
playlistsRouter.use(requireAuth);

interface PlaylistRow {
  id: string;
  name: string;
  description: string;
  loop_enabled: number;
  shuffle_enabled: number;
  created_at: string;
  updated_at: string;
}

function getPlaylistWithItems(id: string) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM playlists WHERE id = ?').get(id) as PlaylistRow | undefined;
  if (!row) return null;

  const items = db
    .prepare(
      `SELECT pi.id as item_id, pi.position, pi.added_at,
              v.id as video_id, v.title, v.original_filename, v.duration_seconds,
              v.size_bytes, v.width, v.height, v.format, v.status, v.thumbnail_filename
       FROM playlist_items pi
       INNER JOIN videos v ON v.id = pi.video_id
       WHERE pi.playlist_id = ?
       ORDER BY pi.position ASC`
    )
    .all(id) as Array<{
      item_id: string;
      position: number;
      added_at: string;
      video_id: string;
      title: string;
      original_filename: string;
      duration_seconds: number;
      size_bytes: number;
      width: number | null;
      height: number | null;
      format: string | null;
      status: string;
      thumbnail_filename: string | null;
    }>;

  const totalDurationSeconds = items.reduce((acc, i) => acc + (Number(i.duration_seconds) || 0), 0);
  const totalSizeBytes = items.reduce((acc, i) => acc + (Number(i.size_bytes) || 0), 0);

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    loopEnabled: Boolean(row.loop_enabled),
    shuffleEnabled: Boolean(row.shuffle_enabled),
    videoCount: items.length,
    totalDurationSeconds: Math.round(totalDurationSeconds * 100) / 100,
    totalSizeBytes,
    items: items.map((i) => ({
      itemId: i.item_id,
      videoId: i.video_id,
      position: i.position,
      title: i.title,
      originalFilename: i.original_filename,
      durationSeconds: i.duration_seconds,
      sizeBytes: i.size_bytes,
      resolution: i.width && i.height ? `${i.width}x${i.height}` : null,
      format: i.format,
      status: i.status,
      thumbnailUrl: i.thumbnail_filename ? `/api/videos/${i.video_id}/thumbnail` : null,
      previewUrl: `/api/videos/${i.video_id}/preview`,
      addedAt: i.added_at,
    })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

playlistsRouter.get('/', (_req, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT id FROM playlists ORDER BY updated_at DESC').all() as Array<{ id: string }>;
  const playlists = rows.map((r) => getPlaylistWithItems(r.id)).filter(Boolean);
  res.json(playlists);
});

playlistsRouter.get('/:id', (req, res) => {
  const playlist = getPlaylistWithItems(req.params.id);
  if (!playlist) {
    res.status(404).json({ error: 'Playlist not found.' });
    return;
  }
  res.json(playlist);
});

const createPlaylistSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(400).optional(),
  loopEnabled: z.boolean().optional(),
  shuffleEnabled: z.boolean().optional(),
});

playlistsRouter.post('/', (req, res) => {
  const parsed = createPlaylistSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid playlist data.' });
    return;
  }
  const id = generateId();
  const now = new Date().toISOString();
  getDb()
    .prepare(
      'INSERT INTO playlists (id, name, description, loop_enabled, shuffle_enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      id,
      parsed.data.name,
      parsed.data.description || '',
      parsed.data.loopEnabled === false ? 0 : 1,
      parsed.data.shuffleEnabled ? 1 : 0,
      now,
      now
    );

  res.status(201).json(getPlaylistWithItems(id));
});

const updatePlaylistSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(400).optional(),
  loopEnabled: z.boolean().optional(),
  shuffleEnabled: z.boolean().optional(),
});

playlistsRouter.patch('/:id', (req, res) => {
  const parsed = updatePlaylistSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid playlist update.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM playlists WHERE id = ?').get(req.params.id) as PlaylistRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Playlist not found.' });
    return;
  }

  db.prepare(
    'UPDATE playlists SET name = ?, description = ?, loop_enabled = ?, shuffle_enabled = ?, updated_at = ? WHERE id = ?'
  ).run(
    parsed.data.name ?? existing.name,
    parsed.data.description ?? existing.description,
    parsed.data.loopEnabled === undefined ? existing.loop_enabled : parsed.data.loopEnabled ? 1 : 0,
    parsed.data.shuffleEnabled === undefined ? existing.shuffle_enabled : parsed.data.shuffleEnabled ? 1 : 0,
    new Date().toISOString(),
    req.params.id
  );

  res.json(getPlaylistWithItems(req.params.id));
});

playlistsRouter.delete('/:id', (req, res) => {
  const result = getDb().prepare('DELETE FROM playlists WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Playlist not found.' });
    return;
  }
  res.json({ ok: true });
});

playlistsRouter.post('/:id/items', (req, res) => {
  const parsed = z.object({ videoIds: z.array(z.string().min(1)).min(1).max(100) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide one or more videoIds.' });
    return;
  }

  const db = getDb();
  const playlist = db.prepare('SELECT id FROM playlists WHERE id = ?').get(req.params.id);
  if (!playlist) {
    res.status(404).json({ error: 'Playlist not found.' });
    return;
  }

  const maxRow = db
    .prepare('SELECT COALESCE(MAX(position), -1) as max_pos FROM playlist_items WHERE playlist_id = ?')
    .get(req.params.id) as { max_pos: number };
  let nextPos = (maxRow?.max_pos ?? -1) + 1;
  const now = new Date().toISOString();

  const insert = db.prepare(
    'INSERT INTO playlist_items (id, playlist_id, video_id, position, added_at) VALUES (?, ?, ?, ?, ?)'
  );
  for (const vid of parsed.data.videoIds) {
    const exists = db.prepare('SELECT id FROM videos WHERE id = ?').get(vid);
    if (!exists) continue;
    insert.run(generateId(), req.params.id, vid, nextPos++, now);
  }
  db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(now, req.params.id);
  res.status(201).json(getPlaylistWithItems(req.params.id));
});

playlistsRouter.delete('/:id/items/:itemId', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM playlist_items WHERE id = ? AND playlist_id = ?').run(req.params.itemId, req.params.id);

  // Re-normalize positions
  const remaining = db
    .prepare('SELECT id FROM playlist_items WHERE playlist_id = ? ORDER BY position ASC')
    .all(req.params.id) as Array<{ id: string }>;
  const updatePos = db.prepare('UPDATE playlist_items SET position = ? WHERE id = ?');
  remaining.forEach((r, idx) => updatePos.run(idx, r.id));

  db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), req.params.id);
  res.json(getPlaylistWithItems(req.params.id));
});

playlistsRouter.put('/:id/reorder', (req, res) => {
  const parsed = z.object({ itemIds: z.array(z.string().min(1)) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide ordered itemIds array.' });
    return;
  }

  const db = getDb();
  const updatePos = db.prepare('UPDATE playlist_items SET position = ? WHERE id = ? AND playlist_id = ?');
  parsed.data.itemIds.forEach((itemId, idx) => {
    updatePos.run(idx, itemId, req.params.id);
  });
  db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), req.params.id);
  res.json(getPlaylistWithItems(req.params.id));
});
