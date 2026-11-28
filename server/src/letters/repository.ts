/**
 * Durable storage of letters (no migration): rows live in `mail_notes` with
 * `mailbox_id = 'letters:<recipientProfileId>'`; read ids in the world set
 * `letters:read:<profileId>`; the receive switch in world kv
 * `letters:off:<profileId>`. Mail notes are not partitioned per world (only
 * `default` exists); the read / switch keys are.
 */
import type { PersistenceService } from '../persistence/index.js';

export interface LetterRow {
  id: string;
  recipientId: string;
  fromProfileId: string;
  fromName: string;
  text: string;
  ts: number;
}

export interface LetterRepository {
  insert(row: LetterRow): Promise<void>;
  /** The recipient's letters, oldest first. */
  listFor(recipientId: string): Promise<LetterRow[]>;
  count(recipientId: string): Promise<number>;
  /** Delete by id only where the box matches (recipient-only). True if a row went. */
  remove(recipientId: string, id: string): Promise<boolean>;
  /** Delete the recipient's oldest READ letter. Returns its id, or null when every letter is unread. */
  evictOldestRead(recipientId: string): Promise<string | null>;
  /** Letters from `fromId` still in `recipientId`'s box (the reply route). */
  hasFrom(recipientId: string, fromId: string): Promise<boolean>;
  /** Letters this sender posted since `since` (any box; for the daily caps after a restart). */
  sentSince(fromId: string, since: number): Promise<{ recipientId: string }[]>;
  readIds(profileId: string): Promise<Set<string>>;
  markRead(profileId: string, ids: string[]): Promise<void>;
  isOff(profileId: string): Promise<boolean>;
  setOff(profileId: string, off: boolean): Promise<void>;
}

export const LETTER_BOX_PREFIX = 'letters:';
export const letterBox = (profileId: string) => `${LETTER_BOX_PREFIX}${profileId}`;
const readSet = (profileId: string) => `letters:read:${profileId}`;
const offKey = (profileId: string) => `letters:off:${profileId}`;

const toRow = (r: Record<string, unknown>): LetterRow => ({
  id: String(r.id),
  recipientId: String(r.mailbox_id).slice(LETTER_BOX_PREFIX.length),
  fromProfileId: String(r.from_profile_id),
  fromName: String(r.from_name),
  text: String(r.text),
  ts: Number(r.ts),
});

export function createLetterRepository(persistence: PersistenceService, worldId: string): LetterRepository {
  const { query, write } = persistence.sql;
  const ws = persistence.forWorld(worldId);
  const unread = (profileId: string, id: string) => write('DELETE FROM world_sets WHERE world_id = $1 AND set_name = $2 AND member = $3', [worldId, readSet(profileId), id]);
  return {
    async insert(l) {
      await write('INSERT INTO mail_notes (id, mailbox_id, from_profile_id, from_name, text, ts) VALUES ($1,$2,$3,$4,$5,$6)', [l.id, letterBox(l.recipientId), l.fromProfileId, l.fromName, l.text, l.ts]);
    },
    async listFor(recipientId) {
      return (await query('SELECT * FROM mail_notes WHERE mailbox_id = $1 ORDER BY ts ASC, id ASC', [letterBox(recipientId)])).map(toRow);
    },
    async count(recipientId) {
      const rows = await query<{ n: unknown }>('SELECT COUNT(*) AS n FROM mail_notes WHERE mailbox_id = $1', [letterBox(recipientId)]);
      return Number(rows[0]?.n ?? 0);
    },
    async remove(recipientId, id) {
      const gone = (await write('DELETE FROM mail_notes WHERE id = $1 AND mailbox_id = $2 RETURNING id', [id, letterBox(recipientId)])).length > 0;
      if (gone) await unread(recipientId, id);
      return gone;
    },
    async evictOldestRead(recipientId) {
      const rows = await query<{ id: string }>(
        `SELECT m.id FROM mail_notes m JOIN world_sets s ON s.world_id = $2 AND s.set_name = $3 AND s.member = m.id
         WHERE m.mailbox_id = $1 ORDER BY m.ts ASC, m.id ASC LIMIT 1`,
        [letterBox(recipientId), worldId, readSet(recipientId)],
      );
      const id = rows[0]?.id;
      if (!id) return null;
      await write('DELETE FROM mail_notes WHERE id = $1 AND mailbox_id = $2', [id, letterBox(recipientId)]);
      await unread(recipientId, id);
      return String(id);
    },
    async hasFrom(recipientId, fromId) {
      return (await query('SELECT 1 FROM mail_notes WHERE mailbox_id = $1 AND from_profile_id = $2 LIMIT 1', [letterBox(recipientId), fromId])).length > 0;
    },
    async sentSince(fromId, since) {
      const rows = await query<{ mailbox_id: string }>("SELECT mailbox_id FROM mail_notes WHERE from_profile_id = $1 AND ts >= $2 AND mailbox_id LIKE 'letters:%'", [fromId, since]);
      return rows.map((r) => ({ recipientId: String(r.mailbox_id).slice(LETTER_BOX_PREFIX.length) }));
    },
    async readIds(profileId) {
      return new Set(await ws.setMembers(readSet(profileId), 10_000));
    },
    async markRead(profileId, ids) {
      for (const id of ids) await ws.addToSet(readSet(profileId), id);
    },
    async isOff(profileId) {
      return (await ws.getKv<boolean>(offKey(profileId))) === true;
    },
    async setOff(profileId, off) {
      await ws.setKv(offKey(profileId), off);
    },
  };
}
