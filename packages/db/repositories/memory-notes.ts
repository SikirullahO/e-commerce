import { PoolClient } from "pg";
import { query, queryOne, withTransaction } from "../index";
import { noNul } from "../text";

/**
 * Short notes an assistant keeps for one person (a customer's shopping
 * preferences, a seller's business preferences). Shared by both kinds; every
 * query is scoped to the owner, and the table and column names come only
 * from the fixed list below, never from input.
 */

export const MAX_MEMORY_NOTES = 20;

export interface MemoryNote {
  id: string;
  topic: string;
  note: string;
  createdAt: Date;
  lastUsedAt: Date;
}

export interface MemoryKind {
  table: "ai_customer_memory" | "ai_seller_memory";
  owner: "user_id" | "seller_id";
  /**
   * Locks the owner's row and says whether notes may be saved now (e.g. the
   * customer allows personalisation). The lock serialises saves.
   */
  allowSaving(client: PoolClient, ownerId: string): Promise<boolean>;
}

export type SaveMemoryResult =
  | { status: "saved"; note: MemoryNote }
  | { status: "exists"; note: MemoryNote }
  | { status: "full" }
  | { status: "empty" }
  | { status: "not_allowed" };

const COLUMNS = `id, topic, note, created_at AS "createdAt", last_used_at AS "lastUsedAt"`;

/** The caller gave up (the agent's step timed out): roll back rather than change anything. */
const stopIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new Error("timed out before the change was saved");
};

export const listNotes = (kind: MemoryKind, ownerId: string) =>
  query<MemoryNote>(`SELECT ${COLUMNS} FROM ${kind.table} WHERE ${kind.owner} = $1 ORDER BY created_at, id`, [ownerId]);

export const saveNote = (kind: MemoryKind, ownerId: string, input: { topic: string; note: string }, signal?: AbortSignal) =>
  withTransaction(async (client): Promise<SaveMemoryResult> => {
    if (!(await kind.allowSaving(client, ownerId))) return { status: "not_allowed" };
    const note = noNul(input.note).trim().slice(0, 200);
    if (!note) return { status: "empty" };
    const existing = await queryOne<MemoryNote>(
      `SELECT ${COLUMNS} FROM ${kind.table} WHERE ${kind.owner} = $1 AND topic = $2 AND lower(note) = lower($3)`,
      [ownerId, input.topic, note],
      client,
    );
    if (existing) return { status: "exists", note: existing };
    const count = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM ${kind.table} WHERE ${kind.owner} = $1`, [ownerId], client);
    if ((count?.n ?? 0) >= MAX_MEMORY_NOTES) return { status: "full" };
    const saved = await queryOne<MemoryNote>(
      `INSERT INTO ${kind.table} (${kind.owner}, topic, note) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
      [ownerId, input.topic, note],
      client,
    );
    stopIfAborted(signal);
    return { status: "saved", note: saved! };
  });

export const deleteNote = (kind: MemoryKind, ownerId: string, noteId: string, signal?: AbortSignal) =>
  withTransaction(async (client) => {
    const deleted = await query(`DELETE FROM ${kind.table} WHERE id = $1 AND ${kind.owner} = $2 RETURNING id`, [noteId, ownerId], client);
    stopIfAborted(signal);
    return deleted.length === 1;
  });

export const clearNotes = async (kind: MemoryKind, ownerId: string) =>
  (await query(`DELETE FROM ${kind.table} WHERE ${kind.owner} = $1 RETURNING id`, [ownerId])).length;

export const touchNotes = async (kind: MemoryKind, ownerId: string) => {
  await query(`UPDATE ${kind.table} SET last_used_at = now() WHERE ${kind.owner} = $1`, [ownerId]);
};

export const deleteUnusedNotes = async (kind: MemoryKind, days: number) =>
  (await query(`DELETE FROM ${kind.table} WHERE last_used_at < now() - make_interval(days => $1) RETURNING id`, [days])).length;
